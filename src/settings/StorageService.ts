import {
  App,
  PluginSettingTab,
  Setting,
  Notice,
  normalizePath,
  Component,
  setIcon,
  debounce,
} from 'obsidian';
import { ChartLoader } from '../utils/ChartLoader';
import MacrosPlugin from '../main';
import { AddMealTemplateModal, EditMealTemplateModal } from '../ui';
import { fetchFoodData } from '../core/api';
import { FolderSuggest } from '../utils/FolderSuggest';
import { FileSuggest } from '../utils/FileSuggest';
import { isTemplaterAvailable, resolveTemplateFile } from '../core/templater';
import { I18nManager, t } from '../lang/I18nManager';
import { convertEnergyUnit } from '../utils/energyUtils';
import type { Chart } from 'chart.js';
import { DEFAULT_SETTINGS } from './settingsSchema';
import { ToleranceData, ToleranceModal } from '../ui/modals/ToleranceModal';
import {
  MICRONUTRIENTS,
  MICRONUTRIENT_MAP,
  MicronutrientCategory,
  MicronutrientProfile,
  getPinnedMicronutrientKeys,
  getRecommendedValue,
  resolveLifeStageGroup,
} from '../utils/nutrition/micronutrients';
import {
  PropertyAliasGroup,
  PropertyAliasesMap,
  READABLE_PROPERTY_DEFS,
  countConfiguredAliases,
  formatAliasInput,
  parseAliasInput,
} from '../utils/nutrition';
import type { OpenCreatedFoodNoteMode } from '../utils/file';
export { DEFAULT_SETTINGS };
export type { OpenCreatedFoodNoteMode };

// Export interfaces and default settings
export interface MealTemplate {
  name: string;
  items: string[];
}

export interface MetricConfig {
  id: string;
  enabled: boolean;
  settings?: Record<string, unknown>;
}

export interface PluginSettings {
  storageFolder: string;
  openCreatedFoodNote: OpenCreatedFoodNoteMode;
  templaterEnabled: boolean;
  templaterTemplatePath: string;
  proteinColor: string;
  fatColor: string;
  carbsColor: string;
  mealTemplates: MealTemplate[];
  fatSecretApiKey: string;
  fatSecretApiSecret: string;
  fatSecretEnabled: boolean;
  usdaEnabled: boolean;
  usdaApiKey: string;
  // NEW: Open Food Facts settings
  openFoodFactsEnabled: boolean;
  openFoodFactsLanguage: string; // 'auto', 'en', 'fr', 'de', 'es', etc.
  openFoodFactsDataQualityFilter: 'all' | 'medium' | 'high';
  dailyCaloriesTarget: number;
  dailyProteinTarget: number;
  dailyFatTarget: number;
  dailyCarbsTarget: number;
  showSummaryRows: boolean;
  disableTooltips: boolean;
  showCellPercentages: boolean;
  developerModeEnabled: boolean;
  uiCollapseStates?: Record<string, boolean>;
  energyUnit: 'kcal' | 'kJ';
  addToMacrosTabOrder: ('meals' | 'foods' | 'group')[];
  // Rename tracking settings
  followRenamesEnabled: boolean;
  autoConfirmRenames: boolean;
  backupOnRename: boolean;
  caseSensitiveFoodMatch: boolean;
  includeAliasesOnRename: boolean;
  // Macroscalc metrics configuration
  macroscalcMetricsConfigs: MetricConfig[];
  // NEW: Food tolerances/intolerances
  foodTolerances: Record<string, ToleranceData>;
  // NEW: Micronutrient tracking
  // Master toggle for the micronutrient tracking feature.
  micronutrientTrackingEnabled: boolean;
  // Personal profile used to derive default (recommended) micronutrient targets.
  micronutrientProfile: MicronutrientProfile;
  // User overrides for individual micronutrient targets (key -> amount). When a
  // key is absent the recommended value derived from the profile is used.
  micronutrientTargets: Record<string, number>;
  // Micronutrient keys the user cares about. Pinned nutrients are pre-added in
  // manual food entry and always shown in the micronutrient table; when any are
  // pinned, the remaining nutrients are collapsed behind a "show more" toggle.
  pinnedMicronutrients: string[];
  // Custom frontmatter property aliases: canonical plugin key -> list of custom YAML property names
  propertyAliases: PropertyAliasesMap;
}

// Sortable component class
class SortableTabOrder extends Component {
  private plugin: MacrosPlugin;
  private containerEl: HTMLElement;
  private listEl: HTMLElement;
  private draggedItem: HTMLElement | null = null;
  private draggedIndex = -1;

  constructor(plugin: MacrosPlugin, containerEl: HTMLElement) {
    super();
    this.plugin = plugin;
    this.containerEl = containerEl;
  }

  create(): void {
    const sortableContainer = this.containerEl.createDiv({ cls: 'sortable-tab-order-container' });

    sortableContainer.createEl('p', {
      text: t('settings.display.tabOrderInstructions'),
      cls: 'sortable-instructions',
    });

    this.listEl = sortableContainer.createEl('ul', {
      cls: 'sortable-tab-list',
    });

    this.render();
    this.setupEventListeners();
  }

  private render(): void {
    this.listEl.empty();

    const tabOrder = this.plugin.settings.addToMacrosTabOrder;

    tabOrder.forEach((tabKey, index) => {
      const listItem = this.listEl.createEl('li', {
        cls: 'sortable-tab-item',
        attr: {
          'data-tab-key': tabKey,
          'data-index': index.toString(),
          draggable: 'true',
        },
      });

      listItem.createSpan({
        cls: 'drag-handle',
        text: '⋮⋮',
        attr: { title: t('settings.display.dragToReorder') },
      });

      const tabContent = listItem.createDiv({ cls: 'tab-content' });
      const tabLabel = this.getTabLabel(tabKey);

      tabContent.createSpan({ cls: 'tab-label', text: tabLabel });

      const actionsEl = listItem.createDiv({ cls: 'sortable-tab-actions' });

      const moveUpBtn = actionsEl.createEl('button', {
        type: 'button',
        cls: 'clickable-icon sortable-move-btn',
        attr: {
          'aria-label': t('settings.display.moveUp'),
          title: t('settings.display.moveUp'),
        },
      });
      setIcon(moveUpBtn, 'arrow-up');
      moveUpBtn.disabled = index === 0;
      moveUpBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (index > 0) {
          void this.moveTab(index, index - 1);
        }
      });

      const moveDownBtn = actionsEl.createEl('button', {
        type: 'button',
        cls: 'clickable-icon sortable-move-btn',
        attr: {
          'aria-label': t('settings.display.moveDown'),
          title: t('settings.display.moveDown'),
        },
      });
      setIcon(moveDownBtn, 'arrow-down');
      moveDownBtn.disabled = index === tabOrder.length - 1;
      moveDownBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (index < tabOrder.length - 1) {
          void this.moveTab(index, index + 2);
        }
      });

      listItem.createSpan({
        cls: 'position-indicator',
        text: (index + 1).toString(),
      });
    });
  }

  private getTabLabel(tabKey: string): string {
    switch (tabKey) {
      case 'meals':
        return t('meals.addTo.mealTemplates');
      case 'foods':
        return t('meals.addTo.individualFoods');
      case 'group':
        return t('meals.addTo.createGroup');
      default:
        return tabKey;
    }
  }

  private setupEventListeners(): void {
    this.registerDomEvent(this.listEl, 'dragstart', (e: DragEvent) => {
      const target = e.target as HTMLElement;
      const listItem = target.closest<HTMLElement>('.sortable-tab-item');

      if (listItem) {
        this.draggedItem = listItem;
        this.draggedIndex = parseInt(listItem.dataset.index || '0');

        listItem.classList.add('dragging');

        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', String(this.draggedIndex));
        }
      }
    });

    this.registerDomEvent(this.listEl, 'dragend', (_e: DragEvent) => {
      if (this.draggedItem) {
        this.draggedItem.classList.remove('dragging');
        this.draggedItem = null;
        this.draggedIndex = -1;
      }

      this.listEl.querySelectorAll('.sortable-tab-item').forEach((item) => {
        item.classList.remove('drag-over', 'drag-over-before', 'drag-over-after');
      });
    });

    this.registerDomEvent(this.listEl, 'dragover', (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'move';
      }

      const target = e.target as HTMLElement;
      const listItem = target.closest<HTMLElement>('.sortable-tab-item');

      if (listItem && listItem !== this.draggedItem) {
        this.listEl.querySelectorAll('.sortable-tab-item').forEach((item) => {
          item.classList.remove('drag-over', 'drag-over-before', 'drag-over-after');
        });

        const rect = listItem.getBoundingClientRect();
        const midpoint = rect.top + rect.height / 2;

        if (e.clientY < midpoint) {
          listItem.classList.add('drag-over-before');
        } else {
          listItem.classList.add('drag-over-after');
        }
      }
    });

    this.registerDomEvent(this.listEl, 'drop', async (e: DragEvent) => {
      e.preventDefault();

      const fromIdxStr = e.dataTransfer?.getData('text/plain');
      const fromIndex =
        this.draggedIndex >= 0
          ? this.draggedIndex
          : fromIdxStr != null && fromIdxStr !== ''
            ? parseInt(fromIdxStr, 10)
            : -1;
      if (fromIndex < 0 || Number.isNaN(fromIndex)) return;

      const target = e.target as HTMLElement;
      const dropTarget = target.closest<HTMLElement>('.sortable-tab-item');

      if (dropTarget && dropTarget !== this.draggedItem) {
        const dropIndex = parseInt(dropTarget.dataset.index || '0');
        const rect = dropTarget.getBoundingClientRect();
        const midpoint = rect.top + rect.height / 2;

        let newIndex = dropIndex;
        if (e.clientY >= midpoint) {
          newIndex = dropIndex + 1;
        }

        await this.moveTab(fromIndex, newIndex);
      }

      this.listEl.querySelectorAll('.sortable-tab-item').forEach((item) => {
        item.classList.remove('drag-over', 'drag-over-before', 'drag-over-after', 'dragging');
      });
    });
  }

  private async moveTab(fromIndex: number, toIndex: number): Promise<void> {
    const tabOrder = [...this.plugin.settings.addToMacrosTabOrder];

    if (fromIndex < toIndex) {
      toIndex--;
    }

    const [movedItem] = tabOrder.splice(fromIndex, 1);
    tabOrder.splice(toIndex, 0, movedItem);

    this.plugin.settings.addToMacrosTabOrder = tabOrder;
    await this.plugin.saveSettings();

    this.render();
  }

  onunload(): void {
    super.onunload();
  }
}

interface TabDefinition {
  id: string;
  name: string;
  icon: string;
  content: (containerEl: HTMLElement) => void;
}

export class NutritionalSettingTab extends PluginSettingTab {
  plugin: MacrosPlugin;
  private previewChart: Chart | null = null;
  private chartId = 'settings-preview-chart';
  private i18n: I18nManager;
  private sortableTabOrder: SortableTabOrder | null = null;
  private activeDebouncers: Array<{ cancel: () => void; flush?: () => void }> = [];
  private isUnloaded = false;
  private activeTabId = 'general';
  private tabs: TabDefinition[] = [];

  constructor(app: App, plugin: MacrosPlugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.i18n = I18nManager.getInstance();
    this.initializeTabs();
  }

  private initializeTabs(): void {
    this.tabs = [
      {
        id: 'general',
        name: t('settings.tabs.general'),
        icon: 'folder',
        content: (containerEl) => this.renderGeneralTab(containerEl),
      },
      {
        id: 'display',
        name: t('settings.tabs.display'),
        icon: 'eye',
        content: (containerEl) => this.renderDisplayTab(containerEl),
      },
      {
        id: 'food-sources',
        name: t('settings.tabs.foodSources'),
        icon: 'apple',
        content: (containerEl) => this.renderFoodSourcesTab(containerEl),
      },
      {
        id: 'meal-templates',
        name: t('settings.tabs.mealTemplates'),
        icon: 'utensils',
        content: (containerEl) => this.renderMealTemplatesTab(containerEl),
      },
      {
        id: 'food-tolerances',
        name: t('settings.tabs.foodTolerances'),
        icon: 'alert-triangle',
        content: (containerEl) => this.renderFoodTolerancesTab(containerEl),
      },
      {
        id: 'micronutrients',
        name: t('settings.tabs.micronutrients'),
        icon: 'pill',
        content: (containerEl) => this.renderMicronutrientsTab(containerEl),
      },
      {
        id: 'advanced',
        name: t('settings.tabs.advanced'),
        icon: 'settings-2',
        content: (containerEl) => this.renderAdvancedTab(containerEl),
      },
      {
        id: 'support',
        name: t('settings.tabs.support'),
        icon: 'heart',
        content: (containerEl) => this.renderSupportTab(containerEl),
      },
    ];
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    // Create tab navigation
    const tabNav = containerEl.createDiv({ cls: 'macros-settings-nav' });

    this.tabs.forEach((tab) => {
      const tabButton = tabNav.createDiv({
        cls: `macros-settings-tab ${this.activeTabId === tab.id ? 'active' : ''}`,
        attr: { 'data-tab': tab.id },
      });

      // Add icon using Obsidian's setIcon
      const iconEl = tabButton.createDiv({ cls: 'macros-settings-tab-icon' });
      setIcon(iconEl, tab.icon);

      // Add label
      tabButton.createDiv({
        cls: 'macros-settings-tab-label',
        text: tab.name,
      });

      // Add click handler
      tabButton.addEventListener('click', () => {
        this.switchTab(tab.id);
      });
    });

    // Create tab content area
    const tabContent = containerEl.createDiv({ cls: 'macros-settings-content' });

    // Render active tab content
    this.renderActiveTab(tabContent);
  }

  /**
   * Re-render settings while keeping the current scroll offset intact.
   */
  private displayPreservingScroll(): void {
    const scroller = this.containerEl.closest<HTMLElement>('.vertical-tab-content');
    const prevScroll = scroller ? scroller.scrollTop : 0;
    this.display();
    if (scroller) {
      scroller.scrollTop = prevScroll;
    }
  }

  /**
   * Clean up tab-scoped resources (Chart.js preview, sortable listeners, debounced savers)
   */
  private cleanupActiveTabResources(flushPending = true): void {
    const debouncers = this.activeDebouncers;
    this.activeDebouncers = [];
    for (const entry of debouncers) {
      entry.cancel();
      if (flushPending && !this.isUnloaded && entry.flush) {
        entry.flush();
      }
    }
    if (this.previewChart) {
      ChartLoader.getInstance().destroyChart(this.chartId);
      this.previewChart = null;
    }
    if (this.sortableTabOrder) {
      this.sortableTabOrder.unload();
      this.sortableTabOrder = null;
    }
  }

  /**
   * Called during plugin unload so pending debounced savers never fire after teardown.
   */
  cleanupOnUnload(): void {
    this.isUnloaded = true;
    this.cleanupActiveTabResources(false);
  }

  hide(): void {
    this.cleanupActiveTabResources(true);
    super.hide();
  }

  private switchTab(tabId: string): void {
    this.cleanupActiveTabResources();
    this.activeTabId = tabId;

    // Update active tab styling
    this.containerEl.querySelectorAll('.macros-settings-tab').forEach((tab) => {
      tab.classList.remove('active');
    });

    const activeTab = this.containerEl.querySelector(`[data-tab="${tabId}"]`);
    if (activeTab) {
      activeTab.classList.add('active');
    }

    // Re-render content
    const contentEl = this.containerEl.querySelector<HTMLElement>('.macros-settings-content');
    if (contentEl) {
      this.renderActiveTab(contentEl);
    }
  }

  private renderActiveTab(containerEl: HTMLElement): void {
    this.cleanupActiveTabResources();
    containerEl.empty();

    const activeTab = this.tabs.find((tab) => tab.id === this.activeTabId);
    if (activeTab) {
      activeTab.content(containerEl);
    }
  }

  private renderGeneralTab(containerEl: HTMLElement): void {
    // =======================================
    // STORAGE
    // =======================================
    new Setting(containerEl).setName(`📂 ${t('settings.storage.title')}`).setHeading();

    // Storage Folder Setting with FolderSuggest
    const folderSetting = new Setting(containerEl)
      .setName(t('settings.storage.folder'))
      .setDesc(t('settings.storage.folderDesc'));

    // Create the input element
    const folderInputEl = folderSetting.controlEl.createEl('input', {
      type: 'text',
      cls: 'folder-input-field',
      value: this.plugin.settings.storageFolder,
    });

    new FolderSuggest(this.app, folderInputEl, 'Nutrition');

    let folderDirty = false;
    const commitFolderSetting = (fallbackToDefault: boolean) => {
      folderDirty = false;
      if (this.isUnloaded) return;
      const raw = folderInputEl.value.trim();
      if (!raw && !fallbackToDefault) return;
      const nextFolder = raw ? normalizePath(raw) : 'Nutrition';
      if (!raw && fallbackToDefault) {
        folderInputEl.value = nextFolder;
      }
      if (this.plugin.settings.storageFolder !== nextFolder) {
        this.plugin.settings.storageFolder = nextFolder;
        void this.plugin.saveSettings().catch((err) => {
          this.plugin.logger?.error('Error saving storage folder:', err);
        });
        this.plugin.dataManager.invalidateFileCache();
        this.plugin.refreshMacrosTables?.();
      }
    };

    const debouncedFolderSave = debounce(() => commitFolderSetting(false), 300, true);
    this.activeDebouncers.push({
      cancel: () => debouncedFolderSave.cancel(),
      flush: () => {
        if (folderDirty) commitFolderSetting(false);
      },
    });
    folderInputEl.addEventListener('input', () => {
      folderDirty = true;
      debouncedFolderSave();
    });
    folderInputEl.addEventListener('change', () => {
      debouncedFolderSave.cancel();
      commitFolderSetting(true);
    });
    folderInputEl.addEventListener('blur', () => {
      debouncedFolderSave.cancel();
      commitFolderSetting(true);
    });

    // Open newly created food note behavior
    new Setting(containerEl)
      .setName(t('settings.storage.openCreatedFoodNote'))
      .setDesc(t('settings.storage.openCreatedFoodNoteDesc'))
      .addDropdown((dropdown) => {
        dropdown
          .addOption('none', t('settings.storage.openCreatedFoodNoteNone'))
          .addOption('current-tab', t('settings.storage.openCreatedFoodNoteCurrentTab'))
          .addOption('new-tab', t('settings.storage.openCreatedFoodNoteNewTab'))
          .setValue(this.plugin.settings.openCreatedFoodNote || 'none')
          .onChange(async (value: string) => {
            if (value === 'none' || value === 'current-tab' || value === 'new-tab') {
              this.plugin.settings.openCreatedFoodNote = value;
              await this.plugin.saveSettings();
            }
          });
      });

    // =======================================
    // TEMPLATER INTEGRATION
    // =======================================
    new Setting(containerEl).setName(`🧩 ${t('settings.templater.title')}`).setHeading();

    const templaterAvailable = isTemplaterAvailable(this.app);
    const templaterStatusBanner = containerEl.createDiv({
      cls: templaterAvailable ? 'api-credentials-success' : 'api-credentials-warning',
      text: templaterAvailable
        ? t('settings.templater.available')
        : t('settings.templater.notInstalled'),
    });
    templaterStatusBanner.setAttribute('data-templater-status', String(templaterAvailable));

    const templatePathContainer = containerEl.createDiv({ cls: 'macros-templater-config' });

    const updateTemplatePathVisibility = () => {
      templatePathContainer.toggleClass('macros-u-hidden', !this.plugin.settings.templaterEnabled);
    };

    new Setting(containerEl)
      .setName(t('settings.templater.enable'))
      .setDesc(t('settings.templater.enableDesc'))
      .addToggle((toggle) => {
        toggle.setValue(this.plugin.settings.templaterEnabled).onChange(async (value: boolean) => {
          this.plugin.settings.templaterEnabled = value;
          await this.plugin.saveSettings();
          updateTemplatePathVisibility();
        });
      });

    // Move templatePathContainer after toggle so it appears cleanly below the toggle
    containerEl.appendChild(templatePathContainer);
    updateTemplatePathVisibility();

    const templatePathSetting = new Setting(templatePathContainer)
      .setName(t('settings.templater.templateFile'))
      .setDesc(t('settings.templater.templateFileDesc'));

    const templateInputEl = templatePathSetting.controlEl.createEl('input', {
      type: 'text',
      cls: 'folder-input-field templater-template-input',
      value: this.plugin.settings.templaterTemplatePath || '',
    });

    new FileSuggest(this.app, templateInputEl, t('settings.templater.templatePlaceholder'));

    const templateValidationEl = templatePathContainer.createDiv({
      cls: 'api-credentials-warning macros-u-hidden',
    });

    const updateTemplateValidation = (rawPath: string) => {
      const trimmed = rawPath.trim();
      if (!trimmed) {
        templateValidationEl.addClass('macros-u-hidden');
        return;
      }
      const resolved = resolveTemplateFile(this.app, trimmed);
      if (resolved) {
        templateValidationEl.addClass('macros-u-hidden');
      } else {
        templateValidationEl.setText(t('settings.templater.templateNotFound', { path: trimmed }));
        templateValidationEl.removeClass('macros-u-hidden');
      }
    };

    updateTemplateValidation(this.plugin.settings.templaterTemplatePath || '');

    const saveTemplatePath = () => {
      const raw = templateInputEl.value.trim();
      const nextPath = raw ? normalizePath(raw) : '';
      updateTemplateValidation(nextPath);
      if (this.plugin.settings.templaterTemplatePath !== nextPath) {
        this.plugin.settings.templaterTemplatePath = nextPath;
        void this.plugin.saveSettings();
      }
    };

    templateInputEl.addEventListener('input', saveTemplatePath);
    templateInputEl.addEventListener('change', saveTemplatePath);
    templateInputEl.addEventListener('blur', saveTemplatePath);

    // =======================================
    // FRONTMATTER PROPERTY ALIASES
    // =======================================
    this.renderPropertyAliasesSection(containerEl);

    // =======================================
    // NUTRITION TARGETS (Enhanced with kJ support)
    // =======================================
    new Setting(containerEl).setName(`🎯 ${t('settings.targets.title')}`).setHeading();

    let kcalInputRef: HTMLInputElement | null = null;
    let kjInputRef: HTMLInputElement | null = null;
    let proteinInputRef: HTMLInputElement | null = null;
    let fatInputRef: HTMLInputElement | null = null;
    let carbsInputRef: HTMLInputElement | null = null;

    const syncTargetInputsFromSettings = () => {
      if (kcalInputRef) {
        kcalInputRef.value = this.plugin.settings.dailyCaloriesTarget.toString();
      }
      if (kjInputRef) {
        kjInputRef.value = Math.round(
          convertEnergyUnit(this.plugin.settings.dailyCaloriesTarget, 'kcal', 'kJ')
        ).toString();
      }
      if (proteinInputRef) {
        proteinInputRef.value = this.plugin.settings.dailyProteinTarget.toString();
      }
      if (fatInputRef) {
        fatInputRef.value = this.plugin.settings.dailyFatTarget.toString();
      }
      if (carbsInputRef) {
        carbsInputRef.value = this.plugin.settings.dailyCarbsTarget.toString();
      }
    };

    // Macro Templates Dropdown
    new Setting(containerEl)
      .setName(t('settings.targets.templates.title'))
      .setDesc(t('settings.targets.templates.description'))
      .addDropdown((dropdown) => {
        dropdown
          .addOption('custom', t('settings.targets.templates.custom'))
          .addOption('keto', t('settings.targets.templates.keto'))
          .addOption('low-carb', t('settings.targets.templates.lowCarb'))
          .addOption('mediterranean', t('settings.targets.templates.mediterranean'))
          .addOption('balanced', t('settings.targets.templates.balanced'))
          .addOption('high-protein', t('settings.targets.templates.highProtein'))
          .addOption('plant-based', t('settings.targets.templates.plantBased'))
          .addOption('usda-men', t('settings.targets.templates.usdaMen'))
          .addOption('usda-women', t('settings.targets.templates.usdaWomen'))
          .addOption('athlete', t('settings.targets.templates.athlete'))
          .addOption('cutting', t('settings.targets.templates.cutting'))
          .addOption('bulking', t('settings.targets.templates.bulking'))
          .setValue('custom')
          .onChange(async (value: string) => {
            if (value !== 'custom') {
              await this.applyMacroTemplate(value);
              syncTargetInputsFromSettings();
              this.plugin.refreshMacrosTables?.();
            }
          });
      });

    // Add informational note about templates
    const templateInfo = containerEl.createDiv({ cls: 'macro-template-info' });
    templateInfo.createEl('p', {
      text: t('settings.targets.templates.info'),
    });

    // Add visual separator for manual target settings
    const targetsSection = containerEl.createDiv({ cls: 'nutrition-targets-section' });
    new Setting(targetsSection).setName(t('settings.targets.manualTitle')).setHeading();

    // Enhanced Calorie/Energy Target with bidirectional conversion
    const energyTargetContainer = targetsSection.createDiv({ cls: 'energy-target-container' });

    new Setting(energyTargetContainer)
      .setName(t('settings.targets.calories'))
      .setDesc(t('settings.targets.caloriesDesc'))
      .then((setting) => {
        // Create a custom control element for the dual inputs
        const controlContainer = setting.controlEl.createDiv({ cls: 'dual-energy-inputs' });

        // kcal input
        const kcalContainer = controlContainer.createDiv({ cls: 'energy-input-group' });
        kcalContainer.createEl('label', {
          text: 'kcal',
          cls: 'energy-input-label',
        });
        const kcalInput = kcalContainer.createEl('input', {
          type: 'number',
          cls: 'energy-input',
          attr: {
            placeholder: '2000',
            min: '0',
            step: '1',
          },
        });
        kcalInput.value = this.plugin.settings.dailyCaloriesTarget.toString();
        kcalInputRef = kcalInput;

        // kJ input
        const kjContainer = controlContainer.createDiv({ cls: 'energy-input-group' });
        kjContainer.createEl('label', {
          text: 'kJ',
          cls: 'energy-input-label',
        });
        const kjInput = kjContainer.createEl('input', {
          type: 'number',
          cls: 'energy-input',
          attr: {
            placeholder: '8368',
            min: '0',
            step: '1',
          },
        });
        // Calculate initial kJ value
        const initialKjValue = convertEnergyUnit(
          this.plugin.settings.dailyCaloriesTarget,
          'kcal',
          'kJ'
        );
        kjInput.value = Math.round(initialKjValue).toString();
        kjInputRef = kjInput;

        // Set up bidirectional conversion
        const setupEnergyConversion = () => {
          // Convert from kcal to kJ
          kcalInput.addEventListener('input', () => {
            const kcalValue = parseFloat(kcalInput.value);
            if (!isNaN(kcalValue) && kcalValue >= 0) {
              const kjValue = convertEnergyUnit(kcalValue, 'kcal', 'kJ');
              kjInput.value = Math.round(kjValue).toString();

              // Save the kcal value to settings & refresh live views
              this.plugin.settings.dailyCaloriesTarget = Math.round(kcalValue);
              void this.plugin.saveSettings();
              this.plugin.refreshMacrosTables?.();
            } else if (kcalInput.value === '') {
              kjInput.value = '';
            }
          });

          // Convert from kJ to kcal
          kjInput.addEventListener('input', () => {
            const kjValue = parseFloat(kjInput.value);
            if (!isNaN(kjValue) && kjValue >= 0) {
              const kcalValue = convertEnergyUnit(kjValue, 'kJ', 'kcal');
              kcalInput.value = Math.round(kcalValue).toString();

              // Save the kcal value to settings (we always store in kcal internally)
              this.plugin.settings.dailyCaloriesTarget = Math.round(kcalValue);
              void this.plugin.saveSettings();
              this.plugin.refreshMacrosTables?.();
            } else if (kjInput.value === '') {
              kcalInput.value = '';
            }
          });
        };

        setupEnergyConversion();
      });

    new Setting(targetsSection)
      .setName(t('settings.targets.protein'))
      .setDesc(t('settings.targets.proteinDesc'))
      .addText((text) => {
        proteinInputRef = text.inputEl;
        text
          .setValue(this.plugin.settings.dailyProteinTarget.toString())
          .onChange(async (value) => {
            const numValue = parseFloat(value);
            if (!isNaN(numValue) && numValue >= 0) {
              this.plugin.settings.dailyProteinTarget = Math.round(numValue);
              await this.plugin.saveSettings();
              this.plugin.refreshMacrosTables?.();
            }
          });
      });

    new Setting(targetsSection)
      .setName(t('settings.targets.fat'))
      .setDesc(t('settings.targets.fatDesc'))
      .addText((text) => {
        fatInputRef = text.inputEl;
        text.setValue(this.plugin.settings.dailyFatTarget.toString()).onChange(async (value) => {
          const numValue = parseFloat(value);
          if (!isNaN(numValue) && numValue >= 0) {
            this.plugin.settings.dailyFatTarget = Math.round(numValue);
            await this.plugin.saveSettings();
            this.plugin.refreshMacrosTables?.();
          }
        });
      });

    new Setting(targetsSection)
      .setName(t('settings.targets.carbs'))
      .setDesc(t('settings.targets.carbsDesc'))
      .addText((text) => {
        carbsInputRef = text.inputEl;
        text.setValue(this.plugin.settings.dailyCarbsTarget.toString()).onChange(async (value) => {
          const numValue = parseFloat(value);
          if (!isNaN(numValue) && numValue >= 0) {
            this.plugin.settings.dailyCarbsTarget = Math.round(numValue);
            await this.plugin.saveSettings();
            this.plugin.refreshMacrosTables?.();
          }
        });
      });

    // Energy Unit Setting
    new Setting(targetsSection)
      .setName(t('settings.display.energyUnit'))
      .setDesc(t('settings.display.energyUnitDesc'))
      .addDropdown((dropdown) =>
        dropdown
          .addOption('kcal', t('settings.display.energyUnitKcal'))
          .addOption('kJ', t('settings.display.energyUnitKj'))
          .setValue(this.plugin.settings.energyUnit)
          .onChange(async (value: string) => {
            if (value === 'kcal' || value === 'kJ') {
              this.plugin.settings.energyUnit = value;
              await this.plugin.saveSettings();
              this.plugin.refreshMacrosTables?.();
            }
          })
      );
  }

  /**
   * Render configurable frontmatter property aliases section (General tab).
   * Lets users map custom YAML property names (e.g. from Templater templates)
   * to the canonical property keys read by Macros.
   */
  private renderPropertyAliasesSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(`🏷️ ${t('settings.propertyAliases.title')}`).setHeading();

    containerEl.createEl('p', {
      text: t('settings.propertyAliases.description'),
      cls: 'setting-item-description',
    });

    const detailsEl = containerEl.createEl('details', {
      cls: 'macros-property-aliases-details',
    });
    const summaryEl = detailsEl.createEl('summary', {
      cls: 'macros-property-aliases-summary',
    });

    const updateSummaryText = () => {
      const count = countConfiguredAliases(this.plugin.settings.propertyAliases);
      summaryEl.setText(
        count > 0
          ? t('settings.propertyAliases.summaryCount', { count: String(count) })
          : t('settings.propertyAliases.summaryNone')
      );
    };
    updateSummaryText();

    const bodyEl = detailsEl.createDiv({ cls: 'macros-property-aliases-body' });

    // Toolbar: filter input + Reset all button
    const toolbarEl = bodyEl.createDiv({ cls: 'macros-property-aliases-toolbar' });
    const searchInput = toolbarEl.createEl('input', {
      type: 'search',
      cls: 'macros-property-aliases-search',
      attr: {
        placeholder: t('settings.propertyAliases.searchPlaceholder'),
        'aria-label': t('settings.propertyAliases.searchPlaceholder'),
      },
    });

    const resetAllBtn = toolbarEl.createEl('button', {
      type: 'button',
      text: t('settings.propertyAliases.resetAll'),
      cls: 'mod-warning macros-property-aliases-reset-all',
    });

    const listEl = bodyEl.createDiv({ cls: 'macros-property-aliases-list' });
    const rowEntries: Array<{
      rowEl: HTMLElement;
      groupEl: HTMLElement;
      searchText: string;
      inputEl: HTMLInputElement;
      clearBtn: HTMLButtonElement;
      key: string;
    }> = [];
    const groupEls: HTMLElement[] = [];

    const groups: { id: PropertyAliasGroup; labelKey: string }[] = [
      { id: 'macro', labelKey: 'settings.propertyAliases.groupMacros' },
      { id: 'serving', labelKey: 'settings.propertyAliases.groupServing' },
      { id: 'vitamin', labelKey: 'settings.propertyAliases.groupVitamins' },
      { id: 'mineral', labelKey: 'settings.propertyAliases.groupMinerals' },
      { id: 'other', labelKey: 'settings.propertyAliases.groupOther' },
    ];

    let aliasesDirty = false;
    const saveAliasesNow = async () => {
      if (this.isUnloaded) return;
      aliasesDirty = false;
      try {
        await this.plugin.saveSettings();
        if (this.isUnloaded) return;
        this.plugin.dataManager.invalidateFileCache();
        this.plugin.refreshMacrosTables?.();
        if (summaryEl.isConnected) {
          updateSummaryText();
        }
      } catch (err) {
        this.plugin.logger?.error('Error saving property aliases:', err);
      }
    };

    const debouncedPersistAliases = debounce(
      () => {
        void saveAliasesNow();
      },
      250,
      true
    );
    this.activeDebouncers.push({
      cancel: () => debouncedPersistAliases.cancel(),
      flush: () => {
        if (aliasesDirty) {
          void saveAliasesNow();
        }
      },
    });

    const persistAliases = () => {
      aliasesDirty = true;
      debouncedPersistAliases();
    };

    const checkAliasCollision = (currentKey: string, aliases: string[]): void => {
      for (const alias of aliases) {
        const lower = alias.toLowerCase();
        for (const [otherKey, otherAliases] of Object.entries(
          this.plugin.settings.propertyAliases
        )) {
          if (otherKey === currentKey || !Array.isArray(otherAliases)) continue;
          if (otherAliases.some((a) => a.toLowerCase() === lower)) {
            new Notice(
              `Alias "${alias}" is already assigned to "${otherKey}". Remove the duplicate to avoid conflicts.`
            );
            return;
          }
        }
      }
    };

    for (const group of groups) {
      const defs = READABLE_PROPERTY_DEFS.filter((d) => d.group === group.id);
      if (defs.length === 0) continue;

      const groupEl = listEl.createDiv({ cls: 'macros-property-aliases-group' });
      groupEls.push(groupEl);
      groupEl.createDiv({
        cls: 'macros-property-aliases-group-title',
        text: t(group.labelKey),
      });

      const rowsContainer = groupEl.createDiv({ cls: 'macros-property-aliases-rows' });

      for (const def of defs) {
        const currentAliases = this.plugin.settings.propertyAliases[def.key] || [];
        const rowEl = rowsContainer.createDiv({ cls: 'macros-property-alias-row' });
        rowEl.dataset.aliasKey = def.key;

        const headerEl = rowEl.createDiv({ cls: 'macros-property-alias-header' });
        headerEl.createSpan({
          cls: 'macros-property-alias-label',
          text: def.label,
        });
        headerEl.createEl('code', {
          cls: 'macros-property-alias-canonical',
          text: def.key,
          attr: { title: t('settings.propertyAliases.canonicalKey', { key: def.key }) },
        });

        const controlEl = rowEl.createDiv({ cls: 'macros-property-alias-control' });
        const inputEl = controlEl.createEl('input', {
          type: 'text',
          cls: 'macros-property-aliases-input',
          value: formatAliasInput(currentAliases),
          attr: {
            placeholder: t('settings.propertyAliases.inputPlaceholder'),
            'aria-label': def.label,
          },
        });

        const clearBtn = controlEl.createEl('button', {
          type: 'button',
          cls: 'clickable-icon macros-property-alias-clear',
          attr: {
            'aria-label': t('settings.propertyAliases.clearRow'),
            title: t('settings.propertyAliases.clearRow'),
          },
        });
        setIcon(clearBtn, 'x');

        const syncClearState = () => {
          const hasValue = inputEl.value.trim().length > 0;
          clearBtn.disabled = !hasValue;
          clearBtn.toggleClass('is-empty', !hasValue);
        };
        syncClearState();

        inputEl.addEventListener('input', () => {
          const parsed = parseAliasInput(inputEl.value);
          if (parsed.length > 0) {
            checkAliasCollision(def.key, parsed);
            this.plugin.settings.propertyAliases[def.key] = parsed;
          } else {
            delete this.plugin.settings.propertyAliases[def.key];
          }
          syncClearState();
          persistAliases();
        });

        clearBtn.addEventListener('click', () => {
          delete this.plugin.settings.propertyAliases[def.key];
          inputEl.value = '';
          syncClearState();
          persistAliases();
        });

        rowEntries.push({
          rowEl,
          groupEl,
          searchText: `${def.label} ${def.key}`.toLowerCase(),
          inputEl,
          clearBtn,
          key: def.key,
        });
      }
    }

    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      for (const entry of rowEntries) {
        const aliasText = (this.plugin.settings.propertyAliases[entry.key] || [])
          .join(' ')
          .toLowerCase();
        const matches = !q || entry.searchText.includes(q) || aliasText.includes(q);
        entry.rowEl.toggleClass('macros-u-hidden', !matches);
      }
      for (const groupEl of groupEls) {
        const anyVisible = Array.from(
          groupEl.querySelectorAll<HTMLElement>('[data-alias-key]')
        ).some((el) => !el.hasClass('macros-u-hidden'));
        groupEl.toggleClass('macros-u-hidden', !anyVisible);
      }
    });

    resetAllBtn.addEventListener('click', () => {
      this.plugin.settings.propertyAliases = {};
      for (const entry of rowEntries) {
        entry.inputEl.value = '';
        entry.clearBtn.disabled = true;
        entry.clearBtn.addClass('is-empty');
      }
      persistAliases();
      new Notice(t('settings.propertyAliases.resetAllDone'));
    });
  }

  /**
   * Apply a macro template to update daily nutrition targets
   */
  private async applyMacroTemplate(templateId: string): Promise<void> {
    const templates = this.getMacroTemplates();
    const template = templates[templateId];

    if (!template) {
      new Notice(t('settings.targets.templates.notFound'));
      return;
    }

    // Apply the template values
    this.plugin.settings.dailyCaloriesTarget = template.calories;
    this.plugin.settings.dailyProteinTarget = template.protein;
    this.plugin.settings.dailyFatTarget = template.fat;
    this.plugin.settings.dailyCarbsTarget = template.carbs;

    await this.plugin.saveSettings();

    new Notice(t('settings.targets.templates.applied', { name: template.name }));
  }

  /**
   * Get available macro templates with calculated values
   */
  private getMacroTemplates(): Record<
    string,
    {
      name: string;
      calories: number;
      protein: number;
      fat: number;
      carbs: number;
      description: string;
    }
  > {
    return {
      keto: {
        name: t('settings.targets.templates.ketoName'),
        calories: 2000,
        protein: 125, // 25% of 2000 kcal = 500 kcal / 4 = 125g
        fat: 156, // 70% of 2000 kcal = 1400 kcal / 9 = 155.6g
        carbs: 25, // 5% of 2000 kcal = 100 kcal / 4 = 25g
        description: t('settings.targets.templates.ketoDesc'),
      },
      'low-carb': {
        name: t('settings.targets.templates.lowCarbName'),
        calories: 2000,
        protein: 200, // 40% of 2000 kcal = 800 kcal / 4 = 200g
        fat: 89, // 40% of 2000 kcal = 800 kcal / 9 = 88.9g
        carbs: 100, // 20% of 2000 kcal = 400 kcal / 4 = 100g
        description: t('settings.targets.templates.lowCarbDesc'),
      },
      mediterranean: {
        name: t('settings.targets.templates.mediterraneanName'),
        calories: 2000,
        protein: 100, // 20% of 2000 kcal = 400 kcal / 4 = 100g
        fat: 78, // 35% of 2000 kcal = 700 kcal / 9 = 77.8g
        carbs: 225, // 45% of 2000 kcal = 900 kcal / 4 = 225g
        description: t('settings.targets.templates.mediterraneanDesc'),
      },
      balanced: {
        name: t('settings.targets.templates.balancedName'),
        calories: 2000,
        protein: 150, // 30% of 2000 kcal = 600 kcal / 4 = 150g
        fat: 67, // 30% of 2000 kcal = 600 kcal / 9 = 66.7g
        carbs: 200, // 40% of 2000 kcal = 800 kcal / 4 = 200g
        description: t('settings.targets.templates.balancedDesc'),
      },
      'high-protein': {
        name: t('settings.targets.templates.highProteinName'),
        calories: 2000,
        protein: 250, // 50% of 2000 kcal = 1000 kcal / 4 = 250g
        fat: 56, // 25% of 2000 kcal = 500 kcal / 9 = 55.6g
        carbs: 125, // 25% of 2000 kcal = 500 kcal / 4 = 125g
        description: t('settings.targets.templates.highProteinDesc'),
      },
      'plant-based': {
        name: t('settings.targets.templates.plantBasedName'),
        calories: 2000,
        protein: 100, // 20% of 2000 kcal = 400 kcal / 4 = 100g
        fat: 56, // 25% of 2000 kcal = 500 kcal / 9 = 55.6g
        carbs: 275, // 55% of 2000 kcal = 1100 kcal / 4 = 275g
        description: t('settings.targets.templates.plantBasedDesc'),
      },
      'usda-men': {
        name: t('settings.targets.templates.usdaMenName'),
        calories: 2500, // Higher calorie target for men
        protein: 156, // 25% of 2500 kcal = 625 kcal / 4 = 156g
        fat: 83, // 30% of 2500 kcal = 750 kcal / 9 = 83.3g
        carbs: 281, // 45% of 2500 kcal = 1125 kcal / 4 = 281g
        description: t('settings.targets.templates.usdaMenDesc'),
      },
      'usda-women': {
        name: t('settings.targets.templates.usdaWomenName'),
        calories: 2000, // Standard calorie target for women
        protein: 125, // 25% of 2000 kcal = 500 kcal / 4 = 125g
        fat: 67, // 30% of 2000 kcal = 600 kcal / 9 = 66.7g
        carbs: 225, // 45% of 2000 kcal = 900 kcal / 4 = 225g
        description: t('settings.targets.templates.usdaWomenDesc'),
      },
      athlete: {
        name: t('settings.targets.templates.athleteName'),
        calories: 2800, // Higher calories for athletes
        protein: 140, // 20% of 2800 kcal = 560 kcal / 4 = 140g
        fat: 78, // 25% of 2800 kcal = 700 kcal / 9 = 77.8g
        carbs: 385, // 55% of 2800 kcal = 1540 kcal / 4 = 385g
        description: t('settings.targets.templates.athleteDesc'),
      },
      cutting: {
        name: t('settings.targets.templates.cuttingName'),
        calories: 1800, // Lower calories for cutting
        protein: 203, // 45% of 1800 kcal = 810 kcal / 4 = 202.5g
        fat: 50, // 25% of 1800 kcal = 450 kcal / 9 = 50g
        carbs: 135, // 30% of 1800 kcal = 540 kcal / 4 = 135g
        description: t('settings.targets.templates.cuttingDesc'),
      },
      bulking: {
        name: t('settings.targets.templates.bulkingName'),
        calories: 3000, // Higher calories for bulking
        protein: 225, // 30% of 3000 kcal = 900 kcal / 4 = 225g
        fat: 83, // 25% of 3000 kcal = 750 kcal / 9 = 83.3g
        carbs: 338, // 45% of 3000 kcal = 1350 kcal / 4 = 337.5g
        description: t('settings.targets.templates.bulkingDesc'),
      },
    };
  }

  private renderDisplayTab(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(`⚙️ ${t('settings.display.title')}`).setHeading();

    new Setting(containerEl)
      .setName(t('settings.display.showSummaryRows'))
      .setDesc(t('settings.display.showSummaryRowsDesc'))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.showSummaryRows).onChange(async (value) => {
          this.plugin.settings.showSummaryRows = value;
          await this.plugin.saveSettings();
          this.plugin.refreshMacrosTables?.();
        })
      );

    new Setting(containerEl)
      .setName(t('settings.display.disableTooltips'))
      .setDesc(t('settings.display.disableTooltipsDesc'))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.disableTooltips).onChange(async (value) => {
          this.plugin.settings.disableTooltips = value;
          await this.plugin.saveSettings();
          this.plugin.refreshMacrosTables?.();
        })
      );

    new Setting(containerEl)
      .setName(t('settings.display.showCellPercentages'))
      .setDesc(t('settings.display.showCellPercentagesDesc'))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.showCellPercentages).onChange(async (value) => {
          this.plugin.settings.showCellPercentages = value;
          await this.plugin.saveSettings();
          this.plugin.refreshMacrosTables?.();
        })
      );

    // Updated Add to Macros Tab Order Setting with Sortable Component
    new Setting(containerEl)
      .setName(t('settings.display.addToMacrosTabOrder'))
      .setDesc(t('settings.display.addToMacrosTabOrderDesc'));

    // Clean up existing sortable component if it exists
    if (this.sortableTabOrder) {
      this.sortableTabOrder.unload();
    }

    // Mount below the setting header so it spans full width instead of crushing into a flex column
    const sortableHost = containerEl.createDiv({ cls: 'sortable-tab-order-host' });
    this.sortableTabOrder = new SortableTabOrder(this.plugin, sortableHost);
    this.sortableTabOrder.load();
    this.sortableTabOrder.create();

    // =======================================
    // PIE CHART CUSTOMIZATION
    // =======================================
    new Setting(containerEl).setName(`📊 ${t('settings.charts.title')}`).setHeading();

    // Protein Color Setting
    new Setting(containerEl)
      .setName(t('settings.charts.proteinColor'))
      .setDesc(t('settings.charts.proteinColorDesc'))
      .addColorPicker((colorPicker) => {
        colorPicker.setValue(this.plugin.settings.proteinColor).onChange(async (value) => {
          this.plugin.settings.proteinColor = value;
          await this.plugin.saveSettings();
          this.updateChartPreview();
          this.plugin.refreshMacrosTables?.();
        });
        return colorPicker;
      });

    // Fat Color Setting
    new Setting(containerEl)
      .setName(t('settings.charts.fatColor'))
      .setDesc(t('settings.charts.fatColorDesc'))
      .addColorPicker((colorPicker) => {
        colorPicker.setValue(this.plugin.settings.fatColor).onChange(async (value) => {
          this.plugin.settings.fatColor = value;
          await this.plugin.saveSettings();
          this.updateChartPreview();
          this.plugin.refreshMacrosTables?.();
        });
        return colorPicker;
      });

    // Carbs Color Setting
    new Setting(containerEl)
      .setName(t('settings.charts.carbsColor'))
      .setDesc(t('settings.charts.carbsColorDesc'))
      .addColorPicker((colorPicker) => {
        colorPicker.setValue(this.plugin.settings.carbsColor).onChange(async (value) => {
          this.plugin.settings.carbsColor = value;
          await this.plugin.saveSettings();
          this.updateChartPreview();
          this.plugin.refreshMacrosTables?.();
        });
        return colorPicker;
      });

    const previewContainer = containerEl.createDiv({ cls: 'macrospc-preview-container' });
    new Setting(previewContainer).setName(t('settings.charts.preview')).setHeading();

    // Create canvas with explicit dimensions
    const previewCanvas = previewContainer.createEl('canvas');
    previewCanvas.width = 300;
    previewCanvas.height = 300;
    previewCanvas.id = this.chartId;

    void this.initChartPreview(previewCanvas);
  }

  private renderFoodSourcesTab(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(`🔌 ${t('settings.api.title')}`).setHeading();

    const apiNotice = containerEl.createDiv({ cls: 'macrospc-api-notice' });
    apiNotice.createEl('p', {
      text: t('settings.api.description'),
    });

    // =======================================
    // FATSECRET API
    // =======================================
    new Setting(containerEl).setName(`${t('settings.api.fatSecretTitle')}`).setHeading();

    const fatSecretNotice = containerEl.createDiv({ cls: 'macrospc-api-notice' });
    fatSecretNotice.createEl('p', {
      text: t('settings.api.fatSecretSignupText'),
    });

    fatSecretNotice.createEl('a', {
      text: 'https://platform.fatsecret.com/platform-api',
      attr: { href: 'https://platform.fatsecret.com/platform-api', target: '_blank' },
    });

    // Dynamic check for FatSecret credentials (trims whitespace)
    const hasFatSecretCredentials = (): boolean =>
      Boolean(
        this.plugin.settings.fatSecretApiKey?.trim() &&
          this.plugin.settings.fatSecretApiSecret?.trim()
      );

    let fatSecretToggleRef: import('obsidian').ToggleComponent | null = null;
    const fatSecretStatusEl = containerEl.createDiv();

    // FatSecret Enable Toggle
    new Setting(containerEl)
      .setName(t('settings.api.fatSecretEnable'))
      .setDesc(t('settings.api.fatSecretEnableDesc'))
      .addToggle((toggle) => {
        fatSecretToggleRef = toggle;
        toggle
          .setValue(Boolean(this.plugin.settings.fatSecretEnabled && hasFatSecretCredentials()))
          .onChange(async (value) => {
            if (value && !hasFatSecretCredentials()) {
              new Notice(t('settings.api.fatSecretCredentialsRequired'));
              toggle.setValue(false);
              return;
            }
            this.plugin.settings.fatSecretEnabled = value;
            await this.plugin.saveSettings();
          });
      });

    const updateFatSecretStatusBanner = () => {
      fatSecretStatusEl.empty();
      if (!hasFatSecretCredentials()) {
        fatSecretStatusEl.className = 'setting-item-description api-credentials-warning';
        fatSecretStatusEl.createEl('p', { text: t('settings.api.fatSecretNotConfigured') });
        if (this.plugin.settings.fatSecretEnabled) {
          this.plugin.settings.fatSecretEnabled = false;
          void this.plugin.saveSettings();
        }
        if (fatSecretToggleRef && fatSecretToggleRef.getValue()) {
          fatSecretToggleRef.setValue(false);
        }
      } else {
        fatSecretStatusEl.className = 'setting-item-description api-credentials-success';
        fatSecretStatusEl.createEl('p', { text: t('settings.api.fatSecretConfigured') });
        if (fatSecretToggleRef && this.plugin.settings.fatSecretEnabled) {
          fatSecretToggleRef.setValue(true);
        }
      }
    };
    // Place status banner below toggle
    containerEl.appendChild(fatSecretStatusEl);
    updateFatSecretStatusBanner();

    new Setting(containerEl)
      .setName(t('settings.api.key'))
      .setDesc(t('settings.api.keyDesc'))
      .addText((text) => {
        text
          .setPlaceholder(t('settings.api.keyPlaceholder'))
          .setValue(this.plugin.settings.fatSecretApiKey)
          .onChange(async (value) => {
            this.plugin.settings.fatSecretApiKey = value.trim();
            await this.plugin.saveSettings();
            // Update status banner in place without destroying focused inputs
            updateFatSecretStatusBanner();
          });
      });

    new Setting(containerEl)
      .setName(t('settings.api.secret'))
      .setDesc(t('settings.api.secretDesc'))
      .addText((text) => {
        text
          .setPlaceholder(t('settings.api.secretPlaceholder'))
          .setValue(this.plugin.settings.fatSecretApiSecret)
          .onChange(async (value) => {
            this.plugin.settings.fatSecretApiSecret = value.trim();
            await this.plugin.saveSettings();
            // Update status banner in place without destroying focused inputs
            updateFatSecretStatusBanner();
          });
      });

    // FatSecret Test connection section
    new Setting(containerEl)
      .setName(t('settings.api.testFatSecretConnection'))
      .setDesc(t('settings.api.testFatSecretConnectionDesc'))
      .addButton((button) => {
        button.setButtonText(t('settings.api.testConnection')).onClick(async () => {
          try {
            if (!hasFatSecretCredentials()) {
              new Notice(t('settings.api.fatSecretCredentialsRequired'));
              return;
            }

            new Notice(t('food.search.searching'));
            const results = await fetchFoodData(
              this.plugin.app,
              'apple',
              0,
              1,
              this.plugin.settings.fatSecretApiKey.trim(),
              this.plugin.settings.fatSecretApiSecret.trim()
            );
            if (results.length > 0) {
              new Notice(t('notifications.testConnectionSuccess'));
            } else {
              new Notice(t('notifications.testConnectionFailed'));
            }
          } catch (error) {
            this.plugin.logger.error('Error during FatSecret test connection:', error);
            new Notice(t('notifications.testConnectionFailed'));
          }
        });
      });

    // =======================================
    // USDA API
    // =======================================
    new Setting(containerEl).setName(`${t('settings.api.usdaTitle')}`).setHeading();

    const usdaNotice = containerEl.createDiv({ cls: 'macrospc-api-notice' });
    usdaNotice.createEl('p', {
      text: t('settings.api.usdaDescription'),
    });

    usdaNotice.createEl('p', {
      text: t('settings.api.usdaSignupText'),
    });

    usdaNotice.createEl('a', {
      text: 'https://fdc.nal.usda.gov/api-guide.html',
      attr: { href: 'https://fdc.nal.usda.gov/api-guide.html', target: '_blank' },
    });

    const hasUsdaCredentials = (): boolean => Boolean(this.plugin.settings.usdaApiKey?.trim());

    let usdaToggleRef: import('obsidian').ToggleComponent | null = null;
    const usdaStatusEl = containerEl.createDiv();

    // USDA Enable Toggle
    new Setting(containerEl)
      .setName(t('settings.api.usdaEnable'))
      .setDesc(t('settings.api.usdaEnableDesc'))
      .addToggle((toggle) => {
        usdaToggleRef = toggle;
        toggle
          .setValue(Boolean(this.plugin.settings.usdaEnabled && hasUsdaCredentials()))
          .onChange(async (value) => {
            if (value && !hasUsdaCredentials()) {
              new Notice(t('settings.api.usdaCredentialsRequired'));
              toggle.setValue(false);
              return;
            }
            this.plugin.settings.usdaEnabled = value;
            await this.plugin.saveSettings();
          });
      });

    const updateUsdaStatusBanner = () => {
      usdaStatusEl.empty();
      if (!hasUsdaCredentials()) {
        usdaStatusEl.className = 'setting-item-description api-credentials-warning';
        usdaStatusEl.createEl('p', { text: t('settings.api.usdaNotConfigured') });
        if (this.plugin.settings.usdaEnabled) {
          this.plugin.settings.usdaEnabled = false;
          void this.plugin.saveSettings();
        }
        if (usdaToggleRef && usdaToggleRef.getValue()) {
          usdaToggleRef.setValue(false);
        }
      } else {
        usdaStatusEl.className = 'setting-item-description api-credentials-success';
        usdaStatusEl.createEl('p', { text: t('settings.api.usdaConfigured') });
        if (usdaToggleRef && this.plugin.settings.usdaEnabled) {
          usdaToggleRef.setValue(true);
        }
      }
    };
    containerEl.appendChild(usdaStatusEl);
    updateUsdaStatusBanner();

    new Setting(containerEl)
      .setName(t('settings.api.usdaKey'))
      .setDesc(t('settings.api.usdaKeyDesc'))
      .addText((text) => {
        text
          .setPlaceholder(t('settings.api.usdaKeyPlaceholder'))
          .setValue(this.plugin.settings.usdaApiKey)
          .onChange(async (value) => {
            this.plugin.settings.usdaApiKey = value.trim();
            await this.plugin.saveSettings();
            // Update status banner in place without stealing input focus
            updateUsdaStatusBanner();
          });
      });

    // USDA Test connection section
    new Setting(containerEl)
      .setName(t('settings.api.testUsdaConnection'))
      .setDesc(t('settings.api.testUsdaConnectionDesc'))
      .addButton((button) => {
        button.setButtonText(t('settings.api.testConnection')).onClick(async () => {
          try {
            if (!hasUsdaCredentials()) {
              new Notice(t('settings.api.usdaCredentialsRequired'));
              return;
            }

            new Notice(t('food.search.searching'));
            const { searchFoods } = await import('../core/usda');
            const results = await searchFoods(
              this.plugin.app,
              'apple',
              0,
              1,
              this.plugin.settings.usdaApiKey.trim()
            );
            if (results.length > 0) {
              new Notice(t('notifications.testConnectionSuccess'));
            } else {
              new Notice(t('notifications.testConnectionFailed'));
            }
          } catch (error) {
            this.plugin.logger.error('Error during USDA test connection:', error);
            new Notice(t('notifications.testConnectionFailed'));
          }
        });
      });

    // =======================================
    // OPEN FOOD FACTS API
    // =======================================
    new Setting(containerEl).setName(`${t('settings.api.openFoodFactsTitle')}`).setHeading();

    const offNotice = containerEl.createDiv({ cls: 'macrospc-api-notice' });
    offNotice.createEl('p', {
      text: t('settings.api.openFoodFactsDescription'),
    });

    offNotice.createEl('p', {
      text: t('settings.api.openFoodFactsInfo'),
    });

    offNotice.createEl('a', {
      text: t('settings.api.openFoodFactsLearnMore'),
      attr: { href: 'https://world.openfoodfacts.org', target: '_blank' },
    });

    // Connection status indicator (updated in place without scroll jump)
    const statusContainer = containerEl.createDiv({ cls: 'off-status-container' });

    const updateOffStatusBanner = () => {
      statusContainer.empty();
      if (this.plugin.settings.openFoodFactsEnabled) {
        const successDiv = statusContainer.createDiv({
          cls: 'setting-item-description api-credentials-success',
        });
        successDiv.createEl('p', {
          text: t('settings.api.openFoodFactsEnabled'),
        });
      } else {
        const disabledDiv = statusContainer.createDiv({
          cls: 'setting-item-description api-credentials-warning',
        });
        disabledDiv.createEl('p', {
          text: t('settings.api.openFoodFactsDisabled'),
        });
      }
    };
    updateOffStatusBanner();

    // Open Food Facts Enable Toggle with better description
    new Setting(containerEl)
      .setName(t('settings.api.openFoodFactsEnable'))
      .setDesc(t('settings.api.openFoodFactsEnableDesc'))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.openFoodFactsEnabled).onChange(async (value) => {
          this.plugin.settings.openFoodFactsEnabled = value;
          await this.plugin.saveSettings();
          updateOffStatusBanner();
        })
      );

    // Enhanced language preference setting with better descriptions
    new Setting(containerEl)
      .setName(t('settings.api.openFoodFactsLanguage'))
      .setDesc(t('settings.api.openFoodFactsLanguageDesc'))
      .addDropdown((dropdown) => {
        dropdown
          .addOption('auto', t('settings.api.openFoodFactsLanguageAuto'))
          .addOption('en', t('settings.api.openFoodFactsLanguageEn'))
          .addOption('fr', t('settings.api.openFoodFactsLanguageFr'))
          .addOption('de', t('settings.api.openFoodFactsLanguageDe'))
          .addOption('es', t('settings.api.openFoodFactsLanguageEs'))
          .addOption('it', t('settings.api.openFoodFactsLanguageIt'))
          .addOption('pt', t('settings.api.openFoodFactsLanguagePt'))
          .addOption('zh', t('settings.api.openFoodFactsLanguageZh'))
          .addOption('ja', t('settings.api.openFoodFactsLanguageJa'))
          .addOption('ko', t('settings.api.openFoodFactsLanguageKo'))
          .addOption('ru', t('settings.api.openFoodFactsLanguageRu'))
          .addOption('ar', t('settings.api.openFoodFactsLanguageAr'))
          .setValue(this.plugin.settings.openFoodFactsLanguage)
          .onChange(async (value: string) => {
            this.plugin.settings.openFoodFactsLanguage = value;
            await this.plugin.saveSettings();
          });
      });

    // Enhanced data quality filter with better explanations
    new Setting(containerEl)
      .setName(t('settings.api.openFoodFactsDataQuality'))
      .setDesc(t('settings.api.openFoodFactsDataQualityDesc'))
      .addDropdown((dropdown) => {
        dropdown
          .addOption('all', t('settings.api.openFoodFactsDataQualityAll'))
          .addOption('medium', t('settings.api.openFoodFactsDataQualityMedium'))
          .addOption('high', t('settings.api.openFoodFactsDataQualityHigh'))
          .setValue(this.plugin.settings.openFoodFactsDataQualityFilter)
          .onChange(async (value: 'all' | 'medium' | 'high') => {
            this.plugin.settings.openFoodFactsDataQualityFilter = value;
            await this.plugin.saveSettings();
          });
      });

    // Test connection
    new Setting(containerEl)
      .setName(t('settings.api.testOpenFoodFactsConnection'))
      .setDesc(t('settings.api.testOpenFoodFactsConnectionDesc'))
      .addButton((button) => {
        button.setButtonText(t('settings.api.testConnection')).onClick(async () => {
          try {
            if (!this.plugin.settings.openFoodFactsEnabled) {
              new Notice(t('settings.api.openFoodFactsNotEnabled'));
              return;
            }

            new Notice(t('food.search.searching'));

            // Import and test Open Food Facts search with better error handling
            const { searchOpenFoodFacts } = await import('../core/openFoodFacts');

            // Get user's locale for testing
            const userLocale = this.plugin.i18nManager?.getCurrentLocale() || 'en';
            const offLanguage =
              this.plugin.settings.openFoodFactsLanguage === 'auto'
                ? userLocale
                : this.plugin.settings.openFoodFactsLanguage;

            this.plugin.logger.debug('Testing OFF connection with:', {
              query: 'apple',
              language: offLanguage,
              userLocale,
            });

            const results = await searchOpenFoodFacts(
              this.plugin.app,
              'apple',
              0,
              5, // Test with smaller number
              offLanguage,
              { throwOnError: true }
            );

            this.plugin.logger.debug('OFF test results:', results);

            if (results.length > 0) {
              new Notice(
                t('settings.api.openFoodFactsTestSuccess', { count: results.length.toString() })
              );

              // Show some details about the first result for debugging
              const firstResult = results[0];
              this.plugin.logger.debug('First result details:', {
                name: firstResult.productName,
                source: firstResult.source,
                quality: firstResult.dataQuality,
                calories: firstResult.calories,
              });
            } else {
              new Notice(t('settings.api.openFoodFactsTestNoResults'));
            }
          } catch (error) {
            console.error('Error during Open Food Facts test connection:', error);
            if ((error as Error).message?.includes('CORS')) {
              new Notice(t('settings.api.openFoodFactsTestCORSError'));
            } else if ((error as Error).message?.includes('network')) {
              new Notice(t('settings.api.openFoodFactsTestNetworkError'));
            } else if ((error as Error).message?.includes('timeout')) {
              new Notice(t('settings.api.openFoodFactsTestTimeoutError'));
            } else {
              new Notice(
                t('settings.api.openFoodFactsTestError', {
                  error: error instanceof Error ? error.message : String(error),
                })
              );
            }
          }
        });
      });

    // Security note for all APIs
    containerEl.createEl('p', {
      text: t('settings.api.securityNote'),
      cls: 'note-text',
    });
  }

  private renderMealTemplatesTab(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(`🍽️ ${t('settings.meals.title')}`).setHeading();

    containerEl.createEl('p', {
      text: t('settings.meals.description'),
      cls: 'setting-item-description',
    });

    new Setting(containerEl)
      .setName(t('settings.meals.create'))
      .setDesc(t('settings.meals.createDesc'))
      .addButton((btn) => {
        btn.setButtonText(t('settings.meals.addButton')).onClick((evt) => {
          evt.preventDefault();
          evt.stopPropagation();
          new AddMealTemplateModal(this.plugin).open();
        });
      });

    if (this.plugin.settings.mealTemplates.length === 0) {
      containerEl.createDiv({
        text: t('settings.meals.noTemplates'),
        cls: 'no-templates-message',
      });
    } else {
      const templateContainer = containerEl.createDiv({ cls: 'meal-templates-container' });
      this.plugin.settings.mealTemplates.forEach((meal) => {
        new Setting(templateContainer)
          .setName(meal.name)
          .setDesc(meal.items?.length > 0 ? meal.items.join(', ') : t('settings.meals.noItems'))
          .addButton((editBtn) => {
            editBtn
              .setButtonText(t('general.edit'))
              .setCta()
              .onClick((evt) => {
                evt.preventDefault();
                evt.stopPropagation();
                new EditMealTemplateModal(this.plugin, meal).open();
              });
          })
          .addButton((removeBtn) => {
            removeBtn
              .setButtonText(t('general.remove'))
              .then((b) => b.buttonEl.addClass('mod-warning'))
              .onClick(async () => {
                this.plugin.settings.mealTemplates = this.plugin.settings.mealTemplates.filter(
                  (m) => m.name !== meal.name
                );
                await this.plugin.saveSettings();
                this.displayPreservingScroll();
              });
          });
      });
    }
  }

  private renderFoodTolerancesTab(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(`🚨 ${t('settings.tolerances.title')}`).setHeading();

    containerEl.createEl('p', {
      text: t('settings.tolerances.description'),
      cls: 'setting-item-description',
    });

    // Add a new food tolerance directly from settings
    let newToleranceFoodName = '';
    const addToleranceSetting = new Setting(containerEl)
      .setName(t('settings.tolerances.addTitle'))
      .setDesc(t('settings.tolerances.addDesc'));

    addToleranceSetting.addText((text) => {
      text.setPlaceholder(t('settings.tolerances.foodNamePlaceholder')).onChange((value) => {
        newToleranceFoodName = value.trim();
      });
    });

    addToleranceSetting.addButton((btn) => {
      btn
        .setButtonText(t('settings.tolerances.addButton'))
        .setCta()
        .onClick(() => {
          const foodName = newToleranceFoodName.trim();
          if (!foodName) {
            new Notice(t('settings.tolerances.foodNameRequired'));
            return;
          }
          const key = foodName.toLowerCase();
          const existing = this.plugin.settings.foodTolerances[key] || null;
          new ToleranceModal(
            this.app,
            this.plugin,
            existing,
            'food-item',
            foodName,
            async (toleranceData) => {
              if (toleranceData === null) {
                delete this.plugin.settings.foodTolerances[key];
              } else {
                this.plugin.settings.foodTolerances[key] = toleranceData;
              }
              await this.plugin.saveSettings();
              this.plugin.refreshMacrosTables?.();
              this.displayPreservingScroll();
            }
          ).open();
        });
    });

    // Display existing tolerances
    const tolerancesContainer = containerEl.createDiv({ cls: 'tolerances-container' });

    const tolerances = this.plugin.settings.foodTolerances || {};
    const toleranceEntries = Object.entries(tolerances);

    if (toleranceEntries.length === 0) {
      tolerancesContainer.createDiv({
        text: t('settings.tolerances.noTolerances'),
        cls: 'no-tolerances-message',
      });
    } else {
      toleranceEntries.forEach(([foodName, toleranceData]) => {
        const toleranceItem = tolerancesContainer.createDiv({ cls: 'tolerance-item' });

        const toleranceHeader = toleranceItem.createDiv({ cls: 'tolerance-header' });

        toleranceHeader.createSpan({
          cls: 'tolerance-icon',
          text: toleranceData.severity,
        });

        toleranceHeader.createSpan({
          cls: 'tolerance-name',
          text: foodName.charAt(0).toUpperCase() + foodName.slice(1),
        });

        const toleranceActions = toleranceHeader.createDiv({ cls: 'tolerance-actions' });

        const editBtn = toleranceActions.createEl('button', {
          text: t('general.edit'),
          cls: 'mod-button mod-cta',
        });

        const removeBtn = toleranceActions.createEl('button', {
          text: t('general.remove'),
          cls: 'mod-button mod-warning',
        });

        // Add symptoms display
        if (toleranceData.symptoms) {
          toleranceItem.createDiv({
            cls: 'tolerance-symptoms',
            text: toleranceData.symptoms,
          });
        }

        // Add date added (guard invalid/missing timestamps)
        const parsedDate = toleranceData.dateAdded ? new Date(toleranceData.dateAdded) : null;
        if (parsedDate && !Number.isNaN(parsedDate.getTime())) {
          toleranceItem.createDiv({
            cls: 'tolerance-date',
            text: t('settings.tolerances.dateAdded', {
              date: parsedDate.toLocaleDateString(),
            }),
          });
        }

        // Edit button handler
        editBtn.addEventListener('click', () => {
          new ToleranceModal(
            this.app,
            this.plugin,
            toleranceData,
            'food-item',
            foodName,
            async (updated) => {
              if (updated === null) {
                delete this.plugin.settings.foodTolerances[foodName];
              } else {
                this.plugin.settings.foodTolerances[foodName] = updated;
              }
              await this.plugin.saveSettings();
              this.plugin.refreshMacrosTables?.();
              this.displayPreservingScroll();
            }
          ).open();
        });

        // Remove button handler
        removeBtn.addEventListener('click', () => {
          delete this.plugin.settings.foodTolerances[foodName];
          void this.plugin.saveSettings();
          this.plugin.refreshMacrosTables?.();
          this.displayPreservingScroll();
          new Notice(t('settings.tolerances.toleranceRemoved', { foodName }));
        });
      });
    }

    // Clear all tolerances button (only show if there are tolerances)
    if (toleranceEntries.length > 0) {
      new Setting(containerEl)
        .setName(t('settings.tolerances.clearAll'))
        .setDesc(t('settings.tolerances.clearAllDesc'))
        .addButton((btn) => {
          btn
            .setButtonText(t('settings.tolerances.clearAllButton'))
            .then((b) => b.buttonEl.addClass('mod-warning'))
            .onClick(async () => {
              this.plugin.settings.foodTolerances = {};
              await this.plugin.saveSettings();
              this.plugin.refreshMacrosTables?.();
              this.displayPreservingScroll();
              new Notice(t('settings.tolerances.allTolerancesCleared'));
            });
        });
    }
  }

  private renderMicronutrientsTab(containerEl: HTMLElement): void {
    const profile: MicronutrientProfile = this.plugin.settings.micronutrientProfile;
    const overrides = this.plugin.settings.micronutrientTargets || {};

    new Setting(containerEl).setName(`💊 ${t('settings.micronutrients.title')}`).setHeading();

    containerEl.createEl('p', {
      text: t('settings.micronutrients.description'),
      cls: 'setting-item-description',
    });

    // =======================================
    // MASTER ENABLE TOGGLE
    // =======================================
    new Setting(containerEl)
      .setName(t('settings.micronutrients.enable'))
      .setDesc(t('settings.micronutrients.enableDesc'))
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.micronutrientTrackingEnabled)
          .onChange(async (value) => {
            this.plugin.settings.micronutrientTrackingEnabled = value;
            await this.plugin.saveSettings();
            this.plugin.refreshMacrosTables?.();
            this.display();
          });
      });

    // When tracking is disabled, hide the rest of the configuration
    if (!this.plugin.settings.micronutrientTrackingEnabled) {
      containerEl.createEl('p', {
        text: t('settings.micronutrients.disabledNote'),
        cls: 'setting-item-description',
      });
      return;
    }

    // =======================================
    // PERSONAL PROFILE
    // =======================================
    new Setting(containerEl).setName(t('settings.micronutrients.profileTitle')).setHeading();

    containerEl.createEl('p', {
      text: t('settings.micronutrients.profileDesc'),
      cls: 'setting-item-description',
    });

    new Setting(containerEl)
      .setName(t('settings.micronutrients.sex'))
      .setDesc(t('settings.micronutrients.sexDesc'))
      .addDropdown((dropdown) => {
        dropdown
          .addOption('male', t('settings.micronutrients.sexMale'))
          .addOption('female', t('settings.micronutrients.sexFemale'))
          .setValue(profile.sex)
          .onChange(async (value: string) => {
            if (value === 'male' || value === 'female') {
              profile.sex = value;
              // Life stage only applies to female profiles
              if (value === 'male') {
                profile.lifeStage = 'none';
              }
              await this.plugin.saveSettings();
              this.plugin.refreshMacrosTables?.();
              this.displayPreservingScroll();
            }
          });
      });

    new Setting(containerEl)
      .setName(t('settings.micronutrients.age'))
      .setDesc(t('settings.micronutrients.ageDesc'))
      .addText((text) => {
        text
          .setValue(profile.age.toString())
          .setPlaceholder('30')
          .onChange(async (value) => {
            const numValue = parseFloat(value);
            if (!isNaN(numValue) && numValue >= 0 && numValue <= 120) {
              profile.age = numValue;
              await this.plugin.saveSettings();
              // Refresh recommended values without losing focus too aggressively
              this.refreshMicronutrientRecommendations(containerEl);
            }
          });
      });

    // Life stage only relevant for female profiles
    if (profile.sex === 'female') {
      new Setting(containerEl)
        .setName(t('settings.micronutrients.lifeStage'))
        .setDesc(t('settings.micronutrients.lifeStageDesc'))
        .addDropdown((dropdown) => {
          dropdown
            .addOption('none', t('settings.micronutrients.lifeStageNone'))
            .addOption('pregnancy', t('settings.micronutrients.lifeStagePregnancy'))
            .addOption('lactation', t('settings.micronutrients.lifeStageLactation'))
            .setValue(profile.lifeStage)
            .onChange(async (value: string) => {
              if (value === 'none' || value === 'pregnancy' || value === 'lactation') {
                profile.lifeStage = value;
                await this.plugin.saveSettings();
                this.plugin.refreshMacrosTables?.();
                this.displayPreservingScroll();
              }
            });
        });
    }

    // Show the resolved life-stage group so the user understands the basis of defaults
    const group = resolveLifeStageGroup(profile);
    const groupInfo = containerEl.createDiv({ cls: 'micronutrient-profile-info' });
    groupInfo.createEl('p', {
      text: t('settings.micronutrients.basisNote', { group: this.formatLifeStageGroup(group) }),
      cls: 'setting-item-description',
    });

    // =======================================
    // PINNED MICRONUTRIENTS
    // =======================================
    // Pin state is changed per nutrient in the targets list below. Buttons are
    // updated in place (no full re-render) so the long list keeps its scroll
    // position while the user pins several nutrients in a row.
    const pinButtonUpdaters = new Map<string, () => void>();

    new Setting(containerEl).setName(t('settings.micronutrients.pinnedTitle')).setHeading();

    containerEl.createEl('p', {
      text: t('settings.micronutrients.pinnedDesc'),
      cls: 'setting-item-description',
    });

    const pinnedSummary = new Setting(containerEl).setName(
      t('settings.micronutrients.pinnedCurrent')
    );

    let unpinAllBtnRef: import('obsidian').ButtonComponent | null = null;

    const updatePinnedSummary = () => {
      const pinned = getPinnedMicronutrientKeys(this.plugin.settings.pinnedMicronutrients);
      pinnedSummary.setDesc(
        pinned.length > 0
          ? pinned.map((key) => MICRONUTRIENT_MAP[key].label).join(', ')
          : t('settings.micronutrients.pinnedNone')
      );
      unpinAllBtnRef?.setDisabled(pinned.length === 0);
    };

    pinnedSummary.addButton((btn) => {
      unpinAllBtnRef = btn;
      btn.setButtonText(t('settings.micronutrients.unpinAll')).onClick(async () => {
        this.plugin.settings.pinnedMicronutrients = [];
        await this.plugin.saveSettings();
        this.plugin.refreshMacrosTables?.();
        pinButtonUpdaters.forEach((update) => update());
        updatePinnedSummary();
      });
    });
    updatePinnedSummary();

    // =======================================
    // TARGETS
    // =======================================
    new Setting(containerEl).setName(t('settings.micronutrients.targetsTitle')).setHeading();

    containerEl.createEl('p', {
      text: t('settings.micronutrients.targetsDesc'),
      cls: 'setting-item-description',
    });

    // Reset all overrides
    new Setting(containerEl)
      .setName(t('settings.micronutrients.resetAll'))
      .setDesc(t('settings.micronutrients.resetAllDesc'))
      .addButton((btn) => {
        btn
          .setButtonText(t('settings.micronutrients.resetAllButton'))
          .then((b) => b.buttonEl.addClass('mod-warning'))
          .onClick(async () => {
            this.plugin.settings.micronutrientTargets = {};
            await this.plugin.saveSettings();
            this.plugin.refreshMacrosTables?.();
            this.displayPreservingScroll();
            new Notice(t('settings.micronutrients.resetAllDone'));
          });
      });

    const targetsContainer = containerEl.createDiv({ cls: 'micronutrient-targets-container' });

    const categories: { id: MicronutrientCategory; labelKey: string }[] = [
      { id: 'vitamin', labelKey: 'settings.micronutrients.categoryVitamins' },
      { id: 'mineral', labelKey: 'settings.micronutrients.categoryMinerals' },
      { id: 'other', labelKey: 'settings.micronutrients.categoryOther' },
    ];

    for (const category of categories) {
      const nutrients = MICRONUTRIENTS.filter((n) => n.category === category.id);
      if (nutrients.length === 0) continue;

      new Setting(targetsContainer).setName(t(category.labelKey)).setHeading();

      for (const def of nutrients) {
        const recommended = getRecommendedValue(def, profile);
        const override = overrides[def.key];
        const hasOverride = override != null && Number.isFinite(override);
        const effective = hasOverride ? override : recommended;

        const recommendedText =
          recommended != null
            ? t('settings.micronutrients.recommendedValue', {
                value: recommended.toString(),
                unit: def.unit,
              })
            : t('settings.micronutrients.noRecommendation');

        const limitNote = def.isLimit ? ` ${t('settings.micronutrients.limitNote')}` : '';

        const setting = new Setting(targetsContainer)
          .setName(`${def.label} (${def.unit})`)
          .setDesc(recommendedText + limitNote);

        setting.settingEl.dataset.microKey = def.key;

        let rowTextInput: HTMLInputElement | null = null;

        setting.addText((text) => {
          rowTextInput = text.inputEl;
          text
            .setPlaceholder(recommended != null ? recommended.toString() : '')
            .setValue(effective != null && hasOverride ? effective.toString() : '')
            .onChange(async (value) => {
              const trimmed = value.trim();
              const currentRecommended = getRecommendedValue(
                def,
                this.plugin.settings.micronutrientProfile
              );
              if (trimmed === '') {
                // Empty => revert to recommended default
                delete this.plugin.settings.micronutrientTargets[def.key];
                text.inputEl.classList.toggle(
                  'micronutrient-input-default',
                  currentRecommended != null
                );
              } else {
                const numValue = parseFloat(trimmed);
                if (Number.isFinite(numValue) && numValue >= 0) {
                  this.plugin.settings.micronutrientTargets[def.key] = numValue;
                  text.inputEl.classList.remove('micronutrient-input-default');
                }
              }
              await this.plugin.saveSettings();
              this.plugin.refreshMacrosTables?.();
            });
          // When not overridden, show the recommended value as a faint placeholder only
          if (!hasOverride && recommended != null) {
            text.inputEl.classList.add('micronutrient-input-default');
          }
        });

        // Per-row reset to recommended (recomputes recommendation from current profile)
        setting.addExtraButton((btn) => {
          btn
            .setIcon('rotate-ccw')
            .setTooltip(t('settings.micronutrients.resetToRecommended'))
            .onClick(async () => {
              delete this.plugin.settings.micronutrientTargets[def.key];
              const currentRecommended = getRecommendedValue(
                def,
                this.plugin.settings.micronutrientProfile
              );
              if (rowTextInput) {
                rowTextInput.value = '';
                rowTextInput.placeholder =
                  currentRecommended != null ? currentRecommended.toString() : '';
                rowTextInput.classList.toggle(
                  'micronutrient-input-default',
                  currentRecommended != null
                );
              }
              await this.plugin.saveSettings();
              this.plugin.refreshMacrosTables?.();
            });
        });

        // Pin / unpin this nutrient
        setting.addExtraButton((btn) => {
          btn.extraSettingsEl.addClass('micronutrient-pin-btn');
          const applyPinState = () => {
            const isPinned = this.plugin.settings.pinnedMicronutrients.includes(def.key);
            btn
              .setIcon('pin')
              .setTooltip(
                t(isPinned ? 'settings.micronutrients.unpin' : 'settings.micronutrients.pin')
              );
            btn.extraSettingsEl.toggleClass('is-active', isPinned);
            btn.extraSettingsEl.setAttr('aria-pressed', isPinned ? 'true' : 'false');
          };
          applyPinState();
          pinButtonUpdaters.set(def.key, applyPinState);

          btn.onClick(async () => {
            const current = getPinnedMicronutrientKeys(this.plugin.settings.pinnedMicronutrients);
            this.plugin.settings.pinnedMicronutrients = current.includes(def.key)
              ? current.filter((key) => key !== def.key)
              : getPinnedMicronutrientKeys([...current, def.key]);
            await this.plugin.saveSettings();
            this.plugin.refreshMacrosTables?.();
            applyPinState();
            updatePinnedSummary();
          });
        });
      }
    }
  }

  /**
   * Update the recommended-value descriptions in the micronutrient targets list
   * in place (used when the age field changes, to avoid a full re-render that
   * would steal focus from the age input).
   */
  private refreshMicronutrientRecommendations(containerEl: HTMLElement): void {
    const profile = this.plugin.settings.micronutrientProfile;
    const overrides = this.plugin.settings.micronutrientTargets || {};

    // Keep the life-stage basis note in sync with age changes
    const group = resolveLifeStageGroup(profile);
    const basisNoteEl = containerEl.querySelector('.micronutrient-profile-info p');
    if (basisNoteEl) {
      basisNoteEl.textContent = t('settings.micronutrients.basisNote', {
        group: this.formatLifeStageGroup(group),
      });
    }
    this.plugin.refreshMacrosTables?.();

    const rows = containerEl.querySelectorAll('[data-micro-key]');
    rows.forEach((rowEl) => {
      const key = (rowEl as HTMLElement).dataset.microKey;
      if (!key) return;
      const def = MICRONUTRIENTS.find((n) => n.key === key);
      if (!def) return;

      const recommended = getRecommendedValue(def, profile);
      const descEl = rowEl.querySelector('.setting-item-description');
      if (descEl) {
        const recommendedText =
          recommended != null
            ? t('settings.micronutrients.recommendedValue', {
                value: recommended.toString(),
                unit: def.unit,
              })
            : t('settings.micronutrients.noRecommendation');
        const limitNote = def.isLimit ? ` ${t('settings.micronutrients.limitNote')}` : '';
        descEl.textContent = recommendedText + limitNote;
      }

      // Always update placeholder so clearing an override later displays the updated default
      const input = rowEl.querySelector('input');
      if (input) {
        input.placeholder = recommended != null ? recommended.toString() : '';
        if (overrides[key] == null || !Number.isFinite(overrides[key])) {
          input.classList.toggle('micronutrient-input-default', recommended != null);
        }
      }
    });
  }

  /**
   * Human-readable label for a resolved DRI life-stage group.
   */
  private formatLifeStageGroup(group: string): string {
    const key = `settings.micronutrients.groups.${group}`;
    const translated = t(key);
    // t() returns the key itself when missing; fall back to a tidy version
    if (translated === key) {
      return group.replace(/_/g, ' ');
    }
    return translated;
  }

  private renderAdvancedTab(containerEl: HTMLElement): void {
    // =======================================
    // DEVELOPER MODE
    // =======================================
    new Setting(containerEl).setName(`🔧 ${t('settings.developer.title')}`).setHeading();

    const devActiveNote = containerEl.createEl('p', {
      text: t('settings.developer.active'),
      cls: 'setting-item-description',
    });
    devActiveNote.toggleClass('macros-u-hidden', !this.plugin.settings.developerModeEnabled);

    new Setting(containerEl)
      .setName(t('settings.developer.enable'))
      .setDesc(t('settings.developer.enableDesc'))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.developerModeEnabled).onChange(async (value) => {
          this.plugin.settings.developerModeEnabled = value;
          await this.plugin.saveSettings();

          // Update logger debug mode instantly & toggle active banner
          this.plugin.logger.setDebugMode(value);
          devActiveNote.toggleClass('macros-u-hidden', !value);

          const status = value ? t('general.enabled') : t('general.disabled');
          new Notice(t('notifications.developerModeChanged', { status }));
        })
      );
    // Keep devActiveNote immediately beneath the toggle
    containerEl.appendChild(devActiveNote);

    new Setting(containerEl).setName(`🔄 ${t('settings.rename.header')}`).setHeading();

    // Add informational note about using storage folder
    containerEl.createEl('p', {
      text: 'Rename tracking uses the storage folder configured in the general tab.',
      cls: 'setting-item-description',
    });

    new Setting(containerEl)
      .setName(t('settings.rename.followRenamesEnabled'))
      .setDesc(t('settings.rename.followRenamesEnabledDesc'))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.followRenamesEnabled).onChange(async (value) => {
          this.plugin.settings.followRenamesEnabled = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(t('settings.rename.autoConfirmRenames'))
      .setDesc(t('settings.rename.autoConfirmRenamesDesc'))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoConfirmRenames).onChange(async (value) => {
          this.plugin.settings.autoConfirmRenames = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(t('settings.rename.backupOnRename'))
      .setDesc(t('settings.rename.backupOnRenameDesc'))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.backupOnRename).onChange(async (value) => {
          this.plugin.settings.backupOnRename = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(t('settings.rename.caseSensitiveFoodMatch'))
      .setDesc(t('settings.rename.caseSensitiveFoodMatchDesc'))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.caseSensitiveFoodMatch).onChange(async (value) => {
          this.plugin.settings.caseSensitiveFoodMatch = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(t('settings.rename.includeAliasesOnRename'))
      .setDesc(t('settings.rename.includeAliasesOnRenameDesc'))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.includeAliasesOnRename).onChange(async (value) => {
          this.plugin.settings.includeAliasesOnRename = value;
          await this.plugin.saveSettings();
        })
      );
  }

  private renderSupportTab(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(t('settings.support.title')).setHeading();

    containerEl.createEl('p', {
      text: t('settings.support.description'),
      cls: 'setting-item-description',
    });

    // Buy me a coffee section (direct link instead of blocked blank iframe)
    const coffeeContainer = containerEl.createDiv({ cls: 'buy-me-coffee-container' });

    coffeeContainer.createEl('p', {
      text: t('settings.support.coffeeText'),
    });

    coffeeContainer.createEl('a', {
      text: '☕ Buy Me a Coffee',
      cls: 'buy-me-coffee-link',
      attr: {
        href: 'https://www.buymeacoffee.com/jamescliffordspratt',
        target: '_blank',
        rel: 'noopener noreferrer',
      },
    });

    // Documentation and links section
    new Setting(containerEl).setName(t('settings.support.linksTitle')).setHeading();

    const linksContainer = containerEl.createDiv({ cls: 'support-links-container' });

    linksContainer.createEl('p', {
      text: t('settings.support.linksDescription'),
    });

    const linksList = linksContainer.createEl('ul');

    // GitHub repository
    const githubItem = linksList.createEl('li');
    githubItem.createEl('a', {
      text: t('settings.support.githubLink'),
      attr: {
        href: 'https://github.com/JamesCliffordSpratt/macros',
        target: '_blank',
      },
    });

    // Documentation
    const docsItem = linksList.createEl('li');
    docsItem.createEl('a', {
      text: t('settings.support.docsLink'),
      attr: {
        href: 'https://github.com/JamesCliffordSpratt/macros/wiki',
        target: '_blank',
      },
    });

    // Report issues
    const issuesItem = linksList.createEl('li');
    issuesItem.createEl('a', {
      text: t('settings.support.issuesLink'),
      attr: {
        href: 'https://github.com/JamesCliffordSpratt/macros/issues',
        target: '_blank',
      },
    });

    // Plugin info section
    new Setting(containerEl).setName(t('settings.support.pluginInfoTitle')).setHeading();

    const infoContainer = containerEl.createDiv({ cls: 'plugin-info-container' });

    infoContainer.createEl('p', {
      text: t('settings.support.pluginVersion', { version: this.plugin.manifest.version }),
    });

    infoContainer.createEl('p', {
      text: t('settings.support.pluginAuthor', { author: this.plugin.manifest.author }),
    });

    infoContainer.createEl('p', {
      text: t('settings.support.pluginDescription', {
        description: this.plugin.manifest.description,
      }),
    });

    // Thanks section
    const thanksContainer = containerEl.createDiv({ cls: 'thanks-container' });
    thanksContainer.createEl('p', {
      text: t('settings.support.thanksMessage'),
    });
  }

  /**
   * Initialize the Chart.js preview chart
   */
  async initChartPreview(canvas: HTMLCanvasElement): Promise<void> {
    try {
      // Get ChartLoader instance
      const chartLoader = ChartLoader.getInstance();

      // Make sure no chart exists with this ID before creating a new one
      if (this.previewChart) {
        chartLoader.destroyChart(this.chartId);
        this.previewChart = null;
      }

      // Ensure Chart.js is loaded using ChartLoader
      await chartLoader.loadChart();

      // Guard against tab switch / modal close during async load
      if (!canvas.isConnected) return;

      // Initialize the chart
      this.updateChartPreview(canvas);
    } catch (error) {
      console.error('Error initializing chart preview:', error);

      // Fallback to simple preview if Chart.js fails to load
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.1)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.fillStyle = '#333';
        ctx.font = '14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          t('notifications.chartPreviewUnavailable'),
          canvas.width / 2,
          canvas.height / 2
        );
      }
    }
  }

  /**
   * Update the Chart.js preview with current settings
   */
  updateChartPreview(canvas?: HTMLCanvasElement): void {
    // If we already have a canvas reference, use that, otherwise find it in the DOM
    if (!canvas && this.previewChart) {
      canvas = this.previewChart.canvas;
    }

    if (!canvas) {
      const canvasEl = this.containerEl.querySelector('.macrospc-preview-container canvas');
      if (!canvasEl) {
        console.error('Cannot find preview canvas');
        return;
      }
      canvas = canvasEl as HTMLCanvasElement;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Get current colors from settings
    const proteinColor = this.plugin.settings.proteinColor;
    const fatColor = this.plugin.settings.fatColor;
    const carbsColor = this.plugin.settings.carbsColor;

    // If we already have a chart, update its colors
    if (this.previewChart) {
      const dataset = this.previewChart.data.datasets[0];
      if (dataset) {
        dataset.backgroundColor = [proteinColor, fatColor, carbsColor];
        this.previewChart.update();
      }
      return;
    }

    canvas.addClass('settings-preview-canvas');

    // Use the centralized chart creation method from ChartManager
    try {
      this.previewChart = this.plugin.chartManager.createPieChart(
        ctx,
        this.chartId,
        [33, 33, 34], // Example data (evenly distributed)
        [t('table.headers.protein'), t('table.headers.fat'), t('table.headers.carbs')],
        [proteinColor, fatColor, carbsColor]
      );

      // Override some options for the settings preview
      if (this.previewChart?.options?.plugins) {
        // Enable legend for the preview chart
        const legend = this.previewChart.options.plugins.legend;
        if (legend) {
          legend.display = true;
          legend.position = 'bottom';

          if (legend.labels) {
            legend.labels.padding = 15;
            legend.labels.usePointStyle = true;
            // Use proper type assertion for Chart.js legend labels
            (legend.labels as { pointStyle?: string }).pointStyle = 'circle';
          }
        }

        // Update tooltip formatting
        const tooltip = this.previewChart.options.plugins.tooltip;
        if (tooltip?.callbacks) {
          tooltip.callbacks.label = function (context) {
            const label = context.label || '';
            const value = (context.raw as number) || 0;
            return `${label}: ${value}%`;
          };
        }
      }

      // Apply the changes
      if (this.previewChart) {
        this.previewChart.update();
      }
    } catch (error) {
      console.error('Error creating preview chart:', error);
    }
  }
}
