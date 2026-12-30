import { App, TFile, normalizePath } from 'obsidian';

/**
 * Structured nutrition & metadata object exposed to Templater templates as both
 * `food` (direct variable in `<%* ... %>` / `<% ... %>`) and `tp.food`.
 *
 * Strictly zero-fabrication:
 *  - Missing macros are `undefined` (never `0` and never `"N/A"`).
 *  - Explicit API `0` values remain `0`.
 */
export interface FoodTemplateContext {
  /** Final note title / filename (without `.md` extension). */
  title: string;
  /** Original food name from the data source or manual entry. */
  name: string;
  /** Source description string (e.g. "Per 100g - Calories: 64.7kcal | ..."). */
  description: string;
  /** Source identifier: 'usda' | 'openfoodfacts' | 'fatsecret' | 'manual_entry'. */
  source: string;
  /** Macronutrients per serving_size; undefined when not reported by the source. */
  calories?: number;
  kj?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  /** Serving size string (e.g. "100g") and numeric grams. */
  serving_size: string;
  servingSize: string;
  servingSizeGrams: number;
  /** Optional custom default serving size chosen when saving. */
  default_serving_size?: string;
  defaultServingSize?: string;
  defaultServingSizeGrams?: number;
  /** Canonical micronutrients per serving_size (key -> canonical numeric amount). */
  micronutrients: Record<string, number>;
  /** Optional source-specific metadata (undefined when absent). */
  brand?: string;
  brands?: string;
  fdc_id?: string;
  fdcId?: string;
  data_type?: string;
  dataType?: string;
  foundation_food?: boolean;
  off_code?: string;
  offCode?: string;
  categories?: string;
  ingredients?: string;
  nutrition_grade?: string;
  nutritionGrade?: string;
  nova_group?: number;
  novaGroup?: number;
  ecoscore?: string;
  data_quality?: string;
  dataQuality?: string;
  completeness?: number;
  image_url?: string;
  imageUrl?: string;
  /** ISO-8601 creation timestamp. */
  created: string;
  /** Raw source payload when available. */
  raw?: unknown;
}

interface TemplaterRunningConfig {
  template_file?: TFile;
  target_file: TFile;
  run_mode: number;
  active_file: TFile | null;
}

interface TemplaterEngine {
  create_running_config(
    templateFile: TFile | undefined,
    targetFile: TFile,
    runMode: number
  ): TemplaterRunningConfig;
  parse_template(config: TemplaterRunningConfig, content: string): Promise<string>;
  start_templater_task?: (filePath: string) => void;
  end_templater_task?: (filePath: string) => Promise<void>;
  current_functions_object?: Record<string, unknown>;
  functions_generator?: {
    generate_object(
      config: TemplaterRunningConfig,
      mode?: number
    ): Promise<Record<string, unknown>>;
  };
  parser?: {
    parse_commands(content: string, functionsObject: Record<string, unknown>): Promise<string>;
  };
}

interface TemplaterPluginInstance {
  templater?: TemplaterEngine;
}

interface AppWithInternalPlugins extends App {
  plugins?: {
    plugins?: Record<string, unknown>;
  };
}

/**
 * Retrieve the active Templater plugin engine if installed and enabled.
 */
export function getTemplaterEngine(app: App): TemplaterEngine | null {
  const internalApp = app as AppWithInternalPlugins;
  const plugin = internalApp.plugins?.plugins?.['templater-obsidian'] as
    | TemplaterPluginInstance
    | undefined;
  return plugin?.templater ?? null;
}

/**
 * Returns true if the Templater community plugin is installed and enabled.
 */
export function isTemplaterAvailable(app: App): boolean {
  return getTemplaterEngine(app) !== null;
}

/**
 * Resolve a configured template path to a `TFile` in the vault.
 * Accepts paths with or without the `.md` extension.
 */
export function resolveTemplateFile(app: App, templatePath: string): TFile | null {
  const trimmed = (templatePath || '').trim();
  if (!trimmed) return null;

  const normalized = normalizePath(trimmed);
  const direct = app.vault.getAbstractFileByPath(normalized);
  if (direct instanceof TFile) return direct;

  if (!normalized.toLowerCase().endsWith('.md')) {
    const withExt = app.vault.getAbstractFileByPath(`${normalized}.md`);
    if (withExt instanceof TFile) return withExt;
  }

  return null;
}

/**
 * Returns true when Templater integration is enabled and a template path is configured.
 */
export function shouldUseTemplater(settings: {
  templaterEnabled?: boolean;
  templaterTemplatePath?: string;
}): boolean {
  return Boolean(settings.templaterEnabled && settings.templaterTemplatePath?.trim());
}

/**
 * Ensure the parent folder of a file path exists in the vault.
 */
async function ensureParentFolder(app: App, filePath: string): Promise<void> {
  const lastSlash = filePath.lastIndexOf('/');
  if (lastSlash === -1) return;
  const folderPath = normalizePath(filePath.slice(0, lastSlash));
  if (!folderPath) return;
  if (!app.vault.getFolderByPath(folderPath)) {
    await app.vault.createFolder(folderPath);
  }
}

/**
 * Create a new food note at `targetPath` by executing the configured Templater
 * template with `food` (and `tp.food`) bound to `foodContext`.
 */
export async function createFoodNoteWithTemplater(
  app: App,
  templatePath: string,
  targetPath: string,
  foodContext: FoodTemplateContext
): Promise<TFile> {
  const templater = getTemplaterEngine(app);
  if (!templater) {
    throw new Error(
      'Templater plugin is not installed or enabled. Enable Templater or disable Templater integration in Macros settings.'
    );
  }

  const templateFile = resolveTemplateFile(app, templatePath);
  if (!templateFile) {
    throw new Error(`Templater template file not found: "${templatePath}"`);
  }

  const normalizedTarget = normalizePath(targetPath);
  if (app.vault.getAbstractFileByPath(normalizedTarget)) {
    throw new Error('File already exists. Please choose a different name.');
  }

  await ensureParentFolder(app, normalizedTarget);

  // Register pending task BEFORE creating the file so Templater's
  // "Trigger Templater on new file creation" folder-template hook does not double-run.
  templater.start_templater_task?.(normalizedTarget);

  let targetFile: TFile | null = null;
  try {
    targetFile = await app.vault.create(normalizedTarget, '');

    // RunMode.CreateNewFromTemplate === 0 in Templater
    const runningConfig = templater.create_running_config(templateFile, targetFile, 0);
    const rawTemplate = (await app.vault.read(templateFile)).replace(/^\uFEFF/, '');

    let rendered: string;
    if (templater.functions_generator?.generate_object && templater.parser?.parse_commands) {
      // Mode 1 === FunctionsMode.USER_INTERNAL (includes both internal & user functions)
      const functionsObject = await templater.functions_generator.generate_object(runningConfig, 1);
      functionsObject.food = foodContext;
      templater.current_functions_object = functionsObject;
      const wrappedTemplate = `<%* const food = tp.food; %>${rawTemplate}`;
      rendered = await templater.parser.parse_commands(wrappedTemplate, functionsObject);
    } else {
      // Fallback for Templater builds/mocks that only expose parse_template()
      const serializedFood = JSON.stringify(foodContext);
      const wrappedTemplate = `<%* const food = ${serializedFood}; %>${rawTemplate}`;
      rendered = await templater.parse_template(runningConfig, wrappedTemplate);
    }

    // If the template wrote frontmatter directly via app.fileManager.processFrontMatter()
    // while returning body-only output, preserve that frontmatter instead of overwriting it.
    let finalContent = rendered;
    const currentOnDisk = await app.vault.read(targetFile);
    if (
      currentOnDisk &&
      currentOnDisk.startsWith('---') &&
      !rendered.trimStart().startsWith('---')
    ) {
      const trimmedBody = rendered.replace(/^\n+/, '');
      finalContent = trimmedBody ? `${currentOnDisk.trimEnd()}\n\n${trimmedBody}` : currentOnDisk;
    }

    await app.vault.modify(targetFile, finalContent);

    app.workspace.trigger('templater:new-note-from-template', {
      file: targetFile,
      content: finalContent,
    });

    return targetFile;
  } catch (error) {
    if (targetFile) {
      try {
        await app.vault.delete(targetFile);
      } catch {
        // Ignore cleanup errors if the file was already removed/moved
      }
    }
    throw error;
  } finally {
    try {
      await templater.end_templater_task?.(normalizedTarget);
    } catch {
      // Ensure cleanup errors never mask template results or primary errors
    }
  }
}
