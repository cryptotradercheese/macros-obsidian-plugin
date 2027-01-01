import { App, TFile, normalizePath } from 'obsidian';
import { MICRONUTRIENT_KEYS, formatGramAmount } from '../utils/nutrition/micronutrients';

/**
 * Structured nutrition & metadata object exposed to Templater templates as both
 * `food` (direct variable in `<%* ... %>` / `<% ... %>`) and `tp.food`.
 *
 * Every multi-word property is available in both `snake_case` and `camelCase`.
 * Every canonical micronutrient (vitamins, minerals, fiber, sugar, salt, etc.)
 * is available both directly on `food` (e.g. `food.niacin`, `food.vitamin_c` /
 * `food.vitaminC`, `food.saturated_fat` / `food.saturatedFat`) and inside
 * `food.micronutrients`.
 *
 * Strictly zero-fabrication:
 *  - Missing nutrients are `undefined` (never `0` and never `"N/A"`).
 *  - Explicit API `0` values remain `0`.
 */
export interface FoodTemplateContext {
  /** Exact food title from the source API (or manual entry). */
  title: string;
  /** Source description string (e.g. "Per 100g - Calories: 64.7kcal | ..."). */
  description: string;
  /** Source identifier: 'usda' | 'openfoodfacts' | 'fatsecret' | 'manual_entry'. */
  source: string;
  /** Concrete URL for this specific food item (both snake_case & camelCase; undefined for manual entry). */
  source_url?: string;
  sourceUrl?: string;

  /** Macronutrients per 100g; undefined when not reported by the source. */
  calories?: number;
  kj?: number;
  protein?: number;
  fat?: number;
  carbs?: number;

  /** Optional custom default serving size chosen when saving (both snake_case & camelCase). */
  default_serving_size?: string;
  defaultServingSize?: string;
  default_serving_size_grams?: number;
  defaultServingSizeGrams?: number;

  /** Canonical micronutrients per 100g in grams (key -> numeric grams). */
  micronutrients: Record<string, number>;

  // Vitamins (top-level convenience aliases; undefined when not reported)
  vitamin_a?: number;
  vitaminA?: number;
  vitamin_c?: number;
  vitaminC?: number;
  vitamin_d?: number;
  vitaminD?: number;
  vitamin_e?: number;
  vitaminE?: number;
  vitamin_k?: number;
  vitaminK?: number;
  thiamin?: number;
  riboflavin?: number;
  niacin?: number;
  vitamin_b6?: number;
  vitaminB6?: number;
  folate?: number;
  vitamin_b12?: number;
  vitaminB12?: number;
  pantothenic_acid?: number;
  pantothenicAcid?: number;
  biotin?: number;
  choline?: number;

  // Minerals (top-level convenience aliases; undefined when not reported)
  calcium?: number;
  iron?: number;
  magnesium?: number;
  phosphorus?: number;
  potassium?: number;
  sodium?: number;
  zinc?: number;
  copper?: number;
  manganese?: number;
  selenium?: number;
  iodine?: number;
  chromium?: number;
  molybdenum?: number;

  // Other tracked nutrients (top-level convenience aliases; undefined when not reported)
  fiber?: number;
  sugar?: number;
  added_sugar?: number;
  addedSugar?: number;
  saturated_fat?: number;
  saturatedFat?: number;
  cholesterol?: number;
  salt?: number;
  water?: number;
  ash?: number;
  alcohol?: number;
  caffeine?: number;

  /** Optional source-specific metadata (both snake_case & camelCase; undefined when absent). */
  brand?: string;
  fdc_id?: string;
  fdcId?: string;
  data_type?: string;
  dataType?: string;
  foundation_food?: boolean;
  foundationFood?: boolean;
  off_code?: string;
  offCode?: string;
  categories?: string;
  ingredients?: string[];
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

export interface FoodTemplateContextInput {
  title: string;
  description: string;
  source: string;
  sourceUrl?: string;
  calories?: number;
  kj?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  defaultServingSizeGrams?: number;
  micronutrients?: Record<string, number>;
  brand?: string;
  fdcId?: string;
  dataType?: string;
  foundationFood?: boolean;
  offCode?: string;
  categories?: string;
  ingredients?: string[];
  nutritionGrade?: string;
  novaGroup?: number;
  ecoscore?: string;
  dataQuality?: string;
  completeness?: number;
  imageUrl?: string;
  created?: string;
  raw?: unknown;
}

function snakeToCamel(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

/**
 * Construct a consistent `FoodTemplateContext` with full `snake_case` + `camelCase`
 * symmetry and top-level vitamin/mineral/nutrient properties alongside `micronutrients`.
 */
export function buildFoodTemplateContext(input: FoodTemplateContextInput): FoodTemplateContext {
  const cleanMicros: Record<string, number> = {};
  if (input.micronutrients) {
    for (const [k, v] of Object.entries(input.micronutrients)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        cleanMicros[k] = v;
      }
    }
  }

  const finiteOrUndef = (v: number | undefined): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined;

  const ctx: FoodTemplateContext = {
    title: input.title,
    description: input.description,
    source: input.source,
    ...(input.sourceUrl ? { source_url: input.sourceUrl, sourceUrl: input.sourceUrl } : {}),
    calories: finiteOrUndef(input.calories),
    kj: finiteOrUndef(input.kj),
    protein: finiteOrUndef(input.protein),
    fat: finiteOrUndef(input.fat),
    carbs: finiteOrUndef(input.carbs),
    micronutrients: cleanMicros,
    created: input.created ?? new Date().toISOString(),
    raw: input.raw,
  };

  if (input.defaultServingSizeGrams != null && Number.isFinite(input.defaultServingSizeGrams)) {
    const defStr = `${input.defaultServingSizeGrams}g`;
    ctx.default_serving_size = defStr;
    ctx.defaultServingSize = defStr;
    ctx.default_serving_size_grams = input.defaultServingSizeGrams;
    ctx.defaultServingSizeGrams = input.defaultServingSizeGrams;
  }

  if (input.brand) {
    ctx.brand = input.brand;
  }
  if (input.fdcId) {
    ctx.fdc_id = input.fdcId;
    ctx.fdcId = input.fdcId;
  }
  if (input.dataType) {
    ctx.data_type = input.dataType;
    ctx.dataType = input.dataType;
  }
  if (input.foundationFood !== undefined) {
    ctx.foundation_food = input.foundationFood;
    ctx.foundationFood = input.foundationFood;
  }
  if (input.offCode) {
    ctx.off_code = input.offCode;
    ctx.offCode = input.offCode;
  }
  if (input.categories) ctx.categories = input.categories;
  if (Array.isArray(input.ingredients) && input.ingredients.length > 0) {
    ctx.ingredients = [...input.ingredients];
  }
  if (input.nutritionGrade) {
    ctx.nutrition_grade = input.nutritionGrade;
    ctx.nutritionGrade = input.nutritionGrade;
  }
  if (input.novaGroup != null && Number.isFinite(input.novaGroup)) {
    ctx.nova_group = input.novaGroup;
    ctx.novaGroup = input.novaGroup;
  }
  if (input.ecoscore) ctx.ecoscore = input.ecoscore;
  if (input.dataQuality) {
    ctx.data_quality = input.dataQuality;
    ctx.dataQuality = input.dataQuality;
  }
  if (input.completeness != null && Number.isFinite(input.completeness)) {
    ctx.completeness = input.completeness;
  }
  if (input.imageUrl) {
    ctx.image_url = input.imageUrl;
    ctx.imageUrl = input.imageUrl;
  }

  // Expose every reported canonical micronutrient directly at top level in both
  // snake_case (e.g. vitamin_c, saturated_fat, niacin) and camelCase (vitaminC, saturatedFat).
  const record = ctx as unknown as Record<string, unknown>;
  for (const key of MICRONUTRIENT_KEYS) {
    const val = cleanMicros[key];
    if (val === undefined) continue;
    record[key] = val;
    const camel = snakeToCamel(key);
    if (camel !== key) {
      record[camel] = val;
    }
  }

  return ctx;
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
 * Safely serialize `foodContext` for embedding inside a `<%* ... %>` Templater block:
 * strips non-serializable values in `raw` and escapes `%>` so template parsing can never
 * break or allow template injection.
 */
function safeSerializeFoodContext(foodContext: FoodTemplateContext): string {
  const ancestors: object[] = [];
  const json = JSON.stringify(foodContext, function (_key, value: unknown) {
    if (typeof value === 'bigint') return Number(value);
    if (value && typeof value === 'object') {
      while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) {
        ancestors.pop();
      }
      if (ancestors.includes(value)) {
        return undefined;
      }
      ancestors.push(value);
    }
    return value;
  });
  return (json || '{}').replace(/%>/g, '%\\u003e').replace(/<%/g, '\\u003c%');
}

/**
 * Convert scientific-notation numeric scalars (e.g. `2.7e-7`, `1e-6`, `1.5e+3`)
 * ONLY on unquoted top-level YAML property lines inside leading frontmatter into plain decimal
 * numbers (`0.00000027`, `0.000001`, `1500`). Never modifies quoted strings, comments, URLs,
 * indented block scalars, or Markdown body text.
 */
export function normalizeScientificNotation(text: string): string {
  const fmMatch = text.match(/^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/);
  if (!fmMatch) {
    return text;
  }
  const [, openDelim, yamlBody, closeDelim] = fmMatch;
  const rest = text.slice(fmMatch[0].length);
  const fixedYaml = yamlBody.replace(
    /^([^\s#:][^:\r\n]*:[ \t]*)(-?\d+(?:\.\d+)?[eE][+-]\d+)([ \t]*\r?)$/gm,
    (match, prefix: string, numStr: string, suffix: string) => {
      const num = Number(numStr);
      return Number.isFinite(num) ? `${prefix}${formatGramAmount(num)}${suffix}` : match;
    }
  );
  return `${openDelim}${fixedYaml}${closeDelim}${rest}`;
}

/**
 * Render a Templater template for `foodContext` without permanently altering
 * `referenceFile`, returning the rendered Markdown (with scientific notation
 * normalized). Used when merging new API/manual food data into an existing note.
 */
export async function renderFoodNoteWithTemplater(
  app: App,
  templatePath: string,
  referenceFile: TFile,
  foodContext: FoodTemplateContext
): Promise<string> {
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

  const beforeOnDisk = await app.vault.read(referenceFile);
  const previousFunctionsObject = templater.current_functions_object;
  templater.start_templater_task?.(referenceFile.path);

  try {
    const runningConfig = templater.create_running_config(templateFile, referenceFile, 0);
    const rawTemplate = (await app.vault.read(templateFile)).replace(/^\uFEFF/, '');

    let rendered: string;
    if (templater.functions_generator?.generate_object && templater.parser?.parse_commands) {
      const functionsObject = await templater.functions_generator.generate_object(runningConfig, 1);
      functionsObject.food = foodContext;
      templater.current_functions_object = functionsObject;
      const wrappedTemplate = `<%* var food = tp.food; %>${rawTemplate}`;
      rendered = await templater.parser.parse_commands(wrappedTemplate, functionsObject);
    } else {
      const serializedFood = safeSerializeFoodContext(foodContext);
      const wrappedTemplate = `<%* var food = ${serializedFood}; if (typeof tp !== "undefined") tp.food = food; %>${rawTemplate}`;
      rendered = await templater.parse_template(runningConfig, wrappedTemplate);
    }

    // If the template mutated `referenceFile` directly via processFrontMatter(),
    // capture the written frontmatter (restoration also runs in `finally`).
    const afterOnDisk = await app.vault.read(referenceFile);
    let finalContent = rendered;
    if (afterOnDisk !== beforeOnDisk) {
      if (afterOnDisk.startsWith('---') && !rendered.trimStart().startsWith('---')) {
        finalContent = afterOnDisk;
      }
    }

    return normalizeScientificNotation(finalContent);
  } finally {
    templater.current_functions_object = previousFunctionsObject;
    try {
      const afterOnDisk = await app.vault.read(referenceFile);
      if (afterOnDisk !== beforeOnDisk) {
        await app.vault.modify(referenceFile, beforeOnDisk);
      }
    } catch {
      // Ignore restore errors
    }
    try {
      await templater.end_templater_task?.(referenceFile.path);
    } catch {
      // Ignore cleanup errors
    }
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
  const previousFunctionsObject = templater.current_functions_object;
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
      const wrappedTemplate = `<%* var food = tp.food; %>${rawTemplate}`;
      rendered = await templater.parser.parse_commands(wrappedTemplate, functionsObject);
    } else {
      // Fallback for Templater builds/mocks that only expose parse_template()
      const serializedFood = safeSerializeFoodContext(foodContext);
      const wrappedTemplate = `<%* var food = ${serializedFood}; if (typeof tp !== "undefined") tp.food = food; %>${rawTemplate}`;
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

    finalContent = normalizeScientificNotation(finalContent);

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
    templater.current_functions_object = previousFunctionsObject;
    try {
      await templater.end_templater_task?.(normalizedTarget);
    } catch {
      // Ensure cleanup errors never mask template results or primary errors
    }
  }
}
