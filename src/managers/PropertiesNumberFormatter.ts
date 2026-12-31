import { MarkdownView, WorkspaceLeaf, WorkspaceWindow } from 'obsidian';
import MacrosPlugin from '../main';
import { formatGramAmount } from '../utils/nutrition/micronutrients';
import { isPathInFolder } from '../utils/rename';

const NEG_SCIENTIFIC_RE = /^-?\d+(?:\.\d+)?[eE]-\d+$/;

/**
 * Format any unfocused `.metadata-input-number` inputs inside `root` whose
 * string value uses negative scientific notation (e.g. `2e-7`, `2.7e-7`) into
 * plain decimal strings (`0.0000002`, `0.00000027`).
 *
 * Obsidian's Properties view assigns `input.value = String(numberValue)`, which
 * triggers JavaScript's `< 1e-6` exponential notation even when the underlying
 * YAML file stores plain decimal numbers. Updating `.value` directly preserves
 * the YAML `number` type and `valueAsNumber` while displaying plain decimals.
 */
export function formatMetadataNumberInputs(root: ParentNode): number {
  let formatted = 0;
  const doc = root.nodeType === 9 ? (root as Document) : (root as Element).ownerDocument;
  const activeEl = doc?.activeElement ?? null;
  const inputs = root.querySelectorAll<HTMLInputElement>('input.metadata-input-number');
  inputs.forEach((input) => {
    if (input === activeEl) return;
    const raw = input.value.trim();
    if (!NEG_SCIENTIFIC_RE.test(raw)) return;
    const num = Number(raw);
    if (!Number.isFinite(num)) return;
    const plain = formatGramAmount(num);
    if (plain !== raw) {
      input.value = plain;
      formatted++;
    }
  });
  return formatted;
}

/**
 * PropertiesNumberFormatter
 * -------------------------
 * Keeps tiny gram nutrient amounts (e.g. `vitaminK: 0.0000002`, `vitaminB12: 0.00000027`)
 * displayed in plain decimal notation instead of scientific notation (`2e-7`) across
 * Obsidian's Properties UI (Live Preview, Reading Mode, File Properties sidebar, and
 * popout windows) for food notes inside the configured storage folder.
 */
export class PropertiesNumberFormatter {
  private plugin: MacrosPlugin;
  private observers: MutationObserver[] = [];
  private blurCleanups: Array<() => void> = [];
  private pendingRaf: number | null = null;
  private pendingTimer: number | null = null;

  constructor(plugin: MacrosPlugin) {
    this.plugin = plugin;
  }

  init(): void {
    const { workspace, metadataCache } = this.plugin.app;

    this.plugin.registerEvent(
      workspace.on('active-leaf-change', () => {
        this.scheduleFormat(true);
      })
    );
    this.plugin.registerEvent(
      workspace.on('file-open', () => {
        this.scheduleFormat(true);
      })
    );
    this.plugin.registerEvent(
      workspace.on('layout-change', () => {
        this.scheduleFormat(true);
      })
    );
    this.plugin.registerEvent(
      metadataCache.on('changed', (file) => {
        if (isPathInFolder(file.path, this.plugin.settings.storageFolder)) {
          this.scheduleFormat(true);
        }
      })
    );
    this.plugin.registerEvent(
      workspace.on('window-open', (_win: WorkspaceWindow, windowObj: Window) => {
        if (windowObj?.document?.body) {
          this.observeContainer(windowObj.document.body);
          this.scheduleFormat(true);
        }
      })
    );

    if (workspace.containerEl) {
      this.observeContainer(workspace.containerEl);
    }

    workspace.onLayoutReady(() => {
      this.scheduleFormat(true);
    });
  }

  private observeContainer(container: HTMLElement): void {
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'childList') {
          for (let i = 0; i < m.addedNodes.length; i++) {
            const node = m.addedNodes[i];
            if (node.nodeType === 1) {
              const el = node as Element;
              if (
                el.classList.contains('metadata-container') ||
                el.classList.contains('metadata-property') ||
                el.classList.contains('metadata-input-number') ||
                el.querySelector('.metadata-input-number')
              ) {
                this.scheduleFormat(true);
                return;
              }
            }
          }
        } else if (m.type === 'attributes' && m.target.nodeType === 1) {
          const el = m.target as Element;
          if (el.tagName === 'INPUT' && el.classList.contains('metadata-input-number')) {
            this.scheduleFormat(false);
            return;
          }
        }
      }
    });

    observer.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['value'],
    });
    this.observers.push(observer);

    const onBlur = (evt: Event) => {
      const target = evt.target as Element | null;
      if (
        target &&
        target.nodeType === 1 &&
        target.tagName === 'INPUT' &&
        target.classList.contains('metadata-input-number')
      ) {
        this.scheduleFormat(true);
      }
    };
    container.addEventListener('blur', onBlur, true);
    this.blurCleanups.push(() => container.removeEventListener('blur', onBlur, true));
  }

  private scheduleFormat(withDelayedFollowup: boolean): void {
    if (this.pendingRaf === null) {
      this.pendingRaf = window.requestAnimationFrame(() => {
        this.pendingRaf = null;
        this.formatAllFoodViews();
      });
    }
    if (withDelayedFollowup) {
      if (this.pendingTimer !== null) {
        window.clearTimeout(this.pendingTimer);
      }
      // Obsidian populates `.metadata-input-number` values asynchronously after mounting rows
      this.pendingTimer = window.setTimeout(() => {
        this.pendingTimer = null;
        this.formatAllFoodViews();
      }, 60);
    }
  }

  formatAllFoodViews(): void {
    const storageFolder = this.plugin.settings.storageFolder;
    const { workspace } = this.plugin.app;

    // 1. Format all open Markdown leaves displaying food notes (Live Preview & Reading Mode)
    workspace.iterateAllLeaves((leaf: WorkspaceLeaf) => {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file) {
        if (isPathInFolder(view.file.path, storageFolder)) {
          formatMetadataNumberInputs(view.containerEl);
        }
      } else if (view?.getViewType?.() === 'file-properties') {
        const activeFile = workspace.getActiveFile();
        if (activeFile && isPathInFolder(activeFile.path, storageFolder)) {
          formatMetadataNumberInputs(view.containerEl);
        }
      }
    });
  }

  cleanup(): void {
    if (this.pendingRaf !== null) {
      window.cancelAnimationFrame(this.pendingRaf);
      this.pendingRaf = null;
    }
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    for (const observer of this.observers) {
      observer.disconnect();
    }
    this.observers = [];
    for (const unbind of this.blurCleanups) {
      unbind();
    }
    this.blurCleanups = [];
  }
}
