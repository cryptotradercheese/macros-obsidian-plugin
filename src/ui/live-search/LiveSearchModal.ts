import { App, Modal, Notice, Component, normalizePath, TFile, setIcon } from 'obsidian';
import {
  isNumericFoodId,
  offResultToUnified,
  searchAllSources,
  searchById,
  searchFoundationFoodsOnly,
  UnifiedFoodResult,
  usdaResultToUnified,
} from '../../core/search';
import { searchByBarcode, validateBarcodeChecksum } from '../../core/barcodeSearch';
import { searchFoods } from '../../core/usda';
import { BarcodeScannerModal } from '../../utils/BarcodeScanner';
import MacrosPlugin from '../../main';
import { t } from '../../lang/I18nManager';
import {
  buildFuseIndex,
  fuseSearch,
  clearAllIndexes,
  unifiedResultToFoodDoc,
  generateSearchVariants,
  FoodDoc,
} from '../../core/fuseSearch';
import {
  MICRONUTRIENT_KEYS,
  MICRONUTRIENT_MAP,
  convertNutrientAmount,
  formatGramAmount,
  formatMicroAmount,
} from '../../utils/nutrition/micronutrients';
import { fetchFatSecretMicronutrients } from '../../core/api';
import {
  FoodTemplateContext,
  buildFoodTemplateContext,
  createFoodNoteWithTemplater,
  renderFoodNoteWithTemplater,
  shouldUseTemplater,
} from '../../core/templater';
import { openCreatedFoodNote } from '../../utils/file';
import { sanitizeFoodFileName } from '../../utils/parsing/index';
import { mergeFoodNoteFile, previewFoodMergeCounts } from '../../utils/nutrition/foodNoteMerge';
import { promptFoodConflictAction } from '../modals/FoodConflictModal';

type SearchTab =
  | 'all'
  | 'fatsecret'
  | 'usda-branded'
  | 'usda-foundation'
  | 'usda-legacy'
  | 'usda-survey'
  | 'usda-experimental'
  | 'openfoodfacts';

export class LiveFoodSearchModal extends Modal {
  private searchInput: HTMLInputElement;
  private searchContainer: HTMLElement;
  private barcodeButton: HTMLElement;
  private tabsContainer: HTMLElement;
  private resultsContainer: HTMLElement;
  private loadingIndicator: HTMLElement;
  private noResultsMessage: HTMLElement;
  private searchTimeout: number | null = null;
  private maxResults = 50;
  private results: UnifiedFoodResult[] = [];
  private allResults: UnifiedFoodResult[] = []; // Store all results for infinite scroll
  private selectedIndex = -1;
  private isSearching = false;
  private component: Component;
  private resultsComponent: Component | null = null;
  private currentTab: SearchTab = 'all';
  private availableTabs: SearchTab[] = [];
  private currentPage = 0;
  private hasMoreResults = true;
  private isLoadingMore = false;
  private currentSearchTerm = '';
  private effectiveSearchTerm = '';
  private searchGeneration = 0;
  private timers: Set<number> = new Set();
  private scrollHandler?: (event: Event) => void;
  private currentSearchAbortController: AbortController | null = null;
  private isBarcodeSearch = false; // Track if current search is from barcode
  // Cache of fetched results keyed by tab+query so re-visiting a tab is instant.
  private resultCache: Map<
    string,
    { results: UnifiedFoodResult[]; page: number; hasMore: boolean; effectiveSearchTerm: string }
  > = new Map();

  // Tab elements
  private allTab?: HTMLElement;
  private fatSecretTab?: HTMLElement;
  private usdaBrandedTab?: HTMLElement;
  private usdaFoundationTab?: HTMLElement;
  private usdaLegacyTab?: HTMLElement;
  private usdaSurveyTab?: HTMLElement;
  private usdaExperimentalTab?: HTMLElement;
  private openFoodFactsTab?: HTMLElement;

  constructor(
    public app: App,
    public apiKey: string,
    public apiSecret: string,
    public onSelect: (item: UnifiedFoodResult) => void,
    private plugin?: MacrosPlugin
  ) {
    super(app);
    this.component = new Component();
    this.determineAvailableTabs();
  }

  private scheduleTimeout(fn: () => void, ms: number): number {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
    return id;
  }

  /**
   * Enhanced tab determination with Open Food Facts support
   */
  private determineAvailableTabs(): void {
    if (!this.plugin) {
      // Fallback includes Open Food Facts since it doesn't require API keys
      this.availableTabs = ['openfoodfacts', 'fatsecret'];
      this.currentTab = 'openfoodfacts';
      return;
    }

    const settings = this.plugin.settings;
    const hasFatSecret = Boolean(
      settings.fatSecretEnabled &&
        settings.fatSecretApiKey?.trim() &&
        settings.fatSecretApiSecret?.trim()
    );
    const hasUsda = Boolean(settings.usdaEnabled && settings.usdaApiKey?.trim());
    const hasOpenFoodFacts = settings.openFoodFactsEnabled !== false; // Default to enabled

    if (hasFatSecret && hasUsda && hasOpenFoodFacts) {
      // All three enabled → show All, all 5 USDA categories, OpenFoodFacts, FatSecret tabs
      this.availableTabs = [
        'all',
        'usda-foundation',
        'usda-legacy',
        'usda-survey',
        'usda-branded',
        'usda-experimental',
        'openfoodfacts',
        'fatsecret',
      ];
      this.currentTab = 'all';
    } else if (hasUsda && hasOpenFoodFacts) {
      // USDA + Open Food Facts → include All tab + all 5 USDA categories and OpenFoodFacts
      this.availableTabs = [
        'all',
        'usda-foundation',
        'usda-legacy',
        'usda-survey',
        'usda-branded',
        'usda-experimental',
        'openfoodfacts',
      ];
      this.currentTab = 'all';
    } else if (hasFatSecret && hasOpenFoodFacts) {
      // FatSecret + Open Food Facts → show All, OpenFoodFacts, and FatSecret tabs
      this.availableTabs = ['all', 'openfoodfacts', 'fatsecret'];
      this.currentTab = 'openfoodfacts'; // Prefer OFF since it's free
    } else if (hasUsda) {
      // Only USDA → show all 5 USDA category tabs
      this.availableTabs = [
        'usda-foundation',
        'usda-legacy',
        'usda-survey',
        'usda-branded',
        'usda-experimental',
      ];
      this.currentTab = 'usda-foundation';
    } else if (hasFatSecret) {
      // Only FatSecret
      this.availableTabs = ['fatsecret'];
      this.currentTab = 'fatsecret';
    } else {
      // Only Open Food Facts (or no APIs configured -> fallback to free Open Food Facts)
      this.availableTabs = ['openfoodfacts'];
      this.currentTab = 'openfoodfacts';
    }
  }

  onOpen() {
    this.component.load();
    const { contentEl } = this;
    contentEl.addClass('live-food-search-modal');
    contentEl.createEl('h2', { text: t('food.search.title'), cls: 'mod-header' });

    this.createTabs();
    this.createSearchBarWithBarcode();
    this.createLoadingIndicator();
    this.createResultsContainer();
    this.createNoResultsMessage();

    // Auto-focus search input with a slight delay to ensure proper rendering
    this.scheduleTimeout(() => {
      if (this.searchInput?.isConnected) {
        this.searchInput.focus();
      }
    }, 50);

    this.component.registerDomEvent(this.searchInput, 'input', this.handleSearchInput);
    this.component.registerDomEvent(this.searchInput, 'keydown', this.handleKeyboardNavigation);
  }

  onClose() {
    // Invalidate any in-flight async searches
    this.searchGeneration++;

    // Clean up search timeout and all scheduled timers
    if (this.searchTimeout) {
      window.clearTimeout(this.searchTimeout);
      this.searchTimeout = null;
    }
    for (const id of this.timers) {
      window.clearTimeout(id);
    }
    this.timers.clear();

    // Cancel any ongoing search
    if (this.currentSearchAbortController) {
      this.currentSearchAbortController.abort();
      this.currentSearchAbortController = null;
    }

    // Clean up scroll handler & clear module-level Fuse cache so next session starts fresh
    if (this.scrollHandler && this.resultsContainer) {
      this.resultsContainer.removeEventListener('scroll', this.scrollHandler);
      this.scrollHandler = undefined;
    }
    clearAllIndexes();

    if (this.resultsComponent) {
      this.resultsComponent.unload();
      this.resultsComponent = null;
    }

    // Component cleanup handles all registered DOM events
    this.component.unload();
    this.contentEl.empty();
  }

  private createTabs(): void {
    // Only create tabs if there are multiple available tabs
    if (this.availableTabs.length <= 1) {
      return;
    }

    this.tabsContainer = this.contentEl.createDiv({
      cls: 'search-tabs-container macros-search-tabs',
    });

    // Fixed: Prefix unused parameter with underscore
    this.availableTabs.forEach((tabKey, _index) => {
      const tabElement = this.tabsContainer.createEl('button', {
        cls: `search-tab macros-search-tab ${tabKey === this.currentTab ? 'active' : ''}`,
        text: this.getTabLabel(tabKey),
      });

      // Store tab references
      switch (tabKey) {
        case 'all':
          this.allTab = tabElement;
          break;
        case 'fatsecret':
          this.fatSecretTab = tabElement;
          break;
        case 'usda-branded':
          this.usdaBrandedTab = tabElement;
          break;
        case 'usda-foundation':
          this.usdaFoundationTab = tabElement;
          break;
        case 'usda-legacy':
          this.usdaLegacyTab = tabElement;
          break;
        case 'usda-survey':
          this.usdaSurveyTab = tabElement;
          break;
        case 'usda-experimental':
          this.usdaExperimentalTab = tabElement;
          break;
        case 'openfoodfacts':
          this.openFoodFactsTab = tabElement;
          break;
      }

      this.component.registerDomEvent(tabElement, 'click', () => {
        this.switchTab(tabKey);
      });

      // Prevent tab from stealing focus
      this.component.registerDomEvent(tabElement, 'mousedown', (e: MouseEvent) => {
        e.preventDefault(); // Prevent focus from moving away from search input
      });
    });
  }

  private getTabLabel(tab: SearchTab): string {
    switch (tab) {
      case 'all':
        return t('food.search.tabs.all');
      case 'fatsecret':
        return 'FatSecret';
      case 'usda-branded':
        return 'USDA | Branded';
      case 'usda-foundation':
        return 'USDA | Foundation';
      case 'usda-legacy':
        return 'USDA | Legacy';
      case 'usda-survey':
        return 'USDA | Survey (FNDDS)';
      case 'usda-experimental':
        return 'USDA | Experimental';
      case 'openfoodfacts':
        return 'Open Food Facts';
      default:
        return tab;
    }
  }

  private getCacheKey(searchTerm: string): string {
    return `${this.currentTab}::${searchTerm.toLowerCase()}`;
  }

  private storeResultsInCache(searchTerm: string): void {
    if (!searchTerm) return;
    this.resultCache.set(this.getCacheKey(searchTerm), {
      results: this.allResults.slice(),
      page: this.currentPage,
      hasMore: this.hasMoreResults,
      effectiveSearchTerm: this.effectiveSearchTerm || searchTerm,
    });
  }

  private restoreResultsFromCache(searchTerm: string): boolean {
    const cached = this.resultCache.get(this.getCacheKey(searchTerm));
    if (!cached || cached.results.length === 0) return false;

    this.selectedIndex = -1;
    this.allResults = cached.results.slice();
    this.results = this.allResults;
    this.currentPage = cached.page;
    this.hasMoreResults = cached.hasMore;
    this.effectiveSearchTerm = cached.effectiveSearchTerm || searchTerm;
    this.isBarcodeSearch = false;

    // Rebuild the Fuse index for this tab so subsequent keystrokes filter locally.
    const foodDocs: FoodDoc[] = this.allResults.map(unifiedResultToFoodDoc);
    buildFuseIndex(this.currentTab, foodDocs);

    this.loadingIndicator.classList.add('is-hidden');
    this.renderResults(searchTerm);
    return true;
  }

  private switchTab(tab: SearchTab): void {
    if (tab === this.currentTab) return;

    this.currentTab = tab;
    this.selectedIndex = -1;
    this.isLoadingMore = false;

    // Cancel any pending debounce timer and in-flight search so it can't overwrite this tab
    if (this.searchTimeout) {
      window.clearTimeout(this.searchTimeout);
      this.searchTimeout = null;
    }
    if (this.currentSearchAbortController) {
      this.currentSearchAbortController.abort();
      this.currentSearchAbortController = null;
    }
    this.searchGeneration++;

    // Update tab visual states
    this.availableTabs.forEach((tabKey) => {
      const tabElement = this.getTabElement(tabKey);
      if (tabElement) {
        tabElement.classList.toggle('active', tabKey === tab);
      }
    });

    // Re-run search with current query if there is one
    const currentQuery = this.searchInput.value.trim();
    if (currentQuery) {
      if (this.isBarcodeSearch) {
        void this.performBarcodeSearch(currentQuery);
      } else if (!this.restoreResultsFromCache(currentQuery)) {
        this.results = [];
        this.allResults = [];
        this.resultsContainer.empty();
        this.noResultsMessage.classList.add('is-hidden');
        this.loadingIndicator.classList.remove('is-hidden');
        void this.performSearch(currentQuery);
      }
    } else {
      this.results = [];
      this.allResults = [];
      this.resultsContainer.empty();
      this.noResultsMessage.classList.add('is-hidden');
      this.loadingIndicator.classList.add('is-hidden');
    }

    // Maintain focus on search input after tab switch
    this.scheduleTimeout(() => {
      if (this.searchInput?.isConnected) {
        this.searchInput.focus();
      }
    }, 10);
  }

  private getTabElement(tab: SearchTab): HTMLElement | undefined {
    switch (tab) {
      case 'all':
        return this.allTab;
      case 'fatsecret':
        return this.fatSecretTab;
      case 'usda-branded':
        return this.usdaBrandedTab;
      case 'usda-foundation':
        return this.usdaFoundationTab;
      case 'usda-legacy':
        return this.usdaLegacyTab;
      case 'usda-survey':
        return this.usdaSurveyTab;
      case 'usda-experimental':
        return this.usdaExperimentalTab;
      case 'openfoodfacts':
        return this.openFoodFactsTab;
      default:
        return undefined;
    }
  }

  /**
   * Enhanced search bar with barcode scanner button using Obsidian's setIcon API
   */
  private createSearchBarWithBarcode(): void {
    this.searchContainer = this.contentEl.createDiv({
      cls: 'search-container macros-search-container with-barcode',
    });

    // Search input
    this.searchInput = this.searchContainer.createEl('input', {
      type: 'text',
      placeholder: t('food.search.placeholder'),
      cls: 'live-search-input',
    });

    // Barcode scanner button
    this.barcodeButton = this.searchContainer.createEl('button', {
      cls: 'barcode-scanner-button',
      attr: {
        'aria-label': 'Scan barcode',
      },
    });

    // Use Obsidian's setIcon API to add the barcode icon
    setIcon(this.barcodeButton, 'barcode');

    this.component.registerDomEvent(this.barcodeButton, 'click', () => {
      this.openBarcodeScanner();
    });
  }

  /**
   * Open barcode scanner modal
   */
  private openBarcodeScanner(): void {
    // Fixed: Add null check instead of non-null assertion
    if (!this.plugin) {
      new Notice('Plugin context not available for barcode scanning');
      return;
    }

    const scannerModal = new BarcodeScannerModal(
      this.app,
      this.plugin,
      (barcode: string) => void this.handleBarcodeScanned(barcode)
    );

    scannerModal.open();
  }

  /**
   * Handle barcode scan result
   */
  async handleBarcodeScanned(barcode: string): Promise<void> {
    // Validate barcode
    if (!validateBarcodeChecksum(barcode)) {
      new Notice(t('barcode.manual.checksumWarning', { code: barcode }));
    }

    // Set the barcode in search input
    this.searchInput.value = barcode;
    this.isBarcodeSearch = true;

    // Perform barcode-specific search
    await this.performBarcodeSearch(barcode);

    // Focus back on input for potential manual editing
    this.scheduleTimeout(() => {
      if (this.searchInput?.isConnected) {
        this.searchInput.focus();
        this.searchInput.select();
      }
    }, 100);
  }

  /**
   * Perform barcode-specific search with proper result handling
   */
  private async performBarcodeSearch(barcode: string): Promise<void> {
    if (!this.plugin) {
      new Notice('Plugin context not available for barcode search');
      return;
    }

    const requestGen = ++this.searchGeneration;
    const requestTab = this.currentTab;
    this.selectedIndex = -1;

    this.loadingIndicator.classList.remove('is-hidden');
    this.noResultsMessage.classList.add('is-hidden');
    this.isSearching = true;

    // Clear previous results
    this.resultsContainer.empty();
    this.results = [];
    this.allResults = [];

    try {
      const settings = this.plugin.settings;

      // Configure sources for barcode search
      const sources = {
        openFoodFacts: { enabled: settings.openFoodFactsEnabled !== false },
        usda:
          settings.usdaEnabled && settings.usdaApiKey?.trim()
            ? { enabled: true, apiKey: settings.usdaApiKey.trim() }
            : undefined,
      };

      // Resolve preferred OFF language (respecting openFoodFactsLanguage setting)
      const userLocale = this.plugin.i18nManager?.getCurrentLocale() || 'en';
      const offLanguage =
        settings.openFoodFactsLanguage === 'auto' ? userLocale : settings.openFoodFactsLanguage;

      // Search by barcode
      const barcodeResults = await searchByBarcode(this.app, barcode, sources, offLanguage);

      // Discard stale response if user changed query, switched tabs, or closed modal
      if (requestGen !== this.searchGeneration || requestTab !== this.currentTab) {
        return;
      }

      // Properly set the results
      this.allResults = barcodeResults;
      this.results = barcodeResults;
      this.hasMoreResults = false; // Barcode search is typically exact match
      this.currentSearchTerm = barcode;
      this.effectiveSearchTerm = barcode;

      this.loadingIndicator.classList.add('is-hidden');

      if (barcodeResults.length > 0) {
        // Build Fuse index for barcode results
        const foodDocs: FoodDoc[] = barcodeResults.map(unifiedResultToFoodDoc);
        buildFuseIndex(this.currentTab, foodDocs);

        // Call renderResults with the barcode as search term
        this.renderResults(barcode);
        new Notice(
          t('barcode.scanner.foundResults', { count: barcodeResults.length, code: barcode })
        );
      } else {
        // Keep the barcode in the input so the user can verify/edit it; only exit barcode mode
        this.isBarcodeSearch = false;
        this.noResultsMessage.textContent = t('barcode.scanner.noResults', { code: barcode });
        this.noResultsMessage.classList.remove('is-hidden');
      }
    } catch (error) {
      if (requestGen !== this.searchGeneration || requestTab !== this.currentTab) {
        return;
      }
      this.plugin.logger.error('Barcode search error:', error);
      this.loadingIndicator.classList.add('is-hidden');
      new Notice(t('barcode.errors.apiError', { error: (error as Error).message }));

      // Reset for manual search
      this.isBarcodeSearch = false;
      this.noResultsMessage.textContent = `Barcode search failed: ${(error as Error).message}`;
      this.noResultsMessage.classList.remove('is-hidden');
    } finally {
      if (requestGen === this.searchGeneration) {
        this.isSearching = false;
      }
    }
  }

  private createLoadingIndicator(): void {
    this.loadingIndicator = this.contentEl.createDiv({
      cls: 'loading-indicator macros-loading-indicator is-hidden',
      text: t('food.search.searching'),
    });
  }

  private createResultsContainer(): void {
    this.resultsContainer = this.contentEl.createDiv({
      cls: 'results-container macros-results-container',
    });
  }

  private createNoResultsMessage(): void {
    this.noResultsMessage = this.contentEl.createDiv({
      cls: 'no-results-message is-hidden',
      text: t('food.search.noResults'),
    });
  }

  handleSearchInput = () => {
    const searchTerm = this.searchInput.value.trim();

    // Invalidate any in-flight barcode/pagination/API requests immediately
    this.searchGeneration++;
    this.isLoadingMore = false;

    // Reset barcode search flag when user starts typing
    if (!this.isBarcodeSearch || searchTerm !== this.currentSearchTerm) {
      this.isBarcodeSearch = false;
    }

    if (this.searchTimeout) {
      window.clearTimeout(this.searchTimeout);
      this.searchTimeout = null;
    }

    // Cancel any ongoing search
    if (this.currentSearchAbortController) {
      this.currentSearchAbortController.abort();
      this.currentSearchAbortController = null;
    }

    this.selectedIndex = -1;

    if (!searchTerm) {
      this.results = [];
      this.allResults = [];
      this.currentSearchTerm = '';
      this.effectiveSearchTerm = '';
      if (this.resultsComponent) {
        this.resultsComponent.unload();
        this.resultsComponent = null;
      }
      this.resultsContainer.empty();
      this.noResultsMessage.classList.add('is-hidden');
      this.loadingIndicator.classList.add('is-hidden');
      return;
    }

    // Show instant Fuse preview if the new query refines the current tab's indexed results,
    // but ALWAYS schedule the debounced API search so new queries are never blocked by stale cache.
    const fuseResults = fuseSearch(this.currentTab, searchTerm);
    if (
      fuseResults.length > 0 &&
      this.currentSearchTerm &&
      searchTerm.toLowerCase().startsWith(this.currentSearchTerm.toLowerCase())
    ) {
      this.results = fuseResults;
      this.renderResults(searchTerm);
    }

    this.loadingIndicator.classList.remove('is-hidden');
    this.noResultsMessage.classList.add('is-hidden');

    this.searchTimeout = window.setTimeout(() => {
      const currentSearchTerm = this.searchInput.value.trim();
      if (currentSearchTerm === searchTerm) {
        void this.performSearch(searchTerm);
      }
    }, 300);
  };

  handleKeyboardNavigation = (event: KeyboardEvent) => {
    if (this.results.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.selectedIndex = (this.selectedIndex + 1) % this.results.length;
      this.highlightSelectedResult();
      this.scrollToSelectedResult();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.selectedIndex = (this.selectedIndex - 1 + this.results.length) % this.results.length;
      this.highlightSelectedResult();
      this.scrollToSelectedResult();
    } else if (
      event.key === 'Enter' &&
      this.selectedIndex >= 0 &&
      this.selectedIndex < this.results.length
    ) {
      event.preventDefault();
      void this.handleFoodSelection(this.results[this.selectedIndex]);
    }
  };

  highlightSelectedResult() {
    this.resultsContainer.querySelectorAll('.food-result-item').forEach((item, index) => {
      if (index === this.selectedIndex) {
        item.addClass('highlighted-result');
      } else {
        item.removeClass('highlighted-result');
      }
    });
  }

  scrollToSelectedResult() {
    const selectedElement = this.resultsContainer.querySelector('.highlighted-result');
    if (selectedElement) {
      selectedElement.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  /**
   * Enhanced search with Fuse.js integration and fallback variants
   */
  async performSearch(searchTerm: string) {
    // Create new abort controller & generation token for this search
    if (this.currentSearchAbortController) {
      this.currentSearchAbortController.abort();
    }
    this.currentSearchAbortController = new AbortController();
    const searchAbortSignal = this.currentSearchAbortController.signal;
    const requestGen = ++this.searchGeneration;
    const requestTab = this.currentTab;
    this.selectedIndex = -1;

    // Store the search term at the start of the request
    const requestSearchTerm = searchTerm;

    this.isSearching = true;

    try {
      if (!this.plugin) {
        throw new Error('Plugin context not available');
      }

      // Check if search was aborted before making the request
      if (searchAbortSignal.aborted || requestGen !== this.searchGeneration) {
        return;
      }

      // Validate that search term still matches current input
      const currentInputValue = this.searchInput.value.trim();
      if (currentInputValue !== requestSearchTerm) {
        this.plugin.logger.debug(
          `Search cancelled: input changed from "${requestSearchTerm}" to "${currentInputValue}"`
        );
        return;
      }

      // Fixed: Use proper typing instead of any
      const settings = this.plugin.settings;

      // Reset for new search
      this.currentPage = 0;
      this.hasMoreResults = true;
      this.allResults = [];

      let newResults: UnifiedFoodResult[] = [];
      let effectiveTerm = requestSearchTerm;

      // Check if search was aborted before processing results
      if (searchAbortSignal.aborted || requestGen !== this.searchGeneration) {
        return;
      }

      const isIdQuery = isNumericFoodId(requestSearchTerm);

      // Try primary search first (including direct ID lookup across sources)
      newResults = await this.performApiSearch(requestSearchTerm, settings, searchAbortSignal);

      // If no results on a text query, try search variants (singular/plural)
      if (newResults.length === 0 && !isIdQuery) {
        const variants = generateSearchVariants(requestSearchTerm);

        for (const variant of variants) {
          if (searchAbortSignal.aborted || requestGen !== this.searchGeneration) return;

          const variantResults = await this.performApiSearch(variant, settings, searchAbortSignal);

          if (variantResults.length > 0) {
            newResults = variantResults;
            effectiveTerm = variant;
            break;
          }
        }
      }

      // Final validation before showing results (tab + query + generation)
      const finalInputValue = this.searchInput.value.trim();
      if (
        finalInputValue !== requestSearchTerm ||
        searchAbortSignal.aborted ||
        requestGen !== this.searchGeneration ||
        requestTab !== this.currentTab
      ) {
        this.plugin.logger.debug(
          `Search results discarded: input/tab changed or search was aborted`
        );
        return;
      }

      this.allResults = newResults;
      this.results = newResults;
      this.effectiveSearchTerm = effectiveTerm;
      this.hasMoreResults = !isIdQuery && newResults.length > 0;

      // Build Fuse index for the results
      if (newResults.length > 0) {
        const foodDocs: FoodDoc[] = newResults.map(unifiedResultToFoodDoc);
        buildFuseIndex(this.currentTab, foodDocs);
      }

      this.loadingIndicator.classList.add('is-hidden');
      this.renderResults(requestSearchTerm);
      this.storeResultsInCache(requestSearchTerm);

      // Ensure search input maintains focus after results are rendered
      this.scheduleTimeout(() => {
        if (this.searchInput?.isConnected) {
          this.searchInput.focus();
        }
      }, 10);
    } catch (error) {
      // Don't show error if search was aborted or superseded
      if (
        searchAbortSignal.aborted ||
        requestGen !== this.searchGeneration ||
        requestTab !== this.currentTab
      ) {
        return;
      }

      if (this.plugin && this.plugin.logger) {
        this.plugin.logger.error('Error fetching food data:', error);
      }
      this.loadingIndicator.classList.add('is-hidden');
      new Notice(t('food.search.error.fetchFailed'));
    } finally {
      if (requestGen === this.searchGeneration) {
        this.isSearching = false;
      }
      // Clear the abort controller if this search completed normally
      if (
        this.currentSearchAbortController &&
        this.currentSearchAbortController.signal === searchAbortSignal
      ) {
        this.currentSearchAbortController = null;
      }
    }
  }

  /**
   * Perform the actual API search for a given term
   */
  private async performApiSearch(
    searchTerm: string,
    // Fixed: Use proper typing instead of any
    settings: typeof this.plugin.settings,
    _searchAbortSignal: AbortSignal
  ): Promise<UnifiedFoodResult[]> {
    const userLocale = this.plugin?.i18nManager?.getCurrentLocale() || 'en';
    const offLanguage =
      settings.openFoodFactsLanguage === 'auto' ? userLocale : settings.openFoodFactsLanguage;
    const usdaKey = settings.usdaApiKey?.trim() || '';
    const fsKey = settings.fatSecretApiKey?.trim() || '';
    const fsSecret = settings.fatSecretApiSecret?.trim() || '';

    // Direct numeric ID lookup for the active tab's source(s) (or all enabled sources on "All")
    if (isNumericFoodId(searchTerm)) {
      const idSources: {
        fatSecret?: { enabled: boolean; apiKey: string; apiSecret: string };
        usda?: { enabled: boolean; apiKey: string };
        openFoodFacts?: { enabled: boolean };
      } = {};

      const allowUsda = this.currentTab === 'all' || this.currentTab.startsWith('usda-');
      const allowFatSecret = this.currentTab === 'all' || this.currentTab === 'fatsecret';
      const allowOff = this.currentTab === 'all' || this.currentTab === 'openfoodfacts';

      if (allowUsda && settings.usdaEnabled && usdaKey) {
        idSources.usda = { enabled: true, apiKey: usdaKey };
      }
      if (allowFatSecret && settings.fatSecretEnabled && fsKey && fsSecret) {
        idSources.fatSecret = {
          enabled: true,
          apiKey: fsKey,
          apiSecret: fsSecret,
        };
      }
      idSources.openFoodFacts = {
        enabled: allowOff && settings.openFoodFactsEnabled !== false,
      };

      const idResults = await searchById(this.app, searchTerm, idSources, offLanguage);
      if (idResults.length > 0) {
        return idResults;
      }
      // If no exact ID match, fall through to regular search
    }

    let newResults: UnifiedFoodResult[] = [];

    if (this.currentTab === 'openfoodfacts') {
      // Open Food Facts only search
      if (settings.openFoodFactsEnabled !== false) {
        // Check if this is a barcode search first
        const cleanQuery = searchTerm.replace(/\s+/g, '');
        const isBarcodeSearch = /^\d{8,14}$/.test(cleanQuery);

        if (isBarcodeSearch) {
          // Use the barcode search function directly
          const { searchByBarcode } = await import('../../core/barcodeSearch');

          const sources = {
            openFoodFacts: { enabled: true },
            usda: undefined, // Don't search USDA for barcodes when on OFF tab
          };

          newResults = await searchByBarcode(this.app, cleanQuery, sources, offLanguage);
        } else {
          // Import and use Open Food Facts search
          const { searchOpenFoodFacts } = await import('../../core/openFoodFacts');
          const offResults = await searchOpenFoodFacts(
            this.app,
            searchTerm,
            0,
            this.maxResults,
            offLanguage
          );

          // Convert to UnifiedFoodResult format
          newResults = offResults.map(offResultToUnified);

          // Apply data quality filter
          if (settings.openFoodFactsDataQualityFilter !== 'all') {
            newResults = newResults.filter((result) => {
              if (settings.openFoodFactsDataQualityFilter === 'high') {
                return result.dataQuality === 'high';
              } else if (settings.openFoodFactsDataQualityFilter === 'medium') {
                return result.dataQuality === 'high' || result.dataQuality === 'medium';
              }
              return true;
            });
          }
        }
      }
    } else if (this.currentTab === 'usda-foundation') {
      // Foundation only search
      if (settings.usdaEnabled && usdaKey) {
        newResults = await searchFoundationFoodsOnly(
          this.app,
          searchTerm,
          this.maxResults,
          usdaKey
        );
      }
    } else if (this.currentTab === 'usda-branded') {
      // Branded only search (pass ['Branded'] so Foundation/SR Legacy don't starve Branded)
      if (settings.usdaEnabled && usdaKey) {
        const usdaResults = await searchFoods(this.app, searchTerm, 0, this.maxResults, usdaKey, [
          'Branded',
        ]);
        newResults = usdaResults.filter((item) => item.isBranded).map(usdaResultToUnified);
      }
    } else if (this.currentTab === 'usda-legacy') {
      // Legacy only search (pass ['SR Legacy'])
      if (settings.usdaEnabled && usdaKey) {
        const usdaResults = await searchFoods(this.app, searchTerm, 0, this.maxResults, usdaKey, [
          'SR Legacy',
        ]);
        newResults = usdaResults.filter((item) => item.isSrLegacy).map(usdaResultToUnified);
      }
    } else if (this.currentTab === 'usda-survey') {
      // Survey (FNDDS) only search
      if (settings.usdaEnabled && usdaKey) {
        const usdaResults = await searchFoods(this.app, searchTerm, 0, this.maxResults, usdaKey, [
          'Survey (FNDDS)',
        ]);
        newResults = usdaResults.filter((item) => item.isSurvey).map(usdaResultToUnified);
      }
    } else if (this.currentTab === 'usda-experimental') {
      // Experimental only search
      if (settings.usdaEnabled && usdaKey) {
        const usdaResults = await searchFoods(this.app, searchTerm, 0, this.maxResults, usdaKey, [
          'Experimental',
        ]);
        newResults = usdaResults.filter((item) => item.isExperimental).map(usdaResultToUnified);
      }
    } else if (this.currentTab === 'fatsecret') {
      // Search ONLY FatSecret, completely exclude Open Food Facts and USDA
      if (settings.fatSecretEnabled && fsKey && fsSecret) {
        // Import FatSecret search function directly
        const { searchFatSecret } = await import('../../core/search');

        newResults = await searchFatSecret(
          this.app,
          searchTerm,
          this.currentPage,
          this.maxResults,
          fsKey,
          fsSecret
        );
      }
    } else {
      // Determine which sources to search based on current tab
      const sources: {
        fatSecret?: { enabled: boolean; apiKey: string; apiSecret: string };
        usda?: { enabled: boolean; apiKey: string };
        openFoodFacts?: { enabled: boolean };
      } = {};

      if (this.currentTab === 'all') {
        // Search all available sources
        if (settings.fatSecretEnabled && fsKey && fsSecret) {
          sources.fatSecret = {
            enabled: true,
            apiKey: fsKey,
            apiSecret: fsSecret,
          };
        }
        if (settings.usdaEnabled && usdaKey) {
          sources.usda = {
            enabled: true,
            apiKey: usdaKey,
          };
        }
        if (settings.openFoodFactsEnabled !== false) {
          sources.openFoodFacts = {
            enabled: true,
          };
        }
      }

      // Get user's locale for Open Food Facts
      const userLocale = this.plugin?.i18nManager?.getCurrentLocale() || 'en';
      const offLanguage =
        settings.openFoodFactsLanguage === 'auto' ? userLocale : settings.openFoodFactsLanguage;

      newResults = await searchAllSources(
        this.app,
        searchTerm,
        this.currentPage,
        this.maxResults,
        sources,
        offLanguage
      );

      // Apply Open Food Facts data quality filter if applicable
      if (settings.openFoodFactsDataQualityFilter !== 'all') {
        newResults = newResults
          .map((result) => {
            if (result.source === 'openfoodfacts') {
              if (
                settings.openFoodFactsDataQualityFilter === 'high' &&
                result.dataQuality !== 'high'
              ) {
                return null;
              } else if (
                settings.openFoodFactsDataQualityFilter === 'medium' &&
                result.dataQuality === 'low'
              ) {
                return null;
              }
            }
            return result;
          })
          .filter(Boolean);
      }
    }

    return newResults;
  }

  escapeRegExp(string: string): string {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Render a compact micronutrient summary for a result, when the food carries
   * per-100g micronutrient data. Foods whose source has no recorded
   * micronutrients (e.g. many Open Food Facts entries, or FatSecret results
   * before the food is selected) simply render nothing.
   */
  private renderMicronutrientSummary(container: HTMLElement, food: UnifiedFoodResult) {
    const micros = food.micronutrients;
    if (!micros) return;

    const presentKeys = MICRONUTRIENT_KEYS.filter(
      (key) => micros[key] != null && Number.isFinite(micros[key])
    );
    if (presentKeys.length === 0) return;

    const grams = food.gramsServing || 100;
    const microsDiv = container.createDiv({ cls: 'food-result-micros' });
    microsDiv.createSpan({
      cls: 'food-result-micros-label',
      text: t('food.search.micronutrients', { grams: String(grams) }),
    });

    const chipsWrap = microsDiv.createDiv({ cls: 'food-result-micros-chips' });
    for (const key of presentKeys) {
      const def = MICRONUTRIENT_MAP[key];
      const label = def ? def.label : key;
      const unit = def ? def.unit : 'g';
      const displayVal = def
        ? (convertNutrientAmount(micros[key], 'g', def.unit) ?? micros[key])
        : micros[key];
      chipsWrap.createSpan({
        cls: 'food-result-micro-chip',
        text: `${label} ${formatMicroAmount(displayVal)}${unit}`,
      });
    }
  }

  renderResults(searchTerm: string) {
    // Unload previous render's DOM listeners so repeated renders never accumulate
    if (this.resultsComponent) {
      this.resultsComponent.unload();
    }
    this.resultsComponent = new Component();
    this.resultsComponent.load();

    this.resultsContainer.empty();

    if (this.results.length === 0) {
      this.noResultsMessage.textContent = t('food.search.noResults');
      this.noResultsMessage.classList.remove('is-hidden');
      return;
    }

    this.noResultsMessage.classList.add('is-hidden');

    const escapedSearchTerm = this.escapeRegExp(searchTerm);

    // Render all results directly so fuzzy/USDA multi-word matches aren't dropped
    // and keyboard navigation (selectedIndex) always stays 1:1 with rendered rows.
    const resultsToShow = this.results;

    resultsToShow.forEach((food, index) => {
      const foodDiv = this.resultsContainer.createDiv({
        cls: `food-result-item ${this.isBarcodeSearch ? 'barcode-result' : ''}`,
      });

      // Create main content container
      const contentDiv = foodDiv.createDiv({ cls: 'food-result-content' });

      // Food name with highlighting and brand info
      const nameDiv = contentDiv.createDiv({ cls: 'food-result-name' });
      const nameContentDiv = nameDiv.createDiv({ cls: 'food-name-content' });

      // Only highlight text matches for non-barcode / non-ID searches
      if (this.isBarcodeSearch || isNumericFoodId(searchTerm)) {
        nameContentDiv.createSpan({ text: food.name });
      } else {
        // For text searches, highlight matching text
        const regex = new RegExp(`(${escapedSearchTerm})`, 'gi');
        const parts = food.name.split(regex);

        parts.forEach((part) => {
          if (part.toLowerCase() === searchTerm.toLowerCase()) {
            nameContentDiv.createEl('strong', { text: part });
          } else if (part) {
            nameContentDiv.createSpan({ text: part });
          }
        });
      }

      // Add brand name if available
      if (food.brandName) {
        nameContentDiv.createSpan({
          cls: 'food-brand-name',
          text: ` (${food.brandName})`,
        });
      }

      // Create enhanced chips container
      const chipsDiv = nameDiv.createDiv({ cls: 'food-result-chips' });

      // Add enhanced source chip with more specific labeling
      let sourceLabel = '';
      let chipClass = `macros-source-chip macros-source-${food.source}`;

      if (food.source === 'usda') {
        if (food.isFoundation) {
          sourceLabel = 'USDA Foundation';
          chipClass += ' macros-source-foundation';
        } else if (food.isSrLegacy) {
          sourceLabel = 'USDA SR Legacy';
          chipClass += ' macros-source-sr-legacy';
        } else if (food.isSurvey) {
          sourceLabel = 'USDA Survey (FNDDS)';
          chipClass += ' macros-source-survey';
        } else if (food.isExperimental) {
          sourceLabel = 'USDA Experimental';
          chipClass += ' macros-source-experimental';
        } else if (food.isBranded) {
          sourceLabel = 'USDA Branded';
          chipClass += ' macros-source-branded';
        } else {
          sourceLabel = 'USDA';
        }
      } else if (food.source === 'openfoodfacts') {
        sourceLabel = 'Open Food Facts';
        chipClass += ' macros-source-openfoodfacts';
      } else {
        sourceLabel = t(`food.search.source.${food.source}`);
      }

      chipsDiv.createSpan({
        cls: chipClass,
        text: sourceLabel,
      });

      // Add quality indicators for different sources
      if (food.isFoundation) {
        chipsDiv.createSpan({
          cls: 'macros-quality-chip macros-foundation-indicator',
          text: 'High Quality',
          attr: { title: 'Foundation data is the most reliable and comprehensive USDA data' },
        });
      } else if (food.source === 'openfoodfacts') {
        // Add data quality indicator for Open Food Facts
        if (food.dataQuality === 'high') {
          chipsDiv.createSpan({
            cls: 'macros-quality-chip macros-off-high-quality',
            text: 'High Quality',
            attr: { title: 'High quality Open Food Facts data' },
          });
        } else if (food.dataQuality === 'medium') {
          chipsDiv.createSpan({
            cls: 'macros-quality-chip macros-off-medium-quality',
            text: 'Medium Quality',
            attr: { title: 'Medium quality Open Food Facts data' },
          });
        }

        // Add nutrition grade if available
        if (
          food.nutritionGrade &&
          ['A', 'B', 'C', 'D', 'E'].includes(food.nutritionGrade.toUpperCase())
        ) {
          chipsDiv.createSpan({
            cls: `macros-nutrition-grade macros-nutrition-grade-${food.nutritionGrade.toLowerCase()}`,
            text: `Grade ${food.nutritionGrade.toUpperCase()}`,
            attr: { title: 'Nutri-Score nutrition grade' },
          });
        }

        // Add NOVA group indicator if available
        if (food.novaGroup && food.novaGroup >= 1 && food.novaGroup <= 4) {
          // Fixed: Removed unused variable assignment
          chipsDiv.createSpan({
            cls: `macros-nova-chip macros-nova-${food.novaGroup}`,
            text: `NOVA ${food.novaGroup}`,
            attr: { title: 'NOVA food processing classification' },
          });
        }
      }

      // Food description
      // Fixed: Prefix unused variable with underscore
      contentDiv.createDiv({
        cls: 'food-result-description',
        text: food.description,
      });

      // Micronutrient summary (only for foods whose source provided per-100g
      // micronutrient data; many database entries have none recorded).
      this.renderMicronutrientSummary(contentDiv, food);

      // Add product image for Open Food Facts if available
      if (food.source === 'openfoodfacts' && food.imageUrl) {
        const imageDiv = contentDiv.createDiv({ cls: 'food-result-image' });
        const img = imageDiv.createEl('img', {
          attr: {
            src: food.imageUrl,
            alt: food.name,
            loading: 'lazy',
          },
          cls: 'food-product-image',
        });

        // Handle image load errors gracefully
        img.addEventListener('error', () => {
          imageDiv.addClass('macros-u-hidden');
        });
      }

      if (index === this.selectedIndex) {
        foodDiv.addClass('highlighted-result');
      }

      this.resultsComponent.registerDomEvent(foodDiv, 'click', () => {
        void this.handleFoodSelection(food);
      });

      this.resultsComponent.registerDomEvent(foodDiv, 'mouseenter', () => {
        this.selectedIndex = index;
        this.highlightSelectedResult();
      });
    });

    // Add infinite scroll functionality
    this.setupInfiniteScroll(searchTerm);
  }

  private async handleFoodSelection(food: UnifiedFoodResult): Promise<void> {
    // Check if this is from API search (not already saved food)
    if (food.source === 'usda' || food.source === 'fatsecret' || food.source === 'openfoodfacts') {
      await this.promptForFileName(food);
    } else {
      // Directly call onSelect for already saved foods
      this.onSelect(food);
      this.close();
    }
  }

  private async promptForFileName(food: UnifiedFoodResult): Promise<void> {
    // Default filename is the API food title with unsupported filename characters removed
    const modal = new FileNameModal(
      this.app,
      this.sanitizeFileName(food.name),
      food.gramsServing || 100, // Pass the original serving size
      async (fileName: string, defaultServing?: number) => {
        // Use the SAME sanitization logic as DataManager
        const safeFileName = this.sanitizeFileName(fileName);

        // Check if sanitization changed the filename significantly
        if (safeFileName !== fileName.trim()) {
          this.plugin?.logger.debug(`Filename sanitized: "${fileName}" -> "${safeFileName}"`);
        }

        // Check existence using the sanitized filename
        const existsResult = await this.checkFileExists(safeFileName);
        if (existsResult.exists && existsResult.file && this.plugin) {
          try {
            const payload = await this.buildFoodNotePayload(food, fileName, defaultServing);
            if (!payload) return false;

            const incomingMarkdown = shouldUseTemplater(this.plugin.settings)
              ? await renderFoodNoteWithTemplater(
                  this.app,
                  this.plugin.settings.templaterTemplatePath,
                  existsResult.file,
                  payload.foodContext
                )
              : payload.frontmatter;

            const existingContent = await this.app.vault.read(existsResult.file);
            const previewCounts = previewFoodMergeCounts(
              existingContent,
              incomingMarkdown,
              this.plugin.settings.propertyAliases
            );

            const action = await promptFoodConflictAction(this.app, safeFileName, previewCounts);
            if (action === 'cancel') {
              return false; // Keep FileNameModal open
            }

            const mergeRes = await mergeFoodNoteFile(
              this.app,
              existsResult.file,
              incomingMarkdown,
              action,
              this.plugin.settings.propertyAliases
            );

            if (action === 'fill-missing') {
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

            this.plugin.dataManager.invalidateFileCache();
            this.plugin.refreshMacrosTables?.();
            this.close();
            await openCreatedFoodNote(
              this.app,
              mergeRes.file,
              this.plugin.settings.openCreatedFoodNote,
              true
            );
            return true;
          } catch (error) {
            this.plugin?.logger.error('Error updating existing food file:', error);
            new Notice(`Error updating food item: ${(error as Error).message}`);
            return false;
          }
        }

        // File name is unique, proceed with saving
        try {
          // Pass the ORIGINAL filename and default serving to saveFoodFile
          const createdFile = await this.saveFoodFile(food, fileName, defaultServing);
          // Don't call this.onSelect(food) here - saveFoodFile already shows success notice
          this.close();
          if (createdFile && this.plugin) {
            await openCreatedFoodNote(
              this.app,
              createdFile,
              this.plugin.settings.openCreatedFoodNote,
              true
            );
          }
          return true; // Close modal
        } catch (error) {
          this.plugin?.logger.error('Error saving food file:', error);
          new Notice(`Error saving food item: ${(error as Error).message}`);
          return false; // Keep modal open
        }
      },
      this.plugin
    );

    modal.open();
  }

  // Proper file existence check with normalization and case-insensitive fallback
  private async checkFileExists(
    fileName: string
  ): Promise<{ exists: boolean; file?: TFile; path?: string }> {
    if (!this.plugin) return { exists: false };

    try {
      const safeFileName = this.sanitizeFileName(fileName);
      const folder = normalizePath(this.plugin.settings.storageFolder);
      const filePath = normalizePath(`${folder}/${safeFileName}.md`);

      const exactFile = this.app.vault.getAbstractFileByPath(filePath);
      if (exactFile instanceof TFile) {
        this.plugin.logger.debug(`File existence check: ${safeFileName}.md -> true`);
        return { exists: true, file: exactFile, path: exactFile.path };
      }

      // Case-insensitive match against the exact normalized target path (works for both subfolders and vault root '/')
      const targetPathLower = filePath.toLowerCase();
      const ciFile = this.app.vault
        .getMarkdownFiles()
        .find((f) => normalizePath(f.path).toLowerCase() === targetPathLower);
      if (ciFile) {
        this.plugin.logger.debug(
          `File existence check (case-insensitive): ${safeFileName}.md -> ${ciFile.path}`
        );
        return { exists: true, file: ciFile, path: ciFile.path };
      }

      this.plugin.logger.debug(`File existence check: ${safeFileName}.md -> false`);
      return { exists: false, path: filePath };
    } catch (error) {
      this.plugin.logger.error('Error checking file existence:', error);
      return { exists: false };
    }
  }

  // Helper to sanitize filename - shared with DataManager & ManualFoodEntryModal
  private sanitizeFileName(fileName: string): string {
    return sanitizeFoodFileName(fileName);
  }

  private async buildFoodNotePayload(
    food: UnifiedFoodResult,
    fileName: string,
    defaultServing?: number
  ): Promise<{
    folderPath: string;
    filePath: string;
    safeFileName: string;
    servingSize: number;
    frontmatter: string;
    foodContext: FoodTemplateContext;
  } | null> {
    if (!this.plugin) return null;

    // Extract nutrition data from the food result; keep undefined when not reported
    // by the source API (never fabricate values or default missing fields to 0).
    let calories: number | undefined;
    let kj: number | undefined;
    let protein: number | undefined;
    let fat: number | undefined;
    let carbs: number | undefined;
    let fiber: number | undefined;
    let sugars: number | undefined;
    let salt: number | undefined;

    const readNum = (val: unknown): number | undefined =>
      typeof val === 'number' && Number.isFinite(val) ? val : undefined;

    const rawObj =
      food.raw && typeof food.raw === 'object' ? (food.raw as Record<string, unknown>) : undefined;

    if (food.source === 'openfoodfacts') {
      calories = readNum(food.calories) ?? readNum(rawObj?.calories);
      kj = readNum(food.kj) ?? readNum(rawObj?.kj);
      protein = readNum(food.protein) ?? readNum(rawObj?.protein);
      fat = readNum(food.fat) ?? readNum(rawObj?.fat);
      carbs = readNum(food.carbs) ?? readNum(rawObj?.carbs);
      fiber = readNum(rawObj?.fiber);
      sugars = readNum(rawObj?.sugars);
      salt = readNum(rawObj?.salt);
    } else if (
      food.source === 'usda' &&
      (rawObj ||
        food.calories !== undefined ||
        food.kj !== undefined ||
        food.protein !== undefined ||
        food.fat !== undefined ||
        food.carbs !== undefined)
    ) {
      calories = readNum(food.calories) ?? readNum(rawObj?.calories);
      kj = readNum(food.kj) ?? readNum(rawObj?.kj);
      protein = readNum(food.protein) ?? readNum(rawObj?.protein);
      fat = readNum(food.fat) ?? readNum(rawObj?.fat);
      carbs = readNum(food.carbs) ?? readNum(rawObj?.carbs);
    } else {
      calories = readNum(food.calories);
      kj = readNum(food.kj);
      protein = readNum(food.protein);
      fat = readNum(food.fat);
      carbs = readNum(food.carbs);

      // Fallback: parse reported numbers from description (missing values stay undefined)
      if (
        calories === undefined &&
        protein === undefined &&
        fat === undefined &&
        carbs === undefined &&
        food.description
      ) {
        const caloriesMatch = food.description.match(/Calories:\s*([\d,]+(?:\.\d+)?)kcal/i);
        const proteinMatch = food.description.match(/Protein:\s*([\d,]+(?:\.\d+)?)g/i);
        const fatMatch = food.description.match(/Fat:\s*([\d,]+(?:\.\d+)?)g/i);
        const carbsMatch = food.description.match(/Carbs:\s*([\d,]+(?:\.\d+)?)g/i);

        const parseMatch = (m: RegExpMatchArray | null): number | undefined => {
          if (!m) return undefined;
          const n = parseFloat(m[1].replace(/,/g, ''));
          return Number.isFinite(n) ? n : undefined;
        };
        calories = parseMatch(caloriesMatch);
        protein = parseMatch(proteinMatch);
        fat = parseMatch(fatMatch);
        carbs = parseMatch(carbsMatch);
      }
    }

    // Standardize all saved macros to per 100g (micronutrients from USDA, OFF,
    // and FatSecret food.get.v4 are already normalized per 100g).
    const sourceServingGrams = food.gramsServing || 100;
    if (sourceServingGrams > 0 && sourceServingGrams !== 100) {
      const scaleTo100g = 100 / sourceServingGrams;
      if (calories !== undefined) calories = Math.round(calories * scaleTo100g * 10) / 10;
      if (kj !== undefined) kj = Math.round(kj * scaleTo100g * 10) / 10;
      if (protein !== undefined) protein = Math.round(protein * scaleTo100g * 100) / 100;
      if (fat !== undefined) fat = Math.round(fat * scaleTo100g * 100) / 100;
      if (carbs !== undefined) carbs = Math.round(carbs * scaleTo100g * 100) / 100;
    }
    const servingSize = 100;

    // Resolve micronutrients for this food. USDA and Open Food Facts attach
    // canonical per-100g data to the search result; FatSecret text search only
    // exposes it via a detail lookup, whereas ID search already populated food.micronutrients.
    let micronutrients: Record<string, number> = {};
    const hasPrepopulatedMicros = food.micronutrients !== undefined;
    if (food.micronutrients && typeof food.micronutrients === 'object') {
      micronutrients = { ...food.micronutrients };
    }
    if (
      !hasPrepopulatedMicros &&
      food.source === 'fatsecret' &&
      food.raw &&
      typeof food.raw === 'object'
    ) {
      const foodId = (food.raw as Record<string, string>).food_id;
      const fsKey = this.plugin.settings.fatSecretApiKey?.trim();
      const fsSecret = this.plugin.settings.fatSecretApiSecret?.trim();
      if (foodId && fsKey && fsSecret) {
        try {
          const fsMicros = await fetchFatSecretMicronutrients(
            this.app,
            String(foodId),
            fsKey,
            fsSecret
          );
          if (fsMicros) micronutrients = fsMicros.micronutrients;
        } catch (microErr) {
          this.plugin.logger.error('Error fetching FatSecret micronutrients:', microErr);
        }
      }
    }
    // Merge optional Open Food Facts fiber/sugar/salt into micronutrients so all
    // tracked nutrients flow through the single canonical MICRONUTRIENT_KEYS loop.
    const mergeOptionalMicro = (key: string, raw?: number | string) => {
      if (micronutrients[key] != null || raw == null) return;
      const parsed = typeof raw === 'number' ? raw : parseFloat(raw);
      if (Number.isFinite(parsed) && parsed >= 0) {
        micronutrients[key] = parsed;
      }
    };
    mergeOptionalMicro('fiber', fiber);
    mergeOptionalMicro('sugar', sugars);
    mergeOptionalMicro('salt', salt);

    // Create the markdown content
    const rawFdcVal =
      food.source === 'usda' && food.raw && typeof food.raw === 'object' && 'fdcId' in food.raw
        ? (food.raw as Record<string, unknown>).fdcId
        : undefined;
    const rawFdcId =
      typeof rawFdcVal === 'string' || typeof rawFdcVal === 'number'
        ? String(rawFdcVal).trim()
        : '';
    const fdcId =
      food.source === 'usda'
        ? rawFdcId ||
          String(food.id || '')
            .replace(/^usda_/i, '')
            .trim()
        : '';

    const rawOffVal =
      food.source === 'openfoodfacts' &&
      food.raw &&
      typeof food.raw === 'object' &&
      'code' in food.raw
        ? (food.raw as Record<string, unknown>).code
        : undefined;
    const rawOffCode =
      typeof rawOffVal === 'string' || typeof rawOffVal === 'number'
        ? String(rawOffVal).trim()
        : '';
    const offCode =
      food.source === 'openfoodfacts'
        ? rawOffCode ||
          String(food.id || '')
            .replace(/^off_/i, '')
            .trim()
        : '';

    const resolvedSourceUrl =
      food.sourceUrl ||
      (food.source === 'usda' && fdcId
        ? `https://fdc.nal.usda.gov/food-details/${fdcId}/nutrients`
        : food.source === 'openfoodfacts' && offCode
          ? `https://world.openfoodfacts.org/product/${offCode}`
          : food.source === 'fatsecret' &&
              food.raw &&
              typeof food.raw === 'object' &&
              'food_url' in food.raw
            ? String((food.raw as Record<string, string>).food_url || '')
            : '');

    // Exact food title from the API (used for heading & Templater `food.title`)
    const apiFoodTitle = food.name.trim();
    // Sanitize filename for actual file creation (unsupported filename chars removed)
    const safeFileName = this.sanitizeFileName(fileName);

    const formatYamlMacro = (val: number | undefined): string =>
      val !== undefined && Number.isFinite(val) ? ` ${val}` : '';
    const formatBodyMacro = (val: number | undefined, unit: string): string =>
      val !== undefined && Number.isFinite(val) ? ` ${val}${unit}` : '';

    let frontmatter = `---
calories:${formatYamlMacro(calories)}${kj !== undefined ? `\nkj: ${kj}` : ''}
protein:${formatYamlMacro(protein)}
fat:${formatYamlMacro(fat)}
carbs:${formatYamlMacro(carbs)}${defaultServing && defaultServing !== servingSize ? `\ndefault_serving_size: ${defaultServing}g` : ''}
source: ${food.source}${resolvedSourceUrl ? `\nsource_url: ${JSON.stringify(resolvedSourceUrl)}` : ''}`;

    // Track emitted frontmatter keys to prevent duplicate YAML keys
    const emittedKeys = new Set<string>([
      'calories',
      'kj',
      'protein',
      'fat',
      'carbs',
      'default_serving_size',
      'source',
      'source_url',
    ]);

    // Add source-specific metadata (YAML-escaped, omitting empty values)
    if (food.source === 'usda') {
      if (fdcId) frontmatter += `\nfdc_id: ${fdcId}`;
      if (food.dataType) frontmatter += `\ndata_type: ${JSON.stringify(food.dataType)}`;
      if (food.isFoundation) frontmatter += `\nfoundation_food: true`;
    } else if (food.source === 'openfoodfacts') {
      if (offCode) frontmatter += `\noff_code: ${JSON.stringify(offCode)}`;
    }

    if (food.brandName) frontmatter += `\nbrand: ${JSON.stringify(food.brandName)}`;
    if (food.categories) frontmatter += `\ncategories: ${JSON.stringify(food.categories)}`;
    if (Array.isArray(food.ingredients) && food.ingredients.length > 0) {
      frontmatter += `\ningredients:\n${food.ingredients.map((item) => `  - ${JSON.stringify(item)}`).join('\n')}`;
    }
    if (food.nutritionGrade)
      frontmatter += `\nnutrition_grade: ${JSON.stringify(food.nutritionGrade)}`;
    if (
      typeof food.novaGroup === 'number' &&
      Number.isInteger(food.novaGroup) &&
      food.novaGroup >= 1 &&
      food.novaGroup <= 4
    ) {
      frontmatter += `\nnova_group: ${food.novaGroup}`;
    }
    if (food.ecoscore) frontmatter += `\necoscore: ${JSON.stringify(food.ecoscore)}`;
    if (food.dataQuality) frontmatter += `\ndata_quality: ${JSON.stringify(food.dataQuality)}`;
    if (typeof food.completeness === 'number' && Number.isFinite(food.completeness)) {
      frontmatter += `\ncompleteness: ${food.completeness}`;
    }
    if (food.imageUrl) frontmatter += `\nimage_url: ${JSON.stringify(food.imageUrl)}`;

    // Add micronutrient keys in grams (read back by extractMicronutrients()).
    // Preserve explicit 0 reported by the API; only skip absent/non-finite keys.
    for (const microKey of MICRONUTRIENT_KEYS) {
      if (emittedKeys.has(microKey)) continue;
      const microValue = micronutrients[microKey];
      if (microValue == null || !Number.isFinite(microValue)) continue;
      frontmatter += `\n${microKey}: ${formatGramAmount(microValue)}`;
      emittedKeys.add(microKey);
    }

    frontmatter += `\ncreated: ${new Date().toISOString()}
---

# ${apiFoodTitle}

${food.description}

## Nutritional Information (per ${servingSize}g)
- **Calories:**${formatBodyMacro(calories, ' kcal')}
- **Protein:**${formatBodyMacro(protein, 'g')}
- **Fat:**${formatBodyMacro(fat, 'g')}
- **Carbohydrates:**${formatBodyMacro(carbs, 'g')}`;

    // Readable micronutrient breakdown for any nutrients reported by the source (including explicit 0).
    const microKeysPresent = MICRONUTRIENT_KEYS.filter(
      (k) => micronutrients[k] != null && Number.isFinite(micronutrients[k])
    );
    if (microKeysPresent.length > 0) {
      frontmatter += `\n\n## Micronutrients (per ${servingSize}g)`;
      for (const microKey of microKeysPresent) {
        const def = MICRONUTRIENT_MAP[microKey];
        const microLabel = def ? def.label : microKey;
        frontmatter += `\n- **${microLabel}:** ${formatGramAmount(micronutrients[microKey])}g`;
      }
    }

    let sourceText = '';
    if (food.source === 'usda') {
      sourceText = resolvedSourceUrl
        ? `[USDA FoodData Central](${resolvedSourceUrl})`
        : 'USDA FoodData Central';
    } else if (food.source === 'openfoodfacts') {
      sourceText = resolvedSourceUrl
        ? `[Open Food Facts](${resolvedSourceUrl})`
        : 'Open Food Facts (Community Database)';
    } else {
      sourceText = resolvedSourceUrl ? `[FatSecret](${resolvedSourceUrl})` : 'FatSecret';
    }

    frontmatter += `\n\n**Source:** ${sourceText}`;
    if (food.brandName) frontmatter += `\n**Brand:** ${food.brandName}`;
    if (food.nutritionGrade)
      frontmatter += `\n**Nutrition Grade:** ${food.nutritionGrade.toUpperCase()} (Nutri-Score)`;
    if (
      typeof food.novaGroup === 'number' &&
      Number.isInteger(food.novaGroup) &&
      food.novaGroup >= 1 &&
      food.novaGroup <= 4
    ) {
      const novaLabels = [
        '',
        'Unprocessed or minimally processed',
        'Processed culinary ingredients',
        'Processed foods',
        'Ultra-processed foods',
      ];
      frontmatter += `\n**Processing Level:** NOVA ${food.novaGroup} (${novaLabels[food.novaGroup]})`;
    }
    if (defaultServing && defaultServing !== servingSize) {
      frontmatter += `\n**Default Serving Size:** ${defaultServing}g`;
    }
    if (food.categories) frontmatter += `\n**Categories:** ${food.categories}`;
    if (Array.isArray(food.ingredients) && food.ingredients.length > 0) {
      frontmatter += `\n\n**Ingredients:**\n${food.ingredients.map((item) => `- ${item}`).join('\n')}`;
    }

    // Add data quality notice for Open Food Facts
    if (food.source === 'openfoodfacts' && food.dataQuality !== 'high') {
      frontmatter += `\n\n> **Note:** This data comes from the Open Food Facts community database. Please verify nutrition information if accuracy is critical for your needs.`;
    }

    const folderPath = normalizePath(this.plugin.settings.storageFolder);
    const filePath = normalizePath(`${folderPath}/${safeFileName}.md`);

    const foodContext = buildFoodTemplateContext({
      title: apiFoodTitle,
      description: food.description || '',
      source: food.source,
      sourceUrl: resolvedSourceUrl || undefined,
      calories,
      kj,
      protein,
      fat,
      carbs,
      defaultServingSizeGrams:
        defaultServing && defaultServing !== 100 ? defaultServing : undefined,
      micronutrients,
      brand: food.brandName,
      fdcId: fdcId || undefined,
      dataType: food.dataType,
      foundationFood: food.isFoundation ? true : undefined,
      offCode: offCode || undefined,
      categories: food.categories,
      ingredients: food.ingredients,
      nutritionGrade: food.nutritionGrade,
      novaGroup: food.novaGroup,
      ecoscore: food.ecoscore,
      dataQuality: food.dataQuality,
      completeness: food.completeness,
      imageUrl: food.imageUrl,
      raw: food.raw,
    });

    return {
      folderPath,
      filePath,
      safeFileName,
      servingSize,
      frontmatter,
      foodContext,
    };
  }

  private async saveFoodFile(
    food: UnifiedFoodResult,
    fileName: string,
    defaultServing?: number
  ): Promise<TFile | null> {
    if (!this.plugin) return null;

    const payload = await this.buildFoodNotePayload(food, fileName, defaultServing);
    if (!payload) return null;

    const { folderPath, filePath, servingSize, frontmatter, foodContext } = payload;

    try {
      let createdFile: TFile;
      if (shouldUseTemplater(this.plugin.settings)) {
        createdFile = await createFoodNoteWithTemplater(
          this.app,
          this.plugin.settings.templaterTemplatePath,
          filePath,
          foodContext
        );
      } else {
        // Ensure folder exists
        const folder = this.app.vault.getFolderByPath(folderPath);
        if (!folder) {
          await this.app.vault.createFolder(folderPath);
        }

        // Use proper Obsidian API for file creation
        createdFile = await this.app.vault.create(filePath, frontmatter);
      }

      let successMessage = `Food item "${fileName}" saved successfully!`;
      if (defaultServing && defaultServing !== servingSize) {
        successMessage += ` Default serving: ${defaultServing}g`;
      }
      new Notice(successMessage);

      // Invalidate cache & refresh open macro tables so newly saved foods appear immediately
      this.plugin.dataManager.invalidateFileCache();
      this.plugin.refreshMacrosTables?.();
      return createdFile;
    } catch (error) {
      if ((error as Error).message?.includes('already exists')) {
        throw new Error('File already exists. Please choose a different name.');
      }
      throw error;
    }
  }

  private setupInfiniteScroll(searchTerm: string): void {
    // Store current search term
    this.currentSearchTerm = searchTerm;

    // Register scroll listener only once to avoid accumulating component cleanup entries
    if (!this.scrollHandler) {
      this.scrollHandler = (_event: Event) => {
        void this.handleScroll();
      };
      this.component.registerDomEvent(this.resultsContainer, 'scroll', this.scrollHandler);
    }
  }

  private handleScroll = async () => {
    if (this.isLoadingMore || !this.hasMoreResults || this.isBarcodeSearch) return;

    const container = this.resultsContainer;
    const scrollTop = container.scrollTop;
    const scrollHeight = container.scrollHeight;
    const clientHeight = container.clientHeight;

    // Load more when user scrolls to within 100px of bottom
    if (scrollTop + clientHeight >= scrollHeight - 100) {
      await this.loadMoreResults(this.currentSearchTerm);
    }
  };

  private async loadMoreResults(searchTerm: string): Promise<void> {
    if (
      this.isLoadingMore ||
      !this.hasMoreResults ||
      !this.plugin ||
      this.isBarcodeSearch ||
      isNumericFoodId(searchTerm)
    ) {
      return;
    }

    const requestGen = this.searchGeneration;
    const requestTab = this.currentTab;
    const nextPage = this.currentPage + 1;
    const queryTerm = this.effectiveSearchTerm || searchTerm;

    this.isLoadingMore = true;

    try {
      const settings = this.plugin.settings;
      let newResults: UnifiedFoodResult[] = [];

      if (requestTab === 'openfoodfacts') {
        if (settings.openFoodFactsEnabled !== false) {
          const userLocale = this.plugin.i18nManager?.getCurrentLocale() || 'en';
          const offLanguage =
            settings.openFoodFactsLanguage === 'auto' ? userLocale : settings.openFoodFactsLanguage;

          const { searchOpenFoodFacts } = await import('../../core/openFoodFacts');
          const offResults = await searchOpenFoodFacts(
            this.app,
            queryTerm,
            nextPage,
            this.maxResults,
            offLanguage
          );

          newResults = offResults.map(offResultToUnified);
          if (settings.openFoodFactsDataQualityFilter !== 'all') {
            newResults = newResults.filter((result) => {
              if (settings.openFoodFactsDataQualityFilter === 'high') {
                return result.dataQuality === 'high';
              } else if (settings.openFoodFactsDataQualityFilter === 'medium') {
                return result.dataQuality === 'high' || result.dataQuality === 'medium';
              }
              return true;
            });
          }
        }
      } else if (requestTab === 'usda-foundation') {
        // Foundation foods don't typically support pagination well, disable
        this.hasMoreResults = false;
        return;
      } else if (requestTab === 'usda-branded') {
        if (settings.usdaEnabled && settings.usdaApiKey?.trim()) {
          const usdaResults = await searchFoods(
            this.app,
            queryTerm,
            nextPage,
            this.maxResults,
            settings.usdaApiKey.trim(),
            ['Branded']
          );
          newResults = usdaResults.filter((item) => item.isBranded).map(usdaResultToUnified);
        }
      } else if (requestTab === 'usda-legacy') {
        if (settings.usdaEnabled && settings.usdaApiKey?.trim()) {
          const usdaResults = await searchFoods(
            this.app,
            queryTerm,
            nextPage,
            this.maxResults,
            settings.usdaApiKey.trim(),
            ['SR Legacy']
          );
          newResults = usdaResults.filter((item) => item.isSrLegacy).map(usdaResultToUnified);
        }
      } else if (requestTab === 'usda-survey') {
        if (settings.usdaEnabled && settings.usdaApiKey?.trim()) {
          const usdaResults = await searchFoods(
            this.app,
            queryTerm,
            nextPage,
            this.maxResults,
            settings.usdaApiKey.trim(),
            ['Survey (FNDDS)']
          );
          newResults = usdaResults.filter((item) => item.isSurvey).map(usdaResultToUnified);
        }
      } else if (requestTab === 'usda-experimental') {
        if (settings.usdaEnabled && settings.usdaApiKey?.trim()) {
          const usdaResults = await searchFoods(
            this.app,
            queryTerm,
            nextPage,
            this.maxResults,
            settings.usdaApiKey.trim(),
            ['Experimental']
          );
          newResults = usdaResults.filter((item) => item.isExperimental).map(usdaResultToUnified);
        }
      } else if (requestTab === 'fatsecret') {
        if (
          settings.fatSecretEnabled &&
          settings.fatSecretApiKey?.trim() &&
          settings.fatSecretApiSecret?.trim()
        ) {
          const { searchFatSecret } = await import('../../core/search');

          newResults = await searchFatSecret(
            this.app,
            queryTerm,
            nextPage,
            this.maxResults,
            settings.fatSecretApiKey.trim(),
            settings.fatSecretApiSecret.trim()
          );
        }
      } else if (requestTab === 'all') {
        const sources: {
          fatSecret?: { enabled: boolean; apiKey: string; apiSecret: string };
          usda?: { enabled: boolean; apiKey: string };
          openFoodFacts?: { enabled: boolean };
        } = {};

        if (
          settings.fatSecretEnabled &&
          settings.fatSecretApiKey?.trim() &&
          settings.fatSecretApiSecret?.trim()
        ) {
          sources.fatSecret = {
            enabled: true,
            apiKey: settings.fatSecretApiKey.trim(),
            apiSecret: settings.fatSecretApiSecret.trim(),
          };
        }
        if (settings.usdaEnabled && settings.usdaApiKey?.trim()) {
          sources.usda = {
            enabled: true,
            apiKey: settings.usdaApiKey.trim(),
          };
        }
        if (settings.openFoodFactsEnabled !== false) {
          sources.openFoodFacts = {
            enabled: true,
          };
        }

        const userLocale = this.plugin.i18nManager?.getCurrentLocale() || 'en';
        const offLanguage =
          settings.openFoodFactsLanguage === 'auto' ? userLocale : settings.openFoodFactsLanguage;

        newResults = await searchAllSources(
          this.app,
          queryTerm,
          nextPage,
          this.maxResults,
          sources,
          offLanguage
        );

        if (settings.openFoodFactsDataQualityFilter !== 'all') {
          newResults = newResults.filter((result) => {
            if (result.source !== 'openfoodfacts') return true;
            if (settings.openFoodFactsDataQualityFilter === 'high') {
              return result.dataQuality === 'high';
            } else if (settings.openFoodFactsDataQualityFilter === 'medium') {
              return result.dataQuality === 'high' || result.dataQuality === 'medium';
            }
            return true;
          });
        }
      }

      // Guard against tab switch, new search, or modal close while loading more
      if (requestGen !== this.searchGeneration || requestTab !== this.currentTab) {
        return;
      }

      if (newResults.length > 0) {
        this.currentPage = nextPage;
        // Filter out duplicates based on ID
        const existingIds = new Set(this.allResults.map((r) => r.id));
        const uniqueNewResults = newResults.filter((r) => !existingIds.has(r.id));

        if (uniqueNewResults.length > 0) {
          this.allResults.push(...uniqueNewResults);
          this.results = this.allResults;
          this.hasMoreResults = true;

          // Update Fuse index with new results
          const allFoodDocs: FoodDoc[] = this.allResults.map(unifiedResultToFoodDoc);
          buildFuseIndex(this.currentTab, allFoodDocs);

          // Re-render with new results
          this.renderResults(searchTerm);
          this.storeResultsInCache(searchTerm);
        } else {
          this.hasMoreResults = false;
        }
      } else {
        this.hasMoreResults = false;
      }
    } catch {
      if (requestGen === this.searchGeneration && requestTab === this.currentTab) {
        this.hasMoreResults = false;
      }
    } finally {
      if (requestGen === this.searchGeneration && requestTab === this.currentTab) {
        this.isLoadingMore = false;
      }
    }
  }
}

// Enhanced FileNameModal with default serving size option
class FileNameModal extends Modal {
  private fileNameInput: HTMLInputElement;
  private defaultServingInput: HTMLInputElement;
  private submitButton: HTMLElement;
  private component: Component;
  private isSubmitting = false;
  private focusTimer: number | null = null;

  constructor(
    app: App,
    private defaultName: string,
    private originalServingSize: number, // The serving size from the API result
    private onSubmit: (fileName: string, defaultServing?: number) => Promise<boolean>, // Updated signature
    private plugin?: MacrosPlugin
  ) {
    super(app);
    this.component = new Component();
  }

  onOpen() {
    this.component.load();
    const { contentEl } = this;
    contentEl.addClass('file-name-modal');

    // Fixed: Prefix unused variables with underscore
    contentEl.createEl('h2', {
      text: 'Save food item',
      cls: 'modal-title',
    });

    contentEl.createEl('p', {
      text: 'Please enter a name and default serving size for this food item:',
      cls: 'modal-description',
    });

    // Input container
    const inputContainer = contentEl.createDiv({ cls: 'modal-content' });

    // File name input section
    const nameSection = inputContainer.createDiv({ cls: 'setting-item' });
    const nameInfo = nameSection.createDiv({ cls: 'setting-item-info' });
    nameInfo.createDiv({
      text: 'File Name:',
      cls: 'setting-item-name',
    });

    const nameControl = nameSection.createDiv({ cls: 'setting-item-control' });
    this.fileNameInput = nameControl.createEl('input', {
      type: 'text',
      cls: 'mod-text',
      value: this.defaultName,
    });

    // Default serving size input section
    const servingSection = inputContainer.createDiv({ cls: 'setting-item' });
    const servingInfo = servingSection.createDiv({ cls: 'setting-item-info' });
    servingInfo.createDiv({
      text: 'Default Serving Size (grams):',
      cls: 'setting-item-name',
    });
    servingInfo.createDiv({
      text: `Optional: Set a custom default serving size for when you add this food to your macros. If not set, it will use ${this.originalServingSize}g from the API.`,
      cls: 'setting-item-description',
    });

    const servingControl = servingSection.createDiv({ cls: 'setting-item-control' });
    this.defaultServingInput = servingControl.createEl('input', {
      type: 'number',
      cls: 'mod-text',
      value: this.originalServingSize.toString(),
      attr: {
        min: '0.1',
        step: '0.1',
        placeholder: this.originalServingSize.toString(),
      },
    });

    // Button container
    const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });

    const cancelButton = buttonContainer.createEl('button', {
      text: 'Cancel',
      cls: 'mod-button',
    });

    this.submitButton = buttonContainer.createEl('button', {
      text: 'Save',
      cls: 'mod-button mod-cta',
    });

    // Event handlers
    this.component.registerDomEvent(cancelButton, 'click', () => {
      this.close();
    });

    this.component.registerDomEvent(this.submitButton, 'click', async () => {
      await this.handleSubmit();
    });

    this.component.registerDomEvent(this.fileNameInput, 'keydown', async (event: KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        // Move to serving size input
        this.defaultServingInput.focus();
      } else if (event.key === 'Escape') {
        this.close();
      }
    });

    this.component.registerDomEvent(
      this.defaultServingInput,
      'keydown',
      async (event: KeyboardEvent) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          await this.handleSubmit();
        } else if (event.key === 'Escape') {
          this.close();
        }
      }
    );

    // Auto-focus and select text
    this.focusTimer = window.setTimeout(() => {
      this.focusTimer = null;
      if (this.fileNameInput?.isConnected) {
        this.fileNameInput.focus();
        this.fileNameInput.select();
      }
    }, 50);
  }

  private async handleSubmit(): Promise<void> {
    // Prevent double submission
    if (this.isSubmitting) return;

    const fileName = this.fileNameInput.value.trim();
    const defaultServingStr = this.defaultServingInput.value.trim();

    if (!fileName) {
      new Notice('Please enter a file name.');
      this.fileNameInput.focus();
      return;
    }

    // Validate optional serving size (empty -> fall back to originalServingSize when non-100g)
    let defaultServing: number | undefined =
      this.originalServingSize > 0 && this.originalServingSize !== 100
        ? this.originalServingSize
        : undefined;
    if (defaultServingStr !== '') {
      const parsed = parseFloat(defaultServingStr);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        new Notice('Please enter a valid serving size greater than 0.');
        this.defaultServingInput.focus();
        return;
      }
      defaultServing = parsed;
    }

    // Disable button during submission
    this.isSubmitting = true;
    (this.submitButton as HTMLButtonElement).disabled = true;
    this.submitButton.textContent = 'Saving...';

    try {
      // Pass both filename and default serving size
      const shouldClose = await this.onSubmit(fileName, defaultServing);
      if (shouldClose) {
        this.close();
      }
    } catch (error) {
      new Notice(`Error: ${(error as Error).message}`);
    } finally {
      // Re-enable button
      this.isSubmitting = false;
      (this.submitButton as HTMLButtonElement).disabled = false;
      this.submitButton.textContent = 'Save';
    }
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
