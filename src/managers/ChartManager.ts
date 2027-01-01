import MacrosPlugin from '../main';
import { Chart, ChartConfiguration, TooltipItem, registerables } from 'chart.js';
import { ChartLoader, MacrosState, DOMUtils } from '../utils';
import { formatChartTitle, getCurrentEnergyUnitString } from '../utils/formatters';
import { t } from '../lang/I18nManager';
import { convertEnergyUnit } from '../utils/energyUtils';
import { drawWhenVisible } from '../utils/visibility';

interface ExtendedWindow extends Window {
  Chart?: typeof Chart;
  macroCharts?: Record<string, Chart>;
}

/**
 * ChartManager
 * ------------
 * Manages chart creation, rendering, and cleanup operations
 * for all charts in the Macros plugin.
 * Enhanced with kJ support for energy unit display.
 */
export class ChartManager {
  private plugin: MacrosPlugin;
  private chartLoader: ChartLoader = ChartLoader.getInstance();
  private containerChartIds = new WeakMap<HTMLElement, string>();
  private containerRenderGen = new WeakMap<HTMLElement, number>();
  private containerVisDisposers = new WeakMap<HTMLElement, () => void>();
  private activeVisDisposers = new Set<() => void>();
  private chartIdCounter = 0;
  private containerListeners = new WeakMap<
    HTMLElement,
    { el: HTMLElement; handler: EventListener }
  >();
  private activeListeners = new Set<{ el: HTMLElement; handler: EventListener }>();

  private getThemeColors(doc: Document = activeDocument): {
    textColor: string;
    mutedColor: string;
    gridColor: string;
    borderColor: string;
  } {
    const view = doc.defaultView || activeWindow || window;
    const style = view.getComputedStyle(doc.body);
    return {
      textColor: style.getPropertyValue('--text-normal').trim() || '#888888',
      mutedColor: style.getPropertyValue('--text-muted').trim() || '#666666',
      gridColor:
        style.getPropertyValue('--background-modifier-border').trim() || 'rgba(128, 128, 128, 0.2)',
      borderColor:
        style.getPropertyValue('--background-primary').trim() || 'rgba(255, 255, 255, 0.4)',
    };
  }

  private registerMacrospcContainer(ids: string[], combinedId: string, el: HTMLElement): void {
    for (const currentId of ids) {
      if (!this.plugin.dataManager.macrospcContainers.has(currentId)) {
        this.plugin.dataManager.macrospcContainers.set(currentId, new Set());
      }
      this.plugin.dataManager.macrospcContainers.get(currentId)?.add(el);
    }
    if (!this.plugin.dataManager.macrospcContainers.has(combinedId)) {
      this.plugin.dataManager.macrospcContainers.set(combinedId, new Set());
    }
    this.plugin.dataManager.macrospcContainers.get(combinedId)?.add(el);
  }

  constructor(plugin: MacrosPlugin) {
    this.plugin = plugin;

    Chart.register(...registerables);
    (window as ExtendedWindow).Chart = Chart;

    if (!(window as ExtendedWindow).macroCharts) {
      (window as ExtendedWindow).macroCharts = {};
    }
  }

  /**
   * Draws a macros pie chart with nutrition data
   * Enhanced with kJ support
   */
  async drawMacrospc(id: string | string[], el: HTMLElement, width = 300, height = 300) {
    const renderGen = (this.containerRenderGen.get(el) || 0) + 1;
    this.containerRenderGen.set(el, renderGen);
    const prevDisposer = this.containerVisDisposers.get(el);
    if (prevDisposer) {
      prevDisposer();
      this.activeVisDisposers.delete(prevDisposer);
      this.containerVisDisposers.delete(el);
    }
    const prevListener = this.containerListeners.get(el);
    if (prevListener) {
      prevListener.el.removeEventListener('click', prevListener.handler);
      this.activeListeners.delete(prevListener);
      this.containerListeners.delete(el);
    }
    const prevChartId = this.containerChartIds.get(el);
    if (prevChartId) {
      this.chartLoader.destroyChart(prevChartId);
      this.containerChartIds.delete(el);
    }

    const isStale = () => this.containerRenderGen.get(el) !== renderGen || !el.isConnected;

    try {
      // Ensure Chart.js is loaded first - this is critical
      await this.chartLoader.loadChart();
      if (isStale()) {
        return;
      }

      // Clear any existing content and add container class
      el.empty();
      el.addClass('macrospc-container');

      let ids: string[];
      if (Array.isArray(id)) {
        ids = id;
      } else if (typeof id === 'string' && id.includes(',')) {
        ids = id
          .split(',')
          .map((i) => i.trim())
          .filter((i) => i.length > 0);
      } else {
        ids = [id];
      }

      ids = ids.filter((i) => i && i.trim() !== '');
      if (ids.length === 0) {
        this.plugin.logger.error(
          `No valid IDs found in: ${Array.isArray(id) ? id.join(', ') : id}`
        );
        el.createDiv({ text: t('charts.errors.noIdsProvided') });
        return;
      }

      const combinedId = ids.join(',');

      // Register container BEFORE early no-data returns so initially empty blocks live-refresh
      this.registerMacrospcContainer(ids, combinedId, el);

      // Create dashboard container with proper error handling
      const dashboardContainer = el.createDiv({ cls: 'macro-dashboard' });

      // Show loading state
      const loadingEl = dashboardContainer.createDiv({
        cls: 'macrospc-loading',
        text: t('charts.loading'),
      });

      // Data loading phase - with better error handling
      interface DataLoadResult {
        id: string;
        success: boolean;
        data: string[];
      }

      const dataLoadResults: DataLoadResult[] = [];
      for (const currentId of ids) {
        let timeoutId: number | undefined;
        try {
          this.plugin.logger.debug(`Loading data for ID: ${currentId}`);

          // Force fresh data load with cleanable timeout
          const freshDataPromise = this.plugin.dataManager.getFullMacrosData(currentId);
          const timeoutPromise = new Promise<string[]>((_, reject) => {
            timeoutId = window.setTimeout(() => reject(new Error('Data load timeout')), 5000);
          });

          const freshData = await Promise.race([freshDataPromise, timeoutPromise]);
          if (isStale()) return;

          if (freshData && Array.isArray(freshData) && freshData.length > 0) {
            this.plugin.dataManager.macroTables.set(currentId, freshData);
            this.plugin.logger.debug(`Loaded ${freshData.length} lines for ID: ${currentId}`);
            dataLoadResults.push({ id: currentId, success: true, data: freshData });
          } else {
            this.plugin.logger.warn(`No data found for ID: ${currentId}`);
            dataLoadResults.push({ id: currentId, success: false, data: [] });
          }
        } catch (error) {
          if (isStale()) return;
          this.plugin.logger.error(`Error loading data for ID: ${currentId}:`, error);
          dataLoadResults.push({ id: currentId, success: false, data: [] });
        } finally {
          if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        }
      }

      if (isStale()) return;

      // Check if we have any successful data loads
      const successfulLoads = dataLoadResults.filter(
        (result): result is DataLoadResult => result.success
      );
      if (successfulLoads.length === 0) {
        loadingEl.textContent = t('charts.noData', { ids: ids.join(', ') });
        return;
      }

      // Remove loading indicator
      loadingEl.remove();

      // Create header with better state management
      const dashboardHeader = dashboardContainer.createDiv({
        cls: 'macroscalc-dashboard-header macro-dashboard-header',
      });

      const headerContent = dashboardHeader.createDiv({
        cls: 'macroscalc-header-content',
      });

      // Use the localized chart title formatter
      const dynamicHeaderText = formatChartTitle(undefined, ids);

      headerContent.createSpan({
        cls: 'macroscalc-header-title',
        text: dynamicHeaderText,
      });

      const toggleButton = headerContent.createSpan({
        cls: 'macroscalc-toggle-button toggle-icon',
      });

      // Load collapse state
      const isCollapsed = MacrosState.getChartCollapsedState(combinedId, this.plugin);
      this.plugin.logger.debug(`Retrieved collapse state for ${combinedId}: ${isCollapsed}`);

      if (isCollapsed) {
        toggleButton.classList.add('collapsed');
        dashboardHeader.classList.add('collapsed');
      }

      // Create flex container
      const flexContainer = dashboardContainer.createDiv({ cls: 'macro-dashboard-flex-container' });

      if (isCollapsed) {
        flexContainer.classList.add('collapsed');
      }

      // Chart container with explicit sizing (matching custom width/height)
      const chartContainer = flexContainer.createDiv({ cls: 'macro-pie-chart-container' });
      chartContainer.style.width = `${width}px`;
      chartContainer.style.height = `${height}px`;
      const canvas = chartContainer.createEl('canvas', {
        attr: {
          'data-width': width.toString(),
          'data-height': height.toString(),
        },
      });
      canvas.width = width;
      canvas.height = height;

      // Summary container
      const summaryContainer = flexContainer.createDiv({
        cls: 'macro-pie-chart-summary-container',
      });

      // Get canvas context with error handling
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        el.createDiv({ text: t('charts.error') });
        return;
      }

      // Calculate totals with better error handling
      let totalProtein = 0,
        totalFat = 0,
        totalCarbs = 0,
        totalCalories = 0;
      const allResults: {
        id: string;
        result: { protein: number; fat: number; carbs: number; calories: number };
      }[] = [];

      // Process each successful data load
      for (const loadResult of successfulLoads) {
        try {
          const result = await this.plugin.calculateMacrosFromLinesAsync(loadResult.data);
          if (isStale()) return;
          allResults.push({
            id: loadResult.id,
            result: {
              protein: parseFloat(result.protein.toFixed(1)),
              fat: parseFloat(result.fat.toFixed(1)),
              carbs: parseFloat(result.carbs.toFixed(1)),
              calories: parseFloat(result.calories.toFixed(1)),
            },
          });

          this.plugin.logger.debug(
            `Calculated for ${loadResult.id}: protein=${result.protein.toFixed(1)}g, fat=${result.fat.toFixed(1)}g, carbs=${result.carbs.toFixed(1)}g, calories=${result.calories.toFixed(1)}`
          );
        } catch (error) {
          if (isStale()) return;
          this.plugin.logger.error(`Error calculating macros for ID ${loadResult.id}:`, error);
        }
      }

      if (isStale()) return;

      // Aggregate totals
      for (const item of allResults) {
        totalProtein += item.result.protein;
        totalFat += item.result.fat;
        totalCarbs += item.result.carbs;
        totalCalories += item.result.calories;
      }

      totalProtein = parseFloat(totalProtein.toFixed(1));
      totalFat = parseFloat(totalFat.toFixed(1));
      totalCarbs = parseFloat(totalCarbs.toFixed(1));
      totalCalories = parseFloat(totalCalories.toFixed(1));

      this.plugin.logger.debug(
        `Total calculated: protein=${totalProtein}g, fat=${totalFat}g, carbs=${totalCarbs}g, calories=${totalCalories}`
      );

      const totalMacros = totalProtein + totalFat + totalCarbs;

      if (totalMacros <= 0) {
        el.empty();
        el.createDiv({ text: t('charts.noMacros', { ids: ids.join(', ') }) });
        return;
      }

      // Create summary with energy unit support
      const calorieDiv = summaryContainer.createDiv({ cls: 'macro-summary-item' });

      // Enhanced calories display with kJ support
      const currentEnergyUnit = this.plugin.settings.energyUnit;
      let calorieDisplayValue: string;
      let calorieTooltip: string;

      if (currentEnergyUnit === 'kJ') {
        const kjValue = convertEnergyUnit(totalCalories, 'kcal', 'kJ');
        calorieDisplayValue = `${kjValue.toFixed(1)} ${t('units.kj')}`;
        calorieTooltip = `${totalCalories.toFixed(1)} ${t('units.kcal')} = ${kjValue.toFixed(1)} ${t('units.kj')}`;
      } else {
        calorieDisplayValue = `${totalCalories.toFixed(1)} ${t('units.kcal')}`;
        calorieTooltip = `${totalCalories.toFixed(1)} ${t('units.kcal')}`;
      }

      calorieDiv.createSpan({ cls: 'macro-summary-label', text: t('charts.calories') });
      const calorieValueSpan = calorieDiv.createSpan({
        cls: 'macro-summary-value',
        text: calorieDisplayValue,
      });

      // Add tooltip to show both units
      if (currentEnergyUnit === 'kJ') {
        calorieValueSpan.setAttribute('title', calorieTooltip);
      }

      this.createMetricCard(
        summaryContainer,
        t('table.headers.protein'),
        totalProtein,
        totalMacros,
        this.plugin.settings.proteinColor
      );
      this.createMetricCard(
        summaryContainer,
        t('table.headers.fat'),
        totalFat,
        totalMacros,
        this.plugin.settings.fatColor
      );
      this.createMetricCard(
        summaryContainer,
        t('table.headers.carbs'),
        totalCarbs,
        totalMacros,
        this.plugin.settings.carbsColor
      );

      // Assign a per-container unique chart ID so multiple charts with identical IDs don't destroy each other
      let chartId = this.containerChartIds.get(el);
      if (!chartId) {
        this.chartIdCounter += 1;
        chartId = `macro-pie-${combinedId}-${this.chartIdCounter}`;
        this.containerChartIds.set(el, chartId);
      }
      canvas.id = chartId;

      // Add a small delay to ensure DOM is ready
      await new Promise((resolve) => window.setTimeout(resolve, 50));

      if (this.containerRenderGen.get(el) !== renderGen || !el.isConnected || !canvas.isConnected) {
        return;
      }

      // Verify Chart.js is still available
      if (!window.Chart) {
        this.plugin.logger.error('Chart.js not available when creating pie chart');
        el.empty();
        el.createDiv({ text: t('charts.error') });
        return;
      }

      // Defer Chart.js creation until canvas is visible so off-screen refreshes never paint blank
      const disposer = drawWhenVisible(canvas, () => {
        if (
          this.containerRenderGen.get(el) !== renderGen ||
          !el.isConnected ||
          !canvas.isConnected
        ) {
          return;
        }
        try {
          const chart = this.createPieChart(
            ctx,
            chartId,
            [totalProtein, totalFat, totalCarbs],
            [t('table.headers.protein'), t('table.headers.fat'), t('table.headers.carbs')],
            [
              this.plugin.settings.proteinColor,
              this.plugin.settings.fatColor,
              this.plugin.settings.carbsColor,
            ],
            totalMacros
          );

          if (!chart) {
            throw new Error('Chart creation failed');
          }

          this.plugin.logger.debug(`Successfully created pie chart with ID: ${chartId}`);
        } catch (chartError) {
          this.plugin.logger.error('Error creating pie chart:', chartError);
          el.empty();
          el.createDiv({ text: t('charts.error') });
        }
      });
      this.containerVisDisposers.set(el, disposer);
      this.activeVisDisposers.add(disposer);

      // Clean up any previous header click listener for this container before attaching the new one
      const prevListener = this.containerListeners.get(el);
      if (prevListener) {
        prevListener.el.removeEventListener('click', prevListener.handler);
        this.activeListeners.delete(prevListener);
      }

      // Setup header click handler
      const headerClickHandler = (e: Event) => {
        const mouseEvent = e as MouseEvent;
        mouseEvent.preventDefault();
        mouseEvent.stopPropagation();

        const currentCollapsedState = toggleButton.classList.contains('collapsed');
        const newCollapsedState = !currentCollapsedState;

        toggleButton.classList.toggle('collapsed', newCollapsedState);
        dashboardHeader.classList.toggle('collapsed', newCollapsedState);
        flexContainer.classList.toggle('collapsed', newCollapsedState);

        MacrosState.saveChartCollapsedState(combinedId, this.plugin, newCollapsedState);

        this.plugin.logger.debug(
          `Toggle header clicked, new state: ${newCollapsedState ? 'collapsed' : 'expanded'}`
        );
      };

      dashboardHeader.addEventListener('click', headerClickHandler);
      const listenerEntry = { el: dashboardHeader, handler: headerClickHandler };
      this.containerListeners.set(el, listenerEntry);
      this.activeListeners.add(listenerEntry);
    } catch (err) {
      if (isStale()) return;
      this.plugin.logger.error('drawMacrospc error', err);
      el.empty();
      el.createDiv({
        text: t('charts.error'),
        cls: 'macrospc-error',
      });
    }
  }

  private createMetricCard(
    container: HTMLElement,
    label: string,
    value: number,
    total: number,
    color: string
  ) {
    const itemDiv = container.createDiv({ cls: 'macro-summary-item' });

    const indicator = itemDiv.createSpan({ cls: 'macro-color-indicator' });
    DOMUtils.setCSSProperty(indicator, '--indicator-color', color);

    itemDiv.createSpan({ cls: 'macro-summary-label', text: `${label}:` });

    const progressContainer = itemDiv.createDiv({ cls: 'macro-pie-progress-container' });

    const progressBar = progressContainer.createDiv({ cls: 'macro-pie-progress-bar' });
    DOMUtils.setCSSProperty(progressBar, '--progress-color', color);

    const rawPct = total > 0 && Number.isFinite(value) ? Math.round((value / total) * 100) : 0;
    const percentage = Math.max(0, Math.min(100, rawPct));
    const roundedPercentage = Math.round(percentage / 5) * 5;
    progressBar.classList.add(`pie-progress-width-${roundedPercentage}`);
    DOMUtils.setCSSProperty(progressBar, '--progress-width', `${percentage}%`);

    progressContainer.createDiv({
      cls: 'macro-pie-progress-text',
      text: `${value.toFixed(1)} ${t('units.grams')} (${percentage}%)`,
    });
  }

  public createPieChart(
    ctx: CanvasRenderingContext2D,
    chartId: string,
    data: number[],
    labels: string[],
    colors: string[],
    totalValue?: number
  ): Chart | null {
    try {
      // Validate inputs
      if (!ctx) {
        this.plugin.logger.error('No canvas context provided to createPieChart');
        return null;
      }

      if (!data || data.length === 0) {
        this.plugin.logger.error('No data provided to createPieChart');
        return null;
      }

      if (!labels || labels.length !== data.length) {
        this.plugin.logger.error('Labels array length does not match data array length');
        return null;
      }

      if (!colors || colors.length !== data.length) {
        this.plugin.logger.error('Colors array length does not match data array length');
        return null;
      }

      // Check if Chart.js is available
      const ChartConstructor = (window as ExtendedWindow).Chart;
      if (!ChartConstructor) {
        this.plugin.logger.error('Chart.js not available in createPieChart');
        return null;
      }

      this.plugin.logger.debug(`Creating pie chart with ID: ${chartId}`);

      // Destroy any existing chart with this ID
      this.chartLoader.destroyChart(chartId);

      const total = totalValue || data.reduce((sum, val) => sum + val, 0);

      if (total <= 0) {
        this.plugin.logger.error('Total value is zero or negative, cannot create pie chart');
        return null;
      }

      const theme = this.getThemeColors(ctx.canvas?.ownerDocument || activeDocument);

      // Create chart configuration with better error handling
      const config: ChartConfiguration = {
        type: 'pie',
        data: {
          labels: labels,
          datasets: [
            {
              data: data,
              backgroundColor: colors,
              borderColor: theme.borderColor,
              borderWidth: 1,
              hoverBorderWidth: 2,
              hoverBorderColor: theme.textColor,
            },
          ],
        },
        options: {
          responsive: false,
          maintainAspectRatio: false,
          animation: {
            duration: 800,
            easing: 'easeOutQuart',
          },
          layout: {
            padding: 5,
          },
          plugins: {
            legend: {
              display: false,
            },
            tooltip: {
              backgroundColor: 'rgba(0, 0, 0, 0.8)',
              titleFont: { weight: 'bold', size: 14 },
              bodyFont: { size: 12 },
              cornerRadius: 6,
              padding: 8,
              callbacks: {
                label: function (context: TooltipItem<'pie'>) {
                  const label = context.label || '';
                  const value = context.raw as number;
                  const percentage = ((value / total) * 100).toFixed(1) + '%';
                  return `${label}: ${value.toFixed(1)} ${t('units.grams')} (${percentage})`;
                },
              },
            },
          },
        },
      };

      this.plugin.logger.debug('Chart configuration created, attempting to instantiate chart');

      // Create the chart with try-catch
      let chart: Chart | null = null;
      try {
        chart = new ChartConstructor(ctx, config);
      } catch (chartCreationError) {
        this.plugin.logger.error('Error during Chart.js instantiation:', chartCreationError);
        return null;
      }

      if (!chart) {
        this.plugin.logger.error('Chart creation returned null/undefined');
        return null;
      }

      this.plugin.logger.debug('Chart instance created successfully');

      // Register the chart for management
      this.chartLoader.registerChart(chartId, chart);

      // Maintain backward compatibility with global charts object
      if (!(window as ExtendedWindow).macroCharts) {
        (window as ExtendedWindow).macroCharts = {};
      }
      (window as ExtendedWindow).macroCharts[chartId] = chart;

      this.plugin.logger.debug(`Pie chart created and registered with ID: ${chartId}`);
      return chart;
    } catch (error) {
      this.plugin.logger.error('Unexpected error in createPieChart:', error);
      return null;
    }
  }

  public createLineChart(
    ctx: CanvasRenderingContext2D,
    chartId: string,
    labels: string[],
    datasets: {
      label: string;
      data: number[];
      borderColor: string;
      backgroundColor: string;
    }[]
  ): Chart {
    const ChartConstructor = (window as ExtendedWindow).Chart;
    if (!ChartConstructor) {
      throw new Error('Chart.js not loaded properly');
    }

    this.chartLoader.destroyChart(chartId);

    // Enhanced line chart configuration with energy unit & theme support
    const currentEnergyUnit = getCurrentEnergyUnitString();
    const isKjUnit = currentEnergyUnit === 'kJ';
    const localizedCalories = t('table.headers.calories').toLowerCase();
    const isCalorieLabel = (label: string): boolean => {
      const lower = label.toLowerCase();
      return (
        lower.includes('calorie') ||
        (localizedCalories.length > 0 && lower.includes(localizedCalories))
      );
    };
    const theme = this.getThemeColors(ctx.canvas?.ownerDocument || activeDocument);

    const config: ChartConfiguration = {
      type: 'line',
      data: {
        labels,
        datasets: datasets.map((dataset) => {
          const isCal = isCalorieLabel(dataset.label || '');
          const plottedData =
            isCal && isKjUnit
              ? dataset.data.map((v) =>
                  Number.isFinite(v) ? parseFloat(convertEnergyUnit(v, 'kcal', 'kJ').toFixed(1)) : v
                )
              : dataset.data;
          return {
            ...dataset,
            data: plottedData,
            tension: 0.2,
            fill: false,
            pointRadius: 4,
            pointHoverRadius: 6,
          };
        }),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'top',
            labels: {
              color: theme.textColor,
            },
          },
          tooltip: {
            callbacks: {
              label: function (context: TooltipItem<'line'>) {
                const parsedY = context.parsed?.y;
                if (parsedY == null || !Number.isFinite(parsedY)) {
                  return `${context.dataset.label}: -`;
                }
                const isCalorieDataset = isCalorieLabel(context.dataset.label || '');
                const unit = isCalorieDataset
                  ? isKjUnit
                    ? t('units.kj')
                    : t('units.kcal')
                  : t('units.grams');

                return `${context.dataset.label}: ${parsedY.toFixed(1)} ${unit}`;
              },
            },
          },
        },
        scales: {
          x: {
            ticks: {
              color: theme.mutedColor,
            },
            grid: {
              color: theme.gridColor,
            },
            title: {
              display: true,
              text: t('calculator.chartAxisDate'),
              color: theme.textColor,
            },
          },
          y: {
            beginAtZero: true,
            ticks: {
              color: theme.mutedColor,
            },
            grid: {
              color: theme.gridColor,
            },
            title: {
              display: true,
              text: `${t('calculator.chartAxisGrams')} / ${isKjUnit ? t('units.kj') : t('units.kcal')}`,
              color: theme.textColor,
            },
          },
        },
      },
    };

    const chart = new ChartConstructor(ctx, config);

    this.chartLoader.registerChart(chartId, chart);

    if (!(window as ExtendedWindow).macroCharts) {
      (window as ExtendedWindow).macroCharts = {};
    }
    (window as ExtendedWindow).macroCharts[chartId] = chart;

    return chart;
  }

  public destroyContainerChart(el: HTMLElement): void {
    // Invalidate any in-flight async drawMacrospc for this container
    this.containerRenderGen.set(el, (this.containerRenderGen.get(el) || 0) + 1);
    const disposer = this.containerVisDisposers.get(el);
    if (disposer) {
      disposer();
      this.activeVisDisposers.delete(disposer);
      this.containerVisDisposers.delete(el);
    }
    const chartId = this.containerChartIds.get(el);
    if (chartId) {
      this.chartLoader.destroyChart(chartId);
      this.containerChartIds.delete(el);
    }
    const prevListener = this.containerListeners.get(el);
    if (prevListener) {
      prevListener.el.removeEventListener('click', prevListener.handler);
      this.activeListeners.delete(prevListener);
      this.containerListeners.delete(el);
    }
  }

  async redrawAllMacrospc() {
    await this.plugin.refreshManager.refreshAllMacrospc();
  }

  async redrawAllMacrocalc(): Promise<void> {
    await this.plugin.refreshManager.refreshAllMacroscalc();
  }

  /**
   * Cleanup handled by plugin's onunload
   */
  cleanup(): void {
    try {
      for (const disposer of this.activeVisDisposers) {
        try {
          disposer();
        } catch {
          // Ignore already disposed observer
        }
      }
      this.activeVisDisposers.clear();

      for (const entry of this.activeListeners) {
        try {
          entry.el.removeEventListener('click', entry.handler);
        } catch {
          // Ignore detached element
        }
      }
      this.activeListeners.clear();

      this.chartLoader.destroyAllCharts();
      const windowExt = window as ExtendedWindow;
      if (windowExt.macroCharts) {
        windowExt.macroCharts = {};
      }
    } catch (error) {
      this.plugin.logger.error('Error during ChartManager cleanup:', error);
    }
  }
}
