import { TFile, EventRef, Notice, normalizePath } from 'obsidian';
import MacrosPlugin from '../main';
import { RenameConfirmationModal } from '../ui/modals/RenameConfirmationModal';
import {
  scanVaultForFoodReferences,
  createBackup,
  replaceFoodNameInLine,
  isPathInFolder,
} from '../utils/rename';
import { hasFrontmatterProperty } from '../utils/nutrition/propertyAliases';
import { t } from '../lang/I18nManager';

/**
 * RenameWatcher
 * -------------
 * Listens for file rename events in the vault and handles updating macro references
 * when food files in the nutrition folder are renamed.
 *
 * Updated to use the storage folder setting instead of a separate renameScopeFolder.
 */
export class RenameWatcher {
  private plugin: MacrosPlugin;
  private renameEventRef: EventRef | null = null;
  private revertingPaths = new Set<string>();

  constructor(plugin: MacrosPlugin) {
    this.plugin = plugin;
  }

  /**
   * Initialize the rename watcher
   */
  init(): void {
    // Listen for file rename events
    this.renameEventRef = this.plugin.app.vault.on('rename', (file, oldPath) => {
      if (file instanceof TFile) void this.handleFileRename(file, oldPath);
    });
    this.plugin.registerEvent(this.renameEventRef);

    this.plugin.logger.debug('RenameWatcher initialized');
  }

  /**
   * Handle file rename events
   */
  private async handleFileRename(file: TFile, oldPath: string): Promise<void> {
    try {
      // Skip re-entrant rename events triggered by revertFileRename()
      if (this.revertingPaths.has(oldPath) || this.revertingPaths.has(file.path)) {
        return;
      }

      // Only proceed if rename tracking is enabled
      if (!this.plugin.settings.followRenamesEnabled) {
        return;
      }

      // Only handle markdown files
      if (file.extension !== 'md') {
        return;
      }

      // Get the storage folder from settings (this is the nutrition folder)
      const nutritionFolder = this.plugin.settings.storageFolder;

      // Check if both old and new paths live inside the storage folder
      if (
        !isPathInFolder(oldPath, nutritionFolder) ||
        !isPathInFolder(file.path, nutritionFolder)
      ) {
        return;
      }

      // When storageFolder is vault root, require food frontmatter so ordinary note renames are ignored
      const normalizedFolder = normalizePath(nutritionFolder || '/');
      if (normalizedFolder === '/' || normalizedFolder === '') {
        const fm = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter as
          | Record<string, unknown>
          | undefined;
        const aliases = this.plugin.settings.propertyAliases;
        const isFoodNote =
          fm != null &&
          (hasFrontmatterProperty(fm, 'calories', aliases) ||
            hasFrontmatterProperty(fm, 'kj', aliases) ||
            hasFrontmatterProperty(fm, 'protein', aliases) ||
            hasFrontmatterProperty(fm, 'fat', aliases) ||
            hasFrontmatterProperty(fm, 'carbs', aliases) ||
            hasFrontmatterProperty(fm, 'default_serving_size', aliases) ||
            hasFrontmatterProperty(fm, 'serving_size', aliases));
        if (!isFoodNote) {
          return;
        }
      }

      // Extract old and new names (without extension)
      const oldName = this.getBaseName(oldPath);
      const newName = this.getBaseName(file.path);

      // Skip if names are the same (e.g. moved between subfolders)
      if (oldName === newName) {
        return;
      }

      this.plugin.logger.debug(`Food file renamed: ${oldName} -> ${newName}`);

      // Scan vault for references to the old food name
      const affectedFiles = await scanVaultForFoodReferences(
        this.plugin.app.vault,
        oldName,
        this.plugin.settings.caseSensitiveFoodMatch,
        nutritionFolder
      );

      if (affectedFiles.length === 0) {
        // Still update mealTemplates, foodTolerances (and optional file aliases) if they reference oldName
        await this.updateMealTemplatesOnRename(oldName, newName);
        await this.updateFoodTolerancesOnRename(oldName, newName);
        if (this.plugin.settings.includeAliasesOnRename) {
          await this.updateFileAliasesOnRename(file, oldName, newName);
        }
        new Notice(t('rename.noMatches'));
        return;
      }

      // If auto-confirm is enabled, proceed directly
      if (this.plugin.settings.autoConfirmRenames) {
        await this.performRename(
          file,
          oldName,
          newName,
          affectedFiles,
          this.plugin.settings.backupOnRename
        );
      } else {
        // Show confirmation modal
        const modal = new RenameConfirmationModal(
          this.plugin,
          oldName,
          newName,
          affectedFiles,
          (selectedFiles, shouldBackup) =>
            this.performRename(file, oldName, newName, selectedFiles, shouldBackup),
          () => this.revertFileRename(file, oldPath)
        );
        modal.open();
      }
    } catch (error) {
      this.plugin.logger.error('Error handling file rename:', error);
      new Notice(
        t('rename.error', {
          error: error instanceof Error ? error.message : String(error),
        })
      );
    }
  }

  /**
   * Update food references inside saved meal templates when a food file is renamed.
   */
  private async updateMealTemplatesOnRename(oldName: string, newName: string): Promise<boolean> {
    const templates = this.plugin.settings.mealTemplates;
    if (!Array.isArray(templates) || templates.length === 0) return false;

    const caseSensitive = this.plugin.settings.caseSensitiveFoodMatch;
    let changed = false;
    for (const meal of templates) {
      if (!Array.isArray(meal.items)) continue;
      meal.items = meal.items.map((item) => {
        const updated = replaceFoodNameInLine(item, oldName, newName, caseSensitive);
        if (updated !== item) changed = true;
        return updated;
      });
    }

    if (changed) {
      await this.plugin.saveSettings();
    }
    return changed;
  }

  /**
   * Migrate food tolerance entry when a food file is renamed.
   */
  private async updateFoodTolerancesOnRename(oldName: string, newName: string): Promise<boolean> {
    const tolerances = this.plugin.settings.foodTolerances;
    if (!tolerances || typeof tolerances !== 'object') return false;

    const oldKey = oldName.toLowerCase();
    const newKey = newName.toLowerCase();
    if (oldKey === newKey || !Object.prototype.hasOwnProperty.call(tolerances, oldKey)) {
      return false;
    }

    if (!Object.prototype.hasOwnProperty.call(tolerances, newKey)) {
      tolerances[newKey] = tolerances[oldKey];
    }
    delete tolerances[oldKey];
    await this.plugin.saveSettings();
    return true;
  }

  /**
   * Update frontmatter `aliases` on the renamed food file when `includeAliasesOnRename` is enabled.
   */
  private async updateFileAliasesOnRename(
    file: TFile,
    oldName: string,
    newName: string
  ): Promise<boolean> {
    const caseSensitive = this.plugin.settings.caseSensitiveFoodMatch;
    const matchesOld = (alias: string): boolean =>
      caseSensitive ? alias === oldName : alias.toLowerCase() === oldName.toLowerCase();

    let updated = false;
    try {
      await this.plugin.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        const key = fm['aliases'] != null ? 'aliases' : fm['alias'] != null ? 'alias' : null;
        if (!key) return;
        const raw = fm[key];

        if (typeof raw === 'string') {
          if (matchesOld(raw.trim())) {
            fm[key] = newName;
            updated = true;
          }
        } else if (Array.isArray(raw)) {
          const next = (raw as unknown[]).map((entry: unknown) => {
            if (typeof entry === 'string' && matchesOld(entry.trim())) {
              updated = true;
              return newName;
            }
            return entry;
          });
          if (updated) {
            fm[key] = next;
          }
        }
      });
    } catch (error) {
      this.plugin.logger.error(`Error updating aliases for ${file.path}:`, error);
    }
    return updated;
  }

  /**
   * Perform the actual rename operation
   */
  private async performRename(
    renamedFile: TFile,
    oldName: string,
    newName: string,
    affectedFiles: Array<{
      file: TFile;
      matches: Array<{ line: number; content: string; preview: string }>;
    }>,
    shouldBackup = this.plugin.settings.backupOnRename
  ): Promise<void> {
    try {
      let successCount = 0;
      let errorCount = 0;
      const caseSensitive = this.plugin.settings.caseSensitiveFoodMatch;

      for (const { file } of affectedFiles) {
        try {
          // Create backup if enabled
          if (shouldBackup) {
            await createBackup(this.plugin.app.vault, file);
          }

          let modified = false;
          // Re-scan exact `macros` code blocks inside atomic vault.process() so edits
          // never rely on stale line numbers and always preserve original CRLF/LF endings.
          await this.plugin.app.vault.process(file, (data) => {
            const eol = data.includes('\r\n') ? '\r\n' : '\n';
            const lines = data.split(/\r?\n/);
            let inMacroBlock = false;
            let fenceToken = '';

            for (let i = 0; i < lines.length; i++) {
              const line = lines[i];
              const openMatch = line.match(/^\s*(```|~~~)\s*macros\s*$/i);
              if (openMatch && !inMacroBlock) {
                inMacroBlock = true;
                fenceToken = openMatch[1];
                continue;
              }
              if (inMacroBlock && line.trim() === fenceToken) {
                inMacroBlock = false;
                fenceToken = '';
                continue;
              }
              if (inMacroBlock) {
                const newLine = replaceFoodNameInLine(line, oldName, newName, caseSensitive);
                if (newLine !== line) {
                  lines[i] = newLine;
                  modified = true;
                }
              }
            }
            return modified ? lines.join(eol) : data;
          });

          if (modified) {
            successCount++;
          }
        } catch (error) {
          this.plugin.logger.error(`Error updating file ${file.path}:`, error);
          errorCount++;
        }
      }

      // Also update meal templates, food tolerances, optional file aliases, and refresh live views
      const templatesUpdated = await this.updateMealTemplatesOnRename(oldName, newName);
      const tolerancesUpdated = await this.updateFoodTolerancesOnRename(oldName, newName);
      if (this.plugin.settings.includeAliasesOnRename) {
        await this.updateFileAliasesOnRename(renamedFile, oldName, newName);
      }
      this.plugin.dataManager.invalidateFileCache();
      if (successCount > 0 || templatesUpdated || tolerancesUpdated) {
        this.plugin.refreshMacrosTables();
      }

      // Show success/error summary
      if (successCount > 0) {
        new Notice(t('rename.success', { count: successCount, oldName, newName }));
      }

      if (errorCount > 0) {
        new Notice(t('rename.error', { error: `${errorCount} files failed to update` }));
      }
    } catch (error) {
      this.plugin.logger.error('Error performing rename operation:', error);
      new Notice(
        t('rename.error', {
          error: error instanceof Error ? error.message : String(error),
        })
      );
    }
  }

  /**
   * Extract base name from file path (without extension)
   */
  private getBaseName(path: string): string {
    const fileName = path.split('/').pop() || '';
    return fileName.replace(/\.md$/, '');
  }

  /**
   * Revert a file rename back to its original name
   */
  private async revertFileRename(file: TFile, originalPath: string): Promise<void> {
    const currentPath = file.path;
    this.revertingPaths.add(currentPath);
    this.revertingPaths.add(originalPath);
    try {
      this.plugin.logger.debug(`Reverting file rename: ${currentPath} -> ${originalPath}`);

      // Rename the file back to its original path
      await this.plugin.app.vault.rename(file, originalPath);

      new Notice(t('rename.cancelled', { fileName: this.getBaseName(originalPath) }));
    } catch (error) {
      this.plugin.logger.error('Error reverting file rename:', error);
      new Notice(
        t('rename.revertError', { error: error instanceof Error ? error.message : String(error) })
      );
    } finally {
      // Defer clearing so asynchronously dispatched vault 'rename' events are still ignored
      window.setTimeout(() => {
        this.revertingPaths.delete(currentPath);
        this.revertingPaths.delete(originalPath);
      }, 150);
    }
  }

  /**
   * Cleanup when plugin is unloaded
   */
  cleanup(): void {
    if (this.renameEventRef) {
      this.plugin.app.vault.offref(this.renameEventRef);
      this.renameEventRef = null;
    }

    this.plugin.logger.debug('RenameWatcher cleaned up');
  }
}
