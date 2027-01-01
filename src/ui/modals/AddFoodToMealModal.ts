import { Modal, Notice, Component } from 'obsidian';
import { parseGrams, processNutritionalData, findMatchingFoodFile } from '../../utils';
import { isPathInFolder } from '../../utils/rename';
import { MealTemplate } from '../../settings/StorageService';
import MacrosPlugin from '../../main';
import { CustomServingSizeModal } from './CustomServingSizeModal';
import { t } from '../../lang/I18nManager';

export class AddFoodToMealModal extends Modal {
  plugin: MacrosPlugin;
  meal: MealTemplate;
  files: string[] = [];
  itemListEl: HTMLElement | null = null;
  private component: Component;
  private modified = false;
  private isMutating = false;

  constructor(plugin: MacrosPlugin, meal: MealTemplate) {
    super(plugin.app);
    this.plugin = plugin;
    this.meal = meal;
    this.component = new Component();
  }

  onOpen() {
    this.component.load();
    const { contentEl } = this;
    contentEl.createEl('h2', { text: t('meals.addTo.title') + ` "${this.meal.name}"` });

    const row = contentEl.createDiv({ cls: 'add-food-row' });
    const folder = this.plugin.settings.storageFolder;
    const fileList = this.app.vault
      .getMarkdownFiles()
      .filter((f) => isPathInFolder(f.path, folder));
    this.files = fileList.map((f) => f.basename);

    const dropdown = row.createEl('select');
    dropdown.createEl('option', { text: `-- ${t('food.search.placeholder')} --`, value: '' });
    this.files.forEach((fname) => {
      const option = dropdown.createEl('option');
      option.value = fname;
      option.text = fname;
    });

    const addBtn = row.createEl('button', {
      text: t('general.add') + ' ' + t('food.search.title').toLowerCase(),
    });
    this.component.registerDomEvent(addBtn, 'click', async () => {
      const selected = dropdown.value;
      if (!selected) {
        new Notice(t('validation.selectAtLeastOne'));
        return;
      }

      const alreadyInMeal = this.meal.items.some((item) => {
        const itemFood = item.split(':')[0].trim().toLowerCase();
        return itemFood === selected.toLowerCase();
      });
      if (alreadyInMeal) {
        new Notice(`"${selected}" is already in "${this.meal.name}".`);
        return;
      }

      const matchingFile = findMatchingFoodFile(fileList, selected);
      if (!matchingFile) {
        new Notice(t('errors.fileNotFound'));
        return;
      }

      const nutrition = processNutritionalData(this.app, matchingFile);
      if (!nutrition || !nutrition.serving) {
        new Notice(t('errors.noNutritionData'));
        return;
      }

      const defaultServing = parseGrams(nutrition.serving);
      if (!Number.isFinite(defaultServing) || defaultServing <= 0) {
        new Notice(t('errors.invalidServing'));
        return;
      }

      new CustomServingSizeModal(
        this.app,
        selected,
        defaultServing,
        async (customServing: number) => {
          const entry = `${selected}:${customServing}g`;
          this.meal.items.push(entry);
          try {
            await this.plugin.saveSettings();
            this.modified = true;
            this.refreshItemList();
            new Notice(t('notifications.itemsAdded', { count: '1' }));
          } catch (error) {
            const idx = this.meal.items.lastIndexOf(entry);
            if (idx !== -1) this.meal.items.splice(idx, 1);
            this.plugin.logger.error('Error adding food to meal template:', error);
            new Notice(error instanceof Error ? error.message : t('errors.unknownError'));
          }
        },
        this.plugin
      ).open();
    });

    this.itemListEl = contentEl.createEl('ul');
    this.itemListEl.classList.add('meal-item-list');
    this.refreshItemList();

    const finishBtn = contentEl.createEl('button', { text: t('general.close') });
    this.component.registerDomEvent(finishBtn, 'click', () => {
      this.close();
    });
  }

  private refreshItemList() {
    if (!this.itemListEl) return;
    this.itemListEl.empty();
    const list = this.itemListEl;
    this.meal.items.forEach((item, index) => {
      const li = list.createEl('li');
      const span = li.createSpan({ text: item });
      span.classList.add('meal-item-label');

      const removeBtn = li.createEl('button', { text: '×' });
      removeBtn.classList.add('mod-button', 'mod-warning', 'remove-meal-item-button');

      removeBtn.addEventListener('click', () => {
        if (this.isMutating) return;
        this.isMutating = true;
        removeBtn.disabled = true;
        const previousItems = [...this.meal.items];
        void (async () => {
          try {
            this.meal.items.splice(index, 1);
            await this.plugin.saveSettings();
            this.modified = true;
            this.refreshItemList();
            new Notice(t('general.remove') + ` "${item}" ${t('general.from')} ${this.meal.name}`);
          } catch (error) {
            this.meal.items = previousItems;
            removeBtn.disabled = false;
            this.plugin.logger.error('Error removing food from meal template:', error);
            new Notice(error instanceof Error ? error.message : t('errors.unknownError'));
          } finally {
            this.isMutating = false;
          }
        })();
      });
    });
  }

  onClose() {
    this.component.unload();
    this.contentEl.empty();
    if (this.modified && this.plugin.nutritionalSettingTab?.containerEl?.isConnected) {
      this.plugin.nutritionalSettingTab.display();
    }
  }
}
