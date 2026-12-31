import { App, TFile } from 'obsidian';
import { parseGrams } from '../parsing';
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
      hasFrontmatterProperty(fm, 'protein', propertyAliases) ||
      hasFrontmatterProperty(fm, 'fat', propertyAliases) ||
      hasFrontmatterProperty(fm, 'carbs', propertyAliases);
    if (!hasFoodKey) return null;
    storedServingGrams = 100;
  } else {
    const isPlainNumber = /^\d+(?:\.\d+)?$/.test(storedServing);
    const isGramString = /\d+(?:\.\d+)?\s*g\b/i.test(storedServing);
    if (!isPlainNumber && !isGramString) return null;
    storedServingGrams = parseGrams(storedServing);
    if (isNaN(storedServingGrams) || storedServingGrams <= 0) return null;
  }

  const quantity =
    specifiedQuantity != null && !isNaN(specifiedQuantity) ? specifiedQuantity : storedServingGrams;
  const scale = quantity / storedServingGrams;

  const calRaw = resolveFrontmatterValue(fm, 'calories', propertyAliases);
  const protRaw = resolveFrontmatterValue(fm, 'protein', propertyAliases);
  const fatRaw = resolveFrontmatterValue(fm, 'fat', propertyAliases);
  const carbsRaw = resolveFrontmatterValue(fm, 'carbs', propertyAliases);

  const cal = parseFloat(calRaw as string) || 0;
  const prot = parseFloat(protRaw as string) || 0;
  const fat = parseFloat(fatRaw as string) || 0;
  const carbs = parseFloat(carbsRaw as string) || 0;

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
 * Merges macro lines into unique entries
 * @param lines Array of macro lines
 * @returns Merged array of lines
 */
export function mergeMacroLines(lines: string[]): string[] {
  const mergedFood: Record<string, { foodName: string; totalServing: number; firstIndex: number }> =
    {};
  const mergedMeals: Record<string, { mealName: string; count: number; firstIndex: number }> = {};

  lines.forEach((line, index) => {
    if (line.toLowerCase().startsWith('meal:')) {
      const fullMealText = line.substring(5).trim();
      let mealName = fullMealText;
      let existingCount = 1;
      const countMatch = fullMealText.match(/^(.*)\s+×\s+(\d+)$/);
      if (countMatch) {
        mealName = countMatch[1];
        existingCount = parseInt(countMatch[2]);
      }
      const key = mealName.toLowerCase();
      if (!mergedMeals[key]) {
        mergedMeals[key] = { mealName, count: existingCount, firstIndex: index };
      } else {
        mergedMeals[key].count += existingCount;
      }
    } else if (!line.toLowerCase().startsWith('-') && line.includes(':')) {
      const match = line.match(/^([^:]+):\s*([\d.]+)g$/i);
      if (match) {
        const foodName = match[1].trim();
        const serving = parseFloat(match[2]);
        const key = foodName.toLowerCase();
        if (isNaN(serving)) return;
        if (!mergedFood[key]) {
          mergedFood[key] = { foodName, totalServing: serving, firstIndex: index };
        } else {
          mergedFood[key].totalServing += serving;
        }
      }
    }
  });

  const output: string[] = [];
  lines.forEach((line, index) => {
    if (line.toLowerCase().startsWith('meal:')) {
      const fullMealText = line.substring(5).trim();
      let mealName = fullMealText;
      const countMatch = fullMealText.match(/^(.*)\s+×\s+(\d+)$/);
      if (countMatch) mealName = countMatch[1];
      const key = mealName.toLowerCase();
      if (mergedMeals[key] && mergedMeals[key].firstIndex === index) {
        output.push(
          mergedMeals[key].count > 1
            ? `meal:${mealName} × ${mergedMeals[key].count}`
            : `meal:${mealName}`
        );
      }
    } else if (!line.toLowerCase().startsWith('-') && line.includes(':')) {
      const match = line.match(/^([^:]+):\s*([\d.]+)g$/i);
      if (match) {
        const key = match[1].trim().toLowerCase();
        if (mergedFood[key] && mergedFood[key].firstIndex === index) {
          output.push(`${mergedFood[key].foodName}:${mergedFood[key].totalServing}g`);
        }
        return;
      }
      output.push(line);
    } else if (!line.toLowerCase().startsWith('-')) {
      output.push(line);
    }
  });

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
