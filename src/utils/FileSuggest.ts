import { TFile, App, AbstractInputSuggest } from 'obsidian';

/**
 * FileSuggest
 *
 * Dropdown file selector for picking Markdown template files from the vault.
 */
export class FileSuggest extends AbstractInputSuggest<TFile> {
  private files: TFile[] = [];

  constructor(
    public app: App,
    public inputEl: HTMLInputElement,
    private defaultPlaceholder = 'Templates/Food.md'
  ) {
    super(app, inputEl);
    this.loadFiles();
    inputEl.placeholder = this.defaultPlaceholder;
  }

  private loadFiles(): void {
    this.files = this.app.vault.getMarkdownFiles().sort((a, b) => a.path.localeCompare(b.path));
  }

  getSuggestions(inputStr: string): TFile[] {
    this.loadFiles();
    const inputLower = inputStr.trim().toLowerCase();
    if (!inputLower) {
      return this.files;
    }
    return this.files.filter((file) => file.path.toLowerCase().contains(inputLower));
  }

  renderSuggestion(file: TFile, el: HTMLElement): void {
    el.setText(file.path);
    el.addClass('folder-suggest-item');
  }

  selectSuggestion(file: TFile): void {
    this.inputEl.value = file.path;
    this.inputEl.trigger('input');
    this.inputEl.trigger('change');
    this.close();
  }
}
