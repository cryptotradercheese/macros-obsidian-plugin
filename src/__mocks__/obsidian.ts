/**
 * Lightweight Jest mock for the `obsidian` runtime module.
 */

export function normalizePath(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

/**
 * Lightweight YAML parser/serializer for unit tests (mirrors Obsidian's parseYaml/stringifyYaml).
 */
export function parseYaml(yamlText: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = yamlText.split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const rawKey = line.slice(0, colonIdx).trim();
    const key =
      (rawKey.startsWith('"') && rawKey.endsWith('"')) ||
      (rawKey.startsWith("'") && rawKey.endsWith("'"))
        ? rawKey.slice(1, -1)
        : rawKey;
    const rawVal = line.slice(colonIdx + 1).trim();
    if (rawVal === '' || rawVal === 'null' || rawVal === '~') {
      result[key] = null;
    } else if (rawVal === 'true') {
      result[key] = true;
    } else if (rawVal === 'false') {
      result[key] = false;
    } else if (
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
    ) {
      try {
        result[key] = rawVal.startsWith('"') ? JSON.parse(rawVal) : rawVal.slice(1, -1);
      } catch {
        result[key] = rawVal.slice(1, -1);
      }
    } else if (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(rawVal)) {
      result[key] = Number(rawVal);
    } else {
      result[key] = rawVal;
    }
  }
  return result;
}

export function stringifyYaml(obj: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const formattedKey = /[:#]/.test(k) ? JSON.stringify(k) : k;
    if (v === null || v === undefined) {
      lines.push(`${formattedKey}: null`);
    } else if (typeof v === 'boolean' || typeof v === 'number') {
      lines.push(`${formattedKey}: ${v}`);
    } else if (typeof v === 'string') {
      const needsQuotes =
        v === '' ||
        /[:#[\]{},&*?|>!'"%@`]/.test(v) ||
        /^(?:true|false|null|~|-?\d+(?:\.\d+)?)$/i.test(v);
      lines.push(`${formattedKey}: ${needsQuotes ? JSON.stringify(v) : v}`);
    } else {
      lines.push(`${formattedKey}: ${JSON.stringify(v)}`);
    }
  }
  return `${lines.join('\n')}\n`;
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

export function debounce<T extends (...args: unknown[]) => unknown>(
  cb: T,
  _timeout = 0,
  _resetTimer = false
): T & { cancel: () => void } {
  const fn = ((...args: Parameters<T>) => cb(...args)) as T & { cancel: () => void };
  fn.cancel = () => {};
  return fn;
}
