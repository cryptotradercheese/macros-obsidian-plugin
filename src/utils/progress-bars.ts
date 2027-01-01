/**
 * Progress bar utility for creating consistent progress visualizations
 */
import { CLASS_NAMES } from './constants';

export const PROGRESS_BAR_CONFIG = {
  MINIMUM_WIDTH_PX: 5,
  THRESHOLDS: {
    NEAR_TARGET: 80,
    OVER_TARGET: 100,
    OVERFLOW_INDICATOR: 15,
  },
};

export class ProgressBarFactory {
  static createMacroProgressBar(container: HTMLElement, value: number, macroType: string): void {
    const progressContainer = container.createDiv({ cls: CLASS_NAMES.PROGRESS.CONTAINER });

    const safeValue = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
    const isMicroValue = safeValue > 0 && safeValue < 5;
    const widthClass = isMicroValue
      ? 'progress-width-5px'
      : `progress-width-${Math.round(safeValue / 5) * 5}`;

    const _progressBar = progressContainer.createDiv({
      cls: `${CLASS_NAMES.PROGRESS.BAR} ${macroType}-progress ${widthClass}`,
    });

    if (isMicroValue) {
      _progressBar.classList.add(CLASS_NAMES.PROGRESS.MICRO_VALUE);
    }
  }

  static createEnhancedTargetBar(
    container: HTMLElement,
    value: number,
    target: number,
    macroType?: string
  ): void {
    const safeVal = Number.isFinite(value) ? Math.max(0, value) : 0;
    const percentage = target > 0 && Number.isFinite(target) ? (safeVal / target) * 100 : 0;
    const progressContainer = container.createDiv({ cls: CLASS_NAMES.PROGRESS.TARGET_CONTAINER });

    let statusClass: string = CLASS_NAMES.PROGRESS.UNDER_TARGET;
    if (percentage >= PROGRESS_BAR_CONFIG.THRESHOLDS.OVER_TARGET) {
      statusClass = CLASS_NAMES.PROGRESS.OVER_TARGET;
    } else if (percentage >= PROGRESS_BAR_CONFIG.THRESHOLDS.NEAR_TARGET) {
      statusClass = CLASS_NAMES.PROGRESS.NEAR_TARGET;
    }

    const macroClass = macroType ? `${macroType}-target` : '';

    const displayWidth = Math.max(0, Math.min(100, percentage));
    const roundedWidth = Math.round(displayWidth / 5) * 5;
    const widthClass =
      displayWidth > 0 && displayWidth < 5
        ? `progress-width-${PROGRESS_BAR_CONFIG.MINIMUM_WIDTH_PX}px`
        : `progress-width-${roundedWidth}`;

    progressContainer.createDiv({
      cls: `${CLASS_NAMES.PROGRESS.TARGET_BAR} ${statusClass} ${macroClass} ${widthClass}`,
    });

    if (
      percentage >
      PROGRESS_BAR_CONFIG.THRESHOLDS.OVER_TARGET + PROGRESS_BAR_CONFIG.THRESHOLDS.OVERFLOW_INDICATOR
    ) {
      let overflowIndicator = progressContainer.querySelector('.overflow-indicator');
      if (!overflowIndicator) {
        overflowIndicator = progressContainer.createDiv({
          cls: 'overflow-indicator',
          text: `+${Math.round(percentage - 100)}%`,
        });
      } else {
        (overflowIndicator as HTMLElement).textContent = `+${Math.round(percentage - 100)}%`;
      }
    }
  }
}
