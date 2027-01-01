import { t } from '../../../lang/I18nManager';

export class MetricsCalculator {
  /**
   * Strictly parse a YYYY-MM-DD id into a local Date. Returns null for invalid
   * calendar dates (e.g. 2026-02-30) instead of rolling over.
   */
  static parseDateId(id: string): Date | null {
    const match = id.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const day = parseInt(match[3], 10);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      return null;
    }
    return date;
  }

  static calculateDateRange(
    dateIds: string[]
  ): { start: Date; end: Date; dayCount: number } | null {
    const validDates = dateIds
      .map((id) => MetricsCalculator.parseDateId(id))
      .filter((date): date is Date => date !== null)
      .sort((a, b) => a.getTime() - b.getTime());

    if (validDates.length === 0) return null;

    return {
      start: validDates[0],
      end: validDates[validDates.length - 1],
      dayCount: validDates.length,
    };
  }

  static calculateRollingAverage(
    data: { date: Date; value: number }[],
    windowSize: number
  ): { date: Date; value: number }[] {
    if (data.length < windowSize) return [];

    const result: { date: Date; value: number }[] = [];

    for (let i = windowSize - 1; i < data.length; i++) {
      const window = data.slice(i - windowSize + 1, i + 1);
      const average = window.reduce((sum, item) => sum + item.value, 0) / windowSize;
      result.push({
        date: data[i].date,
        value: average,
      });
    }

    return result;
  }

  static findExtreme(
    data: { id: string; value: number }[],
    type: 'min' | 'max'
  ): { id: string; value: number } | null {
    if (data.length === 0) return null;

    return data.reduce((extreme, current) => {
      if (type === 'max') {
        return current.value > extreme.value ? current : extreme;
      } else {
        return current.value < extreme.value ? current : extreme;
      }
    });
  }

  static calculateAdherencePercentage(
    data: { value: number }[],
    target: number,
    tolerancePercent: number
  ): number {
    if (data.length === 0 || target <= 0) return 0;

    const tolerance = target * (tolerancePercent / 100);
    const withinTarget = data.filter((item) => Math.abs(item.value - target) <= tolerance).length;

    return (withinTarget / data.length) * 100;
  }

  private static isNextCalendarDay(prevDate: Date, nextDate: Date): boolean {
    const utcPrev = Date.UTC(prevDate.getFullYear(), prevDate.getMonth(), prevDate.getDate());
    const utcNext = Date.UTC(nextDate.getFullYear(), nextDate.getMonth(), nextDate.getDate());
    return Math.round((utcNext - utcPrev) / 86400000) === 1;
  }

  static calculateStreak(
    data: { date?: Date; value: number }[],
    target: number,
    tolerancePercent = 0
  ): number {
    if (data.length === 0 || target <= 0) return 0;

    // Sort data by date (when available) to ensure chronological order
    const sorted = [...data].sort((a, b) => {
      if (a.date && b.date) return a.date.getTime() - b.date.getTime();
      return 0;
    });

    // Calculate the tolerance range based on the percentage
    const tolerance = target * (tolerancePercent / 100);
    const minAcceptable = target - tolerance;
    const maxAcceptable = target + tolerance;

    let streak = 0;

    // Count from the end (most recent) backwards, requiring consecutive calendar days when dates exist
    for (let i = sorted.length - 1; i >= 0; i--) {
      if (sorted[i].value >= minAcceptable && sorted[i].value <= maxAcceptable) {
        const currentDate = sorted[i].date;
        const nextDate = sorted[i + 1]?.date;
        if (streak > 0 && currentDate && nextDate) {
          if (!this.isNextCalendarDay(currentDate, nextDate)) {
            break;
          }
        }
        streak++;
      } else {
        break;
      }
    }

    return streak;
  }

  /**
   * Calculate the longest streak within the provided data
   * @param data Array of values with dates
   * @param target Target value to meet
   * @param tolerancePercent Tolerance percentage (default 0)
   * @returns Object with streak length, start date, and end date
   */
  static calculateLongestStreak(
    data: { date: Date; value: number }[],
    target: number,
    tolerancePercent = 0
  ): { length: number; startDate: Date | null; endDate: Date | null } {
    if (data.length === 0 || target <= 0) {
      return { length: 0, startDate: null, endDate: null };
    }

    // Sort data by date to ensure chronological order
    const sortedData = [...data].sort((a, b) => a.date.getTime() - b.date.getTime());

    // Calculate the tolerance range
    const tolerance = target * (tolerancePercent / 100);
    const minAcceptable = target - tolerance;
    const maxAcceptable = target + tolerance;

    let longestStreak = 0;
    let longestStartDate: Date | null = null;
    let longestEndDate: Date | null = null;

    let currentStreak = 0;
    let currentStartDate: Date | null = null;

    for (let i = 0; i < sortedData.length; i++) {
      const item = sortedData[i];
      const isWithinTarget = item.value >= minAcceptable && item.value <= maxAcceptable;

      if (isWithinTarget) {
        const isConsecutive =
          currentStreak === 0 ||
          (i > 0 && this.isNextCalendarDay(sortedData[i - 1].date, item.date));

        if (!isConsecutive) {
          currentStreak = 1;
          currentStartDate = item.date;
        } else {
          if (currentStreak === 0) {
            currentStartDate = item.date;
          }
          currentStreak++;
        }

        // Update longest streak if current is longer
        if (currentStreak > longestStreak) {
          longestStreak = currentStreak;
          longestStartDate = currentStartDate;
          longestEndDate = item.date;
        }
      } else {
        // Streak broken, reset current streak
        currentStreak = 0;
        currentStartDate = null;
      }
    }

    return {
      length: longestStreak,
      startDate: longestStartDate,
      endDate: longestEndDate,
    };
  }

  static formatValue(value: number, decimals = 1): string {
    return value.toFixed(decimals);
  }

  static formatDate(date: Date): string {
    const monthKey = [
      'jan',
      'feb',
      'mar',
      'apr',
      'may',
      'jun',
      'jul',
      'aug',
      'sep',
      'oct',
      'nov',
      'dec',
    ][date.getMonth()];

    const monthShort = t(`dates.monthsShort.${monthKey}`);
    const day = date.getDate();

    return `${monthShort} ${day}`;
  }

  static formatDateRange(start: Date, end: Date): string {
    if (start.getTime() === end.getTime()) {
      return this.formatDate(start);
    }
    return `${this.formatDate(start)} - ${this.formatDate(end)}`;
  }
}
