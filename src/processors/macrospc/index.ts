import { MarkdownRenderChild } from 'obsidian';
import MacrosPlugin from '../../main';
import { t } from '../../lang/I18nManager';
import { drawWhenVisible } from '../../utils/visibility';

class MacrosPCBlockChild extends MarkdownRenderChild {
  private plugin: MacrosPlugin;
  private keys: string[];
  private disposeVisible: (() => void) | null = null;

  constructor(plugin: MacrosPlugin, containerEl: HTMLElement, keys: string[]) {
    super(containerEl);
    this.plugin = plugin;
    this.keys = keys;
  }

  setDisposer(disposer: () => void): void {
    this.disposeVisible = disposer;
  }

  onunload(): void {
    if (this.disposeVisible) {
      this.disposeVisible();
      this.disposeVisible = null;
    }
    this.plugin.chartManager.destroyContainerChart(this.containerEl);
    for (const key of this.keys) {
      const set = this.plugin.dataManager.macrospcContainers.get(key);
      if (set) {
        set.delete(this.containerEl);
        if (set.size === 0) {
          this.plugin.dataManager.macrospcContainers.delete(key);
        }
      }
    }
  }
}

export function registerMacrosPCProcessor(plugin: MacrosPlugin): void {
  plugin.registerMarkdownCodeBlockProcessor('macrospc', (source: string, el: HTMLElement, ctx) => {
    const lines = source
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '');

    let ids: string[] = [];
    let width = 300;
    let height = 300;

    lines.forEach((line) => {
      const idMatch = line.match(/^id[s]?:\s*(.+)$/i);
      if (idMatch) {
        ids = Array.from(
          new Set(
            idMatch[1]
              .split(',')
              .map((s) => s.trim())
              .filter((s) => s.length > 0)
          )
        );
      }

      const widthMatch = line.match(/^width:\s*(\d+)/i);
      if (widthMatch) {
        const parsed = parseInt(widthMatch[1]);
        if (!isNaN(parsed) && parsed > 0) width = parsed;
      }

      const heightMatch = line.match(/^height:\s*(\d+)/i);
      if (heightMatch) {
        const parsed = parseInt(heightMatch[1]);
        if (!isNaN(parsed) && parsed > 0) height = parsed;
      }
    });

    el.empty();

    if (ids.length === 0) {
      el.createDiv({ text: t('charts.errors.noIdsProvided') });
      return;
    }

    el.setAttribute('data-ids', ids.join(','));
    el.setAttribute('data-width', width.toString());
    el.setAttribute('data-height', height.toString());

    const combinedId = ids.join(',');
    const registrationKeys = Array.from(new Set([...ids, combinedId]));
    const child = new MacrosPCBlockChild(plugin, el, registrationKeys);
    ctx.addChild(child);

    // Register before any early return so even empty blocks update live
    for (const key of registrationKeys) {
      let set = plugin.dataManager.macrospcContainers.get(key);
      if (!set) {
        set = new Set();
        plugin.dataManager.macrospcContainers.set(key, set);
      }
      set.add(el);
    }

    el.createDiv({
      cls: 'macrospc-loading',
      text: t('charts.loading'),
    });

    try {
      // drawMacrospc loads the data itself (and renders the no-data state),
      // so we avoid a redundant getFullMacrosData round-trip here.
      const dispose = drawWhenVisible(el, () => {
        void plugin.drawMacrospc(ids, el, width, height);
      });
      child.setDisposer(dispose);
    } catch (error) {
      el.empty();
      console.error(`Error rendering chart:`, error);
      el.createDiv({
        text: t('charts.errors.renderError', { error: (error as Error).message }),
        cls: 'macrospc-error',
      });
    }
  });
}
