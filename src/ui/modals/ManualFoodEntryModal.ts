import { App, Modal, Notice, Component, TFile, normalizePath } from 'obsidian';
import MacrosPlugin from '../../main';
import { convertEnergyUnit } from '../../utils/energyUtils';
import { openCreatedFoodNote } from '../../utils/file';
import { sanitizeFoodFileName } from '../../utils/parsing/index';
import { isPathInFolder } from '../../utils/rename';
import { t } from '../../lang/I18nManager';
import {
  MICRONUTRIENTS,
  MICRONUTRIENT_MAP,
  MicronutrientCategory,
  cleanGramAmount,
  convertNutrientAmount,
  formatGramAmount,
  getPinnedMicronutrientKeys,
} from '../../utils/nutrition/micronutrients';
import {
  FoodTemplateContext,
  buildFoodTemplateContext,
  createFoodNoteWithTemplater,
  renderFoodNoteWithTemplater,
  shouldUseTemplater,
} from '../../core/templater';
import {
  FoodMergeMode,
  mergeFoodNoteFile,
  previewFoodMergeCounts,
} from '../../utils/nutrition/foodNoteMerge';
import { promptFoodConflictAction } from './FoodConflictModal';

/**
 * Modal for manually entering food nutritional data with "Add More" functionality
 */
export class ManualFoodEntryModal extends Modal {
  private plugin: MacrosPlugin;
  private onFoodSelected: (item: { food_name: string; food_description: string }) => void;
  private component: Component;
  private listComponent: Component | null = null;
  private isSubmitting = false;

  // Form elements
  private foodNameInput: HTMLInputElement;
  private servingSizeInput: HTMLInputElement;
  private defaultServingSizeInput: HTMLInputElement;
  private caloriesInput: HTMLInputElement;
  private kjInput: HTMLInputElement;
  private proteinInput: HTMLInputElement;
  private fatInput: HTMLInputElement;
  private carbsInput: HTMLInputElement;

  // Status elements
  private statusContainer: HTMLElement;
  private addedItemsList: HTMLElement;
  private cancelBtn: HTMLButtonElement | null = null;
  private saveBtn: HTMLButtonElement | null = null;

  // Micronutrient (optional) elements
  private microFieldsContainer: HTMLElement;
  private microSelect: HTMLSelectElement;
  private micronutrientInputs: Map<string, HTMLInputElement> = new Map();

  // Data tracking
  private addedItems: string[] = [];

  constructor(
    app: App,
    plugin: MacrosPlugin,
    onFoodSelected: (item: { food_name: string; food_description: string }) => void
  ) {
    super(app);
    this.plugin = plugin;
    this.onFoodSelected = onFoodSelected;
    this.component = new Component();
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('manual-food-entry-modal');

    // Create header with translated text
    contentEl.createEl('h2', {
      text: t('food.manual.title'),
      cls: 'modal-title macros-modal-title',
    });

    contentEl.createEl('p', {
      text: t('food.manual.description'),
      cls: 'modal-description macros-modal-description',
    });

    // Create status section
    this.createStatusSection();

    // Create form container
    const formContainer = contentEl.createDiv({ cls: 'manual-entry-form' });

    // Food Name Field
    const nameGroup = formContainer.createDiv({ cls: 'form-group macros-form-group' });
    nameGroup.createEl('label', {
      text: t('food.manual.foodName'),
      cls: 'form-label macros-form-label required',
    });
    this.foodNameInput = nameGroup.createEl('input', {
      type: 'text',
      cls: 'form-input macros-form-input',
      attr: {
        placeholder: 'E.g., chicken breast',
        required: 'true',
      },
    });

    // Serving Size Field with 100g default
    const servingGroup = formContainer.createDiv({ cls: 'form-group macros-form-group' });
    servingGroup.createEl('label', {
      text: t('food.manual.servingSize'),
      cls: 'form-label macros-form-label required',
    });
    this.servingSizeInput = servingGroup.createEl('input', {
      type: 'number',
      cls: 'form-input macros-form-input',
      value: '100', // Pre-populate with 100g as default
      attr: {
        placeholder: '100',
        min: '0',
        step: '0.1',
        required: 'true',
      },
    });

    // Default Serving Size Field (NEW)
    const defaultServingGroup = formContainer.createDiv({ cls: 'form-group macros-form-group' });
    defaultServingGroup.createEl('label', {
      text: 'Default serving size (grams)',
      cls: 'form-label macros-form-label',
    });

    // Add description for default serving size
    const defaultServingDesc = defaultServingGroup.createDiv({ cls: 'form-description' });
    defaultServingDesc.createEl('p', {
      text: 'Optional: Set a custom default serving size for when you add this food to your macros. If not set, it will use the serving size above.',
      cls: 'form-description-text',
    });

    this.defaultServingSizeInput = defaultServingGroup.createEl('input', {
      type: 'number',
      cls: 'form-input macros-form-input',
      attr: {
        placeholder: 'Leave empty to use serving size above',
        min: '0',
        step: '0.1',
      },
    });

    // Nutrition Fields Container
    const nutritionContainer = formContainer.createDiv({ cls: 'nutrition-fields' });

    // Energy Fields Container (kcal and kJ side by side)
    const energyContainer = nutritionContainer.createDiv({ cls: 'energy-fields-container' });

    // Calories Field with bold label
    const caloriesGroup = energyContainer.createDiv({
      cls: 'form-group macros-form-group energy-field',
    });
    caloriesGroup.createEl('label', {
      text: t('food.manual.calories'),
      cls: 'form-label macros-form-label required energy-label-bold',
    });
    this.caloriesInput = caloriesGroup.createEl('input', {
      type: 'number',
      cls: 'form-input macros-form-input',
      attr: {
        placeholder: '0',
        min: '0',
        step: '0.1',
        required: 'true',
      },
    });

    // kJ Field with bold label
    const kjGroup = energyContainer.createDiv({ cls: 'form-group macros-form-group energy-field' });
    kjGroup.createEl('label', {
      text: t('food.manual.energy') + ' (kJ)',
      cls: 'form-label macros-form-label energy-label-bold',
    });
    this.kjInput = kjGroup.createEl('input', {
      type: 'number',
      cls: 'form-input macros-form-input',
      attr: {
        placeholder: '0',
        min: '0',
        step: '0.1',
      },
    });

    // Set up bidirectional energy conversion
    this.setupEnergyConversion();

    // Protein Field
    const proteinGroup = nutritionContainer.createDiv({ cls: 'form-group macros-form-group' });
    proteinGroup.createEl('label', {
      text: t('food.manual.protein'),
      cls: 'form-label macros-form-label required',
    });
    this.proteinInput = proteinGroup.createEl('input', {
      type: 'number',
      cls: 'form-input macros-form-input',
      attr: {
        placeholder: '0',
        min: '0',
        step: '0.1',
        required: 'true',
      },
    });

    // Fat Field
    const fatGroup = nutritionContainer.createDiv({ cls: 'form-group macros-form-group' });
    fatGroup.createEl('label', {
      text: t('food.manual.fat'),
      cls: 'form-label macros-form-label required',
    });
    this.fatInput = fatGroup.createEl('input', {
      type: 'number',
      cls: 'form-input macros-form-input',
      attr: {
        placeholder: '0',
        min: '0',
        step: '0.1',
        required: 'true',
      },
    });

    // Carbs Field
    const carbsGroup = nutritionContainer.createDiv({ cls: 'form-group macros-form-group' });
    carbsGroup.createEl('label', {
      text: t('food.manual.carbs'),
      cls: 'form-label macros-form-label required',
    });
    this.carbsInput = carbsGroup.createEl('input', {
      type: 'number',
      cls: 'form-input macros-form-input',
      attr: {
        placeholder: '0',
        min: '0',
        step: '0.1',
        required: 'true',
      },
    });

    // Optional micronutrient section (collapsible)
    this.createMicronutrientSection(formContainer);

    // Add validation info
    const validationInfo = formContainer.createDiv({ cls: 'validation-info' });
    validationInfo.createEl('p', {
      text: t('food.manual.required'),
      cls: 'required-note',
    });

    // Add energy conversion info
    const energyInfo = formContainer.createDiv({ cls: 'energy-info' });
    energyInfo.createEl('p', {
      text: t('settings.display.energyConversionNote'),
      cls: 'energy-note',
    });

    // Add keyboard shortcuts info in same style as energy info
    const shortcutsInfo = formContainer.createDiv({ cls: 'energy-info' });
    shortcutsInfo.createEl('p', {
      text: t('food.manual.keyboardShortcuts'),
      cls: 'energy-note',
    });

    // Button container
    this.createActionButtons(formContainer);

    // Focus on food name input
    this.foodNameInput.focus();
  }

  private createStatusSection(): void {
    this.statusContainer = this.contentEl.createDiv({ cls: 'status-section' });

    // Always build header + list so "Add & Continue" can unhide and populate them
    const addedHeader = this.statusContainer.createDiv({ cls: 'added-items-header' });
    addedHeader.createEl('h3', {
      text: `${t('food.manual.addedItems')} (${this.addedItems.length})`,
      cls: 'added-items-title',
    });

    this.addedItemsList = this.statusContainer.createDiv({ cls: 'added-items-list' });

    if (this.addedItems.length > 0) {
      this.statusContainer.removeClass('macros-u-hidden');
      this.updateAddedItemsDisplay();
    } else {
      this.statusContainer.addClass('macros-u-hidden');
    }
  }

  private updateAddedItemsDisplay(): void {
    if (!this.addedItemsList) return;

    if (this.listComponent) {
      this.listComponent.unload();
    }
    this.listComponent = new Component();
    this.listComponent.load();

    this.addedItemsList.empty();

    this.addedItems.forEach((itemName, index) => {
      const itemDiv = this.addedItemsList.createDiv({ cls: 'added-item' });

      itemDiv.createSpan({ cls: 'item-icon', text: '✓' });
      itemDiv.createSpan({ cls: 'item-text', text: itemName });

      const removeBtn = itemDiv.createEl('button', {
        text: '×',
        cls: 'remove-item-btn',
        attr: { title: t('general.remove') },
      });

      this.listComponent.registerDomEvent(removeBtn, 'click', () => {
        this.addedItems.splice(index, 1);
        this.updateStatusSection();
        this.updateButtonText();
        new Notice(t('food.manual.itemRemoved'));
      });
    });
  }

  private updateStatusSection(): void {
    // Update the header count
    const header = this.statusContainer.querySelector('.added-items-title');
    if (header) {
      header.textContent = `${t('food.manual.addedItems')} (${this.addedItems.length})`;
    }

    // Show/hide status section based on items
    if (this.addedItems.length > 0) {
      this.statusContainer.removeClass('macros-u-hidden');
      this.updateAddedItemsDisplay();
    } else {
      this.statusContainer.addClass('macros-u-hidden');
    }
  }

  /**
   * Build the optional, collapsible micronutrient entry section.
   * Users pick a micronutrient from the dropdown and add an input field for it.
   */
  private createMicronutrientSection(formContainer: HTMLElement): void {
    const section = formContainer.createDiv({ cls: 'micronutrient-entry-section' });

    // Collapsible header
    const header = section.createDiv({ cls: 'micronutrient-entry-header' });
    const toggleIcon = header.createSpan({ cls: 'micronutrient-entry-toggle', text: '▶' });
    header.createSpan({
      cls: 'micronutrient-entry-title',
      text: t('food.manual.micronutrients.title'),
    });

    const body = section.createDiv({ cls: 'micronutrient-entry-body' });
    body.addClass('macros-u-hidden');

    let expanded = false;
    const toggle = () => {
      expanded = !expanded;
      body.toggleClass('macros-u-hidden', !expanded);
      toggleIcon.textContent = expanded ? '▼' : '▶';
    };
    this.component.registerDomEvent(header, 'click', toggle);

    body.createEl('p', {
      text: t('food.manual.micronutrients.description'),
      cls: 'form-description-text',
    });

    // Picker row: dropdown + add button
    const pickerRow = body.createDiv({ cls: 'micronutrient-picker-row' });

    this.microSelect = pickerRow.createEl('select', {
      cls: 'form-input macros-form-input micronutrient-select',
    });

    const addBtn = pickerRow.createEl('button', {
      text: t('food.manual.micronutrients.addField'),
      cls: 'mod-button micronutrient-add-btn',
    });

    this.refreshMicronutrientDropdown();

    this.component.registerDomEvent(addBtn, 'click', () => {
      const key = this.microSelect.value;
      if (key) {
        this.addMicronutrientField(key);
      }
    });

    // Container for added micronutrient fields
    this.microFieldsContainer = body.createDiv({ cls: 'micronutrient-fields-container' });

    // Pinned micronutrients start pre-added, with the section expanded so the
    // user only has to type the numbers.
    if (this.addPinnedMicronutrientFields() > 0) {
      toggle();
    }
  }

  /**
   * Add input rows for the user's pinned micronutrients (without stealing
   * focus). Does nothing while micronutrient tracking is disabled.
   * @returns the number of pinned fields present after the call.
   */
  private addPinnedMicronutrientFields(): number {
    if (!this.plugin.settings.micronutrientTrackingEnabled) return 0;
    const pinned = getPinnedMicronutrientKeys(this.plugin.settings.pinnedMicronutrients);
    for (const key of pinned) {
      this.addMicronutrientField(key, false);
    }
    return pinned.length;
  }

  /**
   * Rebuild the dropdown options to exclude already-added micronutrients,
   * grouped by category.
   */
  private refreshMicronutrientDropdown(): void {
    if (!this.microSelect) return;
    this.microSelect.empty();

    const available = MICRONUTRIENTS.filter((def) => !this.micronutrientInputs.has(def.key));

    if (available.length === 0) {
      const opt = this.microSelect.createEl('option', {
        text: t('food.manual.micronutrients.allAdded'),
        value: '',
      });
      opt.disabled = true;
      this.microSelect.disabled = true;
      return;
    }

    this.microSelect.disabled = false;

    const categories: { id: MicronutrientCategory; labelKey: string }[] = [
      { id: 'vitamin', labelKey: 'settings.micronutrients.categoryVitamins' },
      { id: 'mineral', labelKey: 'settings.micronutrients.categoryMinerals' },
      { id: 'other', labelKey: 'settings.micronutrients.categoryOther' },
    ];

    for (const category of categories) {
      const defs = available.filter((d) => d.category === category.id);
      if (defs.length === 0) continue;

      const optgroup = this.microSelect.createEl('optgroup');
      optgroup.label = t(category.labelKey);

      for (const def of defs) {
        const opt = optgroup.createEl('option', {
          text: `${def.label} (${def.unit})`,
          value: def.key,
        });
        // Some Obsidian/Electron versions need explicit value assignment
        opt.value = def.key;
      }
    }
  }

  /**
   * Add an input row for the given micronutrient key.
   */
  private addMicronutrientField(key: string, focus = true): void {
    if (this.micronutrientInputs.has(key)) return;
    const def = MICRONUTRIENTS.find((d) => d.key === key);
    if (!def) return;

    const row = this.microFieldsContainer.createDiv({
      cls: 'form-group macros-form-group micronutrient-field-row',
    });
    row.dataset.microKey = key;

    row.createEl('label', {
      text: `${def.label} (${def.unit})`,
      cls: 'form-label macros-form-label',
    });

    const inputWrapper = row.createDiv({ cls: 'micronutrient-input-wrapper' });

    const input = inputWrapper.createEl('input', {
      type: 'number',
      cls: 'form-input macros-form-input',
      attr: {
        placeholder: '0',
        min: '0',
        step: '0.01',
      },
    });

    const removeBtn = inputWrapper.createEl('button', {
      text: '×',
      cls: 'remove-item-btn micronutrient-remove-btn',
      attr: { title: t('general.remove') },
    });

    removeBtn.addEventListener('click', () => {
      this.removeMicronutrientField(key);
    });

    // Support Enter-to-save like the other inputs
    input.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          void this.handleAddMore();
        } else {
          void this.handleSave();
        }
      }
    });

    this.micronutrientInputs.set(key, input);
    this.refreshMicronutrientDropdown();
    if (focus) {
      input.focus();
    }
  }

  /**
   * Remove the input row for a micronutrient key.
   */
  private removeMicronutrientField(key: string): void {
    const input = this.micronutrientInputs.get(key);
    if (input) {
      const row = input.closest('.micronutrient-field-row');
      if (row) row.remove();
    }
    this.micronutrientInputs.delete(key);
    this.refreshMicronutrientDropdown();
  }

  /**
   * Collect the entered micronutrient values (skipping blanks / invalid).
   */
  private collectMicronutrients(): { key: string; value: number }[] {
    const result: { key: string; value: number }[] = [];
    // Preserve catalogue order for stable output
    for (const def of MICRONUTRIENTS) {
      const input = this.micronutrientInputs.get(def.key);
      if (!input) continue;
      const raw = input.value.trim();
      if (raw === '') continue;
      const value = parseFloat(raw);
      if (!isNaN(value) && value >= 0) {
        result.push({ key: def.key, value });
      }
    }
    return result;
  }

  private setupEnergyConversion(): void {
    // Convert from kcal to kJ
    this.component.registerDomEvent(this.caloriesInput, 'input', () => {
      const kcalValue = parseFloat(this.caloriesInput.value);
      if (!isNaN(kcalValue) && kcalValue >= 0) {
        const kjValue = convertEnergyUnit(kcalValue, 'kcal', 'kJ');
        this.kjInput.value = kjValue.toFixed(1);
      } else if (this.caloriesInput.value === '') {
        this.kjInput.value = '';
      }
    });

    // Convert from kJ to kcal
    this.component.registerDomEvent(this.kjInput, 'input', () => {
      const kjValue = parseFloat(this.kjInput.value);
      if (!isNaN(kjValue) && kjValue >= 0) {
        const kcalValue = convertEnergyUnit(kjValue, 'kJ', 'kcal');
        this.caloriesInput.value = kcalValue.toFixed(1);
      } else if (this.kjInput.value === '') {
        this.caloriesInput.value = '';
      }
    });
  }

  private createActionButtons(container: HTMLElement): void {
    const buttonContainer = container.createDiv({
      cls: 'button-container macros-button-container',
    });

    const cancelBtn = buttonContainer.createEl('button', {
      text: this.addedItems.length > 0 ? t('food.manual.finishAdding') : t('general.cancel'),
      cls: 'mod-button',
    });
    this.cancelBtn = cancelBtn;

    // Only show "Add More" button if we already have items or user has started entering data
    const addMoreBtn = buttonContainer.createEl('button', {
      text: t('food.manual.addAndContinue'),
      cls: 'mod-button',
    });

    const saveBtn = buttonContainer.createEl('button', {
      text: this.addedItems.length > 0 ? t('food.manual.addThisItem') : t('food.manual.save'),
      cls: 'mod-button mod-cta',
    });
    this.saveBtn = saveBtn;

    // Event handlers
    this.component.registerDomEvent(cancelBtn, 'click', () => {
      if (this.addedItems.length > 0) {
        new Notice(t('food.manual.allItemsSaved', { count: this.addedItems.length.toString() }));
      }
      this.close();
    });

    this.component.registerDomEvent(addMoreBtn, 'click', () => {
      void this.handleAddMore();
    });

    this.component.registerDomEvent(saveBtn, 'click', () => {
      void this.handleSave();
    });

    // Handle Enter key submission
    const handleEnterKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          void this.handleAddMore();
        } else {
          void this.handleSave();
        }
      }
    };

    // Add Enter key handler to all inputs
    [
      this.foodNameInput,
      this.servingSizeInput,
      this.defaultServingSizeInput,
      this.caloriesInput,
      this.kjInput,
      this.proteinInput,
      this.fatInput,
      this.carbsInput,
    ].forEach((input) => {
      this.component.registerDomEvent(input, 'keydown', handleEnterKey);
    });
  }

  private async validateForm(): Promise<{
    isValid: boolean;
    errors: string[];
    existingFile: TFile | null;
  }> {
    const errors: string[] = [];

    if (!this.foodNameInput.value.trim()) {
      errors.push(`${t('food.manual.foodName')}: ${t('validation.required')}`);
    }

    const servingSize = parseFloat(this.servingSizeInput.value);
    if (!Number.isFinite(servingSize) || servingSize <= 0) {
      errors.push(`${t('food.manual.servingSize')}: ${t('validation.invalidServing')}`);
    }

    // Validate default serving size if provided
    const defaultServingStr = this.defaultServingSizeInput.value.trim();
    if (defaultServingStr) {
      const defaultServing = parseFloat(defaultServingStr);
      if (!Number.isFinite(defaultServing) || defaultServing <= 0) {
        errors.push('Default serving size: must be greater than 0 or left empty.');
      }
    }

    const calories = parseFloat(this.caloriesInput.value);
    if (!Number.isFinite(calories) || calories < 0) {
      errors.push(`${t('food.manual.calories')}: ${t('validation.invalidNumber')}`);
    }

    const kjStr = this.kjInput.value.trim();
    if (kjStr !== '') {
      const kjVal = parseFloat(kjStr);
      if (!Number.isFinite(kjVal) || kjVal < 0) {
        errors.push(`${t('food.manual.energy')} (kJ): ${t('validation.invalidNumber')}`);
      }
    }

    const protein = parseFloat(this.proteinInput.value);
    if (!Number.isFinite(protein) || protein < 0) {
      errors.push(`${t('food.manual.protein')}: ${t('validation.invalidNumber')}`);
    }

    const fat = parseFloat(this.fatInput.value);
    if (!Number.isFinite(fat) || fat < 0) {
      errors.push(`${t('food.manual.fat')}: ${t('validation.invalidNumber')}`);
    }

    const carbs = parseFloat(this.carbsInput.value);
    if (!Number.isFinite(carbs) || carbs < 0) {
      errors.push(`${t('food.manual.carbs')}: ${t('validation.invalidNumber')}`);
    }

    // Validate any non-empty micronutrient inputs
    for (const [key, input] of this.micronutrientInputs.entries()) {
      const raw = input.value.trim();
      if (raw === '') continue;
      const val = parseFloat(raw);
      if (!Number.isFinite(val) || val < 0) {
        const def = MICRONUTRIENT_MAP[key];
        errors.push(`${def ? def.label : key}: ${t('validation.invalidNumber')}`);
      }
    }

    // Check if a food note with this name already exists (case-insensitive inside storageFolder)
    let existingFile: TFile | null = null;
    const foodName = this.foodNameInput.value.trim();
    if (foodName) {
      const safeFileName = this.sanitizeFileName(foodName);
      const folderPath = normalizePath(this.plugin.settings.storageFolder);
      const filePath = normalizePath(`${folderPath}/${safeFileName}.md`);
      try {
        const found = this.plugin.app.vault.getAbstractFileByPath(filePath);
        if (found instanceof TFile) {
          existingFile = found;
        } else {
          const targetLower = safeFileName.toLowerCase();
          const ciFound = this.plugin.app.vault
            .getMarkdownFiles()
            .find(
              (f) =>
                isPathInFolder(f.path, folderPath) &&
                f.parent?.path === (folderPath === '/' ? '' : folderPath) &&
                f.basename.toLowerCase() === targetLower
            );
          if (ciFound) {
            existingFile = ciFound;
          }
        }
      } catch {
        // File doesn't exist
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
      existingFile,
    };
  }

  private async handleSave(): Promise<void> {
    if (this.isSubmitting) return;
    this.isSubmitting = true;
    try {
      const validation = await this.validateForm();
      if (!validation.isValid) {
        this.showValidationErrors(validation.errors);
        return;
      }

      const result = await this.saveOrMergeCurrentItem(validation.existingFile);
      if (!result) return; // User cancelled conflict prompt

      if (!result.merged) {
        if (this.addedItems.length === 1) {
          new Notice(t('notifications.foodSaved', { fileName: this.addedItems[0] }));
        } else {
          new Notice(t('food.manual.allItemsSaved', { count: this.addedItems.length.toString() }));
        }
      }
      this.close();

      await openCreatedFoodNote(
        this.plugin.app,
        result.file,
        this.plugin.settings.openCreatedFoodNote,
        true
      );
    } catch (error) {
      this.plugin.logger.error('Error saving food item:', error);
      new Notice(
        t('notifications.foodSaveError', {
          error: (error as Error).message || t('errors.unknownError'),
        })
      );
    } finally {
      this.isSubmitting = false;
    }
  }

  private async handleAddMore(): Promise<void> {
    if (this.isSubmitting) return;
    this.isSubmitting = true;
    try {
      const validation = await this.validateForm();
      if (!validation.isValid) {
        this.showValidationErrors(validation.errors);
        return;
      }

      const result = await this.saveOrMergeCurrentItem(validation.existingFile);
      if (!result) return; // User cancelled conflict prompt

      await openCreatedFoodNote(
        this.plugin.app,
        result.file,
        this.plugin.settings.openCreatedFoodNote,
        false
      );
      this.clearForm();
      this.updateButtonText();
      this.updateStatusSection();

      this.foodNameInput.focus();
      if (!result.merged) {
        new Notice(t('food.manual.itemSavedReadyForNext'));
      }
    } catch (error) {
      this.plugin.logger.error('Error saving food item:', error);
      new Notice(
        t('notifications.foodSaveError', {
          error: (error as Error).message || t('errors.unknownError'),
        })
      );
    } finally {
      this.isSubmitting = false;
    }
  }

  private sanitizeFileName(name: string): string {
    return sanitizeFoodFileName(name);
  }

  private buildCurrentItemPayload(): {
    foodName: string;
    safeFileName: string;
    folderPath: string;
    filePath: string;
    frontmatter: string;
    foodContext: FoodTemplateContext;
  } {
    const foodName = this.foodNameInput.value.trim();
    const safeFileName = this.sanitizeFileName(foodName);
    const enteredServingSize = parseFloat(this.servingSizeInput.value);
    const defaultServingStr = this.defaultServingSizeInput.value.trim();
    const rawCalories = parseFloat(this.caloriesInput.value);
    const parsedKj = parseFloat(this.kjInput.value);
    const rawKj = Number.isFinite(parsedKj)
      ? parsedKj
      : parseFloat(convertEnergyUnit(rawCalories, 'kcal', 'kJ').toFixed(1));
    const rawProtein = parseFloat(this.proteinInput.value);
    const rawFat = parseFloat(this.fatInput.value);
    const rawCarbs = parseFloat(this.carbsInput.value);

    // Always normalize stored nutrients to per 100g
    const scaleTo100g = enteredServingSize !== 100 ? 100 / enteredServingSize : 1;
    const roundVal = (v: number, decimals: number): number => {
      if (scaleTo100g === 1) return v;
      const factor = Math.pow(10, decimals);
      return Math.round(v * scaleTo100g * factor) / factor;
    };
    const servingSize = 100;
    const calories = roundVal(rawCalories, 1);
    const kj = roundVal(rawKj, 1);
    const protein = roundVal(rawProtein, 2);
    const fat = roundVal(rawFat, 2);
    const carbs = roundVal(rawCarbs, 2);

    // Parse default serving size; if omitted and entered serving size != 100g, use entered serving size
    const defaultServing = defaultServingStr
      ? parseFloat(defaultServingStr)
      : enteredServingSize !== 100
        ? enteredServingSize
        : null;

    const fileName = `${safeFileName}.md`;
    let frontmatter = `---
calories: ${calories}
kj: ${kj}
protein: ${protein}
fat: ${fat}
carbs: ${carbs}`;

    // Collect optional micronutrient values, normalize to per 100g, and convert to grams (`g`)
    const micronutrients = this.collectMicronutrients().map((micro) => {
      const def = MICRONUTRIENT_MAP[micro.key];
      const scaledInUnit = micro.value * scaleTo100g;
      const inGrams = def
        ? (convertNutrientAmount(scaledInUnit, def.unit, 'g') ?? scaledInUnit)
        : scaledInUnit;
      return {
        key: micro.key,
        value: cleanGramAmount(inGrams),
      };
    });
    for (const micro of micronutrients) {
      frontmatter += `\n${micro.key}: ${formatGramAmount(micro.value)}`;
    }

    // Add default serving size if provided and different from serving size
    if (defaultServing && defaultServing !== servingSize) {
      frontmatter += `\ndefault_serving_size: ${defaultServing}g`;
    }

    frontmatter += `
source: manual_entry
created: ${new Date().toISOString()}
---

# ${foodName}

## Nutritional Information (per ${servingSize}g)
- **${t('food.manual.calories')}:** ${calories} kcal
- **${t('food.manual.energy')}:** ${kj} kJ
- **${t('food.manual.protein')}:** ${protein}g
- **${t('food.manual.fat')}:** ${fat}g
- **${t('food.manual.carbs')}:** ${carbs}g`;

    // Add micronutrient details to the body if any were provided (in grams)
    if (micronutrients.length > 0) {
      frontmatter += `\n\n## ${t('food.manual.micronutrients.bodyHeading')} (per ${servingSize}g)`;
      for (const micro of micronutrients) {
        const def = MICRONUTRIENTS.find((d) => d.key === micro.key);
        const label = def ? def.label : micro.key;
        frontmatter += `\n- **${label}:** ${formatGramAmount(micro.value)}g`;
      }
    }

    // Add default serving size note if different from nutritional serving
    if (defaultServing && defaultServing !== servingSize) {
      frontmatter += `\n\n**Default Serving Size:** ${defaultServing}g (when adding to macros)`;
    }

    const folderPath = normalizePath(this.plugin.settings.storageFolder);
    const filePath = normalizePath(`${folderPath}/${fileName}`);

    const microMap: Record<string, number> = {};
    for (const micro of micronutrients) {
      microMap[micro.key] = micro.value;
    }

    const foodContext = buildFoodTemplateContext({
      title: foodName,
      description: `Per ${servingSize}g - Calories: ${calories}kcal | Fat: ${fat}g | Carbs: ${carbs}g | Protein: ${protein}g`,
      source: 'manual_entry',
      calories,
      kj,
      protein,
      fat,
      carbs,
      defaultServingSizeGrams:
        defaultServing && defaultServing !== servingSize ? defaultServing : undefined,
      micronutrients: microMap,
    });

    return { foodName, safeFileName, folderPath, filePath, frontmatter, foodContext };
  }

  private async saveOrMergeCurrentItem(
    existingFile: TFile | null
  ): Promise<{ file: TFile; merged: boolean } | null> {
    const { foodName, safeFileName, folderPath, filePath, frontmatter, foodContext } =
      this.buildCurrentItemPayload();

    if (existingFile) {
      const incomingMarkdown = shouldUseTemplater(this.plugin.settings)
        ? await renderFoodNoteWithTemplater(
            this.plugin.app,
            this.plugin.settings.templaterTemplatePath,
            existingFile,
            foodContext
          )
        : frontmatter;

      const existingContent = await this.plugin.app.vault.read(existingFile);
      const previewCounts = previewFoodMergeCounts(
        existingContent,
        incomingMarkdown,
        this.plugin.settings.propertyAliases
      );

      const action = await promptFoodConflictAction(this.plugin.app, safeFileName, previewCounts);
      if (action === 'cancel') {
        return null;
      }

      const mode: FoodMergeMode = action;
      const mergeRes = await mergeFoodNoteFile(
        this.plugin.app,
        existingFile,
        incomingMarkdown,
        mode,
        this.plugin.settings.propertyAliases
      );

      if (mode === 'fill-missing') {
        new Notice(
          mergeRes.writtenKeys.length > 0
            ? t('food.conflict.filledNotice', {
                count: String(mergeRes.writtenKeys.length),
                name: safeFileName,
              })
            : t('food.conflict.nothingToFillNotice', { name: safeFileName })
        );
      } else {
        new Notice(
          t('food.conflict.updatedNotice', {
            count: String(mergeRes.writtenKeys.length),
            name: safeFileName,
          })
        );
      }

      this.addedItems.push(foodName);
      this.plugin.dataManager.invalidateFileCache();
      this.plugin.refreshMacrosTables?.();
      return { file: mergeRes.file, merged: true };
    }

    let createdFile: TFile;
    if (shouldUseTemplater(this.plugin.settings)) {
      createdFile = await createFoodNoteWithTemplater(
        this.plugin.app,
        this.plugin.settings.templaterTemplatePath,
        filePath,
        foodContext
      );
    } else {
      const folder = this.plugin.app.vault.getFolderByPath(folderPath);
      if (!folder) {
        await this.plugin.app.vault.createFolder(folderPath);
      }
      createdFile = await this.plugin.app.vault.create(filePath, frontmatter);
    }

    this.addedItems.push(foodName);
    this.plugin.dataManager.invalidateFileCache();
    this.plugin.refreshMacrosTables?.();
    return { file: createdFile, merged: false };
  }

  private clearForm(): void {
    this.foodNameInput.value = '';
    this.servingSizeInput.value = '100'; // Reset to default 100g instead of empty
    this.defaultServingSizeInput.value = '';
    this.caloriesInput.value = '';
    this.kjInput.value = '';
    this.proteinInput.value = '';
    this.fatInput.value = '';
    this.carbsInput.value = '';

    // Clear any optional micronutrient fields that were added, then restore
    // the pinned ones (empty) for the next item
    if (this.microFieldsContainer) {
      this.microFieldsContainer.empty();
    }
    this.micronutrientInputs.clear();
    this.refreshMicronutrientDropdown();
    if (this.microFieldsContainer) {
      this.addPinnedMicronutrientFields();
    }

    const errorContainer = this.contentEl.querySelector('.validation-errors');
    if (errorContainer) {
      errorContainer.remove();
    }
  }

  private updateButtonText(): void {
    if (this.saveBtn) {
      this.saveBtn.textContent =
        this.addedItems.length > 0 ? t('food.manual.addThisItem') : t('food.manual.save');
    }

    if (this.cancelBtn) {
      this.cancelBtn.textContent =
        this.addedItems.length > 0 ? t('food.manual.finishAdding') : t('general.cancel');
    }
  }

  private showValidationErrors(errors: string[]): void {
    const existingErrorContainer = this.contentEl.querySelector('.validation-errors');
    if (existingErrorContainer) {
      existingErrorContainer.remove();
    }

    const formContainer = this.contentEl.querySelector('.manual-entry-form');
    if (formContainer) {
      const errorsDiv = formContainer.createDiv({ cls: 'validation-errors' });
      errors.forEach((error) => {
        errorsDiv.createEl('p', { text: error, cls: 'error-message macros-error-message' });
      });
    }
  }

  onClose() {
    if (this.listComponent) {
      this.listComponent.unload();
      this.listComponent = null;
    }
    this.component.unload();
    this.contentEl.empty();
  }
}
