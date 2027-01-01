import { App, Modal, Component, Notice } from 'obsidian';
import MacrosPlugin from '../../main';
import { t } from '../../lang/I18nManager';

export class FoodSearchModal extends Modal {
  onSubmit: (searchTerm: string) => void;
  private component: Component;

  constructor(app: App, onSubmit: (searchTerm: string) => void, _plugin?: MacrosPlugin) {
    super(app);
    this.onSubmit = onSubmit;
    this.component = new Component();
  }

  onOpen() {
    this.component.load();
    const { contentEl } = this;
    contentEl.createEl('h2', { text: t('food.search.title'), cls: 'mod-header' });
    const inputEl = contentEl.createEl('input', { type: 'text' });
    inputEl.placeholder = t('food.search.placeholder');

    const submit = () => {
      const trimmed = inputEl.value.trim();
      if (!trimmed) {
        new Notice(t('validation.required'));
        inputEl.focus();
        return;
      }
      this.onSubmit(trimmed);
      this.close();
    };

    this.component.registerDomEvent(inputEl, 'keydown', (event: KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submit();
      } else if (event.key === 'Escape') {
        this.close();
      }
    });

    const buttonRow = contentEl.createDiv({ cls: 'modal-button-container' });
    const cancelBtn = buttonRow.createEl('button', {
      type: 'button',
      text: t('general.cancel'),
      cls: 'mod-button',
    });
    const searchBtn = buttonRow.createEl('button', {
      type: 'button',
      text: t('general.search'),
      cls: 'mod-button mod-cta',
    });

    this.component.registerDomEvent(cancelBtn, 'click', () => this.close());
    this.component.registerDomEvent(searchBtn, 'click', submit);

    inputEl.focus();
  }

  onClose() {
    this.component.unload();
    this.contentEl.empty();
  }
}
