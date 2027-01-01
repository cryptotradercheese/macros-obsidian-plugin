import MacrosPlugin from '../../../main';
import {
  formatCalories,
  formatGrams,
  formatPercentage,
  safeAttachTooltip,
  MacroRow,
  Group,
  MacroTotals,
  DailyTargets,
  CLASS_NAMES,
  MACRO_TYPES,
  ProgressBarFactory,
} from '../../../utils';
import { parseGrams, parseMacroFoodLine } from '../../../utils/parsingUtils';
import { formatServing } from '../../../utils/formatters';
import { Notice, Modal, ButtonComponent, Platform } from 'obsidian';
import { t } from '../../../lang/I18nManager';
import { ContextMenuManager, CommentTarget } from '../../../ui/modals/ContextMenuManager';
import { ToleranceData } from '../../../ui/modals/ToleranceModal';

/**
 * Confirmation Modal for Delete Actions - FIXED LOCALIZATION
 */
class DeleteConfirmationModal extends Modal {
  private itemName: string;
  private isMealItem: boolean;
  private mealName: string;
  private onConfirm: () => Promise<void>;
  private onCancel: () => void;

  constructor(
    plugin: MacrosPlugin,
    itemName: string,
    isMealItem: boolean,
    mealName: string,
    onConfirm: () => Promise<void>,
    onCancel: () => void
  ) {
    super(plugin.app);
    this.itemName = itemName;
    this.isMealItem = isMealItem;
    this.mealName = mealName;
    this.onConfirm = onConfirm;
    this.onCancel = onCancel;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();

    // Modal header
    const header = contentEl.createDiv({ cls: 'modal-header delete-confirmation-header' });
    header.createEl('h2', {
      text: t('table.actions.removeItem'),
      cls: 'delete-confirmation-title',
    });

    // Modal content
    const content = contentEl.createDiv({ cls: 'modal-content delete-confirmation-content' });

    // Warning icon and message
    const messageContainer = content.createDiv({ cls: 'delete-message-container' });
    messageContainer.createDiv({
      cls: 'delete-warning-icon',
      text: '⚠️',
    });

    // Fixed: Use proper interpolation for the message
    const message = this.isMealItem
      ? t('table.confirmDelete.mealitem')
      : t('table.confirmDelete.item', { itemName: this.itemName });

    messageContainer.createEl('p', {
      text: message,
      cls: 'delete-confirmation-message',
    });

    // Additional context
    const contextText = this.isMealItem
      ? t('table.confirmDelete.mealitemContext')
      : t('table.confirmDelete.itemContext');

    content.createEl('p', {
      text: contextText,
      cls: 'delete-context-message',
    });

    // Button container
    const buttonContainer = content.createDiv({ cls: 'modal-button-container' });

    // Cancel button
    const cancelBtn = new ButtonComponent(buttonContainer)
      .setButtonText(t('general.cancel'))
      .setClass('mod-muted')
      .onClick(() => {
        this.onCancel();
        this.close();
      });

    let isSubmitting = false;
    new ButtonComponent(buttonContainer)
      .setButtonText(t('general.remove'))
      .setClass('mod-warning')
      .onClick(async () => {
        if (isSubmitting) return;
        isSubmitting = true;
        try {
          await this.onConfirm();
          this.close();
        } catch (error) {
          isSubmitting = false;
          console.error('Error during delete:', error);
          new Notice(t('notifications.itemRemoveError', { error: (error as Error).message }));
        }
      });

    // Focus the cancel button by default for safety
    cancelBtn.buttonEl.focus();

    // Handle escape key
    this.scope.register([], 'Escape', () => {
      this.onCancel();
      this.close();
    });
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();
  }
}

export class RowRenderer {
  private plugin: MacrosPlugin;
  private removeCallback: ((macroLine: string) => Promise<void>) | null = null;
  private updateQuantityCallback:
    | ((
        macroLine: string,
        newQuantity: number,
        isMealItem?: boolean,
        mealName?: string,
        originalItemText?: string
      ) => Promise<void>)
    | null = null;

  constructor(plugin: MacrosPlugin) {
    this.plugin = plugin;
  }

  setRemoveCallback(callback: (macroLine: string) => Promise<void>): void {
    this.removeCallback = callback;
  }

  setUpdateQuantityCallback(
    callback: (
      macroLine: string,
      newQuantity: number,
      isMealItem?: boolean,
      mealName?: string,
      originalItemText?: string
    ) => Promise<void>
  ): void {
    this.updateQuantityCallback = callback;
  }

  private extractFoodName(macroLine: string): string {
    return parseMacroFoodLine(macroLine).foodQuery;
  }

  /**
   * FIXED: Extract clean name without comments and timestamps
   * @param name Name that might contain comments and timestamps (e.g., "Meal1 @12:30 // test")
   * @returns Clean name without comments and timestamps (e.g., "Meal1")
   */
  private extractCleanName(name: string): string {
    let cleanName = name;

    // Remove comments
    const commentIdx = cleanName.indexOf('//');
    if (commentIdx !== -1) {
      cleanName = cleanName.substring(0, commentIdx).trim();
    }

    // Remove timestamps (supports both @H:MM and @HH:MM)
    cleanName = cleanName.replace(/\s*@\d{1,2}:\d{2}(?=\s|$)/g, '').trim();

    return cleanName;
  }

  /**
   * Parse comment from a macro line
   */
  private parseCommentFromLine(line: string): string {
    const commentIndex = line.indexOf('//');
    if (commentIndex === -1) return '';
    return line.substring(commentIndex + 2).trim();
  }

  /**
   * Parse timestamp from a macro line (ignoring comments)
   */
  private parseTimestampFromLine(line: string): string {
    const commentIndex = line.indexOf('//');
    const codePart = commentIndex !== -1 ? line.substring(0, commentIndex) : line;
    const timestampMatch = codePart.match(/@(\d{1,2}:\d{2})(?=\s|$)/);
    return timestampMatch ? timestampMatch[1] : '';
  }

  /**
   * Get tolerance data for a food item
   * @param foodName The food name to check
   * @returns ToleranceData or null if no tolerance exists
   */
  private getToleranceData(foodName: string): ToleranceData | null {
    return this.plugin.settings.foodTolerances?.[foodName.toLowerCase()] || null;
  }

  /**
   * UPDATED: Enhanced context menu setup with remove item option for mobile
   */
  private setupFoodItemContextMenu(
    tableRow: HTMLTableRowElement,
    row: MacroRow,
    macrosId: string,
    isMealItem = false,
    containerName = '',
    sectionHeaderLine = ''
  ): void {
    const contextMenuHandler = (e: Event) => {
      const mouseEvent = e as MouseEvent;
      // Don't show context menu if clicking on input fields or buttons
      const target = mouseEvent.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.classList.contains(CLASS_NAMES.ICONS.REMOVE) ||
        target.closest('input')
      ) {
        return;
      }

      mouseEvent.preventDefault();
      mouseEvent.stopPropagation();

      // Extract current comment from macro line
      const currentComment = this.parseCommentFromLine(row.macroLine);

      const commentTarget: CommentTarget = {
        type: 'food-item',
        name: row.name,
        macroLine: row.macroLine,
        macrosId,
        currentComment,
      };

      const contextMenuManager = new ContextMenuManager(this.plugin);

      // Create enhanced context menu with remove option
      contextMenuManager.showEnhancedFoodItemContextMenu(
        mouseEvent,
        commentTarget,
        async () => {
          // Refresh the table after comment update
          await this.plugin.forceCompleteReload();
        },
        // Add remove callback with exact macrosId and section header line
        async () => {
          await this.handleRemoveItem(row, isMealItem, containerName, macrosId, sectionHeaderLine);
        },
        isMealItem,
        containerName
      );
    };

    tableRow.addEventListener('contextmenu', contextMenuHandler);
  }

  /**
   * NEW: Unified long press handler that shows context menu instead of delete modal
   * FIX: Use underscore prefix for unused parameters to satisfy ESLint
   */
  private setupUnifiedLongPress(
    tableRow: HTMLTableRowElement,
    _row: MacroRow,
    _macrosId: string,
    _isMealItem: boolean,
    _containerName: string
  ): void {
    if (!this.isMobileDevice()) {
      return; // Only enable on mobile devices
    }

    let longPressTimer: number | null = null;
    let startX = 0;
    let startY = 0;
    let hasMovedTooMuch = false;

    const longPressDuration = 500; // Reduced to 500ms for better UX
    const movementThreshold = 10; // 10px movement tolerance

    // Touch start handler
    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return; // Only single touch

      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      hasMovedTooMuch = false;

      // Add subtle visual feedback
      tableRow.classList.add('long-press-active');

      // Start long press timer
      longPressTimer = window.setTimeout(() => {
        if (!hasMovedTooMuch && tableRow.isConnected) {
          // Haptic feedback if available
          if ('vibrate' in navigator) {
            navigator.vibrate(50); // Short vibration
          }

          // Clean up visual state and show context menu
          tableRow.classList.remove('long-press-active');

          // Create a synthetic right-click event to trigger context menu
          const contextMenuEvent = new MouseEvent('contextmenu', {
            clientX: touch.clientX,
            clientY: touch.clientY,
            bubbles: true,
            cancelable: true,
          });

          // Trigger the context menu
          tableRow.dispatchEvent(contextMenuEvent);
        }
      }, longPressDuration);
    };

    // Touch move handler
    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || !longPressTimer) return;

      const touch = e.touches[0];
      const deltaX = Math.abs(touch.clientX - startX);
      const deltaY = Math.abs(touch.clientY - startY);

      // If user moves too much, cancel long press
      if (deltaX > movementThreshold || deltaY > movementThreshold) {
        hasMovedTooMuch = true;
        this.cancelLongPress(tableRow, longPressTimer);
        longPressTimer = null;
      }
    };

    // Touch end handler
    const handleTouchEnd = () => {
      if (longPressTimer) {
        this.cancelLongPress(tableRow, longPressTimer);
        longPressTimer = null;
      }

      // Clean up visual states
      tableRow.classList.remove('long-press-active');
      hasMovedTooMuch = false;
    };

    // Touch cancel handler
    const handleTouchCancel = () => {
      if (longPressTimer) {
        this.cancelLongPress(tableRow, longPressTimer);
        longPressTimer = null;
      }

      tableRow.classList.remove('long-press-active');
      hasMovedTooMuch = false;
    };

    // Register directly on transient row element so detached rows do not leak on plugin
    tableRow.addEventListener('touchstart', handleTouchStart, { passive: true });
    tableRow.addEventListener('touchmove', handleTouchMove, { passive: true });
    tableRow.addEventListener('touchend', handleTouchEnd, { passive: true });
    tableRow.addEventListener('touchcancel', handleTouchCancel, { passive: true });
  }

  /**
   * NEW: Handle remove item action (extracted from delete confirmation flow)
   */
  private async handleRemoveItem(
    row: MacroRow,
    isMealItem: boolean,
    containerName: string,
    macrosId?: string,
    sectionHeaderLine?: string
  ): Promise<void> {
    try {
      if (isMealItem) {
        const foodQuery = this.extractFoodName(row.macroLine) || row.name;
        await this.onRemoveMealItem(
          containerName,
          foodQuery,
          row.macroLine,
          macrosId,
          sectionHeaderLine
        );
      } else {
        await this.onRemove(row.macroLine);
      }

      const itemDescription = isMealItem
        ? `${row.name} ${t('general.from')} ${containerName}`
        : row.name;
      new Notice(t('notifications.itemRemoved', { item: itemDescription }));
    } catch (error) {
      this.plugin.logger.error('Error removing item:', error);
      new Notice(t('notifications.itemRemoveError', { error: (error as Error).message }));
    }
  }

  private generateMacroCompositionTooltip(
    macro: 'protein' | 'fat' | 'carbs',
    value: number,
    _row: MacroRow,
    macroPercent: number
  ): string {
    const macroLabel =
      macro === 'protein'
        ? t('table.headers.protein')
        : macro === 'fat'
          ? t('table.headers.fat')
          : t('table.headers.carbs');
    const formattedValue = Number.isFinite(value) ? value.toFixed(1) : '0.0';
    return t('tooltips.macroComposition', {
      macro: macroLabel,
      value: formattedValue,
      percent: macroPercent.toString(),
    });
  }

  private capitalize(str: string): string {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  /**
   * Detects if the current device is mobile/touch-capable
   */
  private isMobileDevice(): boolean {
    return Platform.isMobile;
  }

  /**
   * Cancels an active long press
   */
  private cancelLongPress(tableRow: HTMLTableRowElement, timer: number): void {
    window.clearTimeout(timer);
    tableRow.classList.remove('long-press-active');
  }

  /**
   * Shows the delete confirmation modal (kept for desktop and explicit delete actions)
   */
  private showDeleteConfirmation(row: MacroRow, isMealItem: boolean, containerName: string): void {
    const modal = new DeleteConfirmationModal(
      this.plugin,
      row.name,
      isMealItem,
      containerName,
      async () => {
        await this.handleRemoveItem(row, isMealItem, containerName);
      },
      () => {
        // Cancel action
        new Notice(t('notifications.removalCancelled'));
      }
    );

    modal.open();
  }

  /**
   * UPDATED: Creates a desktop remove button with clean names
   */
  private createDesktopRemoveButton(
    container: HTMLElement,
    isMealItem: boolean,
    containerName: string,
    row: MacroRow
  ): HTMLElement | null {
    if (this.isMobileDevice()) {
      return null; // Don't create button on mobile
    }

    const removeBtn = container.createSpan({
      cls: `${CLASS_NAMES.TABLE.CONTROL_ICON} ${CLASS_NAMES.ICONS.REMOVE} macro-food-remove-btn`,
      text: '−',
    });

    const cleanContainerName = this.extractCleanName(containerName);

    const tooltipText = isMealItem
      ? t('table.actions.removeFromMeal', { itemName: row.name, mealName: cleanContainerName })
      : t('table.actions.removeItem');

    safeAttachTooltip(removeBtn, tooltipText, this.plugin);

    removeBtn.addEventListener('click', (e: Event) => {
      const mouseEvent = e as MouseEvent;
      mouseEvent.stopPropagation();

      // Show confirmation modal on desktop
      this.showDeleteConfirmation(row, isMealItem, cleanContainerName);
    });

    return removeBtn;
  }

  async onRemove(macroLine: string): Promise<void> {
    if (this.removeCallback) {
      await this.removeCallback(macroLine);
    }
  }

  async onUpdateQuantity(
    macroLine: string,
    newQuantity: number,
    isMealItem = false,
    containerName = '',
    originalItemText = ''
  ): Promise<void> {
    if (this.updateQuantityCallback) {
      await this.updateQuantityCallback(
        macroLine,
        newQuantity,
        isMealItem,
        containerName,
        originalItemText
      );
    }
  }

  /**
   * Remove a meal/group item by modifying the exact macros block
   */
  async onRemoveMealItem(
    containerName: string,
    foodName: string,
    macroLine: string,
    explicitMacrosId?: string,
    sectionHeaderLine?: string
  ): Promise<void> {
    if (!this.plugin.dataManager.getActiveFile()) {
      new Notice(t('errors.noActiveFile'));
      return;
    }

    try {
      const macrosId =
        explicitMacrosId ||
        activeDocument.querySelector('[data-macros-id]')?.getAttribute('data-macros-id');

      if (!macrosId) {
        this.plugin.logger.warn('Could not find macros ID, attempting fallback');

        const activeFile = this.plugin.dataManager.getActiveFile();
        if (!activeFile) {
          throw new Error(t('errors.noActiveFile'));
        }

        const content = await this.plugin.dataManager.readFileContent(activeFile, true);
        const regex = /```macros\s+id:\s*(\S+)\s*([\s\S]*?)```/gi;
        let foundId: string | null = null;
        let match: RegExpExecArray | null = null;

        const cleanContainerName = this.extractCleanName(containerName);

        while ((match = regex.exec(content)) !== null) {
          const blockContent = match[2];
          if (
            (sectionHeaderLine && blockContent.includes(sectionHeaderLine)) ||
            blockContent.includes(`meal:${cleanContainerName}`) ||
            blockContent.includes(`meal: ${cleanContainerName}`) ||
            blockContent.includes(`group:${cleanContainerName}`) ||
            blockContent.includes(`group: ${cleanContainerName}`)
          ) {
            foundId = match[1];
            break;
          }
        }

        if (!foundId) {
          throw new Error(t('errors.macrosBlockNotFound', { mealName: cleanContainerName }));
        }

        await this.removeMealItemFromBlock(
          foundId,
          cleanContainerName,
          foodName,
          macroLine,
          sectionHeaderLine
        );
      } else {
        const cleanContainerName = this.extractCleanName(containerName);
        await this.removeMealItemFromBlock(
          macrosId,
          cleanContainerName,
          foodName,
          macroLine,
          sectionHeaderLine
        );
      }

      await this.plugin.forceCompleteReload();
    } catch (error) {
      this.plugin.logger.error('Error removing meal/group item:', error);
      throw error;
    }
  }

  /**
   * Remove a specific food item from a meal/group in the macros block with exact header/item matching
   */
  private async removeMealItemFromBlock(
    macrosId: string,
    containerName: string,
    foodName: string,
    exactMacroLine?: string,
    exactSectionHeader?: string
  ): Promise<void> {
    const context = await this.plugin.dataManager.getDocumentContext(macrosId);

    if (!context || context.allLines.length === 0) {
      throw new Error(t('errors.noMacrosData'));
    }

    // Collect ALL matching section header indices (exact header line first, then cleaned name)
    // so identical duplicate headers (e.g. two `meal: Snack` blocks) are all searched.
    const candidateSectionIndices: number[] = [];
    const normalizedExactHeader = (exactSectionHeader || '').trim().toLowerCase();
    if (normalizedExactHeader) {
      context.allLines.forEach((line, idx) => {
        if (line.trim().toLowerCase() === normalizedExactHeader) {
          candidateSectionIndices.push(idx);
        }
      });
    }

    if (candidateSectionIndices.length === 0) {
      context.allLines.forEach((line, idx) => {
        const trimmedLine = line.trim();
        const lowerLine = trimmedLine.toLowerCase();
        if (!lowerLine.startsWith('meal:') && !lowerLine.startsWith('group:')) {
          return;
        }

        const extractedContainerName = lowerLine.startsWith('meal:')
          ? trimmedLine.substring(5).trim()
          : trimmedLine.substring(6).trim();

        const cleanExtractedName = this.extractCleanName(extractedContainerName);

        if (cleanExtractedName.toLowerCase() === containerName.toLowerCase()) {
          candidateSectionIndices.push(idx);
        }
      });
    }

    if (candidateSectionIndices.length === 0) {
      throw new Error(t('errors.mealNotFound', { mealName: containerName }));
    }

    const updatedLines = [...context.allLines];
    const normalizedExact = (exactMacroLine || '')
      .trim()
      .replace(/^[-*]\s*/, '')
      .toLowerCase();
    let targetIndex = -1;
    let fallbackIndex = -1;

    for (const sectionIdx of candidateSectionIndices) {
      let i = sectionIdx + 1;
      while (i < context.allLines.length) {
        const trimmed = context.allLines[i].trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
          i++;
          continue;
        }
        if (!trimmed.startsWith('-') && !trimmed.startsWith('*')) {
          break;
        }
        const itemText = trimmed.substring(1).trim();
        if (normalizedExact && itemText.toLowerCase() === normalizedExact) {
          targetIndex = i;
          break;
        }
        if (fallbackIndex === -1) {
          const itemFoodName = this.extractFoodName(itemText);
          if (itemFoodName.toLowerCase() === foodName.toLowerCase()) {
            fallbackIndex = i;
          }
        }
        i++;
      }
      if (targetIndex !== -1) break;
    }

    const removeIdx = targetIndex !== -1 ? targetIndex : fallbackIndex;
    if (removeIdx === -1) {
      throw new Error(
        t('errors.foodItemNotFound', { foodName: foodName, mealName: containerName })
      );
    }

    updatedLines.splice(removeIdx, 1);

    const success = await this.plugin.dataManager.updateMacrosBlock(macrosId, updatedLines);

    if (!success) {
      throw new Error(t('errors.updateMacrosBlockFailed'));
    }
  }

  /**
   * UPDATED: Main renderFoodRow method with unified long press, timestamp support, and tolerance icons
   */
  renderFoodRow(
    table: HTMLTableElement,
    row: MacroRow,
    group: Group,
    parentSection: string,
    dailyTargets: DailyTargets,
    macrosId?: string
  ): void {
    const r = table.insertRow();
    r.dataset.parent = parentSection;
    r.dataset.macroLine = row.macroLine;
    r.dataset.foodName = this.extractFoodName(row.macroLine);

    const isMealItem =
      !!group.macroLine &&
      (group.macroLine.toLowerCase().startsWith('meal:') ||
        group.macroLine.toLowerCase().startsWith('group:'));
    const containerName = isMealItem ? group.name : '';
    const sectionHeaderLine = isMealItem ? group.macroLine || '' : '';

    // Set up context menu for food items (if macrosId is provided)
    if (macrosId) {
      this.setupFoodItemContextMenu(r, row, macrosId, isMealItem, containerName, sectionHeaderLine);
    }

    // UPDATED: Set up unified long press (only for items that can be removed)
    if (macrosId && (!group.macroLine || isMealItem)) {
      this.setupUnifiedLongPress(r, row, macrosId, isMealItem, containerName);
    }

    const nameCell = r.insertCell();
    const nameContainer = nameCell.createDiv({ cls: 'macro-food-name-container' });

    // Parse comment and timestamp from the macro line
    const comment = this.parseCommentFromLine(row.macroLine);
    const timestamp = this.parseTimestampFromLine(row.macroLine);
    const toleranceData = this.getToleranceData(row.name);

    // Create main food name container
    const nameContentDiv = nameContainer.createDiv({ cls: 'food-name-content' });

    // Create a span for the food name
    const nameSpan = nameContentDiv.createSpan({
      cls: 'macro-food-name',
    });
    nameSpan.textContent = row.name;

    // Create icons container for proper alignment
    const iconsContainer = nameContentDiv.createDiv({ cls: 'food-icons-container' });

    // Add tolerance icon first if it exists (most important)
    if (toleranceData) {
      const toleranceIcon = iconsContainer.createSpan({
        cls: 'food-tolerance-icon',
        text: toleranceData.severity,
      });

      // Create detailed tooltip for tolerance
      const toleranceTooltip = `${t('tolerances.severity')}: ${toleranceData.severity}\n${t('tolerances.symptoms')}: ${toleranceData.symptoms}`;
      safeAttachTooltip(toleranceIcon, toleranceTooltip, this.plugin);
    }

    // Add timestamp icon if timestamp exists
    if (timestamp) {
      const timestampIcon = iconsContainer.createSpan({
        cls: 'food-timestamp-icon',
        text: '⏰',
      });

      safeAttachTooltip(timestampIcon, t('timestamps.consumed', { time: timestamp }), this.plugin);
    }

    // Add comment icon if comment exists
    if (comment) {
      const commentIcon = iconsContainer.createSpan({
        cls: 'food-comment-icon',
        text: '💬',
      });

      safeAttachTooltip(commentIcon, comment, this.plugin);
      nameContentDiv.addClass('has-comment-icon');
    }

    // Better truncation detection and tooltip handling
    nameSpan.removeAttribute('title');

    window.setTimeout(() => {
      const isOverflowing = nameSpan.scrollWidth > nameSpan.clientWidth + 2;

      if (isOverflowing) {
        nameSpan.removeAttribute('title');
        safeAttachTooltip(nameSpan, row.name, this.plugin);
      }
    }, 200);

    if (this.isMobileDevice() && (!group.macroLine || isMealItem)) {
      const instructions = macrosId
        ? t('table.actions.longPressForOptions')
        : t('table.actions.longPressForOptions');
      safeAttachTooltip(nameCell, instructions, this.plugin);
    } else if (!this.isMobileDevice() && macrosId) {
      safeAttachTooltip(nameCell, t('table.actions.rightClickForOptions'), this.plugin);
    }

    const quantityCell = r.insertCell();
    quantityCell.classList.add('editable-quantity');
    safeAttachTooltip(quantityCell, t('table.actions.clickToEdit'), this.plugin);
    quantityCell.textContent = formatServing(row.serving);

    const servingValue = parseGrams(row.serving);

    const quantityCellClickHandler = (e: Event) => {
      const mouseEvent = e as MouseEvent;
      if (quantityCell.querySelector('input')) return;
      quantityCell.empty();

      const input = createEl('input', {
        type: 'number',
        attr: {
          min: '0',
          step: '1',
          value: Number.isFinite(servingValue) ? servingValue.toString() : '',
        },
      });
      quantityCell.appendChild(input);
      input.focus();
      input.select();

      let inputProcessed = false;
      const applyQuantityChange = async () => {
        if (inputProcessed) return;
        inputProcessed = true;

        const newValue = parseFloat(input.value);
        if (Number.isFinite(newValue) && newValue >= 0) {
          try {
            quantityCell.classList.add('quantity-updating');
            quantityCell.textContent = `${newValue}${t('units.grams')} (${t('general.updating')}...)`;
            await this.onUpdateQuantity(
              row.macroLine,
              newValue,
              isMealItem,
              containerName,
              sectionHeaderLine
            );
          } catch (error) {
            this.plugin.logger.error('Error updating quantity:', error);
            quantityCell.classList.remove('quantity-updating');
            quantityCell.classList.add('quantity-error');
            const displayServing = Number.isFinite(servingValue)
              ? `${servingValue}${t('units.grams')}`
              : formatServing(row.serving);
            quantityCell.textContent = `${displayServing} (${t('general.error').toLowerCase()})`;
            window.setTimeout(() => {
              if (!quantityCell.isConnected) return;
              quantityCell.classList.remove('quantity-error');
              quantityCell.textContent = formatServing(row.serving);
            }, 2000);
            new Notice(
              t('notifications.quantityUpdateError', {
                error: (error as Error).message || t('errors.unknownError'),
              })
            );
          }
        } else {
          quantityCell.textContent = formatServing(row.serving);
        }
      };

      const inputBlurHandler = () => {
        void applyQuantityChange();
      };
      const inputKeydownHandler = (e: Event) => {
        const keyboardEvent = e as KeyboardEvent;
        if (keyboardEvent.key === 'Enter') {
          keyboardEvent.preventDefault();
          void applyQuantityChange();
        } else if (keyboardEvent.key === 'Escape') {
          inputProcessed = true;
          quantityCell.textContent = formatServing(row.serving);
        }
      };

      input.addEventListener('blur', inputBlurHandler);
      input.addEventListener('keydown', inputKeydownHandler);
      input.addEventListener('mousedown', (ev) => ev.stopPropagation());
      input.addEventListener('pointerdown', (ev) => ev.stopPropagation());

      mouseEvent.stopPropagation();
    };

    quantityCell.addEventListener('click', quantityCellClickHandler);

    const caloriesCell = r.insertCell();
    caloriesCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.CALORIES_CELL);
    caloriesCell.textContent = formatCalories(row.calories);

    // Create custom tooltip for calories with proper energy unit handling
    let calorieTooltipMessage: string;
    const currentUnit = this.plugin.settings.energyUnit;
    const caloriePercentage =
      dailyTargets.calories > 0 ? (row.calories / dailyTargets.calories) * 100 : 0;

    if (currentUnit === 'kJ') {
      const caloriesInKj = row.calories * 4.184;
      calorieTooltipMessage = `${caloriesInKj.toFixed(1)} ${t('units.kj')} • ${Math.round(caloriePercentage)}% ${t('table.summary.dailyTarget')}`;
    } else {
      calorieTooltipMessage = `${row.calories.toFixed(1)} ${t('units.kcal')} • ${Math.round(caloriePercentage)}% ${t('table.summary.dailyTarget')}`;
    }

    safeAttachTooltip(caloriesCell, calorieTooltipMessage, this.plugin);

    this.renderMacroCell(r, row.protein, row, MACRO_TYPES.PROTEIN, dailyTargets);
    this.renderMacroCell(r, row.fat, row, MACRO_TYPES.FAT, dailyTargets);
    this.renderMacroCell(r, row.carbs, row, MACRO_TYPES.CARBS, dailyTargets);
  }

  renderMacroCell(
    tableRow: HTMLTableRowElement,
    value: number,
    row: MacroRow,
    macroType: string,
    _dailyTargets: DailyTargets
  ): void {
    const cell = tableRow.insertCell();
    cell.classList.add(CLASS_NAMES.MACRO.CELL, `${macroType}-cell`);

    const content = createDiv();

    const total = row.protein + row.fat + row.carbs;
    const percentageOfFood = total > 0 ? Math.round((value / total) * 100) : 0;

    content.textContent = formatGrams(value);

    if (total > 0 && this.plugin.settings.showCellPercentages) {
      content.createSpan({
        cls: CLASS_NAMES.MACRO.PERCENTAGE,
        text: `(${percentageOfFood}%)`,
      });
    }

    cell.appendChild(content);

    ProgressBarFactory.createMacroProgressBar(cell, percentageOfFood, macroType);

    // FIX: Use the variables instead of declaring unused ones
    let macroType2: 'protein' | 'fat' | 'carbs' = 'protein';

    if (macroType === MACRO_TYPES.PROTEIN) {
      macroType2 = 'protein';
    } else if (macroType === MACRO_TYPES.FAT) {
      macroType2 = 'fat';
    } else if (macroType === MACRO_TYPES.CARBS) {
      macroType2 = 'carbs';
    }

    const tooltipText = this.generateMacroCompositionTooltip(
      macroType2,
      value,
      row,
      percentageOfFood
    );
    safeAttachTooltip(cell, tooltipText, this.plugin);
  }

  renderTotalCells(row: HTMLTableRowElement, totals: MacroTotals): void {
    const totalMacrosGrams = totals.protein + totals.fat + totals.carbs;

    const caloriesCell = row.insertCell();
    caloriesCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.CALORIES_CELL);
    caloriesCell.textContent = formatCalories(totals.calories);

    const proteinCell = row.insertCell();
    proteinCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.PROTEIN_CELL);
    proteinCell.textContent = formatGrams(totals.protein);
    if (totalMacrosGrams > 0 && this.plugin.settings.showCellPercentages) {
      const proteinPercentage = formatPercentage((totals.protein / totalMacrosGrams) * 100);
      proteinCell.createSpan({
        cls: CLASS_NAMES.MACRO.PERCENTAGE,
        text: `(${proteinPercentage}%)`,
      });
    }

    const fatCell = row.insertCell();
    fatCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.FAT_CELL);
    fatCell.textContent = formatGrams(totals.fat);
    if (totalMacrosGrams > 0 && this.plugin.settings.showCellPercentages) {
      const fatPercentage = formatPercentage((totals.fat / totalMacrosGrams) * 100);
      fatCell.createSpan({
        cls: CLASS_NAMES.MACRO.PERCENTAGE,
        text: `(${fatPercentage}%)`,
      });
    }

    const carbsCell = row.insertCell();
    carbsCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.CARBS_CELL);
    carbsCell.textContent = formatGrams(totals.carbs);
    if (totalMacrosGrams > 0 && this.plugin.settings.showCellPercentages) {
      const carbsPercentage = formatPercentage((totals.carbs / totalMacrosGrams) * 100);
      carbsCell.createSpan({
        cls: CLASS_NAMES.MACRO.PERCENTAGE,
        text: `(${carbsPercentage}%)`,
      });
    }
  }

  renderTargetCells(row: HTMLTableRowElement, totals: MacroTotals, targets: DailyTargets): void {
    const safePct = (val: number, tgt: number): number =>
      tgt > 0 && Number.isFinite(val) && Number.isFinite(tgt) ? (val / tgt) * 100 : 0;

    const caloriesCell = row.insertCell();
    caloriesCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.CALORIES_CELL);
    caloriesCell.textContent = formatCalories(targets.calories);

    const caloriePercentage = safePct(totals.calories, targets.calories);

    if (this.plugin.settings.showCellPercentages) {
      caloriesCell.createSpan({
        cls: CLASS_NAMES.MACRO.PERCENTAGE,
        text: `(${formatPercentage(caloriePercentage)}%)`,
      });
    }
    ProgressBarFactory.createEnhancedTargetBar(
      caloriesCell,
      totals.calories,
      targets.calories,
      MACRO_TYPES.CALORIES
    );

    const proteinCell = row.insertCell();
    proteinCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.PROTEIN_CELL);
    proteinCell.textContent = formatGrams(targets.protein);
    if (this.plugin.settings.showCellPercentages) {
      const proteinPercentage = formatPercentage(safePct(totals.protein, targets.protein));
      proteinCell.createSpan({
        cls: CLASS_NAMES.MACRO.PERCENTAGE,
        text: `(${proteinPercentage}%)`,
      });
    }
    ProgressBarFactory.createEnhancedTargetBar(
      proteinCell,
      totals.protein,
      targets.protein,
      MACRO_TYPES.PROTEIN
    );

    const fatCell = row.insertCell();
    fatCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.FAT_CELL);
    fatCell.textContent = formatGrams(targets.fat);
    if (this.plugin.settings.showCellPercentages) {
      const fatPercentage = formatPercentage(safePct(totals.fat, targets.fat));
      fatCell.createSpan({
        cls: CLASS_NAMES.MACRO.PERCENTAGE,
        text: `(${fatPercentage}%)`,
      });
    }
    ProgressBarFactory.createEnhancedTargetBar(fatCell, totals.fat, targets.fat, MACRO_TYPES.FAT);

    const carbsCell = row.insertCell();
    carbsCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.CARBS_CELL);
    carbsCell.textContent = formatGrams(targets.carbs);
    if (this.plugin.settings.showCellPercentages) {
      const carbsPercentage = formatPercentage(safePct(totals.carbs, targets.carbs));
      carbsCell.createSpan({
        cls: CLASS_NAMES.MACRO.PERCENTAGE,
        text: `(${carbsPercentage}%)`,
      });
    }
    ProgressBarFactory.createEnhancedTargetBar(
      carbsCell,
      totals.carbs,
      targets.carbs,
      MACRO_TYPES.CARBS
    );
  }

  renderRemainingCells(row: HTMLTableRowElement, totals: MacroTotals, targets: DailyTargets): void {
    const round1 = (val: number): number => {
      const r = Math.round(val * 10) / 10;
      return Object.is(r, -0) ? 0 : r;
    };

    const remainingCalories = round1(targets.calories - totals.calories);
    const remainingProtein = round1(targets.protein - totals.protein);
    const remainingFat = round1(targets.fat - totals.fat);
    const remainingCarbs = round1(targets.carbs - totals.carbs);

    const caloriesCell = row.insertCell();
    caloriesCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.CALORIES_CELL);
    if (remainingCalories < 0) {
      caloriesCell.classList.add(CLASS_NAMES.TABLE.EXCEEDED);
      caloriesCell.textContent = `${formatCalories(Math.abs(remainingCalories))} (${t('table.summary.over')})`;
    } else if (remainingCalories === 0) {
      caloriesCell.textContent = formatCalories(0);
    } else {
      caloriesCell.textContent = formatCalories(remainingCalories);
    }

    const proteinCell = row.insertCell();
    proteinCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.PROTEIN_CELL);
    if (remainingProtein < 0) {
      proteinCell.classList.add(CLASS_NAMES.TABLE.EXCEEDED);
      proteinCell.textContent = `${formatGrams(Math.abs(remainingProtein))} (${t('table.summary.over')})`;
    } else if (remainingProtein === 0) {
      proteinCell.textContent = formatGrams(0);
    } else {
      proteinCell.textContent = formatGrams(remainingProtein);
    }

    const fatCell = row.insertCell();
    fatCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.FAT_CELL);
    if (remainingFat < 0) {
      fatCell.classList.add(CLASS_NAMES.TABLE.EXCEEDED);
      fatCell.textContent = `${formatGrams(Math.abs(remainingFat))} (${t('table.summary.over')})`;
    } else if (remainingFat === 0) {
      fatCell.textContent = formatGrams(0);
    } else {
      fatCell.textContent = formatGrams(remainingFat);
    }

    const carbsCell = row.insertCell();
    carbsCell.classList.add(CLASS_NAMES.MACRO.CELL, CLASS_NAMES.MACRO.CARBS_CELL);
    if (remainingCarbs < 0) {
      carbsCell.classList.add(CLASS_NAMES.TABLE.EXCEEDED);
      carbsCell.textContent = `${formatGrams(Math.abs(remainingCarbs))} (${t('table.summary.over')})`;
    } else if (remainingCarbs === 0) {
      carbsCell.textContent = formatGrams(0);
    } else {
      carbsCell.textContent = formatGrams(remainingCarbs);
    }
  }
}
