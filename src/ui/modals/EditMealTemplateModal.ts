import { Modal, Notice, Component } from 'obsidian';
import { parseGrams, processNutritionalData } from '../../utils';
import { isPathInFolder } from '../../utils/rename';
import { MealTemplate } from '../../settings/StorageService';
import MacrosPlugin from '../../main';
import { CustomServingSizeModal } from './CustomServingSizeModal';
import { t } from '../../lang/I18nManager';
import { convertEnergyUnit } from '../../utils/energyUtils';

interface FoodItemData {
  name: string;
  file: import('obsidian').TFile;
  nutrition?: {
    calories: number;
    protein: number;
    fat: number;
    carbs: number;
    serving: string;
  };
  isSelected: boolean;
  customServing?: number;
}

export class EditMealTemplateModal extends Modal {
  plugin: MacrosPlugin;
  meal: MealTemplate;
  private component: Component;
  private dynamicComponent: Component | null = null;
  private isSubmitting = false;

  // UI elements
  private searchInput: HTMLInputElement;
  private foodsContainer: HTMLElement;
  private selectedItemsContainer: HTMLElement;
  private saveButton: HTMLElement;

  // Data (edit a working copy so Cancel reverts cleanly without persisting partial edits)
  private workingItems: string[] = [];
  private allFoods: FoodItemData[] = [];
  private filteredFoods: FoodItemData[] = [];
  private isClosed = false;

  constructor(plugin: MacrosPlugin, meal: MealTemplate) {
    super(plugin.app);
    this.plugin = plugin;
    this.meal = meal;
    this.workingItems = Array.isArray(meal.items)
      ? meal.items.filter((item): item is string => typeof item === 'string')
      : [];
    this.component = new Component();
  }

  async onOpen() {
    this.isClosed = false;
    this.component.load();
    const { contentEl } = this;
    contentEl.addClass('enhanced-meal-template-modal');

    // Load and prepare data
    await this.loadData();
    if (this.isClosed) return;

    // Create the interface
    this.createHeader();
    this.createSearchBar();
    this.createFoodsSection();
    this.createSelectedItemsSection();
    this.createActionButtons();

    // Initial render
    this.filterAndRender('');
    this.updateSelectedItemsDisplay();
  }

  private async loadData(): Promise<void> {
    // Load all markdown food items strictly inside storageFolder
    const folder = this.plugin.settings.storageFolder;
    const fileList = this.app.vault
      .getMarkdownFiles()
      .filter((f) => isPathInFolder(f.path, folder));

    this.allFoods = await Promise.all(
      fileList.map(async (file): Promise<FoodItemData> => {
        const name = file.basename;
        const nutrition = processNutritionalData(this.app, file);

        // Check if this food is already in the meal template working copy
        const existingItem = this.workingItems.find((item) => {
          const itemName = item.includes(':') ? item.split(':')[0].trim() : item.trim();
          return itemName.toLowerCase() === name.toLowerCase();
        });

        let customServing: number | undefined;
        if (existingItem && existingItem.includes(':')) {
          const parsed = parseGrams(existingItem.split(':')[1]);
          if (Number.isFinite(parsed) && parsed > 0) customServing = parsed;
        }

        return {
          name,
          file,
          nutrition: nutrition
            ? {
                calories: nutrition.calories,
                protein: nutrition.protein,
                fat: nutrition.fat,
                carbs: nutrition.carbs,
                serving: nutrition.serving || '100g',
              }
            : undefined,
          isSelected: !!existingItem,
          customServing,
        };
      })
    );

    // Sort foods alphabetically
    this.allFoods.sort((a, b) =>
      a.name.localeCompare(b.name, 'en-US', {
        sensitivity: 'base',
        numeric: true,
        ignorePunctuation: true,
      })
    );
  }

  private createHeader(): void {
    const header = this.contentEl.createDiv({ cls: 'modal-header macros-modal-header' });
    header.createEl('h2', {
      text: t('meals.edit.title', { mealName: this.meal.name }),
      cls: 'modal-title macros-modal-title',
    });
    header.createEl('p', {
      text: t('meals.edit.description'),
      cls: 'modal-description macros-modal-description',
    });
  }

  private createSearchBar(): void {
    const searchContainer = this.contentEl.createDiv({
      cls: 'search-container macros-search-container',
    });

    const searchWrapper = searchContainer.createDiv({
      cls: 'search-wrapper macros-search-wrapper',
    });
    searchWrapper.createSpan({ cls: 'search-icon macros-search-icon', text: '🔍' });

    this.searchInput = searchWrapper.createEl('input', {
      type: 'text',
      cls: 'search-input macros-search-input',
      attr: { placeholder: t('meals.create.searchPlaceholder') },
    });

    // Add search functionality
    this.component.registerDomEvent(this.searchInput, 'input', () => {
      const query = this.searchInput.value;
      this.filterAndRender(query);
    });
  }

  private createFoodsSection(): void {
    const sectionContainer = this.contentEl.createDiv({ cls: 'foods-section' });

    const sectionHeader = sectionContainer.createDiv({ cls: 'section-header' });
    sectionHeader.createEl('h3', { text: t('meals.create.availableFoods'), cls: 'section-title' });

    this.foodsContainer = sectionContainer.createDiv({ cls: 'foods-container' });
  }

  private filterAndRender(query: string): void {
    const searchTerm = query.toLowerCase().trim();

    // Filter foods
    this.filteredFoods = this.allFoods.filter((food) =>
      food.name.toLowerCase().includes(searchTerm)
    );

    // Render filtered results
    this.renderFoods();
  }

  private renderFoods(): void {
    this.foodsContainer.empty();

    if (this.filteredFoods.length === 0) {
      this.foodsContainer.createDiv({
        cls: 'no-results macros-no-results',
        text: t('meals.create.noResults'),
      });
      return;
    }

    this.filteredFoods.forEach((food) => {
      const foodCard = this.foodsContainer.createDiv({ cls: 'food-card' });

      // Food name
      const foodHeader = foodCard.createDiv({ cls: 'food-header' });
      foodHeader.createEl('h3', { text: food.name, cls: 'food-name' });

      // Enhanced nutrition info with kJ support
      if (food.nutrition) {
        const nutritionInfo = foodCard.createDiv({ cls: 'nutrition-info macros-nutrition-info' });

        // Enhanced calorie display with kJ support
        const currentEnergyUnit = this.plugin.settings.energyUnit;
        const calorieSpan = nutritionInfo.createSpan({
          cls: 'nutrition-item macros-nutrition-item calories',
        });

        if (currentEnergyUnit === 'kJ') {
          const kjValue = convertEnergyUnit(food.nutrition.calories, 'kcal', 'kJ');
          calorieSpan.textContent = `${kjValue.toFixed(1)} kJ`;
          // Add tooltip showing both units
          calorieSpan.setAttribute(
            'title',
            `${food.nutrition.calories.toFixed(1)} kcal = ${kjValue.toFixed(1)} kJ`
          );
        } else {
          calorieSpan.textContent = `${food.nutrition.calories.toFixed(1)} kcal`;
        }

        nutritionInfo.createSpan({
          text: `${food.nutrition.protein.toFixed(1)}g ${t('table.headers.protein').toLowerCase()}`,
          cls: 'nutrition-item macros-nutrition-item protein',
        });
        nutritionInfo.createSpan({
          text: `${food.nutrition.fat.toFixed(1)}g ${t('table.headers.fat').toLowerCase()}`,
          cls: 'nutrition-item macros-nutrition-item fat',
        });
        nutritionInfo.createSpan({
          text: `${food.nutrition.carbs.toFixed(1)}g ${t('table.headers.carbs').toLowerCase()}`,
          cls: 'nutrition-item macros-nutrition-item carbs',
        });

        // Serving size
        const servingInfo = foodCard.createDiv({ cls: 'serving-info' });
        const servingText = food.customServing
          ? t('meals.create.customServing', { serving: food.customServing.toString() })
          : t('meals.create.defaultServing', { serving: food.nutrition.serving });
        servingInfo.createSpan({
          text: servingText,
          cls: 'serving-size',
        });
      }

      // Action buttons container
      const buttonContainer = foodCard.createDiv({
        cls: 'button-container macros-button-container',
      });

      if (food.isSelected) {
        // Remove button
        const removeButton = buttonContainer.createEl('button', {
          text: t('meals.create.remove'),
          cls: 'remove-button',
          attr: { type: 'button' },
        });

        // Edit serving button (if nutrition data available)
        if (food.nutrition) {
          const editButton = buttonContainer.createEl('button', {
            text: t('meals.create.editServing'),
            cls: 'edit-button',
            attr: { type: 'button' },
          });

          editButton.addEventListener('click', () => {
            void this.editFoodServing(food);
          });
        }

        removeButton.addEventListener('click', () => {
          void this.removeFood(food);
        });

        foodCard.addClass('selected');
      } else {
        // Add button
        const addButton = buttonContainer.createEl('button', {
          text: t('meals.create.addToMeal'),
          cls: 'add-button',
          attr: { type: 'button' },
        });

        addButton.addEventListener('click', () => {
          void this.addFood(food);
        });
      }
    });
  }

  private async addFood(food: FoodItemData): Promise<void> {
    if (!food.nutrition) {
      new Notice(t('validation.noNutritionData'));
      return;
    }

    const parsedDefault = parseGrams(food.nutrition.serving);
    const defaultServing =
      Number.isFinite(parsedDefault) && parsedDefault > 0 ? parsedDefault : 100;

    new CustomServingSizeModal(
      this.app,
      food.name,
      defaultServing,
      async (customServing: number) => {
        food.isSelected = true;
        food.customServing = customServing;

        // Mutate workingItems only; commit to this.meal.items on Save
        const itemString = `${food.name}:${customServing}g`;
        this.workingItems = this.workingItems.filter((item) => {
          const itemName = item.includes(':') ? item.split(':')[0].trim() : item.trim();
          return itemName.toLowerCase() !== food.name.toLowerCase();
        });
        this.workingItems.push(itemString);

        this.updateUI();
        new Notice(t('notifications.itemsAdded', { count: '1' }));
      },
      this.plugin
    ).open();
  }

  private async removeFood(food: FoodItemData): Promise<void> {
    food.isSelected = false;
    food.customServing = undefined;

    this.workingItems = this.workingItems.filter((item) => {
      const itemName = item.includes(':') ? item.split(':')[0].trim() : item.trim();
      return itemName.toLowerCase() !== food.name.toLowerCase();
    });

    this.updateUI();
    new Notice(`${t('general.remove')} ${food.name}`);
  }

  private async editFoodServing(food: FoodItemData): Promise<void> {
    if (!food.nutrition) return;

    const parsedBase = parseGrams(food.nutrition.serving);
    const currentServing =
      food.customServing ?? (Number.isFinite(parsedBase) && parsedBase > 0 ? parsedBase : 100);

    new CustomServingSizeModal(
      this.app,
      food.name,
      currentServing,
      async (newServing: number) => {
        food.customServing = newServing;

        const itemIndex = this.workingItems.findIndex((item) => {
          const itemName = item.includes(':') ? item.split(':')[0].trim() : item.trim();
          return itemName.toLowerCase() === food.name.toLowerCase();
        });

        if (itemIndex !== -1) {
          this.workingItems[itemIndex] = `${food.name}:${newServing}g`;
        } else {
          this.workingItems.push(`${food.name}:${newServing}g`);
        }

        this.updateUI();
        new Notice(t('general.success'));
      },
      this.plugin,
      false
    ).open();
  }

  private updateUI(): void {
    this.renderFoods();
    this.updateSelectedItemsDisplay();
  }

  private createSelectedItemsSection(): void {
    const selectedSection = this.contentEl.createDiv({ cls: 'selected-items-section' });

    const header = selectedSection.createDiv({ cls: 'selected-header' });
    header.createEl('h3', { text: t('meals.create.selectedItems'), cls: 'selected-title' });

    this.selectedItemsContainer = selectedSection.createDiv({ cls: 'selected-items-container' });
  }

  private removeWorkingItemAt(index: number): void {
    if (index < 0 || index >= this.workingItems.length) return;
    const [removed] = this.workingItems.splice(index, 1);
    const removedName = (removed.includes(':') ? removed.split(':')[0] : removed)
      .trim()
      .toLowerCase();

    // Sync selection state on matching allFoods entry (if any remaining duplicate exists, keep selected)
    const remaining = this.workingItems.find((item) => {
      const itemName = item.includes(':') ? item.split(':')[0].trim() : item.trim();
      return itemName.toLowerCase() === removedName;
    });
    const foodEntry = this.allFoods.find((f) => f.name.toLowerCase() === removedName);
    if (foodEntry) {
      if (remaining) {
        foodEntry.isSelected = true;
        if (remaining.includes(':')) {
          const parsed = parseGrams(remaining.split(':')[1]);
          foodEntry.customServing = Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
        } else {
          foodEntry.customServing = undefined;
        }
      } else {
        foodEntry.isSelected = false;
        foodEntry.customServing = undefined;
      }
    }

    this.updateUI();
    new Notice(`${t('general.remove')} ${removed}`);
  }

  private updateSelectedItemsDisplay(): void {
    if (this.dynamicComponent) {
      this.dynamicComponent.unload();
    }
    this.dynamicComponent = new Component();
    this.dynamicComponent.load();

    this.selectedItemsContainer.empty();

    if (this.workingItems.length === 0) {
      this.selectedItemsContainer.createDiv({
        cls: 'no-selected-items',
        text: t('meals.create.noSelectedItems'),
      });
    } else {
      const knownNames = new Set(this.allFoods.map((f) => f.name.toLowerCase()));

      this.workingItems.forEach((rawItem, index) => {
        const itemName = (rawItem.includes(':') ? rawItem.split(':')[0] : rawItem).trim();
        const isOrphaned = !knownNames.has(itemName.toLowerCase());

        const itemTag = this.selectedItemsContainer.createDiv({
          cls: `selected-item-tag${isOrphaned ? ' orphaned-item' : ''}`,
        });

        itemTag.createSpan({
          text: isOrphaned ? `${rawItem} (missing)` : rawItem,
          cls: 'item-text',
        });

        const removeButton = itemTag.createEl('button', {
          text: '×',
          cls: 'remove-item-button',
          attr: { type: 'button' },
        });

        this.dynamicComponent.registerDomEvent(removeButton, 'click', () => {
          this.removeWorkingItemAt(index);
        });
      });
    }

    // Update save button state based on workingItems directly (allows saving after removing orphans)
    if (this.saveButton) {
      const hasItems = this.workingItems.length > 0;
      if (hasItems) {
        this.saveButton.removeClass('disabled');
        (this.saveButton as HTMLButtonElement).disabled = false;
      } else {
        this.saveButton.addClass('disabled');
        (this.saveButton as HTMLButtonElement).disabled = true;
      }
    }
  }

  private createActionButtons(): void {
    const buttonContainer = this.contentEl.createDiv({
      cls: 'action-buttons macros-action-buttons',
    });

    const cancelButton = buttonContainer.createEl('button', {
      text: t('general.cancel'),
      cls: 'cancel-button',
      attr: { type: 'button' },
    });

    this.saveButton = buttonContainer.createEl('button', {
      text: t('meals.edit.saveChanges'),
      cls: 'save-button',
      attr: { type: 'button' },
    });

    this.component.registerDomEvent(cancelButton, 'click', () => {
      this.close();
    });

    this.component.registerDomEvent(this.saveButton, 'click', async () => {
      if (this.isSubmitting || this.workingItems.length === 0) return;
      this.isSubmitting = true;
      (this.saveButton as HTMLButtonElement).disabled = true;
      const previousItems = [...this.meal.items];
      try {
        this.meal.items = [...this.workingItems];
        await this.plugin.saveSettings();
        new Notice(t('notifications.mealTemplateUpdated', { name: this.meal.name }));
        this.close();

        // Only refresh settings tab if it is currently mounted
        if (this.plugin.nutritionalSettingTab?.containerEl?.isConnected) {
          this.plugin.nutritionalSettingTab.display();
        }
      } catch (error) {
        this.meal.items = previousItems;
        this.isSubmitting = false;
        (this.saveButton as HTMLButtonElement).disabled = false;
        this.plugin.logger.error('Error saving meal template:', error);
        new Notice(error instanceof Error ? error.message : t('errors.unknownError'));
      }
    });
  }

  onClose() {
    this.isClosed = true;
    if (this.dynamicComponent) {
      this.dynamicComponent.unload();
      this.dynamicComponent = null;
    }
    this.component.unload();
    this.contentEl.empty();
  }
}
