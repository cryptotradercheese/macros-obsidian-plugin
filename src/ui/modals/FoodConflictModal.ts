import { App, Modal, Component } from 'obsidian';
import { t } from '../../lang/I18nManager';
import { FoodConflictAction } from '../../utils/nutrition/foodNoteMerge';

export interface FoodConflictPreviewCounts {
  fillMissingCount: number;
  updateExistingCount: number;
}

/**
 * Modal shown when saving a food note whose filename already exists in the
 * storage folder. Offers three explicit choices:
 *   - Cancel
 *   - Fill missing (only write properties absent in the original note)
 *   - Update existing (write all present properties from the new note, keeping all other original properties)
 */
export class FoodConflictModal extends Modal {
  private component: Component;
  private resolved = false;
  private onResolve: (action: FoodConflictAction) => void;

  constructor(
    app: App,
    private foodName: string,
    private previewCounts: FoodConflictPreviewCounts | null,
    onResolve: (action: FoodConflictAction) => void
  ) {
    super(app);
    this.component = new Component();
    this.onResolve = onResolve;
  }

  private finish(action: FoodConflictAction): void {
    if (this.resolved) return;
    this.resolved = true;
    this.onResolve(action);
    this.close();
  }

  onOpen(): void {
    this.component.load();
    const { contentEl } = this;
    contentEl.addClass('macros-food-conflict-modal');

    contentEl.createEl('h2', {
      text: t('food.conflict.title'),
      cls: 'modal-title',
    });

    contentEl.createEl('p', {
      text: t('food.conflict.description', { name: this.foodName }),
      cls: 'macros-food-conflict-desc',
    });

    const optionsList = contentEl.createDiv({ cls: 'macros-food-conflict-options' });

    const fillDesc = this.previewCounts
      ? `${t('food.conflict.fillMissingDesc')} (${t('food.conflict.propertyCount', {
          count: String(this.previewCounts.fillMissingCount),
        })})`
      : t('food.conflict.fillMissingDesc');

    const updateDesc = this.previewCounts
      ? `${t('food.conflict.updateExistingDesc')} (${t('food.conflict.propertyCount', {
          count: String(this.previewCounts.updateExistingCount),
        })})`
      : t('food.conflict.updateExistingDesc');

    const fillCard = optionsList.createDiv({ cls: 'macros-food-conflict-option' });
    fillCard.createDiv({
      text: t('food.conflict.fillMissing'),
      cls: 'macros-food-conflict-option-title',
    });
    fillCard.createDiv({
      text: fillDesc,
      cls: 'macros-food-conflict-option-desc',
    });

    const updateCard = optionsList.createDiv({ cls: 'macros-food-conflict-option' });
    updateCard.createDiv({
      text: t('food.conflict.updateExisting'),
      cls: 'macros-food-conflict-option-title',
    });
    updateCard.createDiv({
      text: updateDesc,
      cls: 'macros-food-conflict-option-desc',
    });

    const buttonRow = contentEl.createDiv({ cls: 'macros-food-conflict-buttons' });

    const cancelBtn = buttonRow.createEl('button', {
      type: 'button',
      text: t('general.cancel'),
      cls: 'mod-button macros-conflict-cancel-btn',
    });

    const fillBtn = buttonRow.createEl('button', {
      type: 'button',
      text: t('food.conflict.fillMissing'),
      cls: 'mod-button macros-conflict-fill-btn',
    });

    const updateBtn = buttonRow.createEl('button', {
      type: 'button',
      text: t('food.conflict.updateExisting'),
      cls: 'mod-button mod-cta macros-conflict-update-btn',
    });

    this.component.registerDomEvent(cancelBtn, 'click', () => this.finish('cancel'));
    this.component.registerDomEvent(fillBtn, 'click', () => this.finish('fill-missing'));
    this.component.registerDomEvent(updateBtn, 'click', () => this.finish('update-existing'));

    cancelBtn.focus();
  }

  onClose(): void {
    this.component.unload();
    this.contentEl.empty();
    if (!this.resolved) {
      this.resolved = true;
      this.onResolve('cancel');
    }
  }
}

/**
 * Convenience async wrapper around `FoodConflictModal`.
 */
export function promptFoodConflictAction(
  app: App,
  foodName: string,
  previewCounts: FoodConflictPreviewCounts | null = null
): Promise<FoodConflictAction> {
  return new Promise((resolve) => {
    new FoodConflictModal(app, foodName, previewCounts, resolve).open();
  });
}
