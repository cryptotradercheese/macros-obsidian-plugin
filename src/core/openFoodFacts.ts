/**
 * Open Food Facts API Integration
 * --------------------------------
 * Handles API calls to the Open Food Facts database with correct endpoints
 * and multi-instance support for comprehensive product coverage.
 */

import { App, requestUrl } from 'obsidian';
import { toGramsMicronutrient } from '../utils/nutrition/micronutrients';

/**
 * Mapping of Open Food Facts nutriment base names to the plugin's canonical
 * micronutrient keys. OFF reports every `_100g` value in grams (the SI base
 * unit), so each value is converted from grams into the nutrient's canonical
 * unit. Niacin uses OFF's `vitamin-pp` key; folate maps from both `vitamin-b9`
 * and `folates`.
 */
const OFF_NUTRIMENT_TO_KEY: Record<string, string> = {
  // Vitamins
  'vitamin-a': 'vitamin_a',
  'vitamin-c': 'vitamin_c',
  'vitamin-d': 'vitamin_d',
  'vitamin-e': 'vitamin_e',
  'vitamin-k': 'vitamin_k',
  'vitamin-b1': 'thiamin',
  'vitamin-b2': 'riboflavin',
  'vitamin-pp': 'niacin',
  'vitamin-b6': 'vitamin_b6',
  'vitamin-b9': 'folate',
  folates: 'folate',
  'vitamin-b12': 'vitamin_b12',
  'pantothenic-acid': 'pantothenic_acid',
  biotin: 'biotin',
  choline: 'choline',
  // Minerals
  calcium: 'calcium',
  iron: 'iron',
  magnesium: 'magnesium',
  phosphorus: 'phosphorus',
  potassium: 'potassium',
  sodium: 'sodium',
  zinc: 'zinc',
  copper: 'copper',
  manganese: 'manganese',
  selenium: 'selenium',
  iodine: 'iodine',
  chromium: 'chromium',
  molybdenum: 'molybdenum',
  // Other tracked nutrients
  fiber: 'fiber',
  sugars: 'sugar',
  'added-sugars': 'added_sugar',
  'saturated-fat': 'saturated_fat',
  cholesterol: 'cholesterol',
  salt: 'salt',
  water: 'water',
  ash: 'ash',
  alcohol: 'alcohol',
  caffeine: 'caffeine',
  'vitamin-b5': 'pantothenic_acid',
  'vitamin-b7': 'biotin',
  'vitamin-h': 'biotin',
};

/**
 * Parse a numeric value from Open Food Facts JSON.
 * OFF frequently serializes numeric nutriments as strings (e.g. `"250"`).
 * Rejects non-finite and negative values.
 */
function parseOffNumber(raw: unknown): number | undefined {
  if (raw == null || raw === '') return undefined;
  let num: number;
  if (typeof raw === 'number') {
    num = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    num = Number(trimmed);
  } else {
    return undefined;
  }
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

const VALID_OFF_GRADES = new Set(['a', 'b', 'c', 'd', 'e']);

function normalizeOffGrade(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const lower = raw.trim().toLowerCase();
  return VALID_OFF_GRADES.has(lower) ? lower : undefined;
}

function parseOffNovaGroup(rawGroup: unknown, rawGroups: unknown): number | undefined {
  for (const candidate of [rawGroup, rawGroups]) {
    if (candidate == null || candidate === '') continue;
    const parsed =
      typeof candidate === 'number'
        ? candidate
        : typeof candidate === 'string'
          ? parseInt(candidate.trim(), 10)
          : NaN;
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 4) {
      return parsed;
    }
  }
  return undefined;
}

export interface OffIngredientEntry {
  text?: string;
  id?: string;
}

export interface OffProduct {
  code: string; // barcode/product ID
  product_name: string;
  generic_name?: string;
  brands?: string;
  categories?: string;
  ingredients?: OffIngredientEntry[];
  ingredients_text?: string;
  nutriments: {
    'energy-kcal_100g'?: number;
    'energy-kj_100g'?: number;
    proteins_100g?: number;
    fat_100g?: number;
    carbohydrates_100g?: number;
    sugars_100g?: number;
    fiber_100g?: number;
    salt_100g?: number;
    sodium_100g?: number;
    // Vitamin / mineral fields (per 100g, reported in grams by OFF; may arrive as string or number).
    [key: string]: number | string | undefined;
  };
  // Multi-language fields
  product_name_en?: string;
  product_name_fr?: string;
  product_name_de?: string;
  product_name_es?: string;
  product_name_it?: string;
  product_name_pt?: string;
  product_name_zh?: string;
  product_name_ja?: string;
  product_name_ko?: string;
  product_name_ru?: string;
  product_name_ar?: string;
  // Generic names in multiple languages
  generic_name_en?: string;
  generic_name_fr?: string;
  generic_name_de?: string;
  generic_name_es?: string;
  generic_name_it?: string;
  generic_name_pt?: string;
  generic_name_zh?: string;
  generic_name_ja?: string;
  generic_name_ko?: string;
  generic_name_ru?: string;
  generic_name_ar?: string;
  // Ingredients in multiple languages
  ingredients_text_en?: string;
  ingredients_text_fr?: string;
  ingredients_text_de?: string;
  ingredients_text_es?: string;
  ingredients_text_it?: string;
  ingredients_text_pt?: string;
  ingredients_text_zh?: string;
  ingredients_text_ja?: string;
  ingredients_text_ko?: string;
  ingredients_text_ru?: string;
  ingredients_text_ar?: string;
  // Additional metadata
  image_url?: string;
  image_small_url?: string;
  image_thumb_url?: string;
  completeness?: number;
  data_quality_errors_tags?: string[];
  data_quality_warnings_tags?: string[];
  nutrition_grades?: string;
  nutriscore_grade?: string;
  nova_group?: number | string;
  nova_groups?: string | number;
  ecoscore_grade?: string;
}

export interface OffSearchResponse {
  count: number;
  page: number;
  page_count: number;
  page_size: number;
  products: OffProduct[];
}

/** Response shape for the OFF single-product lookup endpoint (api/vN/product/CODE). */
export interface OffProductResponse {
  status?: number | string;
  status_verbose?: string;
  product?: OffProduct;
}

export interface OffFoodResult {
  code: string;
  productName: string;
  genericName?: string;
  brands?: string;
  categories?: string;
  ingredients?: string[];
  ingredientsText?: string;
  gramsServing: number;
  displayDescription: string;
  // Nutrition per 100g (undefined when not reported by Open Food Facts)
  calories?: number;
  kj?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  fiber?: number;
  sugars?: number;
  salt?: number;
  // Quality indicators
  completeness?: number;
  nutritionGrade?: string;
  novaGroup?: number;
  ecoscore?: string;
  // Metadata
  imageUrl?: string;
  dataQuality: 'high' | 'medium' | 'low';
  // Canonical micronutrient amounts per 100g in grams (`g`).
  micronutrients?: Record<string, number>;
  // Source identifier and concrete product URL
  source: 'openfoodfacts';
  sourceUrl: string;
}

/**
 * Extract canonical micronutrient amounts (per 100g) from an OFF product's
 * nutriments. All OFF `_100g` values are reported in grams.
 */
function extractOffMicronutrients(
  nutriments: OffProduct['nutriments']
): Record<string, number> | undefined {
  if (!nutriments) return undefined;

  const result: Record<string, number> = {};

  for (const [base, key] of Object.entries(OFF_NUTRIMENT_TO_KEY)) {
    // Prefer the *_100g field; OFF normalises these to grams (except alcohol which can be % vol).
    const value = parseOffNumber(nutriments[`${base}_100g`]);
    if (value === undefined) continue;

    // For alcohol, OFF often stores % vol rather than grams; only accept explicit mass units.
    if (base === 'alcohol') {
      const alcoholUnit = String(nutriments['alcohol_unit'] ?? '')
        .trim()
        .toLowerCase();
      if (alcoholUnit && !['g', 'mg', 'µg', 'μg', 'ug', 'mcg'].includes(alcoholUnit)) {
        continue;
      }
    }

    // Don't let a fallback source overwrite a positive primary value; allow fallback if existing is 0 and candidate > 0.
    if (result[key] != null && (result[key] > 0 || value === 0)) continue;

    const unitOverride =
      base === 'alcohol' && typeof nutriments['alcohol_unit'] === 'string'
        ? nutriments['alcohol_unit'].trim() || 'g'
        : 'g';
    const converted = toGramsMicronutrient(key, value, unitOverride);
    if (converted == null) continue;

    result[key] = converted;
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Language mappings for Open Food Facts localization
 */
const LANGUAGE_MAPPINGS: Record<string, string> = {
  en: 'en',
  'en-US': 'en',
  'en-GB': 'en',
  fr: 'fr',
  'fr-FR': 'fr',
  de: 'de',
  'de-DE': 'de',
  es: 'es',
  'es-ES': 'es',
  it: 'it',
  'it-IT': 'it',
  pt: 'pt',
  'pt-PT': 'pt',
  'pt-BR': 'pt',
  zh: 'zh',
  'zh-CN': 'zh',
  'zh-TW': 'zh',
  ja: 'ja',
  'ja-JP': 'ja',
  ko: 'ko',
  'ko-KR': 'ko',
  ru: 'ru',
  'ru-RU': 'ru',
  ar: 'ar',
  'ar-SA': 'ar',
};

/**
 * Get the appropriate language code for OFF API based on user locale
 */
function getOffLanguageCode(userLocale: string): string {
  return LANGUAGE_MAPPINGS[userLocale] || LANGUAGE_MAPPINGS[userLocale.split('-')[0]] || 'en';
}

/**
 * Get localized field value with fallback chain
 */
function getLocalizedField(
  product: OffProduct,
  fieldPrefix: string,
  userLocale: string
): string | undefined {
  const primaryLang = getOffLanguageCode(userLocale);

  // Fallback chain: user language -> product's native base field -> English -> French -> German -> Spanish
  const fallbackChain = [
    `${fieldPrefix}_${primaryLang}`,
    fieldPrefix,
    `${fieldPrefix}_en`,
    `${fieldPrefix}_fr`,
    `${fieldPrefix}_de`,
    `${fieldPrefix}_es`,
  ];

  const record = product as unknown as Record<string, unknown>;
  for (const fieldName of fallbackChain) {
    const value = record[fieldName];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }

  // Final fallback: scan any other 2-3 letter language field (e.g. ingredients_text_it,
  // ingredients_text_ru, ingredients_text_nl) while skipping OCR/debug/allergen-markup keys.
  const langKeyPattern = new RegExp(`^${fieldPrefix}_[a-z]{2,3}$`);
  for (const [key, value] of Object.entries(record)) {
    if (!langKeyPattern.test(key)) continue;
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }

  return undefined;
}

/**
 * Extract ingredients as a list:
 * - If OFF returns a structured `ingredients[]` array with non-empty `.text` items, return that list.
 * - Otherwise, if OFF returns a single localized `ingredients_text` string, return a 1-item list `[text]`.
 * - Otherwise return undefined.
 */
function extractOffIngredients(
  product: OffProduct,
  ingredientsText?: string
): string[] | undefined {
  if (Array.isArray(product.ingredients) && product.ingredients.length > 0) {
    const items: string[] = [];
    for (const entry of product.ingredients) {
      if (!entry || typeof entry.text !== 'string') continue;
      const cleaned = entry.text.trim();
      if (cleaned.length > 0) {
        items.push(cleaned);
      }
    }
    if (items.length > 0) {
      return items;
    }
  }

  if (ingredientsText && ingredientsText.trim().length > 0) {
    return [ingredientsText.trim()];
  }

  return undefined;
}

/**
 * Assess data quality based on multiple factors
 */
function assessDataQuality(
  product: OffProduct,
  resolved: {
    productName?: string;
    genericName?: string;
    ingredientsText?: string;
    ingredients?: string[];
    brands?: string;
    categories?: string;
    nutritionGrade?: string;
    calories?: number;
    protein?: number;
    fat?: number;
    carbs?: number;
  }
): 'high' | 'medium' | 'low' {
  let score = 0;

  // Basic nutrition data completeness (40 points max) — check != null so valid 0g macros aren't penalized
  if (resolved.calories !== undefined) score += 10;
  if (resolved.protein !== undefined) score += 10;
  if (resolved.fat !== undefined) score += 10;
  if (resolved.carbs !== undefined) score += 10;

  // Product identification (30 points max)
  if (resolved.productName && resolved.productName.length > 3) score += 15;
  if (resolved.brands && resolved.brands.length > 0) score += 10;
  if (resolved.genericName && resolved.genericName.length > 3) score += 5;

  // Additional metadata (30 points max)
  if (
    (resolved.ingredientsText && resolved.ingredientsText.length > 10) ||
    (resolved.ingredients && resolved.ingredients.length > 0)
  ) {
    score += 10;
  }
  if (resolved.categories && resolved.categories.length > 0) score += 5;
  if (resolved.nutritionGrade) score += 5;
  // OFF API reports completeness on a 0..1 scale
  const completeness = parseOffNumber(product.completeness);
  if (completeness !== undefined && completeness > 0.5) score += 10;

  // Quality issues (negative points)
  const errorCount = product.data_quality_errors_tags?.length || 0;
  const warningCount = product.data_quality_warnings_tags?.length || 0;
  score -= errorCount * 5 + warningCount * 2;

  // Classify based on score
  if (score >= 70) return 'high';
  if (score >= 40) return 'medium';
  return 'low';
}

/**
 * Process a raw OFF product into our standardized format
 */
function processOffProduct(
  product: OffProduct,
  userLocale = 'en',
  fallbackCode?: string
): OffFoodResult | null {
  try {
    // Get localized product name with fallback
    const productName = getLocalizedField(product, 'product_name', userLocale);
    if (!productName) {
      return null;
    }

    const code = (product.code ? String(product.code).trim() : '') || fallbackCode || '';
    if (!code) {
      return null;
    }

    // Get nutrition data (always per 100g in OFF); fall back to energy-kj_100g / energy_100g (kJ).
    // Preserve undefined when a field is absent rather than defaulting to 0.
    const nutriments = product.nutriments || {};
    const rawKcal = parseOffNumber(nutriments['energy-kcal_100g']);
    const rawEnergyKj = parseOffNumber(nutriments['energy-kj_100g']);
    const energyUnit = String(nutriments['energy_unit'] ?? '')
      .trim()
      .toLowerCase();
    const rawEnergyFallback =
      rawEnergyKj === undefined && (energyUnit === '' || energyUnit === 'kj')
        ? parseOffNumber(nutriments['energy_100g'])
        : undefined;
    const kj = rawEnergyKj ?? rawEnergyFallback;
    const calories =
      rawKcal !== undefined
        ? rawKcal
        : kj !== undefined
          ? Math.round((kj / 4.184) * 10) / 10
          : energyUnit === 'kcal'
            ? parseOffNumber(nutriments['energy_100g'])
            : undefined;
    const protein = parseOffNumber(nutriments['proteins_100g']);
    const fat = parseOffNumber(nutriments['fat_100g']);
    const carbs = parseOffNumber(nutriments['carbohydrates_100g']);

    // Skip products with no reported nutrition data at all (explicit 0 values are preserved)
    if (
      calories === undefined &&
      protein === undefined &&
      fat === undefined &&
      carbs === undefined
    ) {
      return null;
    }

    // Get additional localized fields
    const genericName = getLocalizedField(product, 'generic_name', userLocale);
    const ingredientsText = getLocalizedField(product, 'ingredients_text', userLocale);
    const ingredients = extractOffIngredients(product, ingredientsText);
    const brands =
      typeof product.brands === 'string' ? product.brands.trim() || undefined : undefined;
    const categories =
      typeof product.categories === 'string' ? product.categories.trim() || undefined : undefined;
    const nutritionGrade = normalizeOffGrade(product.nutrition_grades || product.nutriscore_grade);
    const ecoscore = normalizeOffGrade(product.ecoscore_grade);
    const novaGroup = parseOffNovaGroup(product.nova_group, product.nova_groups);
    const completeness = parseOffNumber(product.completeness);

    // Create display description
    const displayDescription = createOffDisplayDescription(
      calories,
      protein,
      fat,
      carbs,
      brands,
      nutritionGrade
    );

    // Assess data quality
    const dataQuality = assessDataQuality(product, {
      productName,
      genericName,
      ingredientsText,
      ingredients,
      brands,
      categories,
      nutritionGrade,
      calories,
      protein,
      fat,
      carbs,
    });

    return {
      code,
      productName,
      genericName,
      brands,
      categories,
      ingredients,
      ingredientsText,
      gramsServing: 100, // Always 100g for consistency
      displayDescription,
      calories,
      kj,
      protein,
      fat,
      carbs,
      fiber: parseOffNumber(nutriments['fiber_100g']),
      sugars: parseOffNumber(nutriments['sugars_100g']),
      salt: parseOffNumber(nutriments['salt_100g']),
      completeness,
      nutritionGrade,
      novaGroup,
      ecoscore,
      imageUrl: product.image_url || product.image_small_url || product.image_thumb_url,
      dataQuality,
      micronutrients: extractOffMicronutrients(nutriments),
      source: 'openfoodfacts' as const,
      sourceUrl: `https://world.openfoodfacts.org/product/${encodeURIComponent(code)}`,
    };
  } catch {
    return null;
  }
}

/**
 * Create a standardized display description for OFF products
 */
function createOffDisplayDescription(
  calories: number | undefined,
  protein: number | undefined,
  fat: number | undefined,
  carbs: number | undefined,
  brands?: string,
  nutritionGrade?: string
): string {
  const parts: string[] = [];
  if (calories !== undefined) parts.push(`Calories: ${Math.round(calories)}kcal`);
  if (fat !== undefined) parts.push(`Fat: ${fat.toFixed(1)}g`);
  if (carbs !== undefined) parts.push(`Carbs: ${carbs.toFixed(1)}g`);
  if (protein !== undefined) parts.push(`Protein: ${protein.toFixed(1)}g`);
  let description = parts.length > 0 ? `Per 100g - ${parts.join(' | ')}` : 'Per 100g';

  // Add brand information
  if (brands && brands.trim().length > 0) {
    // Take first brand if multiple
    const primaryBrand = brands.split(',')[0].trim();
    description += ` [${primaryBrand}]`;
  }

  // Add nutrition grade if available
  if (nutritionGrade && ['a', 'b', 'c', 'd', 'e'].includes(nutritionGrade.toLowerCase())) {
    description += ` (Grade: ${nutritionGrade.toUpperCase()})`;
  }

  description += ' [Open Food Facts]';

  return description;
}

/**
 * Enhanced Open Food Facts search with proper API usage and multiple instances
 */
export async function searchOpenFoodFacts(
  app: App,
  query: string,
  page: number,
  pageSize: number,
  userLocale = 'en',
  options?: { throwOnError?: boolean; skipDirectLookup?: boolean }
): Promise<OffFoodResult[]> {
  try {
    // Check if this looks like a barcode (all numbers, 8-14 digits) — only on page 0
    const cleanQuery = query.replace(/[\s-]/g, '');
    const isBarcodeSearch = !options?.skipDirectLookup && /^\d{8,14}$/.test(cleanQuery);

    if (isBarcodeSearch) {
      if (page > 0) return [];
      const directProduct = await getOffProductDetails(app, cleanQuery, userLocale);
      if (directProduct) {
        return [directProduct];
      }
      // If direct lookup fails, fall through to text search
    }

    const languageCode = getOffLanguageCode(userLocale);

    // Use the CGI free-text search endpoint directly.
    // Note: OFF `/api/v2/search` ignores `?q=` free-text queries and returns unrelated popular items.
    const cgiResults = await searchOpenFoodFactsCGI(
      app,
      query,
      page,
      pageSize,
      languageCode,
      options?.throwOnError
    );

    // Deduplicate results
    const uniqueResults = new Map<string, OffFoodResult>();
    cgiResults.forEach((result) => {
      if (!uniqueResults.has(result.code)) {
        uniqueResults.set(result.code, result);
      }
    });

    const mergedResults = Array.from(uniqueResults.values());

    // Sort by data quality, completeness, and total-order nutrition grade
    mergedResults.sort((a, b) => {
      const qualityScore = { high: 3, medium: 2, low: 1 };
      const qualityDiff = qualityScore[b.dataQuality] - qualityScore[a.dataQuality];
      if (qualityDiff !== 0) return qualityDiff;

      const aCompleteness = a.completeness || 0;
      const bCompleteness = b.completeness || 0;
      if (bCompleteness !== aCompleteness) return bCompleteness - aCompleteness;

      const aGrade = a.nutritionGrade ?? 'z';
      const bGrade = b.nutritionGrade ?? 'z';
      return aGrade.localeCompare(bGrade);
    });

    return mergedResults.slice(0, pageSize);
  } catch (err) {
    if (options?.throwOnError) throw err;
    return [];
  }
}

/**
 * Search using the CGI endpoint across multiple OFF instances
 */
async function searchOpenFoodFactsCGI(
  app: App,
  query: string,
  page: number,
  pageSize: number,
  languageCode = 'en',
  throwOnError = false
): Promise<OffFoodResult[]> {
  // Open Food Facts primary world instance contains the full global catalog.
  const instances = ['https://world.openfoodfacts.org'];

  const fetchInstance = async (baseInstance: string): Promise<OffFoodResult[]> => {
    try {
      const searchParams = new URLSearchParams({
        search_terms: query.trim(),
        search_simple: '1',
        action: 'process',
        json: '1',
        page_size: Math.min(pageSize, 24).toString(), // OFF CGI max is 24
        page: (page + 1).toString(), // OFF uses 1-based page numbers
      });
      if (languageCode !== 'en') {
        searchParams.append('lc', languageCode);
      }

      const response = await requestUrl({
        url: `${baseInstance}/cgi/search.pl?${searchParams.toString()}`,
        method: 'GET',
        headers: {
          'User-Agent': 'ObsidianMacrosPlugin/1.0 (Nutrition tracking for Obsidian)',
          Accept: 'application/json',
        },
      });

      if (!response.json || response.status !== 200) {
        if (throwOnError) {
          throw new Error(`HTTP ${response.status} from Open Food Facts`);
        }
        return [];
      }

      const data = response.json as OffSearchResponse | OffProduct[];
      let products: OffProduct[] = [];
      if (Array.isArray(data)) {
        products = data;
      } else if (data.products && Array.isArray(data.products)) {
        products = data.products;
      } else {
        return [];
      }

      const out: OffFoodResult[] = [];
      for (const product of products) {
        const processed = processOffProduct(product, languageCode);
        if (processed) out.push(processed);
      }
      return out;
    } catch (err) {
      if (throwOnError) throw err;
      return [];
    }
  };

  try {
    const merged = new Map<string, OffFoodResult>();

    for (const result of await fetchInstance(instances[0])) {
      if (!merged.has(result.code)) merged.set(result.code, result);
    }

    return Array.from(merged.values()).slice(0, pageSize);
  } catch (err) {
    if (throwOnError) throw err;
    return [];
  }
}

/**
 * Get detailed product information by barcode/code from multiple OFF instances
 */
export async function getOffProductDetails(
  app: App,
  productCode: string,
  userLocale = 'en'
): Promise<OffFoodResult | null> {
  const cleanCode = productCode.trim();
  if (!cleanCode) return null;

  const encodedCode = encodeURIComponent(cleanCode);
  // All OFF country subdomains share the central catalog database; query world v2 first
  // and fall back to world v0 only if v2 fails with a transport/server error.
  const endpoints = [
    `https://world.openfoodfacts.org/api/v2/product/${encodedCode}`,
    `https://world.openfoodfacts.org/api/v0/product/${encodedCode}.json`,
  ];

  for (const endpoint of endpoints) {
    try {
      const response = await requestUrl({
        url: endpoint,
        method: 'GET',
        headers: {
          'User-Agent': 'ObsidianMacrosPlugin/1.0 (Nutrition tracking for Obsidian)',
          Accept: 'application/json',
        },
      });

      if (response.status === 404) {
        return null;
      }
      if (!response.json || response.status !== 200) {
        continue;
      }

      const data = response.json as OffProductResponse;

      // Explicit "product not found" from central catalog — no need to retry mirrors
      if (data.status === 0 || data.status === '0') {
        return null;
      }

      const isProductFound =
        data.status === 1 ||
        data.status === '1' ||
        data.status === 'product found' ||
        Boolean(data.product && Object.keys(data.product).length > 0 && data.product.product_name);

      if (!isProductFound || !data.product) {
        return null;
      }

      return processOffProduct(data.product, userLocale, cleanCode);
    } catch {
      continue;
    }
  }

  return null;
}

/**
 * Search Open Food Facts by category with localization
 */
export async function searchOffByCategory(
  app: App,
  category: string,
  page: number,
  pageSize: number,
  userLocale = 'en'
): Promise<OffFoodResult[]> {
  try {
    // Use v2 API for category search
    const baseUrl = 'https://world.openfoodfacts.org/api/v2/search';
    const languageCode = getOffLanguageCode(userLocale);

    const searchParams = new URLSearchParams({
      categories_tags: category.toLowerCase(),
      page: (page + 1).toString(),
      page_size: Math.min(pageSize, 100).toString(),
      fields: Array.from(
        new Set([
          'code',
          'product_name',
          'generic_name',
          'brands',
          'categories',
          'nutriments',
          'completeness',
          'nutrition_grades',
          'nutriscore_grade',
          'nova_group',
          'nova_groups',
          'ecoscore_grade',
          'image_url',
          'image_small_url',
          'image_thumb_url',
          'data_quality_errors_tags',
          'data_quality_warnings_tags',
          'product_name_en',
          'product_name_fr',
          'product_name_de',
          'product_name_es',
          'product_name_it',
          'product_name_pt',
          `product_name_${languageCode}`,
          `generic_name_${languageCode}`,
          'ingredients',
          'ingredients_text',
          'ingredients_text_en',
          'ingredients_text_fr',
          `ingredients_text_${languageCode}`,
        ])
      ).join(','),
    });

    if (languageCode !== 'en') {
      searchParams.append('lc', languageCode);
    }

    const url = `${baseUrl}?${searchParams.toString()}`;

    const response = await requestUrl({
      url,
      method: 'GET',
      headers: {
        'User-Agent': 'ObsidianMacrosPlugin/1.0 (Nutrition tracking for Obsidian)',
        Accept: 'application/json',
      },
    });

    if (!response.json || response.status !== 200) {
      return [];
    }

    const data = response.json as OffSearchResponse;

    if (!data.products || !Array.isArray(data.products)) {
      return [];
    }

    const results: OffFoodResult[] = [];

    for (const product of data.products) {
      const processed = processOffProduct(product, userLocale);
      if (processed && processed.dataQuality !== 'low') {
        results.push(processed);
      }
    }

    return results.slice(0, pageSize);
  } catch {
    return [];
  }
}
