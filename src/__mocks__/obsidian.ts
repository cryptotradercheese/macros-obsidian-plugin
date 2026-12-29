/**
 * Lightweight Jest mock for the `obsidian` runtime module.
 */

export function normalizePath(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

export class TAbstractFile {
  path: string;
  name: string;

  constructor(path = '') {
    this.path = normalizePath(path);
    const parts = this.path.split('/');
    this.name = parts[parts.length - 1] || '';
  }
}

export class TFile extends TAbstractFile {
  basename: string;
  extension: string;

  constructor(path = '') {
    super(path);
    const dotIndex = this.name.lastIndexOf('.');
    if (dotIndex > 0) {
      this.basename = this.name.slice(0, dotIndex);
      this.extension = this.name.slice(dotIndex + 1);
    } else {
      this.basename = this.name;
      this.extension = '';
    }
  }
}

export class TFolder extends TAbstractFile {
  children: TAbstractFile[] = [];

  constructor(path = '') {
    super(path);
  }
}

export class Component {
  registerDomEvent(): void {}
  registerEvent(): void {}
  load(): void {}
  unload(): void {}
}

export class MarkdownRenderChild extends Component {
  containerEl: HTMLElement;
  constructor(containerEl: HTMLElement) {
    super();
    this.containerEl = containerEl;
  }
}

export class Notice {
  message: string;
  constructor(message: string) {
    this.message = message;
  }
}

export const Platform = {
  isMobile: false,
  isDesktop: true,
};

export const requestUrl = jest.fn();

export class Modal {
  app: unknown;
  contentEl: HTMLElement;
  constructor(app: unknown) {
    this.app = app;
    this.contentEl = document.body;
  }
  open(): void {}
  close(): void {}
}

export class Plugin extends Component {}
export class PluginSettingTab {}
export class Setting {}
export class AbstractInputSuggest {}
export class EditorSuggest {}
export class Menu {}
export class FuzzySuggestModal extends Modal {}
export function setIcon(): void {}
