import { Menu, MenuItem, Notice } from 'obsidian';
import MacrosPlugin from '../../main';
import { CommentModal } from './CommentModal';
import { TimestampModal } from './TimestampModal';
import { ToleranceModal, ToleranceData } from './ToleranceModal';
import { t } from '../../lang/I18nManager';

export interface CommentTarget {
  type: 'meal' | 'food-item';
  name: string;
  macroLine: string;
  macrosId: string;
  currentComment: string;
}

export interface TimestampTarget {
  type: 'meal' | 'food-item';
  name: string;
  macroLine: string;
  macrosId: string;
  currentTimestamp: string;
}

export class ContextMenuManager {
  private plugin: MacrosPlugin;

  constructor(plugin: MacrosPlugin) {
    this.plugin = plugin;
  }

  /**
   * Hide all active tooltips before showing context menu
   */
  private hideActiveTooltips(): void {
    const activeTooltips = activeDocument.querySelectorAll('.macro-tooltip');
    activeTooltips.forEach((tooltip) => {
      (tooltip as HTMLElement).addClass('macros-u-hidden');
    });

    activeDocument.body.classList.add('context-menu-open');
  }

  /**
   * Re-enable tooltips after context menu closes
   */
  private restoreTooltips(): void {
    activeDocument.body.classList.remove('context-menu-open');

    const hiddenTooltips = activeDocument.querySelectorAll('.macro-tooltip');
    hiddenTooltips.forEach((tooltip) => {
      (tooltip as HTMLElement).removeClass('macros-u-hidden');
    });
  }

  /**
   * Apply plugin-specific styling to the menu element
   */
  private applyMenuStyling(): void {
    window.setTimeout(() => {
      const menuElement = activeDocument.querySelector('.menu');
      if (menuElement) {
        menuElement.setAttribute('data-macros-plugin', 'true');
      }
    }, 0);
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
   * Parse timestamp from a macro line (ignoring any trailing // comment)
   */
  private parseTimestampFromLine(line: string): string {
    const codePart = this.removeCommentFromLine(line);
    const timestampMatch = codePart.match(/@(\d{1,2}:\d{2})(?=\s|$)/);
    return timestampMatch ? timestampMatch[1] : '';
  }

  /**
   * Get tolerance data for a food item
   */
  private getToleranceData(foodName: string): ToleranceData | null {
    return this.plugin.settings.foodTolerances?.[foodName.toLowerCase()] || null;
  }

  /**
   * Remove comment from a macro line
   */
  private removeCommentFromLine(line: string): string {
    const commentIndex = line.indexOf('//');
    if (commentIndex === -1) return line.trim();
    return line.substring(0, commentIndex).trim();
  }

  /**
   * Remove timestamp from a macro line (strip comment first if present)
   */
  private removeTimestampFromLine(line: string): string {
    return line.replace(/\s*@\d{1,2}:\d{2}(?=\s|$)/g, '').trim();
  }

  /**
   * Add or update comment in a macro line while preserving timestamp
   */
  private addCommentToLine(line: string, comment: string): string {
    const timestamp = this.parseTimestampFromLine(line);
    let baseContent = this.removeCommentFromLine(line);
    baseContent = this.removeTimestampFromLine(baseContent);

    let newLine = baseContent;

    if (timestamp) {
      newLine += ` @${timestamp}`;
    }

    const sanitizedComment = comment ? comment.replace(/[\r\n]+/g, ' ').trim() : '';
    if (sanitizedComment !== '') {
      newLine += ` // ${sanitizedComment}`;
    }

    return newLine;
  }

  /**
   * Add or update timestamp in a macro line while preserving comment
   */
  private addTimestampToLine(line: string, timestamp: string): string {
    const comment = this.parseCommentFromLine(line);
    let baseContent = this.removeCommentFromLine(line);
    baseContent = this.removeTimestampFromLine(baseContent);

    let newLine = baseContent;

    if (timestamp && timestamp.trim() !== '') {
      newLine += ` @${timestamp.trim()}`;
    }

    if (comment) {
      newLine += ` // ${comment}`;
    }

    return newLine;
  }

  /**
   * Display a context menu clamped to the active window's viewport and restore tooltips cleanly on hide.
   */
  private showAndTrackMenu(menu: Menu, event: MouseEvent, estimatedHeight: number): void {
    const view = event.view || activeWindow || window;
    const menuX = Math.max(0, Math.min(event.clientX, view.innerWidth - 200));
    const menuY = Math.max(0, Math.min(event.clientY, view.innerHeight - estimatedHeight));

    const adjustedEvent = new MouseEvent('contextmenu', {
      clientX: menuX,
      clientY: menuY,
      bubbles: true,
      cancelable: true,
    });

    menu.showAtMouseEvent(adjustedEvent);
    this.applyMenuStyling();

    let cleanedUp = false;
    let checkTimer: number | null = null;
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.removedNodes.forEach((node) => {
          if (
            node.instanceOf(HTMLElement) &&
            node.classList.contains('menu') &&
            node.getAttribute('data-macros-plugin') === 'true'
          ) {
            cleanup();
          }
        });
      }
    });

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      observer.disconnect();
      if (checkTimer !== null) {
        window.clearTimeout(checkTimer);
        checkTimer = null;
      }
      this.restoreTooltips();
    };

    const originalHide = menu.hide.bind(menu) as () => void;
    (menu as unknown as { hide: () => void }).hide = () => {
      cleanup();
      originalHide();
    };

    observer.observe(activeDocument.body, { childList: true, subtree: true });

    checkTimer = window.setTimeout(() => {
      checkTimer = null;
      if (!activeDocument.querySelector('.menu[data-macros-plugin="true"]')) {
        cleanup();
      }
    }, 150);
  }

  /**
   * Show context menu for meal headers - UPDATED: Removed tolerance options
   */
  showMealContextMenu(
    event: MouseEvent,
    target: CommentTarget,
    onCommentUpdate: () => Promise<void>
  ): void {
    event.preventDefault();
    event.stopPropagation();

    this.hideActiveTooltips();

    const menu = new Menu();
    const hasComment = target.currentComment.length > 0;
    const currentTimestamp = this.parseTimestampFromLine(target.macroLine);
    const hasTimestamp = currentTimestamp.length > 0;

    if (hasComment) {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('comments.contextMenu.editComment'))
          .setIcon('edit')
          .onClick(() => {
            this.showCommentModal(target, onCommentUpdate);
          })
      );

      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('comments.contextMenu.removeComment'))
          .setIcon('trash-2')
          .onClick(() => {
            void this.removeComment(target, onCommentUpdate);
          })
      );
    } else {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('comments.contextMenu.addComment'))
          .setIcon('message-square')
          .onClick(() => {
            this.showCommentModal(target, onCommentUpdate);
          })
      );
    }

    menu.addSeparator();

    if (hasTimestamp) {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('timestamps.contextMenu.editTimestamp'))
          .setIcon('clock')
          .onClick(() => {
            this.showTimestampModal(target, onCommentUpdate);
          })
      );

      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('timestamps.contextMenu.removeTimestamp'))
          .setIcon('trash-2')
          .onClick(() => {
            void this.removeTimestamp(target, onCommentUpdate);
          })
      );
    } else {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('timestamps.contextMenu.addTimestamp'))
          .setIcon('clock')
          .onClick(() => {
            this.showTimestampModal(target, onCommentUpdate);
          })
      );
    }

    this.showAndTrackMenu(menu, event, 150);
  }

  /**
   * Show context menu for food item rows with improved positioning and tolerance support
   */
  showFoodItemContextMenu(
    event: MouseEvent,
    target: CommentTarget,
    onCommentUpdate: () => Promise<void>
  ): void {
    event.preventDefault();
    event.stopPropagation();

    this.hideActiveTooltips();

    const menu = new Menu();
    const hasComment = target.currentComment.length > 0;
    const currentTimestamp = this.parseTimestampFromLine(target.macroLine);
    const hasTimestamp = currentTimestamp.length > 0;
    const currentTolerance = this.getToleranceData(target.name);
    const hasTolerance = currentTolerance !== null;

    if (hasComment) {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('comments.contextMenu.editComment'))
          .setIcon('edit')
          .onClick(() => {
            this.showCommentModal(target, onCommentUpdate);
          })
      );

      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('comments.contextMenu.removeComment'))
          .setIcon('trash-2')
          .onClick(() => {
            void this.removeComment(target, onCommentUpdate);
          })
      );
    } else {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('comments.contextMenu.addComment'))
          .setIcon('message-square')
          .onClick(() => {
            this.showCommentModal(target, onCommentUpdate);
          })
      );
    }

    menu.addSeparator();

    if (hasTimestamp) {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('timestamps.contextMenu.editTimestamp'))
          .setIcon('clock')
          .onClick(() => {
            this.showTimestampModal(target, onCommentUpdate);
          })
      );

      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('timestamps.contextMenu.removeTimestamp'))
          .setIcon('trash-2')
          .onClick(() => {
            void this.removeTimestamp(target, onCommentUpdate);
          })
      );
    } else {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('timestamps.contextMenu.addTimestamp'))
          .setIcon('clock')
          .onClick(() => {
            this.showTimestampModal(target, onCommentUpdate);
          })
      );
    }

    menu.addSeparator();

    if (hasTolerance) {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('tolerances.contextMenu.editTolerance'))
          .setIcon('alert-triangle')
          .onClick(() => {
            this.showToleranceModal(target, onCommentUpdate);
          })
      );

      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('tolerances.contextMenu.removeTolerance'))
          .setIcon('trash-2')
          .onClick(() => {
            void this.removeTolerance(target, onCommentUpdate);
          })
      );
    } else {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('tolerances.contextMenu.addTolerance'))
          .setIcon('alert-triangle')
          .onClick(() => {
            this.showToleranceModal(target, onCommentUpdate);
          })
      );
    }

    this.showAndTrackMenu(menu, event, 250);
  }

  /**
   * Enhanced context menu for food items with remove option and tolerance support
   */
  showEnhancedFoodItemContextMenu(
    event: MouseEvent,
    target: CommentTarget,
    onCommentUpdate: () => Promise<void>,
    onRemoveItem: () => Promise<void>,
    isMealItem = false,
    containerName = ''
  ): void {
    event.preventDefault();
    event.stopPropagation();

    this.hideActiveTooltips();

    const menu = new Menu();
    const hasComment = target.currentComment.length > 0;
    const currentTimestamp = this.parseTimestampFromLine(target.macroLine);
    const hasTimestamp = currentTimestamp.length > 0;
    const currentTolerance = this.getToleranceData(target.name);
    const hasTolerance = currentTolerance !== null;

    if (hasComment) {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('comments.contextMenu.editComment'))
          .setIcon('edit')
          .onClick(() => {
            this.showCommentModal(target, onCommentUpdate);
          })
      );

      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('comments.contextMenu.removeComment'))
          .setIcon('trash-2')
          .onClick(() => {
            void this.removeComment(target, onCommentUpdate);
          })
      );
    } else {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('comments.contextMenu.addComment'))
          .setIcon('message-square')
          .onClick(() => {
            this.showCommentModal(target, onCommentUpdate);
          })
      );
    }

    menu.addSeparator();

    if (hasTimestamp) {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('timestamps.contextMenu.editTimestamp'))
          .setIcon('clock')
          .onClick(() => {
            this.showTimestampModal(target, onCommentUpdate);
          })
      );

      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('timestamps.contextMenu.removeTimestamp'))
          .setIcon('trash-2')
          .onClick(() => {
            void this.removeTimestamp(target, onCommentUpdate);
          })
      );
    } else {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('timestamps.contextMenu.addTimestamp'))
          .setIcon('clock')
          .onClick(() => {
            this.showTimestampModal(target, onCommentUpdate);
          })
      );
    }

    menu.addSeparator();

    if (hasTolerance) {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('tolerances.contextMenu.editTolerance'))
          .setIcon('alert-triangle')
          .onClick(() => {
            this.showToleranceModal(target, onCommentUpdate);
          })
      );

      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('tolerances.contextMenu.removeTolerance'))
          .setIcon('trash-2')
          .onClick(() => {
            void this.removeTolerance(target, onCommentUpdate);
          })
      );
    } else {
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(t('tolerances.contextMenu.addTolerance'))
          .setIcon('alert-triangle')
          .onClick(() => {
            this.showToleranceModal(target, onCommentUpdate);
          })
      );
    }

    menu.addSeparator();

    const cleanItemName = this.removeTimestampFromLine(this.removeCommentFromLine(target.name));
    const cleanContainerName = this.removeTimestampFromLine(
      this.removeCommentFromLine(containerName)
    );

    const removeText = isMealItem
      ? t('table.actions.removeFromMeal', { itemName: cleanItemName, mealName: cleanContainerName })
      : t('table.actions.removeItem');

    menu.addItem((item: MenuItem) =>
      item
        .setTitle(removeText)
        .setIcon('trash')
        .onClick(async () => {
          try {
            await onRemoveItem();
          } catch (error) {
            console.error('Error removing item from context menu:', error);
          }
        })
    );

    this.showAndTrackMenu(menu, event, 300);
  }

  private showCommentModal(target: CommentTarget, onCommentUpdate: () => Promise<void>): void {
    const modal = new CommentModal(
      this.plugin.app,
      this.plugin,
      target.currentComment,
      target.type,
      target.name,
      async (newComment: string) => {
        await this.updateComment(target, newComment);
        await onCommentUpdate();
      }
    );

    modal.open();
  }

  private showTimestampModal(target: CommentTarget, onCommentUpdate: () => Promise<void>): void {
    const currentTimestamp = this.parseTimestampFromLine(target.macroLine);

    const modal = new TimestampModal(
      this.plugin.app,
      this.plugin,
      currentTimestamp,
      target.type,
      target.name,
      async (newTimestamp: string) => {
        await this.updateTimestamp(target, newTimestamp);
        await onCommentUpdate();
      }
    );

    modal.open();
  }

  private showToleranceModal(target: CommentTarget, onCommentUpdate: () => Promise<void>): void {
    const currentTolerance = this.getToleranceData(target.name);

    const modal = new ToleranceModal(
      this.plugin.app,
      this.plugin,
      currentTolerance,
      target.type,
      target.name,
      async (newTolerance: ToleranceData | null) => {
        await this.updateTolerance(target, newTolerance);
        await onCommentUpdate();
      }
    );

    modal.open();
  }

  private async removeComment(
    target: CommentTarget,
    onCommentUpdate: () => Promise<void>
  ): Promise<void> {
    try {
      await this.updateComment(target, '');
      await onCommentUpdate();
    } catch (error) {
      this.plugin.logger.error('Error removing comment:', error);
      new Notice(error instanceof Error ? error.message : t('errors.unknownError'));
    }
  }

  private async removeTimestamp(
    target: CommentTarget,
    onCommentUpdate: () => Promise<void>
  ): Promise<void> {
    try {
      await this.updateTimestamp(target, '');
      await onCommentUpdate();
    } catch (error) {
      this.plugin.logger.error('Error removing timestamp:', error);
      new Notice(error instanceof Error ? error.message : t('errors.unknownError'));
    }
  }

  private async removeTolerance(
    target: CommentTarget,
    onCommentUpdate: () => Promise<void>
  ): Promise<void> {
    try {
      await this.updateTolerance(target, null);
      await onCommentUpdate();
    } catch (error) {
      this.plugin.logger.error('Error removing tolerance:', error);
      new Notice(error instanceof Error ? error.message : t('errors.unknownError'));
    }
  }

  /**
   * Find the exact line index in a macros block for a meal/group or food-item target.
   */
  private findTargetLineIndex(lines: string[], target: CommentTarget): number {
    const targetRaw = (target.macroLine || '').trim();
    const targetRawLower = targetRaw.toLowerCase();

    if (target.type === 'meal') {
      // Exact macroLine match first (disambiguates meal: vs group: and duplicate names)
      if (targetRaw) {
        const exactIdx = lines.findIndex((line) => line.trim().toLowerCase() === targetRawLower);
        if (exactIdx !== -1) return exactIdx;
      }

      const expectedPrefix = targetRawLower.startsWith('group:')
        ? 'group:'
        : targetRawLower.startsWith('meal:')
          ? 'meal:'
          : null;
      const cleanTargetName = this.removeTimestampFromLine(
        this.removeCommentFromLine(target.name)
      ).toLowerCase();

      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        const lower = trimmed.toLowerCase();
        if (!lower.startsWith('meal:') && !lower.startsWith('group:')) continue;
        const prefix = lower.startsWith('meal:') ? 'meal:' : 'group:';
        if (expectedPrefix && prefix !== expectedPrefix) continue;

        const baseName = this.removeTimestampFromLine(
          this.removeCommentFromLine(trimmed.substring(prefix.length).trim())
        ).toLowerCase();
        if (baseName === cleanTargetName) {
          return i;
        }
      }
      return -1;
    }

    // Food item: distinguish exact bullet vs standalone match first
    if (targetRaw) {
      const targetIsBullet = targetRaw.startsWith('-') || targetRaw.startsWith('*');
      const targetBody = targetIsBullet ? targetRaw.substring(1).trim() : targetRaw;

      const exactIdx = lines.findIndex((line) => {
        const trimmed = line.trim();
        const lineIsBullet = trimmed.startsWith('-') || trimmed.startsWith('*');
        if (targetIsBullet && !lineIsBullet) return false;
        const lineBody = lineIsBullet ? trimmed.substring(1).trim() : trimmed;
        return trimmed === targetRaw || lineBody === targetBody;
      });
      if (exactIdx !== -1) return exactIdx;
    }

    const cleanTargetName = this.removeTimestampFromLine(
      this.removeCommentFromLine(target.name)
    ).toLowerCase();

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      const lower = trimmed.toLowerCase();
      if (trimmed.startsWith('-') || trimmed.startsWith('*')) {
        const itemText = trimmed.substring(1).trim();
        const baseFoodName = this.extractFoodName(
          this.removeTimestampFromLine(this.removeCommentFromLine(itemText))
        ).toLowerCase();
        if (baseFoodName === cleanTargetName) {
          return i;
        }
      } else if (
        !lower.startsWith('meal:') &&
        !lower.startsWith('group:') &&
        !lower.startsWith('id:')
      ) {
        const baseFoodName = this.extractFoodName(
          this.removeTimestampFromLine(this.removeCommentFromLine(trimmed))
        ).toLowerCase();
        if (baseFoodName === cleanTargetName) {
          return i;
        }
      }
    }
    return -1;
  }

  private rewriteLinePreservingBullet(
    originalLine: string,
    transform: (body: string) => string
  ): string {
    const trimmed = originalLine.trim();
    if (trimmed.startsWith('-') || trimmed.startsWith('*')) {
      const bullet = trimmed[0];
      return `${bullet} ${transform(trimmed.substring(1).trim())}`;
    }
    return transform(trimmed);
  }

  private async updateComment(target: CommentTarget, newComment: string): Promise<void> {
    try {
      const context = await this.plugin.dataManager.getDocumentContext(target.macrosId);

      if (!context || context.allLines.length === 0) {
        throw new Error('Could not load macros data');
      }

      const updatedLines = [...context.allLines];
      const idx = this.findTargetLineIndex(updatedLines, target);

      if (idx === -1) {
        throw new Error(`Could not find ${target.type} "${target.name}" in macros block`);
      }

      updatedLines[idx] =
        target.type === 'meal'
          ? this.addCommentToLine(updatedLines[idx].trim(), newComment)
          : this.rewriteLinePreservingBullet(updatedLines[idx], (body) =>
              this.addCommentToLine(body, newComment)
            );

      const success = await this.plugin.dataManager.updateMacrosBlock(
        target.macrosId,
        updatedLines
      );

      if (!success) {
        throw new Error('Failed to update macros block');
      }
    } catch (error) {
      this.plugin.logger.error('Error updating comment:', error);
      throw error;
    }
  }

  private async updateTimestamp(target: CommentTarget, newTimestamp: string): Promise<void> {
    try {
      const context = await this.plugin.dataManager.getDocumentContext(target.macrosId);

      if (!context || context.allLines.length === 0) {
        throw new Error('Could not load macros data');
      }

      const updatedLines = [...context.allLines];
      const idx = this.findTargetLineIndex(updatedLines, target);

      if (idx === -1) {
        throw new Error(`Could not find ${target.type} "${target.name}" in macros block`);
      }

      updatedLines[idx] =
        target.type === 'meal'
          ? this.addTimestampToLine(updatedLines[idx].trim(), newTimestamp)
          : this.rewriteLinePreservingBullet(updatedLines[idx], (body) =>
              this.addTimestampToLine(body, newTimestamp)
            );

      const success = await this.plugin.dataManager.updateMacrosBlock(
        target.macrosId,
        updatedLines
      );

      if (!success) {
        throw new Error('Failed to update macros block');
      }
    } catch (error) {
      this.plugin.logger.error('Error updating timestamp:', error);
      throw error;
    }
  }

  private async updateTolerance(
    target: CommentTarget,
    newTolerance: ToleranceData | null
  ): Promise<void> {
    try {
      if (!this.plugin.settings.foodTolerances) {
        this.plugin.settings.foodTolerances = {};
      }

      const foodKey = target.name.toLowerCase();

      if (newTolerance === null) {
        delete this.plugin.settings.foodTolerances[foodKey];
      } else {
        this.plugin.settings.foodTolerances[foodKey] = newTolerance;
      }

      await this.plugin.saveSettings();
    } catch (error) {
      this.plugin.logger.error('Error updating tolerance:', error);
      throw error;
    }
  }

  private extractFoodName(line: string): string {
    if (line.includes(':')) {
      return line.split(':')[0].trim();
    }
    return line.trim();
  }

  createCommentTarget(
    element: HTMLElement,
    macrosId: string,
    type: 'meal' | 'food-item'
  ): CommentTarget | null {
    try {
      if (type === 'meal') {
        const headerLabel = element.querySelector('.header-label');
        if (!headerLabel) return null;

        const mealName = headerLabel.textContent?.trim() || '';
        const macroLine = element.dataset.macroLine || '';
        const currentComment = this.parseCommentFromLine(macroLine);

        return {
          type: 'meal',
          name: mealName,
          macroLine,
          macrosId,
          currentComment,
        };
      } else {
        const foodName = element.dataset.foodName || '';
        const macroLine = element.dataset.macroLine || '';
        const currentComment = this.parseCommentFromLine(macroLine);

        return {
          type: 'food-item',
          name: foodName,
          macroLine,
          macrosId,
          currentComment,
        };
      }
    } catch (error) {
      this.plugin.logger.error('Error creating comment target:', error);
      return null;
    }
  }
}
