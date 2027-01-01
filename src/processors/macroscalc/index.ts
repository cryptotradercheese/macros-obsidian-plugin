import { MarkdownRenderChild } from 'obsidian';
import MacrosPlugin from '../../main';
import { processNutritionalDataFromLines } from './calculator';
import { MacrosCalcRenderer } from './MacrosCalcRenderer';
import { MetricsRegistry, registerBuiltinMetrics } from './metrics';
import { t } from '../../lang/I18nManager';

class MacrosCalcBlockChild extends MarkdownRenderChild {
  private plugin: MacrosPlugin;
  private renderer: MacrosCalcRenderer;

  constructor(plugin: MacrosPlugin, containerEl: HTMLElement, renderer: MacrosCalcRenderer) {
    super(containerEl);
    this.plugin = plugin;
    this.renderer = renderer;
  }

  onunload(): void {
    this.renderer.dispose();
    this.plugin.macroService._activeMacrosCalcRenderers?.delete(this.renderer);
  }
}

export function registerMacrosCalcProcessor(plugin: MacrosPlugin): void {
  // Initialize metrics system
  const registry = MetricsRegistry.getInstance();
  registerBuiltinMetrics(registry);

  // Initialize the registry if needed (live refreshes on vault modify are handled by RefreshManager)
  if (!plugin.macroService._activeMacrosCalcRenderers) {
    plugin.macroService._activeMacrosCalcRenderers = new Set();
  }

  plugin.registerMarkdownCodeBlockProcessor(
    'macroscalc',
    async (source: string, el: HTMLElement, ctx) => {
      const lines = source
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l !== '');

      if (lines.length === 0) {
        el.createDiv({ text: t('calculator.errors.noContent') });
        return;
      }

      // Search for id: or ids: - support both formats
      let idsLine = lines.find(
        (line) => line.toLowerCase().startsWith('id:') || line.toLowerCase().startsWith('ids:')
      );

      if (!idsLine) {
        el.createDiv({ text: t('calculator.errors.noIds') });
        return;
      }

      // Extract IDs from the line, accounting for both formats
      const prefix = idsLine.toLowerCase().startsWith('id:') ? 'id:' : 'ids:';
      idsLine = idsLine.substring(prefix.length).trim();

      const ids = Array.from(
        new Set(
          idsLine
            .split(',')
            .map((s) => s.trim())
            .filter((s) => s.length > 0)
        )
      );

      if (ids.length === 0) {
        el.createDiv({ text: t('calculator.errors.noTableIds') });
        return;
      }

      // Force full reload of data for each ID, including bullet points
      for (const id of ids) {
        const linesWithBullets = await plugin.dataManager.getFullMacrosData(id);

        if (linesWithBullets.length > 0) {
          plugin.macroService.macroTables.set(id, linesWithBullets);
        } else {
          plugin.macroService.macroTables.delete(id);
        }
      }

      const { aggregate, breakdown } = await processNutritionalDataFromLines(plugin, ids);

      const renderer = new MacrosCalcRenderer(plugin, el, ids);
      el.setAttribute('data-macroscalc-ids', ids.join(','));

      // Register renderer with Obsidian's block lifecycle for clean teardown
      plugin.macroService._activeMacrosCalcRenderers.add(renderer);
      ctx.addChild(new MacrosCalcBlockChild(plugin, el, renderer));

      await renderer.render(aggregate, breakdown);
    }
  );
}
