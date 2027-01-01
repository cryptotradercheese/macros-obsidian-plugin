import { Plugin, TFile } from 'obsidian';
import { PluginSettings, DEFAULT_SETTINGS } from './settings/StorageService';
import { initializePlugin, shutdownPlugin } from './managers/PluginBootstrap';
import { NutritionalSettingTab } from './settings/StorageService';
import { setFormatterPlugin } from './utils/formatters';
import {
  sanitizePropertyAliases,
  setActivePropertyAliases,
} from './utils/nutrition/propertyAliases';
import {
  Logger,
  DataManager,
  RefreshManager,
  ChartManager,
  UIManager,
  MacroService,
  APIService,
} from './managers';
import { I18nManager } from './lang/I18nManager';
import { RenameWatcher } from './managers/RenameWatcher';

/**
 * Macros Plugin
 * -------------------------
 * This plugin integrates nutritional data fetching and processing into Obsidian.
 */
export default class MacrosPlugin extends Plugin {
  settings!: PluginSettings;
  nutritionalSettingTab!: NutritionalSettingTab;
  logger!: Logger;

  // Managers
  dataManager!: DataManager;
  chartManager!: ChartManager;
  refreshManager!: RefreshManager;
  uiManager!: UIManager;
  macroService!: MacroService;
  apiService!: APIService;
  i18nManager!: I18nManager;
  renameWatcher!: RenameWatcher;

  // Track DOM event listeners separately
  private domEventListeners: Array<{ unbind: () => void }> = [];

  /**
   * Plugin lifecycle: load
   */
  async onload() {
    // Bootstrap all plugin functionality
    await initializePlugin(this);

    // Set the plugin instance for formatters to access settings
    setFormatterPlugin(this);
  }

  /**
   * Plugin lifecycle: unload
   */
  onunload(): void {
    // Clean up all resources through the ManagerRegistry
    shutdownPlugin(this);

    // Clean up any DOM event listeners we registered directly
    this.cleanupDomEventListeners();
    setFormatterPlugin(null);
    setActivePropertyAliases({});

    this.logger?.debug?.('Plugin shutdown complete');
  }

  /**
   * Register a DOM event handler with proper cleanup
   */
  registerDomListener(el: HTMLElement, type: string, handler: EventListener): void {
    // Add the event listener
    el.addEventListener(type, handler);

    // Track it for cleanup with an unbind function
    this.domEventListeners.push({
      unbind: () => el.removeEventListener(type, handler),
    });
  }

  /**
   * Clean up all registered DOM event listeners
   */
  private cleanupDomEventListeners(): void {
    for (const listener of this.domEventListeners) {
      try {
        listener.unbind();
      } catch (error) {
        this.logger.error(`Error removing event listener:`, error);
      }
    }
    this.domEventListeners = [];
  }

  /**
   * Loads plugin settings.
   */
  async loadSettings() {
    const loadedData = ((await this.loadData()) as Partial<PluginSettings> | null) ?? {};

    this.settings = {
      ...structuredClone(DEFAULT_SETTINGS),
      ...loadedData,
    };

    // Ensure uiCollapseStates exists after loading
    if (!this.settings.uiCollapseStates || typeof this.settings.uiCollapseStates !== 'object') {
      this.settings.uiCollapseStates = {};
    }

    // Ensure energyUnit exists and has a default value
    if (this.settings.energyUnit !== 'kcal' && this.settings.energyUnit !== 'kJ') {
      this.settings.energyUnit = 'kcal';
    }

    // Ensure openCreatedFoodNote is a valid mode
    if (
      this.settings.openCreatedFoodNote !== 'none' &&
      this.settings.openCreatedFoodNote !== 'current-tab' &&
      this.settings.openCreatedFoodNote !== 'new-tab'
    ) {
      this.settings.openCreatedFoodNote = 'none';
    }

    // Ensure new USDA / FatSecret settings exist with sensible defaults
    if (this.settings.usdaEnabled === undefined) {
      this.settings.usdaEnabled = false;
    }
    if (this.settings.usdaApiKey === undefined) {
      this.settings.usdaApiKey = '';
    }
    if (loadedData.fatSecretEnabled === undefined) {
      // Auto-enable FatSecret ONLY if credentials are actually present
      this.settings.fatSecretEnabled = Boolean(
        this.settings.fatSecretApiKey?.trim() && this.settings.fatSecretApiSecret?.trim()
      );
    }

    // Normalize addToMacrosTabOrder so all 3 tabs are always present and unique
    const validTabs: Array<'meals' | 'foods' | 'group'> = ['meals', 'foods', 'group'];
    const rawOrder = Array.isArray(this.settings.addToMacrosTabOrder)
      ? this.settings.addToMacrosTabOrder
      : [];
    const normalizedOrder: Array<'meals' | 'foods' | 'group'> = [];
    for (const tab of rawOrder) {
      if (validTabs.includes(tab) && !normalizedOrder.includes(tab)) {
        normalizedOrder.push(tab);
      }
    }
    for (const tab of validTabs) {
      if (!normalizedOrder.includes(tab)) {
        normalizedOrder.push(tab);
      }
    }
    this.settings.addToMacrosTabOrder = normalizedOrder;

    // Normalize arrays and maps
    if (!Array.isArray(this.settings.mealTemplates)) {
      this.settings.mealTemplates = [];
    }
    if (!this.settings.foodTolerances || typeof this.settings.foodTolerances !== 'object') {
      this.settings.foodTolerances = {};
    }
    if (!Array.isArray(this.settings.macroscalcMetricsConfigs)) {
      this.settings.macroscalcMetricsConfigs = [];
    }

    // Ensure micronutrient settings exist and deep-merge micronutrientProfile
    if (typeof this.settings.micronutrientTrackingEnabled !== 'boolean') {
      this.settings.micronutrientTrackingEnabled = false;
    }
    const rawProfile =
      loadedData.micronutrientProfile && typeof loadedData.micronutrientProfile === 'object'
        ? loadedData.micronutrientProfile
        : {};
    const mergedProfile = {
      ...DEFAULT_SETTINGS.micronutrientProfile,
      ...rawProfile,
    };
    if (mergedProfile.sex !== 'male' && mergedProfile.sex !== 'female') {
      mergedProfile.sex = 'male';
    }
    if (
      typeof mergedProfile.age !== 'number' ||
      !Number.isFinite(mergedProfile.age) ||
      mergedProfile.age < 0 ||
      mergedProfile.age > 120
    ) {
      mergedProfile.age = 30;
    }
    if (
      mergedProfile.lifeStage !== 'none' &&
      mergedProfile.lifeStage !== 'pregnancy' &&
      mergedProfile.lifeStage !== 'lactation'
    ) {
      mergedProfile.lifeStage = 'none';
    }
    this.settings.micronutrientProfile = mergedProfile;

    if (
      !this.settings.micronutrientTargets ||
      typeof this.settings.micronutrientTargets !== 'object'
    ) {
      this.settings.micronutrientTargets = {};
    }
    if (!Array.isArray(this.settings.pinnedMicronutrients)) {
      this.settings.pinnedMicronutrients = [];
    }

    // Ensure propertyAliases is always a clean Record<string, string[]> and sync active resolver
    this.settings.propertyAliases = sanitizePropertyAliases(this.settings.propertyAliases);
    setActivePropertyAliases(this.settings.propertyAliases);
  }

  async calculateMacrosFromLinesAsync(
    lines: string[]
  ): Promise<{ protein: number; fat: number; carbs: number; calories: number }> {
    return this.macroService.calculateMacrosFromLinesAsync(lines);
  }

  processNutritionalDataFromLines(ids: string[]): {
    aggregate: { calories: number; protein: number; fat: number; carbs: number };
    breakdown: {
      id: string;
      totals: { calories: number; protein: number; fat: number; carbs: number };
    }[];
  } {
    // CRITICAL FIX: Use the MacroService method which has the merging logic
    return this.macroService.processNutritionalDataFromLines(ids);
  }

  getActualCaloriesFromItems(id: string): number {
    return this.macroService.getActualCaloriesFromItems(id);
  }

  findFoodFile(foodQuery: string): TFile | null {
    return this.macroService.findFoodFile(foodQuery);
  }

  async forceCompleteReload(): Promise<boolean> {
    return this.refreshManager.forceCompleteRefresh();
  }

  /**
   * Redraw all macros tables, pie charts and macroscalc dashboards in place
   * (Reading view and Live Preview), e.g. after a settings change. Debounced
   * briefly so rapid changes (typing a target) redraw once.
   */
  refreshMacrosTables() {
    this.refreshManager.scheduleLiveRefresh();
  }

  async saveSettings() {
    this.settings.propertyAliases = sanitizePropertyAliases(this.settings.propertyAliases);
    setActivePropertyAliases(this.settings.propertyAliases);
    await this.saveData(this.settings);
  }

  async updateMacrosCodeBlock() {
    return this.dataManager.updateMacrosCodeBlock();
  }

  async loadMacroTableFromVault(id: string) {
    return this.dataManager.loadMacroTableFromVault(id);
  }

  async getFullMacrosData(id: string) {
    return this.dataManager.getFullMacrosData(id);
  }

  async drawMacrospc(id: string | string[], el: HTMLElement, width = 300, height = 300) {
    return this.chartManager.drawMacrospc(id, el, width, height);
  }

  async redrawAllMacrospc() {
    return this.refreshManager.refreshAllMacrospc();
  }

  async redrawAllMacrocalc() {
    return this.refreshManager.refreshAllMacroscalc();
  }
}
