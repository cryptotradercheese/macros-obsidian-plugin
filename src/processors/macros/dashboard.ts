import MacrosPlugin from './../../main';
import {
  safeAttachTooltip,
  MacroTotals,
  DailyTargets,
  CLASS_NAMES,
  MACRO_TYPES,
  MacrosState,
} from '../../utils';
import { getSummaryHeader, formatCalories, formatGrams } from '../../utils/formatters';
import { t } from '../../lang/I18nManager';

export class MacrosDashboard {
  private container: HTMLElement;
  private id: string;
  private plugin: MacrosPlugin;
  private dashboardHeader: HTMLElement | null = null;
  private dashboardContent: HTMLElement | null = null;
  private toggleIcon: HTMLElement | null = null;
  private state: MacrosState | null = null;

  constructor(container: HTMLElement, id: string, plugin: MacrosPlugin) {
    this.container = container;
    this.id = id;
    this.plugin = plugin;

    if (this.id) {
      this.state = new MacrosState(plugin, id, 'dashboard');
    }
  }

  create(combinedTotals: MacroTotals, dailyTargets: DailyTargets): void {
    try {
      const dashboardContainer = this.container.createDiv({ cls: CLASS_NAMES.DASHBOARD.CONTAINER });

      this.dashboardHeader = dashboardContainer.createDiv({
        cls: `${CLASS_NAMES.DASHBOARD.HEADER} collapsible-header`,
      });

      this.dashboardHeader.dataset.dashboardId = this.id;

      const headerContent = dashboardContainer.createDiv({ cls: 'header-content' });
      const headerText = getSummaryHeader(this.id);

      headerContent.createSpan({
        cls: 'header-label',
        text: headerText,
      });

      this.toggleIcon = headerContent.createSpan({ cls: 'toggle-icon' });
      this.toggleIcon.dataset.dashboardId = this.id;

      this.dashboardHeader.appendChild(headerContent);

      this.dashboardContent = dashboardContainer.createDiv({
        cls: `${CLASS_NAMES.DASHBOARD.CONTENT} collapsible-content`,
      });

      this.dashboardContent.dataset.dashboardId = this.id;

      const safePct = (val: number, tgt: number): number =>
        tgt > 0 && Number.isFinite(val) && Number.isFinite(tgt) ? (val / tgt) * 100 : 0;

      const caloriePercentage = safePct(combinedTotals.calories, dailyTargets.calories);
      const proteinPercentage = safePct(combinedTotals.protein, dailyTargets.protein);
      const fatPercentage = safePct(combinedTotals.fat, dailyTargets.fat);
      const carbsPercentage = safePct(combinedTotals.carbs, dailyTargets.carbs);

      // FIXED: Pass raw calorie value for accurate tooltip calculation
      this.createMetricCard(
        this.dashboardContent,
        t('table.headers.calories'),
        formatCalories(combinedTotals.calories),
        dailyTargets.calories,
        caloriePercentage,
        MACRO_TYPES.CALORIES,
        combinedTotals.calories // Pass the raw kcal value
      );
      this.createMetricCard(
        this.dashboardContent,
        t('table.headers.protein'),
        formatGrams(combinedTotals.protein),
        dailyTargets.protein,
        proteinPercentage,
        MACRO_TYPES.PROTEIN
      );
      this.createMetricCard(
        this.dashboardContent,
        t('table.headers.fat'),
        formatGrams(combinedTotals.fat),
        dailyTargets.fat,
        fatPercentage,
        MACRO_TYPES.FAT
      );
      this.createMetricCard(
        this.dashboardContent,
        t('table.headers.carbs'),
        formatGrams(combinedTotals.carbs),
        dailyTargets.carbs,
        carbsPercentage,
        MACRO_TYPES.CARBS
      );

      const isCollapsed = this.loadCollapsedState();
      if (isCollapsed && this.dashboardHeader && this.dashboardContent && this.toggleIcon) {
        this.dashboardHeader.classList.add('collapsed');
        this.dashboardContent.classList.add('collapsed');
        this.toggleIcon.classList.add('collapsed');
      }

      const clickHandler = () => {
        if (this.dashboardHeader && this.dashboardContent && this.toggleIcon) {
          const isCurrentlyCollapsed = this.dashboardHeader.classList.contains('collapsed');
          const newCollapsedState = !isCurrentlyCollapsed;

          if (newCollapsedState) {
            this.dashboardHeader.classList.add('collapsed');
            this.dashboardContent.classList.add('collapsed');
            this.toggleIcon.classList.add('collapsed');
          } else {
            this.dashboardHeader.classList.remove('collapsed');
            this.dashboardContent.classList.remove('collapsed');
            this.toggleIcon.classList.remove('collapsed');
          }

          this.saveCollapsedState(newCollapsedState);
        }
      };

      if (this.dashboardHeader) {
        this.dashboardHeader.addEventListener('click', clickHandler);
      }
    } catch (error) {
      this.plugin.logger.error('Error creating dashboard:', error);
    }
  }

  private saveCollapsedState(isCollapsed: boolean): void {
    if (this.state) {
      this.state.saveCollapsedState('dashboard', isCollapsed);
      this.plugin.logger.debug(`Saved dashboard collapsed state: ${isCollapsed}`);
    }
  }

  private loadCollapsedState(): boolean {
    if (this.state) {
      const isCollapsed = this.state.getCollapsedState('dashboard');
      this.plugin.logger.debug(`Loaded dashboard collapsed state: ${isCollapsed}`);
      return isCollapsed;
    }
    return false;
  }

  private buildTooltip(
    consumed: number,
    target: number,
    unit: string,
    namePart: string,
    locale: string
  ): string {
    const consumedStr = `${consumed.toFixed(1)} ${unit}${namePart}`;
    if (!(target > 0) || !Number.isFinite(target)) {
      return consumedStr;
    }
    const pct = Math.round((consumed / target) * 100);
    const remaining = Math.round((target - consumed) * 10) / 10;
    if (locale === 'zh-CN') {
      let msg = `${consumedStr} • 占 ${pct}%`;
      if (remaining > 0) msg += ` • 剩余 ${remaining.toFixed(1)} ${unit}`;
      else if (remaining < 0) msg += ` • 超出 ${Math.abs(remaining).toFixed(1)} ${unit}`;
      return msg;
    }
    let msg = `${consumedStr} • ${pct}% ${t('table.summary.dailyTarget')}`;
    if (remaining > 0) msg += ` • ${remaining.toFixed(1)} ${unit} ${t('general.remaining')}`;
    else if (remaining < 0)
      msg += ` • ${Math.abs(remaining).toFixed(1)} ${unit} ${t('table.summary.over')}`;
    return msg;
  }

  createMetricCard(
    container: HTMLElement,
    label: string,
    value: string,
    target: number,
    percentage: number,
    macroType: string,
    rawValue?: number // Optional raw value for accurate tooltip calculation
  ): void {
    try {
      const card = container.createDiv({
        cls: `${CLASS_NAMES.DASHBOARD.METRIC_CARD} macroscalc-metric-card ${macroType}-card`,
      });

      card.createDiv({
        cls: CLASS_NAMES.DASHBOARD.METRIC_LABEL,
        text: label,
      });

      const valueContainer = card.createDiv({ cls: CLASS_NAMES.DASHBOARD.METRIC_VALUE_CONTAINER });

      valueContainer.createDiv({
        cls: CLASS_NAMES.DASHBOARD.METRIC_VALUE,
        text: value,
      });

      // Create custom tooltip with proper energy unit handling and Chinese word order
      const currentLocale = this.plugin.i18nManager.getCurrentLocale();
      const isCalories = macroType === MACRO_TYPES.CALORIES;
      let consumed: number;
      let tgt: number;
      let unitLabel: string;
      let namePart = '';

      if (isCalories) {
        const rawKcal =
          rawValue != null && Number.isFinite(rawValue)
            ? rawValue
            : parseFloat(value.match(/^([\d.]+)/)?.[1] || '0');
        if (this.plugin.settings.energyUnit === 'kJ') {
          consumed = rawKcal * 4.184;
          tgt = target * 4.184;
          unitLabel = t('units.kj');
        } else {
          consumed = rawKcal;
          tgt = target;
          unitLabel = t('units.kcal');
        }
      } else {
        consumed = parseFloat(value.replace('g', ''));
        tgt = target;
        unitLabel = t('units.grams');
        namePart = ` ${label.toLowerCase()}`;
      }
      if (!Number.isFinite(consumed)) consumed = 0;

      const tooltipMessage = this.buildTooltip(consumed, tgt, unitLabel, namePart, currentLocale);

      safeAttachTooltip(card, tooltipMessage, this.plugin);

      valueContainer.createDiv({
        cls: CLASS_NAMES.DASHBOARD.METRIC_PERCENTAGE,
        text: `${Math.round(percentage)}%`,
      });

      const progressContainer = card.createDiv({
        cls: CLASS_NAMES.DASHBOARD.METRIC_PROGRESS_CONTAINER,
      });

      let statusClass: string = CLASS_NAMES.PROGRESS.UNDER_TARGET;
      if (percentage >= 100) {
        statusClass = CLASS_NAMES.PROGRESS.OVER_TARGET;
      } else if (percentage >= 80) {
        statusClass = CLASS_NAMES.PROGRESS.NEAR_TARGET;
      }

      const progressBar = progressContainer.createDiv({
        cls: `${CLASS_NAMES.DASHBOARD.METRIC_PROGRESS_BAR} ${macroType}-progress ${statusClass} progress-bar-width`,
      });

      const safePctValue = Number.isFinite(percentage) ? Math.max(0, percentage) : 0;
      const safeWidth = Math.min(100, safePctValue);
      const roundedWidth = Math.round(safeWidth / 5) * 5;
      progressBar.addClass(`progress-width-${roundedWidth}`);

      if (safePctValue > 115) {
        progressContainer.createDiv({
          cls: 'overflow-indicator',
          text: `+${Math.round(safePctValue - 100)}%`,
        });
      }

      const targetIndicator = progressContainer.createDiv({
        cls: `${CLASS_NAMES.DASHBOARD.METRIC_TARGET_INDICATOR} target-indicator-full`,
      });

      // Format target for tooltip with appropriate unit and conversion
      let targetValueForDisplay: string;
      let unit: string;

      if (macroType === MACRO_TYPES.CALORIES) {
        const currentUnit = this.plugin.settings.energyUnit;
        if (currentUnit === 'kJ') {
          // Convert target from kcal to kJ for display
          const targetInKj = target * 4.184;
          targetValueForDisplay = Math.round(targetInKj).toString();
          unit = t('units.kj');
        } else {
          targetValueForDisplay = target.toString();
          unit = t('units.kcal');
        }
      } else {
        targetValueForDisplay = target.toString();
        unit = t('units.grams');
      }

      safeAttachTooltip(
        targetIndicator,
        t('tooltips.target', {
          target: targetValueForDisplay,
          unit: unit,
        }),
        this.plugin
      );
    } catch (error) {
      this.plugin.logger.error(`Error creating metric card for ${label}:`, error);
    }
  }

  public toggleCollapsed(isCollapsed: boolean): void {
    if (this.dashboardHeader && this.dashboardContent && this.toggleIcon) {
      if (isCollapsed) {
        this.dashboardHeader.classList.add('collapsed');
        this.dashboardContent.classList.add('collapsed');
        this.toggleIcon.classList.add('collapsed');
      } else {
        this.dashboardHeader.classList.remove('collapsed');
        this.dashboardContent.classList.remove('collapsed');
        this.toggleIcon.classList.remove('collapsed');
      }

      this.saveCollapsedState(isCollapsed);
    }
  }
}
