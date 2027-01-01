import { Modal, Setting, ButtonComponent, TFile } from 'obsidian';
import MacrosPlugin from '../../main';
import { t } from '../../lang/I18nManager';
import { replaceFoodNameInLine } from '../../utils/rename';

interface AffectedFile {
  file: TFile;
  matches: Array<{
    line: number;
    content: string;
    preview: string;
  }>;
}

/**
 * RenameConfirmationModal
 * -----------------------
 * Modal for confirming food name rename operations and selecting which files to update.
 */
export class RenameConfirmationModal extends Modal {
  private plugin: MacrosPlugin;
  private oldName: string;
  private newName: string;
  private affectedFiles: AffectedFile[];
  private onConfirm: (selectedFiles: AffectedFile[], shouldBackup?: boolean) => Promise<void>;
  private onCancel?: () => Promise<void>;
  private selectedFiles: Set<string> = new Set();
  private createBackup: boolean;
  private resolved = false;

  constructor(
    plugin: MacrosPlugin,
    oldName: string,
    newName: string,
    affectedFiles: AffectedFile[],
    onConfirm: (selectedFiles: AffectedFile[], shouldBackup?: boolean) => Promise<void>,
    onCancel?: () => Promise<void>
  ) {
    super(plugin.app);
    this.plugin = plugin;
    this.oldName = oldName;
    this.newName = newName;
    this.affectedFiles = affectedFiles;
    this.onConfirm = onConfirm;
    this.onCancel = onCancel;
    this.createBackup = this.plugin.settings.backupOnRename;

    // Initially select all files
    this.affectedFiles.forEach(({ file }) => {
      this.selectedFiles.add(file.path);
    });
  }

  onOpen(): void {
    const { contentEl } = this;
    this.modalEl.addClass('macros-rename-modal');
    contentEl.empty();

    // Title
    contentEl.createEl('h2', { text: t('rename.title') });

    // Summary section
    const summaryEl = contentEl.createDiv({ cls: 'rename-summary' });

    summaryEl.createEl('p', {
      text: t('rename.summary', {
        oldName: this.oldName,
        newName: this.newName,
      }),
    });

    // Files list section
    const filesSection = contentEl.createDiv({ cls: 'rename-files-section' });
    filesSection.createEl('h3', {
      text: t('rename.filesAffected', { count: this.affectedFiles.length }),
    });

    const filesList = filesSection.createDiv({ cls: 'rename-files-list' });

    this.affectedFiles.forEach(({ file, matches }) => {
      const fileItem = filesList.createDiv({ cls: 'rename-file-item' });

      // File checkbox and name
      const fileHeader = fileItem.createDiv({ cls: 'rename-file-header' });

      const checkbox = fileHeader.createEl('input', {
        type: 'checkbox',
        cls: 'rename-file-checkbox',
      });
      checkbox.checked = this.selectedFiles.has(file.path);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) {
          this.selectedFiles.add(file.path);
        } else {
          this.selectedFiles.delete(file.path);
        }
        this.updateButtonStates();
      });

      fileHeader.createSpan({
        text: file.path,
        cls: 'rename-file-path',
      });

      fileHeader.createSpan({
        text: `(${matches.length} ${matches.length === 1 ? 'match' : 'matches'})`,
        cls: 'rename-match-count',
      });

      // Preview section
      const previewSection = fileItem.createDiv({ cls: 'rename-preview-section' });

      // Fixed: Prefix unused parameter with underscore
      matches.slice(0, 3).forEach((match, _index) => {
        const previewItem = previewSection.createDiv({ cls: 'rename-preview-item' });

        const fullLine = (match.content || match.preview).trim();
        const beforeText = fullLine.length > 80 ? `${fullLine.substring(0, 80)}...` : fullLine;

        previewItem.createDiv({
          text: `${t('rename.previewBefore')}: ${beforeText}`,
          cls: 'rename-preview-before',
        });

        const replacedFull = replaceFoodNameInLine(
          fullLine,
          this.oldName,
          this.newName,
          this.plugin.settings.caseSensitiveFoodMatch
        );
        const afterPreview =
          replacedFull.length > 80 ? `${replacedFull.substring(0, 80)}...` : replacedFull;

        previewItem.createDiv({
          text: `${t('rename.previewAfter')}: ${afterPreview}`,
          cls: 'rename-preview-after',
        });
      });

      if (matches.length > 3) {
        previewSection.createDiv({
          text: `... and ${matches.length - 3} more matches`,
          cls: 'rename-more-matches',
        });
      }
    });

    // Options section
    const optionsSection = contentEl.createDiv({ cls: 'rename-options-section' });

    new Setting(optionsSection)
      .setName(t('rename.backup'))
      .setDesc(t('settings.rename.backupOnRenameDesc'))
      .addToggle((toggle) => {
        toggle.setValue(this.createBackup);
        toggle.onChange((value) => {
          this.createBackup = value;
        });
      });

    // Action buttons
    const buttonContainer = contentEl.createDiv({ cls: 'rename-button-container' });

    const replaceButton = new ButtonComponent(buttonContainer)
      .setButtonText(t('rename.replace'))
      .setCta()
      .onClick(() => void this.handleReplace());

    new ButtonComponent(buttonContainer).setButtonText(t('rename.skip')).onClick(() => {
      this.resolved = true;
      this.plugin.dataManager.invalidateFileCache();
      this.close();
    });

    new ButtonComponent(buttonContainer)
      .setButtonText(t('rename.cancel'))
      .onClick(() => void this.handleCancel());

    // Store button references for state updates
    this.replaceButton = replaceButton;
    this.updateButtonStates();
  }

  private replaceButton: ButtonComponent | null = null;

  private updateButtonStates(): void {
    if (this.replaceButton !== null) {
      const hasSelection = this.selectedFiles.size > 0;
      this.replaceButton.setDisabled(!hasSelection);
    }
  }

  private async handleReplace(): Promise<void> {
    if (this.resolved) return;
    const selectedFileObjects = this.affectedFiles.filter(({ file }) =>
      this.selectedFiles.has(file.path)
    );

    if (selectedFileObjects.length === 0) {
      return;
    }

    this.resolved = true;
    this.close();
    await this.onConfirm(selectedFileObjects, this.createBackup);
  }

  private async handleCancel(): Promise<void> {
    if (this.resolved) return;
    this.resolved = true;
    this.close();
    if (this.onCancel) {
      await this.onCancel();
    }
  }

  onClose(): void {
    const { contentEl } = this;
    contentEl.empty();
    // Treat Escape / X dismissal consistently with Cancel (reverts rename cleanly)
    if (!this.resolved) {
      this.resolved = true;
      if (this.onCancel) {
        void this.onCancel();
      }
    }
  }
}
