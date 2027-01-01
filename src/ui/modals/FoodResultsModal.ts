import { App, Modal, Component, Notice } from 'obsidian';
import { extractServingSize } from '../../utils/nutritionUtils';
import { fetchFoodData, FoodItem } from '../../core/api';
import MacrosPlugin from '../../main';
import { t } from '../../lang/I18nManager';

export class FoodResultsModal extends Modal {
  currentPage = 0;
  maxResults = 25;
  results: FoodItem[] = [];
  selectedIndex = -1;
  private component: Component;
  private plugin?: MacrosPlugin;
  private isLoading = false;
  private requestGen = 0;
  private isClosed = false;

  constructor(
    public app: App,
    public searchTerm: string,
    public apiKey: string,
    public apiSecret: string,
    public onSelect: (item: FoodItem) => void,
    plugin?: MacrosPlugin
  ) {
    super(app);
    this.plugin = plugin;
    this.component = new Component();
  }

  async loadPage(page: number) {
    if (this.isLoading || page < 0) return;
    const gen = ++this.requestGen;
    this.isLoading = true;
    this.selectedIndex = -1;

    try {
      const results = await fetchFoodData(
        this.app,
        this.searchTerm,
        page,
        this.maxResults,
        this.apiKey,
        this.apiSecret
      );
      if (this.isClosed || gen !== this.requestGen) return;
      this.currentPage = page;
      this.results = results;
      this.renderContent();
    } catch (error) {
      if (this.isClosed || gen !== this.requestGen) return;
      this.plugin?.logger?.error('Error loading food results page:', error);
      new Notice(t('food.search.error.fetchFailed'));
    } finally {
      if (gen === this.requestGen) {
        this.isLoading = false;
      }
    }
  }

  onOpen() {
    this.isClosed = false;
    this.component.load();
    void this.loadPage(0);

    // Add document-level event handling on the modal's own document (popout-safe)
    const doc = this.contentEl.ownerDocument || activeDocument;
    this.component.registerDomEvent(doc, 'keydown', this.handleKeyNav);
  }

  onClose() {
    this.isClosed = true;
    this.requestGen++;
    this.results = [];
    this.selectedIndex = -1;
    // Component cleanup will handle the document event listener
    this.component.unload();
    this.contentEl.empty();
  }

  private updateHighlight() {
    const items = this.contentEl.querySelectorAll('.food-result-item');
    items.forEach((item, index) => {
      item.toggleClass('highlighted-result', index === this.selectedIndex);
    });
    const selected = this.contentEl.querySelector('.food-result-item.highlighted-result');
    if (selected) {
      selected.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  handleKeyNav = (event: KeyboardEvent) => {
    if (this.isClosed) return;
    const displayed = this.getDisplayedResults();
    if (displayed.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.selectedIndex = (this.selectedIndex + 1) % displayed.length;
      this.updateHighlight();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.selectedIndex = (this.selectedIndex - 1 + displayed.length) % displayed.length;
      this.updateHighlight();
    } else if (
      event.key === 'Enter' &&
      this.selectedIndex >= 0 &&
      this.selectedIndex < displayed.length
    ) {
      event.preventDefault();
      this.onSelect(displayed[this.selectedIndex]);
      this.close();
    }
  };

  private getDisplayedResults(): FoodItem[] {
    return this.results;
  }

  // Helper function to safely escape regex special characters
  escapeRegExp(string: string): string {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  renderContent() {
    const { contentEl } = this;
    contentEl.empty();

    // Create dynamic header with page information
    contentEl.createEl('h2', {
      text: t('food.search.results', {
        searchTerm: this.searchTerm,
        page: (this.currentPage + 1).toString(),
      }),
    });

    const displayed = this.getDisplayedResults();
    if (displayed.length === 0) {
      contentEl.createEl('p', { text: t('food.search.noResults') });
    } else {
      const escapedSearchTerm = this.escapeRegExp(this.searchTerm);

      displayed.forEach((food, index) => {
        const foodDiv = contentEl.createDiv({ cls: 'food-result-item' });

        // Split the food name by the search term for highlighting
        const regex = new RegExp(`(${escapedSearchTerm})`, 'gi');
        const parts = food.food_name.split(regex);

        parts.forEach((part) => {
          if (part.toLowerCase() === this.searchTerm.toLowerCase()) {
            foodDiv.createEl('strong', { text: part });
          } else if (part) {
            foodDiv.createSpan({ text: part });
          }
        });

        // Add the serving size
        const servingSize = extractServingSize(food.food_description);
        const servingSpan = foodDiv.createSpan();
        servingSpan.textContent = ` - ${servingSize}`;

        if (index === this.selectedIndex) {
          foodDiv.addClass('highlighted-result');
        }

        foodDiv.addEventListener('click', () => {
          this.onSelect(food);
          this.close();
        });
      });
    }

    const navDiv = contentEl.createDiv({ cls: 'food-nav' });

    if (this.currentPage > 0) {
      const prevBtn = navDiv.createEl('button', { text: `< ${t('general.previous')}` });
      prevBtn.addClass('mod-button');

      prevBtn.addEventListener('click', () => {
        void this.loadPage(this.currentPage - 1);
      });
    }

    navDiv.createSpan({ text: ` ${t('general.page')} ${this.currentPage + 1} ` });

    if (this.results.length === this.maxResults) {
      const nextBtn = navDiv.createEl('button', { text: `${t('general.next')} >` });
      nextBtn.addClass('mod-button');

      nextBtn.addEventListener('click', () => {
        void this.loadPage(this.currentPage + 1);
      });
    }
  }
}
