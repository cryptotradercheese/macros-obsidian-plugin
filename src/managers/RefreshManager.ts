import { CachedMetadata, MarkdownView, TFile, debounce, normalizePath } from 'obsidian';
import MacrosPlugin from '../main';
import { hasFrontmatterProperty } from '../utils';

/**
 * A rendered `macros` code block that can redraw itself in place.
 */
export interface LiveMacrosBlock {
  rerender(): Promise<void>;
}

/**
 * RefreshManager
 * --------------
 * Centralizes all refresh and reloading functionality for the plugin.
 * Provides a unified interface for refreshing different components.
 */
export class RefreshManager {
  private plugin: MacrosPlugin;
  private refreshInProgress = false;
  private refreshQueued = false;

  /**
   * `macros` blocks currently rendered in a note (Reading view or Live
   * Preview). Blocks add themselves when rendered and remove themselves when
   * Obsidian unloads them, so they can be redrawn in place without reopening
   * the note.
   */
  private liveMacrosBlocks = new Set<LiveMacrosBlock>();
  private macrosRerenderRunning = false;
  private macrosRerenderQueued = false;

  /**
   * Debounced `rerenderLiveViews()` for settings changes, so typing in a
   * settings field doesn't redraw every table on each keystroke.
   */
  scheduleLiveRefresh = debounce(
    () => {
      void this.rerenderLiveViews();
    },
    150,
    true
  );

  /** Coalesces bursts of food-file changes (e.g. a save that touches several files). */
  private scheduleFoodRefresh = debounce(
    () => {
      this.plugin.dataManager.invalidateFileCache();
      void this.rerenderLiveViews();
    },
    300,
    true
  );

  /** Coalesces edits to notes containing macros blocks so macrospc / macroscalc stay in sync. */
  private scheduleChartsRefresh = debounce(
    () => {
      void this.refreshAllMacrospc();
      void this.refreshAllMacroscalc();
    },
    350,
    true
  );

  constructor(plugin: MacrosPlugin) {
    this.plugin = plugin;
  }

  /**
   * Clean up any resources when plugin is unloaded
   */
  cleanup(): void {
    this.scheduleLiveRefresh.cancel();
    this.scheduleFoodRefresh.cancel();
    this.scheduleChartsRefresh.cancel();
    this.liveMacrosBlocks.clear();
  }

  registerMacrosBlock(block: LiveMacrosBlock): void {
    this.liveMacrosBlocks.add(block);
  }

  unregisterMacrosBlock(block: LiveMacrosBlock): void {
    this.liveMacrosBlocks.delete(block);
  }

  /**
   * Redraw everything the plugin has rendered (macros tables, pie charts and
   * macroscalc dashboards) in place. Works in both Reading view and Live
   * Preview, so settings and food-data changes show up immediately.
   */
  async rerenderLiveViews(): Promise<void> {
    await this.rerenderMacrosBlocks();
    await this.refreshAllMacrospc();
    await this.refreshAllMacroscalc();
  }

  /**
   * Redraw every live `macros` table in place. Concurrent calls are coalesced:
   * a request made while a pass is running triggers exactly one more pass.
   */
  async rerenderMacrosBlocks(): Promise<void> {
    if (this.macrosRerenderRunning) {
      this.macrosRerenderQueued = true;
      return;
    }

    this.macrosRerenderRunning = true;
    try {
      do {
        this.macrosRerenderQueued = false;
        for (const block of [...this.liveMacrosBlocks]) {
          try {
            await block.rerender();
          } catch (error) {
            this.plugin.logger.error('Error re-rendering macros block:', error);
          }
        }
      } while (this.macrosRerenderQueued);
    } finally {
      this.macrosRerenderRunning = false;
    }
  }

  /**
   * Redraw live views when a food file is created, edited, deleted or renamed,
   * so tables reflect new nutrition data without reopening the note.
   * Uses the metadata cache events (not vault `modify`) so the new frontmatter
   * has already been parsed when we re-read it.
   */
  registerFoodChangeListeners(): void {
    const { app } = this.plugin;

    this.plugin.registerEvent(
      app.metadataCache.on('changed', (file, _data, cache) => {
        if (this.isFoodFile(file.path, cache)) this.scheduleFoodRefresh();
      })
    );
    this.plugin.registerEvent(
      app.metadataCache.on('deleted', (file, prevCache) => {
        if (this.isFoodFile(file.path, prevCache)) this.scheduleFoodRefresh();
      })
    );
    this.plugin.registerEvent(
      app.vault.on('rename', (file, oldPath) => {
        if (
          file instanceof TFile &&
          (this.isFoodFile(file.path, app.metadataCache.getFileCache(file)) ||
            this.isFoodFile(oldPath, app.metadataCache.getFileCache(file)))
        ) {
          this.scheduleFoodRefresh();
        }
      })
    );

    // Refresh macrospc & macroscalc views when a markdown note containing macros blocks is modified
    this.plugin.registerEvent(
      app.vault.on('modify', (file) => {
        if (!(file instanceof TFile) || file.extension !== 'md') return;
        const hasCharts =
          this.plugin.dataManager.macrospcContainers.size > 0 ||
          this.plugin.macroService._activeMacrosCalcRenderers.size > 0;
        if (!hasCharts) return;
        if (!this.isFoodFile(file.path, app.metadataCache.getFileCache(file))) {
          this.scheduleChartsRefresh();
        }
      })
    );

    // Redraw charts when Obsidian theme / CSS changes so axis & legend colors stay legible
    this.plugin.registerEvent(
      app.workspace.on('css-change', () => {
        const hasCharts =
          this.plugin.dataManager.macrospcContainers.size > 0 ||
          this.plugin.macroService._activeMacrosCalcRenderers.size > 0;
        if (hasCharts) {
          this.scheduleChartsRefresh();
        }
      })
    );
  }

  /**
   * Whether a path is a food file: a markdown file inside the storage folder.
   * When the storage folder is the vault root, require food frontmatter so
   * ordinary notes don't trigger refreshes.
   */
  private isFoodFile(path: string, cache?: CachedMetadata | null): boolean {
    if (!path.endsWith('.md')) return false;
    const folder = normalizePath(this.plugin.settings.storageFolder || '/');
    if (folder === '/' || folder === '') {
      const fm = cache?.frontmatter as Record<string, unknown> | undefined;
      if (!fm) return false;
      const aliases = this.plugin.settings.propertyAliases;
      return (
        hasFrontmatterProperty(fm, 'calories', aliases) ||
        hasFrontmatterProperty(fm, 'kj', aliases) ||
        hasFrontmatterProperty(fm, 'protein', aliases) ||
        hasFrontmatterProperty(fm, 'fat', aliases) ||
        hasFrontmatterProperty(fm, 'carbs', aliases) ||
        hasFrontmatterProperty(fm, 'default_serving_size', aliases) ||
        hasFrontmatterProperty(fm, 'serving_size', aliases)
      );
    }
    return path.startsWith(`${folder}/`);
  }

  /**
   * Force a complete reload of all data and redraw all components
   * This is the primary method that should be called when data changes
   * @returns true if refresh succeeded, false if an error occurred
   */
  async forceCompleteRefresh(): Promise<boolean> {
    if (this.refreshInProgress) {
      this.refreshQueued = true;
      this.plugin.logger.debug('Refresh already in progress, queuing trailing refresh');
      return true;
    }

    this.refreshInProgress = true;
    this.plugin.logger.debug('Starting complete refresh of all components');

    try {
      do {
        this.refreshQueued = false;
        // Step 1: Clear all caches
        this.plugin.dataManager.clearAllCaches();

        // Step 2: Find all unique IDs from all containers & active renderers
        const allIds = new Set<string>();

        for (const [id] of this.plugin.dataManager.macrospcContainers.entries()) {
          if (typeof id === 'string') {
            id.split(',')
              .map((i) => i.trim())
              .filter(Boolean)
              .forEach((singleId) => allIds.add(singleId));
          }
        }

        if (this.plugin.macroService._activeMacrosCalcRenderers) {
          for (const renderer of this.plugin.macroService._activeMacrosCalcRenderers) {
            if (renderer.el?.isConnected && typeof renderer.getIds === 'function') {
              renderer.getIds().forEach((id) => allIds.add(id));
            }
          }
        }

        const macroscalcElements = activeDocument.querySelectorAll('[data-macroscalc-ids]');
        macroscalcElements.forEach((el) => {
          const idsAttr = el.getAttribute('data-macroscalc-ids');
          if (idsAttr) {
            idsAttr
              .split(',')
              .map((id) => id.trim())
              .filter(Boolean)
              .forEach((id) => allIds.add(id));
          }
        });

        // Step 3: Reload fresh data for all IDs (clearing emptied blocks)
        this.plugin.logger.debug(`Reloading data for ${allIds.size} unique IDs`);

        for (const id of allIds) {
          try {
            const loaded = await this.plugin.dataManager.getFullMacrosData(id);
            if (loaded && loaded.length > 0) {
              this.plugin.dataManager.macroTables.set(id, loaded);
            } else {
              this.plugin.dataManager.macroTables.delete(id);
            }
          } catch (error) {
            this.plugin.logger.error(`Error reloading ID ${id}: ${error}`);
          }
        }

        // Step 4: Redraw live macros tables first so macroTables stay fresh
        await this.rerenderMacrosBlocks();

        // Step 5: Refresh all macrospc containers
        await this.refreshAllMacrospc();

        // Step 6: Refresh all macroscalc containers
        await this.refreshAllMacroscalc();
      } while (this.refreshQueued);

      this.plugin.logger.debug('Complete refresh finished');
      return true;
    } catch (error) {
      this.plugin.logger.error('Error during complete refresh:', error);
      return false;
    } finally {
      this.refreshInProgress = false;
    }
  }

  /**
   * Refreshes all macrospc containers with fresh data (deduplicated per container element)
   */
  async refreshAllMacrospc(): Promise<void> {
    try {
      const processed = new Set<HTMLElement>();

      for (const [id, containerSet] of this.plugin.dataManager.macrospcContainers.entries()) {
        const aliveElements = new Set<HTMLElement>();

        for (const el of containerSet) {
          if (el.isConnected) {
            aliveElements.add(el);
            if (processed.has(el)) continue;
            processed.add(el);

            const idsAttr = el.getAttribute('data-ids') || id;
            const ids = idsAttr
              .split(',')
              .map((i) => i.trim())
              .filter(Boolean);

            const widthAttr = el.getAttribute('data-width');
            const heightAttr = el.getAttribute('data-height');

            const parsedWidth = widthAttr ? parseInt(widthAttr, 10) : NaN;
            const parsedHeight = heightAttr ? parseInt(heightAttr, 10) : NaN;
            const width = Number.isFinite(parsedWidth) && parsedWidth > 0 ? parsedWidth : 300;
            const height = Number.isFinite(parsedHeight) && parsedHeight > 0 ? parsedHeight : 300;

            await this.plugin.chartManager.drawMacrospc(ids, el, width, height);
          }
        }

        if (aliveElements.size > 0) {
          this.plugin.dataManager.macrospcContainers.set(id, aliveElements);
        } else {
          this.plugin.dataManager.macrospcContainers.delete(id);
        }
      }
    } catch (error) {
      this.plugin.logger.error('Error refreshing macrospc containers:', error);
    }
  }

  /**
   * Refreshes all macroscalc renderers with fresh data across all open windows
   */
  async refreshAllMacroscalc(): Promise<void> {
    try {
      const renderers = this.plugin.macroService._activeMacrosCalcRenderers;
      if (!renderers || renderers.size === 0) return;

      // Prune disconnected renderers and collect all referenced IDs
      const idsToRefresh = new Set<string>();
      for (const renderer of [...renderers]) {
        if (!renderer.el?.isConnected) {
          renderers.delete(renderer);
          continue;
        }
        if (typeof renderer.getIds === 'function') {
          renderer.getIds().forEach((id) => idsToRefresh.add(id));
        }
      }

      if (renderers.size === 0) return;

      // Refresh data for all IDs (deleting stale cache when a block was emptied)
      for (const id of idsToRefresh) {
        const freshData = await this.plugin.dataManager.getFullMacrosData(id);
        if (freshData && freshData.length > 0) {
          this.plugin.macroService.macroTables.set(id, freshData);
        } else {
          this.plugin.macroService.macroTables.delete(id);
        }
      }

      // Process each active connected renderer
      for (const renderer of [...renderers]) {
        if (!renderer.el?.isConnected) {
          renderers.delete(renderer);
          continue;
        }
        try {
          if (typeof renderer.setNeedsRefresh === 'function') {
            renderer.setNeedsRefresh();
          }

          if (typeof renderer.getIds === 'function' && typeof renderer.render === 'function') {
            const ids = renderer.getIds();
            const { aggregate, breakdown } = this.plugin.processNutritionalDataFromLines(ids);
            await renderer.render(aggregate, breakdown);
          }
        } catch (error) {
          this.plugin.logger.error('Error updating macroscalc renderer:', error);
        }
      }
    } catch (error) {
      this.plugin.logger.error('Error refreshing macroscalc elements:', error);
    }
  }

  /**
   * Re-renders Reading views so code blocks are processed again from scratch.
   * Note: this does not affect Live Preview; use `rerenderLiveViews()` to
   * refresh the plugin's output in every mode. Kept for plugin unload, where
   * blocks need to fall back to their raw source.
   */
  refreshMarkdownViews(): void {
    this.plugin.app.workspace.getLeavesOfType('markdown').forEach((leaf) => {
      const view = leaf.view as MarkdownView;
      if (view.previewMode && typeof view.previewMode.rerender === 'function') {
        view.previewMode.rerender(true);
      } else {
        void leaf.setViewState(leaf.getViewState());
      }
    });
  }

  /**
   * Directly refresh macroscalc elements in the DOM
   * Useful for more targeted refreshes
   */
  async refreshMacroscalcElements(): Promise<void> {
    try {
      await this.refreshAllMacroscalc();

      // Refresh active markdown views after updating macroscalc blocks
      const activeFile = this.plugin.dataManager.getActiveFile();
      if (activeFile) {
        window.setTimeout(() => {
          this.refreshMarkdownViews();
        }, 100);
      }
    } catch (error) {
      this.plugin.logger.error(`Error in refreshMacroscalcElements:`, error);
    }
  }
}
