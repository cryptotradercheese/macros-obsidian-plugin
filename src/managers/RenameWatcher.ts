import { TFile, EventRef, Notice } from 'obsidian';
import MacrosPlugin from '../main';
import { RenameConfirmationModal } from '../ui/modals/RenameConfirmationModal';
import {
  scanVaultForFoodReferences,
  createBackup,
  replaceFoodNameInLine,
  isPathInFolder,
} from '../utils/rename';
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
        // Still update mealTemplates (and optional file aliases) if they reference oldName
        await this.updateMealTemplatesOnRename(oldName, newName);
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
        const raw = fm['aliases'] ?? fm['alias'];
        const key = 'aliases' in fm ? 'aliases' : 'alias' in fm ? 'alias' : null;
        if (!key || raw == null) return;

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

      for (const { file, matches } of affectedFiles) {
        try {
          // Create backup if enabled
          if (shouldBackup) {
            await createBackup(this.plugin.app.vault, file);
          }

          let modified = false;
          // Use atomic vault.process(file, (data) => ...) so edits never clobber concurrent writes
          await this.plugin.app.vault.process(file, (data) => {
            const lines = data.split('\n');
            for (const match of matches) {
              const lineIndex = match.line - 1;
              if (lineIndex >= 0 && lineIndex < lines.length) {
                const oldLine = lines[lineIndex];
                const newLine = replaceFoodNameInLine(oldLine, oldName, newName, caseSensitive);
                if (newLine !== oldLine) {
                  lines[lineIndex] = newLine;
                  modified = true;
                }
              }
            }
            return modified ? lines.join('\n') : data;
          });

          if (modified) {
            successCount++;
          }
        } catch (error) {
          this.plugin.logger.error(`Error updating file ${file.path}:`, error);
          errorCount++;
        }
      }

      // Also update meal templates, optional file aliases, and refresh live views
      const templatesUpdated = await this.updateMealTemplatesOnRename(oldName, newName);
      if (this.plugin.settings.includeAliasesOnRename) {
        await this.updateFileAliasesOnRename(renamedFile, oldName, newName);
      }
      this.plugin.dataManager.invalidateFileCache();
      if (successCount > 0 || templatesUpdated) {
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
      this.revertingPaths.delete(currentPath);
      this.revertingPaths.delete(originalPath);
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
