/**
 * Enhanced Unified Food Search System with Open Food Facts
 * ---------------------------------------------------------
 * Extends the existing search system to include Open Food Facts alongside
 * FatSecret and USDA APIs. Maintains the same unified interface while
 * adding support for the new data source.
 */

import { App } from 'obsidian';
import { fetchFatSecretFoodById, fetchFoodData, FoodItem } from './api';
import { getUsdaFoodById, searchFoods, searchFoodsWithFallback, UsdaFoodResult } from './usda';
import { getOffProductDetails, OffFoodResult, searchOpenFoodFacts } from './openFoodFacts';

/**
 * Enhanced unified food result with Open Food Facts support
 */
export interface UnifiedFoodResult {
  id: string; // fdcId, fatsecret id, or OFF code
  name: string; // primary display name
  description: string; // nutrition summary or short description
  gramsServing: number; // representative serving in grams (must exist)
  source: 'fatsecret' | 'usda' | 'openfoodfacts';
  sourceUrl?: string; // concrete URL for this specific food item
  brandName?: string; // brand name if available
  isFoundation?: boolean; // true for USDA foundation foods
  isBranded?: boolean; // true for USDA branded foods
  isSrLegacy?: boolean; // true for USDA SR Legacy foods
  isSurvey?: boolean; // true for USDA Survey (FNDDS) foods
  isExperimental?: boolean; // true for USDA Experimental foods
  dataType?: string; // USDA data type (Foundation, SR Legacy, Survey (FNDDS), Experimental, Branded)
  // Structured per-serving macros; undefined when not reported by the source API
  calories?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  // Open Food Facts specific fields
  nutritionGrade?: string; // A, B, C, D, E
  novaGroup?: number; // 1-4 processing level
  dataQuality?: 'high' | 'medium' | 'low'; // OFF data quality assessment
  completeness?: number; // OFF completeness score
  ecoscore?: string; // OFF environmental score
  imageUrl?: string; // product image URL
  categories?: string; // food categories
  ingredients?: string; // ingredients list
  micronutrients?: Record<string, number>; // canonical micronutrient amounts per 100g
  raw?: unknown; // optional raw payload for future drilldowns
}

/**
 * Shared converter from `UsdaFoodResult` to `UnifiedFoodResult` so every USDA
 * search/tab/barcode/ID lookup preserves `ingredients`, `categories`, `sourceUrl`, etc.
 */
export function usdaResultToUnified(item: UsdaFoodResult): UnifiedFoodResult {
  return {
    id: `usda_${item.fdcId}`,
    name: item.description,
    description: item.displayDescription,
    gramsServing: item.gramsServing,
    source: 'usda' as const,
    sourceUrl: item.sourceUrl,
    brandName: item.brandName,
    categories: item.foodCategory,
    ingredients: item.ingredients,
    isFoundation: item.isFoundation,
    isBranded: item.isBranded,
    isSrLegacy: item.isSrLegacy,
    isSurvey: item.isSurvey,
    isExperimental: item.isExperimental,
    dataType: item.dataType,
    calories: item.calories,
    protein: item.protein,
    fat: item.fat,
    carbs: item.carbs,
    micronutrients: item.micronutrients,
    raw: item,
  };
}

/**
 * Shared converter from `OffFoodResult` to `UnifiedFoodResult`.
 */
export function offResultToUnified(item: OffFoodResult): UnifiedFoodResult {
  return {
    id: `off_${item.code}`,
    name: item.productName,
    description: item.displayDescription,
    gramsServing: item.gramsServing,
    source: 'openfoodfacts' as const,
    sourceUrl: item.sourceUrl,
    brandName: item.brands,
    calories: item.calories,
    protein: item.protein,
    fat: item.fat,
    carbs: item.carbs,
    nutritionGrade: item.nutritionGrade,
    novaGroup: item.novaGroup,
    dataQuality: item.dataQuality,
    completeness: item.completeness,
    ecoscore: item.ecoscore,
    imageUrl: item.imageUrl,
    categories: item.categories,
    ingredients: item.ingredientsText,
    micronutrients: item.micronutrients,
    raw: item,
  };
}

export interface ParsedFoodIdQuery {
  kind: 'explicit' | 'numeric';
  source?: 'usda' | 'fatsecret' | 'openfoodfacts';
  id: string;
}

/**
 * Parse a user search query to detect whether it is a food ID lookup for any
 * supported source:
 * - Direct URLs:
 *     `https://fdc.nal.usda.gov/food-details/1750340/nutrients` -> USDA `1750340`
 *     `https://world.openfoodfacts.org/product/3017620422003/...` -> OFF `3017620422003`
 * - Prefixed IDs:
 *     `usda:1750340`, `usda_1750340`, `fdc:1750340`, `fdc_1750340`, `fdcid:1750340`
 *     `fs:4346687`, `fs_4346687`, `fatsecret:4346687`, `fatsecret_4346687`
 *     `off:3017620422003`, `off_3017620422003`, `barcode:3017620422003`
 * - Plain numeric IDs (1–18 digits, optionally separated by spaces/hyphens):
 *     `1750340`, `4346687`, `3017620422003`
 */
export function parseFoodIdQuery(rawQuery: string): ParsedFoodIdQuery | null {
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  // 1. USDA FoodData Central URL
  const usdaUrlMatch = trimmed.match(
    /^https?:\/\/(?:www\.)?fdc\.nal\.usda\.gov\/food-details\/(\d+)(?:\/.*|\?.*)?$/i
  );
  if (usdaUrlMatch) {
    return { kind: 'explicit', source: 'usda', id: usdaUrlMatch[1] };
  }

  // 2. Open Food Facts URL (world or regional subdomain)
  const offUrlMatch = trimmed.match(
    /^https?:\/\/[a-z0-9-]+\.openfoodfacts\.org\/product\/(\d+)(?:\/.*|\?.*)?$/i
  );
  if (offUrlMatch) {
    return { kind: 'explicit', source: 'openfoodfacts', id: offUrlMatch[1] };
  }

  // 3. Explicit prefix (e.g. usda:1750340, fdc_1750340, fs:4346687, off_3017620422003)
  const prefixMatch = trimmed.match(
    /^(usda|fdc|fdcid|fs|fatsecret|off|barcode)[:_\s-]+(\d[\d\s-]{0,22})$/i
  );
  if (prefixMatch) {
    const prefix = prefixMatch[1].toLowerCase();
    const digits = prefixMatch[2].replace(/[\s-]/g, '');
    if (/^\d{1,18}$/.test(digits)) {
      if (prefix === 'usda' || prefix === 'fdc' || prefix === 'fdcid') {
        return { kind: 'explicit', source: 'usda', id: digits };
      }
      if (prefix === 'fs' || prefix === 'fatsecret') {
        return { kind: 'explicit', source: 'fatsecret', id: digits };
      }
      return { kind: 'explicit', source: 'openfoodfacts', id: digits };
    }
  }

  // 4. Plain numeric ID (digits only, or digits with spaces/hyphens such as barcodes)
  if (/^\d[\d\s-]*$/.test(trimmed)) {
    const digits = trimmed.replace(/[\s-]/g, '');
    if (/^\d{1,18}$/.test(digits)) {
      return { kind: 'numeric', id: digits };
    }
  }

  return null;
}

/**
 * Search Open Food Facts and convert to unified format
 * @param app Obsidian App instance
 * @param query Search query
 * @param page Page number
 * @param pageSize Results per page
 * @param userLocale User's locale for localization
 * @returns Promise<UnifiedFoodResult[]>
 */
export async function searchOpenFoodFactsUnified(
  app: App,
  query: string,
  page: number,
  pageSize: number,
  userLocale = 'en'
): Promise<UnifiedFoodResult[]> {
  try {
    const results = await searchOpenFoodFacts(app, query, page, pageSize, userLocale);
    return results.map(offResultToUnified);
  } catch {
    return [];
  }
}

/**
 * Search FatSecret database and convert to unified format
 * @param app Obsidian App instance
 * @param query Search query
 * @param page Page number
 * @param pageSize Results per page
 * @param apiKey FatSecret API key
 * @param apiSecret FatSecret API secret
 * @returns Promise<UnifiedFoodResult[]>
 */
export async function searchFatSecret(
  app: App,
  query: string,
  page: number,
  pageSize: number,
  apiKey: string,
  apiSecret: string
): Promise<UnifiedFoodResult[]> {
  try {
    const results = await fetchFoodData(app, query, page, pageSize, apiKey, apiSecret);

    return results.map((item: FoodItem) => {
      // Extract original serving size in grams and normalize all nutrients to per 100g
      const servingMatch = item.food_description.match(/Per\s*(\d+(?:\.\d+)?)\s*g\b/i);
      const originalGrams = servingMatch ? parseFloat(servingMatch[1]) : 100;
      const scaleTo100g = originalGrams > 0 && originalGrams !== 100 ? 100 / originalGrams : 1;

      // Generate a consistent unique ID for FatSecret items using food_id when available
      const id = item.food_id
        ? `fs_${item.food_id}`
        : `fs_${item.food_name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '_')}`;

      const parseMacroMatch = (pattern: RegExp, decimals: number): number | undefined => {
        const match = item.food_description.match(pattern);
        if (!match) return undefined;
        const parsed = parseFloat(match[1]);
        if (!Number.isFinite(parsed)) return undefined;
        if (scaleTo100g === 1) return parsed;
        const factor = Math.pow(10, decimals);
        return Math.round(parsed * scaleTo100g * factor) / factor;
      };

      const calories = parseMacroMatch(/Calories:\s*(\d+(?:\.\d+)?)kcal/i, 1);
      const fat = parseMacroMatch(/Fat:\s*(\d+(?:\.\d+)?)g/i, 2);
      const carbs = parseMacroMatch(/Carbs:\s*(\d+(?:\.\d+)?)g/i, 2);
      const protein = parseMacroMatch(/Protein:\s*(\d+(?:\.\d+)?)g/i, 2);

      const descParts: string[] = [];
      if (calories !== undefined) descParts.push(`Calories: ${calories}kcal`);
      if (fat !== undefined) descParts.push(`Fat: ${fat}g`);
      if (carbs !== undefined) descParts.push(`Carbs: ${carbs}g`);
      if (protein !== undefined) descParts.push(`Protein: ${protein}g`);
      const normalizedDescription =
        descParts.length > 0 ? `Per 100g - ${descParts.join(' | ')}` : 'Per 100g';

      return {
        id,
        name: item.food_name,
        brandName: item.brand_name?.trim() || undefined,
        description: normalizedDescription,
        gramsServing: 100,
        source: 'fatsecret' as const,
        sourceUrl: item.food_url,
        calories,
        fat,
        carbs,
        protein,
        raw: item,
      };
    });
  } catch {
    return [];
  }
}

/**
 * Enhanced USDA search with better Foundation Food support
 * @param app Obsidian App instance
 * @param query Search query
 * @param page Page number
 * @param pageSize Results per page
 * @param apiKey USDA API key
 * @returns Promise<UnifiedFoodResult[]>
 */
export async function searchUsda(
  app: App,
  query: string,
  page: number,
  pageSize: number,
  apiKey: string,
  dataTypes?: string[]
): Promise<UnifiedFoodResult[]> {
  try {
    // Use the enhanced search function with fallback
    const results = await searchFoodsWithFallback(app, query, page, pageSize, apiKey, dataTypes);
    return results.map(usdaResultToUnified);
  } catch {
    return [];
  }
}

/**
 * Direct USDA lookup by FDC ID (with GTIN/UPC barcode fallback for 8–14 digit codes).
 */
export async function searchUsdaById(
  app: App,
  id: string,
  apiKey: string
): Promise<UnifiedFoodResult[]> {
  try {
    const direct = await getUsdaFoodById(app, id, apiKey);
    if (direct) {
      return [usdaResultToUnified(direct)];
    }

    // If not an FDC ID and looks like a barcode, try USDA Branded GTIN/UPC match
    if (/^\d{8,14}$/.test(id)) {
      const { searchByBarcode } = await import('./barcodeSearch');
      return await searchByBarcode(app, id, {
        openFoodFacts: { enabled: false },
        usda: { enabled: true, apiKey },
      });
    }

    return [];
  } catch {
    return [];
  }
}

/**
 * Direct FatSecret lookup by numeric `food_id` via `food.get.v4`.
 */
export async function searchFatSecretById(
  app: App,
  id: string,
  apiKey: string,
  apiSecret: string
): Promise<UnifiedFoodResult[]> {
  try {
    const detail = await fetchFatSecretFoodById(app, id, apiKey, apiSecret);
    if (!detail) return [];

    return [
      {
        id: `fs_${detail.foodId}`,
        name: detail.name,
        description: detail.description,
        gramsServing: detail.gramsServing,
        source: 'fatsecret' as const,
        sourceUrl: detail.foodUrl,
        brandName: detail.brandName,
        calories: detail.calories,
        protein: detail.protein,
        fat: detail.fat,
        carbs: detail.carbs,
        micronutrients: detail.micronutrients,
        raw: detail.raw,
      },
    ];
  } catch {
    return [];
  }
}

/**
 * Direct Open Food Facts lookup by product code / barcode (supports any digit length).
 */
export async function searchOpenFoodFactsById(
  app: App,
  id: string,
  userLocale = 'en'
): Promise<UnifiedFoodResult[]> {
  try {
    const direct = await getOffProductDetails(app, id, userLocale);
    if (direct) {
      return [offResultToUnified(direct)];
    }

    // Try UPC-A / EAN-13 leading-zero variants when 12–13 digits
    const variants: string[] = [];
    if (id.length === 12 && !id.startsWith('0')) variants.push(`0${id}`);
    if (id.length === 13 && id.startsWith('0')) variants.push(id.slice(1));
    for (const variant of variants) {
      const alt = await getOffProductDetails(app, variant, userLocale);
      if (alt) {
        return [offResultToUnified(alt)];
      }
    }

    return [];
  } catch {
    return [];
  }
}

/**
 * Look up a food by ID across one explicit source (e.g. `usda:1750340`, `fs:4346687`,
 * `off:3017620422003`, or a USDA/OFF URL) or across all enabled sources in parallel
 * when given a plain numeric ID.
 */
export async function searchById(
  app: App,
  parsed: ParsedFoodIdQuery,
  sources: {
    fatSecret?: { enabled: boolean; apiKey: string; apiSecret: string };
    usda?: { enabled: boolean; apiKey: string };
    openFoodFacts?: { enabled: boolean };
  },
  userLocale = 'en'
): Promise<UnifiedFoodResult[]> {
  const wantUsda =
    (!parsed.source || parsed.source === 'usda') &&
    Boolean(sources.usda?.enabled && sources.usda.apiKey);
  const wantFatSecret =
    (!parsed.source || parsed.source === 'fatsecret') &&
    Boolean(sources.fatSecret?.enabled && sources.fatSecret.apiKey && sources.fatSecret.apiSecret);
  const wantOff =
    (!parsed.source || parsed.source === 'openfoodfacts') &&
    sources.openFoodFacts?.enabled !== false;

  const tasks: Promise<UnifiedFoodResult[]>[] = [];
  if (wantUsda && sources.usda) {
    tasks.push(searchUsdaById(app, parsed.id, sources.usda.apiKey));
  }
  if (wantOff) {
    tasks.push(searchOpenFoodFactsById(app, parsed.id, userLocale));
  }
  if (wantFatSecret && sources.fatSecret) {
    tasks.push(
      searchFatSecretById(app, parsed.id, sources.fatSecret.apiKey, sources.fatSecret.apiSecret)
    );
  }

  if (tasks.length === 0) return [];

  const ID_TIMEOUT_MS = 8000;
  const withTimeout = (p: Promise<UnifiedFoodResult[]>): Promise<UnifiedFoodResult[]> => {
    let timerId: number | undefined;
    const timeoutPromise = new Promise<UnifiedFoodResult[]>((resolve) => {
      timerId = window.setTimeout(() => resolve([]), ID_TIMEOUT_MS);
    });
    return Promise.race([
      p.finally(() => {
        if (timerId !== undefined) window.clearTimeout(timerId);
      }),
      timeoutPromise,
    ]);
  };

  const settled = await Promise.allSettled(tasks.map(withTimeout));
  const out: UnifiedFoodResult[] = [];
  const seenIds = new Set<string>();
  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const item of res.value) {
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      out.push(item);
    }
  }
  return out;
}

/**
 * Enhanced merge and deduplication with Open Food Facts prioritization
 * Priority order: USDA Foundation > USDA SR Legacy > Open Food Facts (high quality) > FatSecret > Open Food Facts (medium/low quality) > USDA Branded
 * @param results Array of result arrays to merge
 * @returns UnifiedFoodResult[] Merged and deduplicated results
 */
export function mergeAndDedupeResults(...results: UnifiedFoodResult[][]): UnifiedFoodResult[] {
  // Flatten all results
  const allResults = results.flat();

  if (allResults.length === 0) {
    return [];
  }

  // Group by normalized name for deduplication
  const resultMap = new Map<string, UnifiedFoodResult>();

  for (const result of allResults) {
    const normalizedKey = normalizeNameForDedupe(result.name, result.brandName);

    // If we already have a result with this normalized name, prefer based on enhanced priority
    if (resultMap.has(normalizedKey)) {
      const existing = resultMap.get(normalizedKey);

      // Enhanced priority order including Open Food Facts
      const getResultPriority = (r: UnifiedFoodResult): number => {
        if (r.source === 'usda' && r.isFoundation) return 7; // Highest priority
        if (r.source === 'usda' && r.isSrLegacy) return 6;
        if (r.source === 'usda' && r.isSurvey) return 5;
        if (r.source === 'openfoodfacts' && r.dataQuality === 'high') return 4;
        if (r.source === 'fatsecret') return 3;
        if (r.source === 'openfoodfacts' && r.dataQuality === 'medium') return 2;
        if (r.source === 'usda' && r.isBranded) return 1;
        if (r.source === 'openfoodfacts' && r.dataQuality === 'low') return 0;
        return 0;
      };

      if (getResultPriority(result) > getResultPriority(existing)) {
        resultMap.set(normalizedKey, result);
      }
    } else {
      resultMap.set(normalizedKey, result);
    }
  }

  // Convert back to array and sort by enhanced priority
  const deduped = Array.from(resultMap.values());

  // Enhanced sorting with Open Food Facts considerations
  return deduped.sort((a, b) => {
    // Primary sort: Enhanced source and type priority
    const getPriority = (r: UnifiedFoodResult): number => {
      if (r.source === 'usda' && r.isFoundation) return 7;
      if (r.source === 'usda' && r.isSrLegacy) return 6;
      if (r.source === 'usda' && r.isSurvey) return 5;
      if (r.source === 'openfoodfacts' && r.dataQuality === 'high') return 4;
      if (r.source === 'fatsecret') return 3;
      if (r.source === 'openfoodfacts' && r.dataQuality === 'medium') return 2;
      if (r.source === 'usda' && r.isBranded) return 1;
      return 0;
    };

    const priorityDiff = getPriority(b) - getPriority(a);
    if (priorityDiff !== 0) return priorityDiff;

    // Secondary sort for Open Food Facts: nutrition grade and completeness
    if (a.source === 'openfoodfacts' && b.source === 'openfoodfacts') {
      // Prefer better nutrition grades (A > B > C > D > E)
      if (a.nutritionGrade && b.nutritionGrade) {
        const gradeDiff = a.nutritionGrade.localeCompare(b.nutritionGrade);
        if (gradeDiff !== 0) return gradeDiff;
      }

      // Then by completeness
      const aCompleteness = a.completeness || 0;
      const bCompleteness = b.completeness || 0;
      if (bCompleteness !== aCompleteness) return bCompleteness - aCompleteness;
    }

    // Final sort: alphabetical by name
    return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  });
}

/**
 * Enhanced name normalization for better deduplication
 * @param name Food name
 * @param brand Optional brand name
 * @returns string Normalized key for deduplication
 */
function normalizeNameForDedupe(name: string, brand?: string): string {
  // Convert to lowercase and remove punctuation while preserving Unicode letters/numbers
  let normalized = name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove common prefixes/suffixes that might cause duplicates
  normalized = normalized
    .replace(/^(organic|natural|fresh|raw|cooked|baked|fried|grilled|dried|frozen)\s+/i, '')
    .replace(/\s+(organic|natural|fresh|raw|cooked|baked|fried|grilled|dried|frozen)$/i, '')
    .replace(/\s+(brand|foods?|products?|company|inc|llc|corp)$/i, '');

  // Remove source-specific descriptors that might cause over-deduplication
  normalized = normalized
    .replace(/\s+(foundation|branded|sr\s*legacy|usda|fdc|open\s*food\s*facts|off)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // If we have a brand, include it in the key to avoid over-deduplication
  if (brand) {
    const normalizedBrand = brand.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    normalized = `${normalizedBrand}_${normalized}`;
  }

  return normalized;
}

/**
 * Enhanced search across all sources with Open Food Facts integration
 * @param app Obsidian App instance
 * @param query Search query
 * @param page Page number
 * @param pageSize Results per page
 * @param sources Configuration for enabled sources
 * @param userLocale User's locale for Open Food Facts localization
 * @returns Promise<UnifiedFoodResult[]>
 */
export async function searchAllSources(
  app: App,
  query: string,
  page: number,
  pageSize: number,
  sources: {
    fatSecret?: { enabled: boolean; apiKey: string; apiSecret: string };
    usda?: { enabled: boolean; apiKey: string };
    openFoodFacts?: { enabled: boolean };
  },
  userLocale = 'en'
): Promise<UnifiedFoodResult[]> {
  const searchPromises: Promise<UnifiedFoodResult[]>[] = [];

  // Prioritize USDA search for better Foundation Food discovery
  if (sources.usda?.enabled && sources.usda.apiKey) {
    searchPromises.push(
      searchUsda(app, query, page, pageSize, sources.usda.apiKey) // full page; merged+deduped below
    );
  }

  // Add Open Food Facts search if enabled
  if (sources.openFoodFacts?.enabled !== false) {
    // Default to enabled
    searchPromises.push(
      searchOpenFoodFactsUnified(app, query, page, pageSize, userLocale) // full page; merged+deduped below
    );
  }

  // Add FatSecret search if enabled
  if (sources.fatSecret?.enabled && sources.fatSecret.apiKey && sources.fatSecret.apiSecret) {
    searchPromises.push(
      searchFatSecret(
        app,
        query,
        page,
        Math.ceil(pageSize * 0.5), // half page; merged+deduped below
        sources.fatSecret.apiKey,
        sources.fatSecret.apiSecret
      )
    );
  }

  // Give each source a time budget so a slow or unresponsive API (e.g. an
  // Open Food Facts outage) can't hold up the results from the faster sources.
  // Use allSettled so one failing source doesn't wipe out the others.
  const SOURCE_TIMEOUT_MS = 8000;
  const withTimeout = (p: Promise<UnifiedFoodResult[]>): Promise<UnifiedFoodResult[]> => {
    let timerId: number | undefined;
    const timeoutPromise = new Promise<UnifiedFoodResult[]>((resolve) => {
      timerId = window.setTimeout(() => resolve([]), SOURCE_TIMEOUT_MS);
    });
    return Promise.race([
      p.finally(() => {
        if (timerId !== undefined) window.clearTimeout(timerId);
      }),
      timeoutPromise,
    ]);
  };

  const settled = await Promise.allSettled(searchPromises.map(withTimeout));
  const results = settled
    .filter((r): r is PromiseFulfilledResult<UnifiedFoodResult[]> => r.status === 'fulfilled')
    .map((r) => r.value);

  // Merge and deduplicate with enhanced prioritization
  const merged = mergeAndDedupeResults(...results);

  // Limit to requested page size but ensure we get good variety
  return merged.slice(0, pageSize);
}

/**
 * Specialized search for Foundation Foods only (unchanged)
 * @param app Obsidian App instance
 * @param query Search query
 * @param pageSize Results per page
 * @param apiKey USDA API key
 * @returns Promise<UnifiedFoodResult[]>
 */
export async function searchFoundationFoodsOnly(
  app: App,
  query: string,
  pageSize: number,
  apiKey: string
): Promise<UnifiedFoodResult[]> {
  try {
    const results = await searchFoods(app, query, 0, pageSize, apiKey, ['Foundation']);

    // Filter to only Foundation Foods
    const foundationResults = results.filter((item) => item.isFoundation).map(usdaResultToUnified);

    return foundationResults;
  } catch {
    return [];
  }
}

/**
 * Search Open Food Facts by specific categories
 * @param app Obsidian App instance
 * @param category Category to search (e.g., "beverages", "dairy")
 * @param page Page number
 * @param pageSize Results per page
 * @param userLocale User's locale for localization
 * @returns Promise<UnifiedFoodResult[]>
 */
export async function searchOpenFoodFactsByCategory(
  app: App,
  category: string,
  page: number,
  pageSize: number,
  userLocale = 'en'
): Promise<UnifiedFoodResult[]> {
  try {
    const { searchOffByCategory } = await import('./openFoodFacts');
    const results = await searchOffByCategory(app, category, page, pageSize, userLocale);
    return results.map(offResultToUnified);
  } catch {
    return [];
  }
}
