import { MacroscalcMetric, MetricValue, MetricData } from '../MetricsRegistry';
import { MetricsCalculator } from '../MetricsCalculator';
import { t } from '../../../../lang/I18nManager';
import { convertEnergyUnit } from '../../../../utils/energyUtils';
import { getCurrentEnergyUnitString } from '../../../../utils/formatters';

export class TrendsMetric implements MacroscalcMetric {
  id = 'trends';
  name = t('metrics.trends.name');
  description = t('metrics.trends.description');
  category = 'trends' as const;
  defaultEnabled = false;
  configurable = false; // Changed from true to false since we no longer need configuration

  calculate(data: MetricData): MetricValue[] {
    const results: MetricValue[] = [];
    const { breakdown } = data;

    // Convert logged breakdown entries to date-value pairs and sort chronologically
    const dataPoints = breakdown
      .map((item) => {
        const match = item.id.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (match) {
          const date = new Date(parseInt(match[1]), parseInt(match[2]) - 1, parseInt(match[3]));
          return {
            date,
            id: item.id,
            calories: item.totals.calories,
            protein: item.totals.protein,
            fat: item.totals.fat,
            carbs: item.totals.carbs,
          };
        }
        return null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => a.date.getTime() - b.date.getTime());

    if (dataPoints.length < 2) {
      results.push({
        label: t('metrics.trends.insufficientData'),
        value: t('metrics.trends.needMoreDays', { needed: '2' }),
        subtext: t('metrics.trends.currentDays', { current: dataPoints.length.toString() }),
      });
      return results;
    }

    // Use a sensible rolling window capped by available logged days (up to 7 days)
    const windowSize = Math.min(7, dataPoints.length);

    // Calculate rolling averages for all macros
    const calorieData = dataPoints.map((p) => ({ date: p.date, value: p.calories }));
    const proteinData = dataPoints.map((p) => ({ date: p.date, value: p.protein }));
    const fatData = dataPoints.map((p) => ({ date: p.date, value: p.fat }));
    const carbsData = dataPoints.map((p) => ({ date: p.date, value: p.carbs }));

    const rollingCalories = MetricsCalculator.calculateRollingAverage(calorieData, windowSize);
    const rollingProtein = MetricsCalculator.calculateRollingAverage(proteinData, windowSize);
    const rollingFat = MetricsCalculator.calculateRollingAverage(fatData, windowSize);
    const rollingCarbs = MetricsCalculator.calculateRollingAverage(carbsData, windowSize);

    if (rollingCalories.length === 0) {
      return results;
    }

    // Get the most recent rolling averages
    const latestCalorieAvg = rollingCalories[rollingCalories.length - 1];
    const latestProteinAvg = rollingProtein[rollingProtein.length - 1];
    const latestFatAvg = rollingFat[rollingFat.length - 1];
    const latestCarbsAvg = rollingCarbs[rollingCarbs.length - 1];

    // Energy unit handling
    const currentEnergyUnit = getCurrentEnergyUnitString();
    let calorieValue: string;

    if (currentEnergyUnit === 'kJ') {
      const kjValue = convertEnergyUnit(latestCalorieAvg.value, 'kcal', 'kJ');
      calorieValue = `${MetricsCalculator.formatValue(kjValue, 0)} ${t('units.kj')}`;
    } else {
      calorieValue = `${MetricsCalculator.formatValue(latestCalorieAvg.value, 0)} ${t('units.kcal')}`;
    }

    // Add all rolling average metrics with dynamic window size
    results.push({
      label: t('metrics.trends.rollingAvgCalories', { days: windowSize.toString() }),
      value: calorieValue,
      subtext: `${t('metrics.trends.through')} ${MetricsCalculator.formatDate(latestCalorieAvg.date)}`,
      tooltip: t('metrics.trends.rollingAvgCaloriesTooltip', {
        days: windowSize.toString(),
        value: calorieValue,
        endDate: MetricsCalculator.formatDate(latestCalorieAvg.date),
      }),
    });

    results.push({
      label: t('metrics.trends.rollingAvgProtein', { days: windowSize.toString() }),
      value: `${MetricsCalculator.formatValue(latestProteinAvg.value)} ${t('units.grams')}`,
      subtext: `${t('metrics.trends.through')} ${MetricsCalculator.formatDate(latestProteinAvg.date)}`,
      tooltip: t('metrics.trends.rollingAvgProteinTooltip', {
        days: windowSize.toString(),
        value: MetricsCalculator.formatValue(latestProteinAvg.value),
        endDate: MetricsCalculator.formatDate(latestProteinAvg.date),
      }),
    });

    results.push({
      label: t('metrics.trends.rollingAvgFat', { days: windowSize.toString() }),
      value: `${MetricsCalculator.formatValue(latestFatAvg.value)} ${t('units.grams')}`,
      subtext: `${t('metrics.trends.through')} ${MetricsCalculator.formatDate(latestFatAvg.date)}`,
      tooltip: t('metrics.trends.rollingAvgFatTooltip', {
        days: windowSize.toString(),
        value: MetricsCalculator.formatValue(latestFatAvg.value),
        endDate: MetricsCalculator.formatDate(latestFatAvg.date),
      }),
    });

    results.push({
      label: t('metrics.trends.rollingAvgCarbs', { days: windowSize.toString() }),
      value: `${MetricsCalculator.formatValue(latestCarbsAvg.value)} ${t('units.grams')}`,
      subtext: `${t('metrics.trends.through')} ${MetricsCalculator.formatDate(latestCarbsAvg.date)}`,
      tooltip: t('metrics.trends.rollingAvgCarbsTooltip', {
        days: windowSize.toString(),
        value: MetricsCalculator.formatValue(latestCarbsAvg.value),
        endDate: MetricsCalculator.formatDate(latestCarbsAvg.date),
      }),
    });

    return results;
  }
}
