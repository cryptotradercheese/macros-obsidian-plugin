import { App, Modal, Notice, Component } from 'obsidian';
import MacrosPlugin from '../../main';
import { t } from '../../lang/I18nManager';
import { resolveFrontmatterValue } from '../../utils';
import { parseStrictServingGrams } from '../../utils/parsing/index';

export class CustomServingSizeModal extends Modal {
  foodName: string;
  defaultServing: number;
  onSubmit: (customServing: number) => void | Promise<void>;
  private component: Component;
  private plugin?: MacrosPlugin;
  private overrideWithDefaultServing: boolean;
  private isSubmitting = false;
  private focusTimer: number | null = null;

  constructor(
    app: App,
    foodName: string,
    defaultServing: number,
    onSubmit: (customServing: number) => void | Promise<void>,
    plugin?: MacrosPlugin,
    overrideWithDefaultServing = true
  ) {
    super(app);
    this.foodName = foodName;
    this.defaultServing = defaultServing;
    this.onSubmit = onSubmit;
    this.component = new Component();
    this.plugin = plugin;
    this.overrideWithDefaultServing = overrideWithDefaultServing;
  }

  onOpen() {
    this.component.load();
    const { contentEl } = this;

    // Add mobile-friendly class to the modal
    contentEl.addClass('custom-serving-modal');

    // Create header element directly without storing in unused variable
    contentEl.createEl('h2', {
      text: t('food.customServing.title', { foodName: this.foodName }),
      cls: 'custom-serving-modal-title',
    });

    // Try to get the default serving size from the food file if plugin is available
    let suggestedServing = this.defaultServing;
    let isUsingCustomDefault = false;

    if (this.plugin && this.overrideWithDefaultServing) {
      const foodFile = this.plugin.dataManager.findFoodFile(this.foodName);
      if (foodFile) {
        const cache = this.plugin.app.metadataCache.getFileCache(foodFile);
        if (cache?.frontmatter) {
          const defaultServingSize: unknown = resolveFrontmatterValue(
            cache.frontmatter,
            'default_serving_size',
            this.plugin.settings.propertyAliases
          );
          const parsedDefaultServing = parseStrictServingGrams(defaultServingSize);
          if (parsedDefaultServing !== null) {
            suggestedServing = parsedDefaultServing;
            isUsingCustomDefault = true;
          }
        }
      }
    }

    // Create description with information about the serving size
    let descriptionText = t('food.customServing.description', {
      defaultServing: this.defaultServing.toString(),
    });

    if (isUsingCustomDefault && suggestedServing !== this.defaultServing) {
      descriptionText = `Using your custom default serving size: ${suggestedServing}g (original: ${this.defaultServing}g)`;
    }

    contentEl.createEl('p', {
      text: descriptionText,
      cls: 'custom-serving-modal-description',
    });

    // Create input container for better mobile layout
    const inputContainer = contentEl.createDiv({ cls: 'custom-serving-input-container' });

    const inputEl = inputContainer.createEl('input', {
      type: 'number',
      cls: 'custom-serving-input',
    });
    inputEl.placeholder = `${suggestedServing}`;
    inputEl.value = `${suggestedServing}`;

    const handleSubmit = async () => {
      if (this.isSubmitting) return;
      const value = parseFloat(inputEl.value);
      if (!Number.isFinite(value) || value <= 0) {
        new Notice(t('validation.invalidServing'));
        return;
      }

      this.isSubmitting = true;
      submitBtn.disabled = true;
      try {
        await this.onSubmit(value);
        this.close();
      } catch (error) {
        this.isSubmitting = false;
        submitBtn.disabled = false;
        this.plugin?.logger.error('Error submitting custom serving size:', error);
        new Notice(error instanceof Error ? error.message : t('errors.unknownError'));
      }
    };

    this.component.registerDomEvent(inputEl, 'keydown', (event: KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void handleSubmit();
      } else if (event.key === 'Escape') {
        this.close();
      }
    });

    // Create button container for better mobile layout
    const buttonContainer = contentEl.createDiv({ cls: 'custom-serving-button-container' });

    const submitBtn = buttonContainer.createEl('button', {
      text: t('food.customServing.submit'),
      cls: 'custom-serving-submit-btn mod-cta',
    });

    this.component.registerDomEvent(submitBtn, 'click', () => {
      void handleSubmit();
    });

    // If using custom default, add a reset button
    if (isUsingCustomDefault && suggestedServing !== this.defaultServing) {
      const resetBtn = buttonContainer.createEl('button', {
        text: `Reset to Original (${this.defaultServing}g)`,
        cls: 'custom-serving-reset-btn mod-button',
      });

      this.component.registerDomEvent(resetBtn, 'click', () => {
        inputEl.value = this.defaultServing.toString();
        inputEl.focus();
        inputEl.select();
      });
    }

    // Focus input after a small delay to ensure proper rendering
    this.focusTimer = window.setTimeout(() => {
      this.focusTimer = null;
      if (inputEl.isConnected) {
        inputEl.focus();
        inputEl.select();
      }
    }, 100);
  }

  onClose() {
    if (this.focusTimer !== null) {
      window.clearTimeout(this.focusTimer);
      this.focusTimer = null;
    }
    this.component.unload();
    this.contentEl.empty();
  }
}
