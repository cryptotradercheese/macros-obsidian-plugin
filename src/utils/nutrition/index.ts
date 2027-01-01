import { App, TFile } from 'obsidian';
import { parseMacroFoodLine, parseStrictServingGrams } from '../parsing';
import { kjToKcal } from '../energyUtils';
import { MICRONUTRIENTS } from './micronutrients';
import {
  PropertyAliasDef,
  PropertyAliasesMap,
  buildReadablePropertyDefs,
  hasFrontmatterProperty,
  resolveFrontmatterValue,
} from './propertyAliases';

export const READABLE_PROPERTY_DEFS: PropertyAliasDef[] = buildReadablePropertyDefs(MICRONUTRIENTS);
export const READABLE_PROPERTY_KEYS: Set<string> = new Set(
  READABLE_PROPERTY_DEFS.map((d) => d.key)
);

/**
 * Interface for nutrition data
 */
export interface NutritionData {
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  name?: string;
  serving?: string;
  macroLine?: string;
}

/**
 * Interface for macro row data
 */
export interface MacroRow {
  name: string;
  serving: string;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  macroLine: string;
}

function parseNonNegativeMacro(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const match = trimmed.match(/^(\d+(?:\.\d+)?|\.\d+)/);
    if (!match) return 0;
    const n = parseFloat(match[1]);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }
  return 0;
}

function parseCaloriesInKcal(calRaw: unknown, kjRaw: unknown): number {
  if (typeof calRaw === 'number') {
    if (Number.isFinite(calRaw) && calRaw >= 0) return calRaw;
  } else if (typeof calRaw === 'string') {
    const trimmed = calRaw.trim();
    const match = trimmed.match(/^(\d+(?:\.\d+)?|\.\d+)\s*(kj|kcal|cal)?$/i);
    if (match) {
      const n = parseFloat(match[1]);
      if (Number.isFinite(n) && n >= 0) {
        return match[2]?.toLowerCase() === 'kj' ? kjToKcal(n) : n;
      }
    }
  }
  // Fall back to `kj` frontmatter property if `calories` is absent
  if (kjRaw !== undefined && kjRaw !== null) {
    const kjVal = parseNonNegativeMacro(kjRaw);
    if (kjVal > 0) return kjToKcal(kjVal);
  }
  return 0;
}

/**
 * Process nutritional data from a food file
 * @param app Obsidian app instance
 * @param foodFile The food file to process
 * @param specifiedQuantity Optional quantity override
 * @returns Processed nutrition data or null if processing fails
 */
export function processNutritionalData(
  app: App,
  foodFile: TFile,
  specifiedQuantity: number | null = null,
  propertyAliases?: PropertyAliasesMap
): NutritionData | null {
  const metadataCache = app.metadataCache;
  if (!metadataCache) return null;

  const cache = metadataCache.getFileCache(foodFile);
  if (!cache || !cache.frontmatter) return null;

  const fm = cache.frontmatter as Record<string, unknown>;
  // All nutrients are standardized per 100g, so `serving_size` is optional.
  // When absent, require at least one macro property to confirm this is a food note
  // and default to 100g. When explicitly present (legacy notes), validate grams > 0.
  const sv = resolveFrontmatterValue(fm, 'serving_size', propertyAliases);
  const storedServing = typeof sv === 'string' || typeof sv === 'number' ? String(sv).trim() : '';
  let storedServingGrams: number;
  if (!storedServing) {
    const hasFoodKey =
      hasFrontmatterProperty(fm, 'calories', propertyAliases) ||
      hasFrontmatterProperty(fm, 'kj', propertyAliases) ||
      hasFrontmatterProperty(fm, 'protein', propertyAliases) ||
      hasFrontmatterProperty(fm, 'fat', propertyAliases) ||
      hasFrontmatterProperty(fm, 'carbs', propertyAliases);
    if (!hasFoodKey) return null;
    storedServingGrams = 100;
  } else {
    const parsedServing = parseStrictServingGrams(storedServing);
    if (parsedServing === null) return null;
    storedServingGrams = parsedServing;
  }

  if (specifiedQuantity != null && (!Number.isFinite(specifiedQuantity) || specifiedQuantity < 0)) {
    return null;
  }

  let defaultQuantity = storedServingGrams;
  if (specifiedQuantity == null) {
    const defSv = resolveFrontmatterValue(fm, 'default_serving_size', propertyAliases);
    const parsedDef = parseStrictServingGrams(defSv);
    if (parsedDef !== null) {
      defaultQuantity = parsedDef;
    }
  }

  const quantity = specifiedQuantity != null ? specifiedQuantity : defaultQuantity;
  const scale = quantity / storedServingGrams;

  const calRaw = resolveFrontmatterValue(fm, 'calories', propertyAliases);
  const kjRaw = resolveFrontmatterValue(fm, 'kj', propertyAliases);
  const protRaw = resolveFrontmatterValue(fm, 'protein', propertyAliases);
  const fatRaw = resolveFrontmatterValue(fm, 'fat', propertyAliases);
  const carbsRaw = resolveFrontmatterValue(fm, 'carbs', propertyAliases);

  const cal = parseCaloriesInKcal(calRaw, kjRaw);
  const prot = parseNonNegativeMacro(protRaw);
  const fat = parseNonNegativeMacro(fatRaw);
  const carbs = parseNonNegativeMacro(carbsRaw);

  return {
    name: foodFile.name.replace(/\.md$/, ''),
    serving: `${quantity}g`,
    calories: cal * scale,
    protein: parseFloat((prot * scale).toFixed(1)),
    fat: parseFloat((fat * scale).toFixed(1)),
    carbs: parseFloat((carbs * scale).toFixed(1)),
  };
}

/**
 * Merges duplicate standalone macro lines while preserving `meal:` / `group:` sections,
 * bullet items (`- `), timestamps (`@HH:MM`), and comments (`// ...`).
 */
export function mergeMacroLines(lines: string[]): string[] {
  const output: string[] = [];
  const standaloneMap = new Map<
    string,
    {
      index: number;
      foodName: string;
      totalServing: number;
      timestamp: string | null;
      comment: string | null;
    }
  >();
  let inSection = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const lower = trimmed.toLowerCase();

    if (lower.startsWith('id:') || lower.startsWith('meal:') || lower.startsWith('group:')) {
      inSection = lower.startsWith('meal:') || lower.startsWith('group:');
      output.push(rawLine);
      continue;
    }

    if (trimmed.startsWith('-') || trimmed.startsWith('*')) {
      // Preserve bullet items inside meals/groups verbatim
      output.push(rawLine);
      continue;
    }

    inSection = false;
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) {
      output.push(rawLine);
      continue;
    }

    const parsed = parseMacroFoodLine(trimmed);
    if (parsed.foodQuery && parsed.specifiedQuantity !== null) {
      const mergeKey = `${parsed.foodQuery.toLowerCase()}|${parsed.timestamp ?? ''}|${parsed.comment ?? ''}`;
      const existing = standaloneMap.get(mergeKey);
      if (existing) {
        existing.totalServing =
          Math.round((existing.totalServing + parsed.specifiedQuantity) * 100) / 100;
        let rebuilt = `${existing.foodName}:${existing.totalServing}g`;
        if (existing.timestamp) rebuilt += ` @${existing.timestamp}`;
        if (existing.comment) rebuilt += ` // ${existing.comment}`;
        output[existing.index] = rebuilt;
        continue;
      }
      const idx = output.length;
      standaloneMap.set(mergeKey, {
        index: idx,
        foodName: parsed.foodQuery,
        totalServing: parsed.specifiedQuantity,
        timestamp: parsed.timestamp,
        comment: parsed.comment,
      });
      output.push(rawLine);
      continue;
    }

    void inSection;
    output.push(rawLine);
  }

  return output;
}

/**
 * Calculates consistent calorie values for nutrition data
 * @param data The nutrition data to calculate calories for
 * @returns Calories value with consistent rounding
 */
export function calculateConsistentCalories(data: NutritionData): number {
  return parseFloat(data.calories.toFixed(1));
}

// Re-export micronutrient definitions and helpers
export * from './micronutrients';
export * from './propertyAliases';
export * from './foodNoteMerge';
