import { App, requestUrl } from 'obsidian';
import { toCanonicalMicronutrient } from '../utils/nutrition/micronutrients';

/**
 * Mapping of USDA FoodData Central nutrient numbers to the plugin's canonical
 * micronutrient keys. Values are converted from the unit reported by the API
 * (`unitName`) into each nutrient's canonical unit, so copper (reported in mg
 * by USDA but tracked in µg here) and similar mismatches are handled
 * automatically.
 */
const USDA_NUTRIENT_NUMBER_TO_KEY: Record<string, string> = {
  // Vitamins
  '320': 'vitamin_a', // Vitamin A, RAE (µg)
  '401': 'vitamin_c', // Vitamin C (mg)
  '328': 'vitamin_d', // Vitamin D (D2 + D3) (µg)
  '326': 'vitamin_d', // Vitamin D3 (cholecalciferol) (µg) — fallback
  '325': 'vitamin_d', // Vitamin D2 (ergocalciferol) (µg) — fallback
  '324': 'vitamin_d', // Vitamin D (D2 + D3) (IU -> 0.025 µg/IU) — fallback
  '323': 'vitamin_e', // Vitamin E (alpha-tocopherol) (mg)
  '959': 'vitamin_e', // Vitamin E (mg) — Foundation fallback
  '430': 'vitamin_k', // Vitamin K (phylloquinone) (µg)
  '428': 'vitamin_k', // Vitamin K (Menaquinone-4) (µg) — fallback
  '429': 'vitamin_k', // Vitamin K (Dihydrophylloquinone) (µg) — fallback
  '404': 'thiamin', // Thiamin (mg)
  '405': 'riboflavin', // Riboflavin (mg)
  '406': 'niacin', // Niacin (mg)
  '415': 'vitamin_b6', // Vitamin B-6 (mg)
  '435': 'folate', // Folate, DFE (µg)
  '417': 'folate', // Folate, total (µg) — fallback
  '418': 'vitamin_b12', // Vitamin B-12 (µg)
  '410': 'pantothenic_acid', // Pantothenic acid (mg)
  '416': 'biotin', // Biotin (µg)
  '421': 'choline', // Choline, total (mg)
  // Minerals
  '301': 'calcium', // Calcium (mg)
  '303': 'iron', // Iron (mg)
  '304': 'magnesium', // Magnesium (mg)
  '305': 'phosphorus', // Phosphorus (mg)
  '306': 'potassium', // Potassium (mg)
  '307': 'sodium', // Sodium (mg)
  '309': 'zinc', // Zinc (mg)
  '312': 'copper', // Copper (mg) -> converted to µg
  '315': 'manganese', // Manganese (mg)
  '317': 'selenium', // Selenium (µg)
  '314': 'iodine', // Iodine (µg)
  '316': 'molybdenum', // Molybdenum (µg)
  // Other tracked nutrients
  '291': 'fiber', // Fiber, total dietary (g)
  '293': 'fiber', // Total dietary fiber (AOAC 2011.25) (g) — Foundation fallback
  '269': 'sugar', // Total sugars (g)
  '269.3': 'sugar', // Sugars, Total (g) — Foundation fallback
  '539': 'added_sugar', // Added sugars (g)
  '606': 'saturated_fat', // Fatty acids, total saturated (g)
  '601': 'cholesterol', // Cholesterol (mg)
};

/**
 * Priority order (most specific first) when multiple USDA nutrient numbers map
 * to the same canonical key (e.g. Folate DFE 435 over total 417; Total Sugars
 * 269 over Foundation 269.3; Vitamin D µg 328 over D3/D2/IU).
 */
const USDA_KEY_PRIORITY: Record<string, string[]> = {
  folate: ['435', '417'],
  sugar: ['269', '269.3'],
  fiber: ['291', '293'],
  vitamin_e: ['323', '959'],
  vitamin_d: ['328', '326', '325', '324'],
  vitamin_k: ['430', '428', '429'],
};

/**
 * USDA FoodData Central API Integration - Enhanced Version
 * -------------------------------------------
 * Handles API calls to the USDA FoodData Central platform.
 * This module:
 *  - Constructs requests to the FDC foods/search endpoint
 *  - Fetches both Foundation Foods and Branded Foods
 *  - Prioritizes Foundation foods over Branded foods
 *  - Standardizes all results to 100g servings for consistency
 *  - Supports brand name searching for branded foods
 */

export interface UsdaFoodResult {
  fdcId: number;
  description: string;
  brandName?: string;
  gtinUpc?: string;
  gramsServing: number;
  displayDescription: string;
  dataType: string;
  ingredients?: string;
  isFoundation: boolean;
  isBranded: boolean;
  isSrLegacy: boolean;
  /** Canonical micronutrient amounts per 100g (key -> amount in canonical unit). */
  micronutrients?: Record<string, number>;
}

interface UsdaApiResponse {
  foods: UsdaFood[];
  totalHits: number;
  currentPage: number;
  totalPages: number;
}

interface UsdaFood {
  fdcId: number;
  description: string;
  dataType: string;
  brandOwner?: string;
  brandName?: string;
  gtinUpc?: string;
  ingredients?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  householdServingFullText?: string;
  foodNutrients: UsdaNutrient[];
  labelNutrients?: {
    calories?: { value: number };
    protein?: { value: number };
    fat?: { value: number };
    carbohydrates?: { value: number };
  };
  publicationDate?: string;
  scientificName?: string;
  foodCategory?: string;
  ndbNumber?: string;
}

interface UsdaNutrient {
  nutrientId: number;
  nutrientName: string;
  nutrientNumber: string;
  unitName: string;
  value: number;
}

/**
 * Enhanced search function that prioritizes Foundation Foods
 * @param app The Obsidian App instance
 * @param query Search query string
 * @param page Page number (0-based)
 * @param pageSize Number of results per page
 * @param apiKey USDA FDC API key
 * @returns Promise<UsdaFoodResult[]> Array of food results with Foundation Foods first
 */
export async function searchFoods(
  app: App,
  query: string,
  page: number,
  pageSize: number,
  apiKey: string,
  dataTypes?: string[]
): Promise<UsdaFoodResult[]> {
  try {
    // USDA FDC API endpoint
    const baseUrl = 'https://api.nal.usda.gov/fdc/v1/foods/search';

    // Strategy: Search requested data types (or Foundation > SR Legacy > Branded)
    const searchQuery = query.trim();

    const buildBody = (dataType: string, size: number) => ({
      query: searchQuery,
      dataType: [dataType],
      pageSize: Math.min(size, 50),
      pageNumber: page + 1, // USDA FDC API is 1-based; callers pass 0-based page
      requireAllWords: false,
    });

    const fetchType = async (dataType: string, size: number): Promise<UsdaFoodResult[]> => {
      try {
        const response = await requestUrl({
          url: `${baseUrl}?api_key=${apiKey}`,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildBody(dataType, size)),
        });
        if (response.json && response.status === 200) {
          const data = response.json as UsdaApiResponse;
          if (data.foods && data.foods.length > 0) {
            return data.foods.map((food) => processFoodItem(food)).filter((food) => food !== null);
          }
        }
      } catch {
        // Ignore individual data-type failures; other types may still succeed.
      }
      return [];
    };

    const requestedTypes =
      dataTypes && dataTypes.length > 0 ? dataTypes : ['Foundation', 'SR Legacy', 'Branded'];

    const typeResults = await Promise.all(
      requestedTypes.map((dt) => {
        const size =
          requestedTypes.length === 1
            ? Math.min(pageSize, 50)
            : dt === 'Foundation'
              ? Math.min(pageSize, 50)
              : Math.min(pageSize, 25);
        return fetchType(dt, size);
      })
    );

    const seen = new Set<number>();
    const allResults: UsdaFoodResult[] = [];
    for (const batch of typeResults) {
      for (const item of batch) {
        if (seen.has(item.fdcId)) continue;
        seen.add(item.fdcId);
        allResults.push(item);
      }
    }

    return allResults.slice(0, pageSize);
  } catch {
    return [];
  }
}

/**
 * Enhanced food item processor with better categorization
 * @param food Raw USDA food item
 * @returns UsdaFoodResult | null
 */
function processFoodItem(food: UsdaFood): UsdaFoodResult | null {
  try {
    // Always use 100g serving for consistency across all results
    const gramsServing = 100;

    // Create display description - always show as 100g
    const displayDescription = createDisplayDescription(food, gramsServing);

    const isFoundation = food.dataType === 'Foundation';
    const isBranded = food.dataType === 'Branded';
    const isSrLegacy = food.dataType === 'SR Legacy';

    return {
      fdcId: food.fdcId,
      description: food.description,
      brandName: food.brandOwner || food.brandName,
      gtinUpc: food.gtinUpc,
      gramsServing,
      displayDescription,
      dataType: food.dataType,
      ingredients: food.ingredients,
      isFoundation,
      isBranded,
      isSrLegacy,
      micronutrients: extractUsdaMicronutrients(food),
    };
  } catch {
    return null;
  }
}

/**
 * Extract canonical micronutrient amounts (per 100g) from a USDA food's
 * detailed `foodNutrients` list.
 *
 * Note: USDA FoodData Central `/fdc/v1/foods/search` already normalizes
 * `foodNutrients` per 100g (or 100ml) across all dataTypes, including Branded.
 */
function extractUsdaMicronutrients(food: UsdaFood): Record<string, number> | undefined {
  if (!Array.isArray(food.foodNutrients) || food.foodNutrients.length === 0) {
    return undefined;
  }

  const result: Record<string, number> = {};
  // Track which USDA nutrient number populated each key so a preferred source
  // (e.g. Folate DFE) can override a less specific one (Folate total).
  const sourceNumber: Record<string, string> = {};

  for (const nutrient of food.foodNutrients) {
    const num = String(nutrient.nutrientNumber);
    const key = USDA_NUTRIENT_NUMBER_TO_KEY[num];
    if (!key) continue;
    if (nutrient.value == null || !Number.isFinite(nutrient.value)) continue;

    // Convert value to canonical unit. Special case: Vitamin D IU (#324) has an
    // exact universal conversion (1 IU = 0.025 µg).
    let converted: number | null;
    if (num === '324' && (nutrient.unitName || '').trim().toLowerCase() === 'iu') {
      converted = nutrient.value * 0.025;
    } else {
      converted = toCanonicalMicronutrient(key, nutrient.value, nutrient.unitName || '');
    }
    if (converted == null) continue;

    // Respect ordered priority when multiple USDA nutrient numbers map to one key.
    // A higher-priority source wins; if existing is 0 and candidate is > 0, allow fallback.
    if (result[key] != null) {
      const priority = USDA_KEY_PRIORITY[key];
      if (priority) {
        const curIdx = priority.indexOf(sourceNumber[key]);
        const newIdx = priority.indexOf(num);
        const curRank = curIdx === -1 ? Number.MAX_SAFE_INTEGER : curIdx;
        const newRank = newIdx === -1 ? Number.MAX_SAFE_INTEGER : newIdx;
        if (newRank > curRank && result[key] > 0) {
          continue;
        }
        if (newRank === curRank) {
          continue;
        }
        if (newRank < curRank && converted === 0 && result[key] > 0) {
          continue;
        }
      } else {
        continue;
      }
    }

    result[key] = converted;
    sourceNumber[key] = num;
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Enhanced display description creator with better nutrition info extraction
 * @param food USDA food item
 * @param gramsServing Serving size (always 100g)
 * @returns string
 */
function createDisplayDescription(food: UsdaFood, _gramsServing: number): string {
  try {
    // Always display as "Per 100g" since we're standardizing to 100g
    const standardGrams = 100;

    // Get basic nutrition info for display
    let calories = 0;
    let protein = 0;
    let fat = 0;
    let carbs = 0;

    // Try label nutrients first (which are per serving for branded foods);
    // fall back to foodNutrients (which USDA already returns per 100g).
    let usedLabelNutrients = false;
    if (food.labelNutrients) {
      usedLabelNutrients = true;
      calories = food.labelNutrients.calories?.value || 0;
      protein = food.labelNutrients.protein?.value || 0;
      fat = food.labelNutrients.fat?.value || 0;
      carbs = food.labelNutrients.carbohydrates?.value || 0;
    } else if (food.foodNutrients) {
      // Fall back to detailed nutrients (already per 100g in USDA FDC API).
      // USDA Foundation Foods often report Energy under 957/958 (Atwater kcal)
      // or 268 (kJ) instead of 208 (kcal), Fat under 298 (Total fat NLEA) instead
      // of 204, and Carbs under 205.2 (by summation) instead of 205.
      let calories208: number | null = null;
      let calories957: number | null = null;
      let calories958: number | null = null;
      let caloriesKj: number | null = null;
      let fat204: number | null = null;
      let fat298: number | null = null;
      let carbs205: number | null = null;
      let carbs2052: number | null = null;
      let sugarsFallback: number | null = null;

      for (const nutrient of food.foodNutrients) {
        const unitLower = (nutrient.unitName || '').toLowerCase();
        switch (String(nutrient.nutrientNumber)) {
          case '208': // Energy (kcal)
            if (unitLower === 'kcal') {
              calories208 = nutrient.value;
            } else if (unitLower === 'kj' && caloriesKj === null) {
              caloriesKj = nutrient.value / 4.184;
            }
            break;
          case '957': // Energy (Atwater General Factors, kcal)
            if (unitLower === 'kcal') {
              calories957 = nutrient.value;
            }
            break;
          case '958': // Energy (Atwater Specific Factors, kcal)
            if (unitLower === 'kcal') {
              calories958 = nutrient.value;
            }
            break;
          case '268': // Energy (kJ)
            if (unitLower === 'kj') {
              caloriesKj = nutrient.value / 4.184;
            }
            break;
          case '203': // Protein
            if (unitLower === 'g') {
              protein = nutrient.value;
            }
            break;
          case '204': // Total lipid (fat)
            if (unitLower === 'g') {
              fat204 = nutrient.value;
            }
            break;
          case '298': // Total fat (NLEA) — used by Foundation oils (e.g. olive oil)
            if (unitLower === 'g') {
              fat298 = nutrient.value;
            }
            break;
          case '205': // Carbohydrate, by difference
            if (unitLower === 'g') {
              carbs205 = nutrient.value;
            }
            break;
          case '205.2': // Carbohydrate, by summation — Foundation fallback
            if (unitLower === 'g') {
              carbs2052 = nutrient.value;
            }
            break;
          case '269': // Total sugars — fallback if main carbs not available
          case '269.3': // Sugars, Total (Foundation)
            if (unitLower === 'g' && sugarsFallback === null) {
              sugarsFallback = nutrient.value;
            }
            break;
        }
      }

      fat = fat204 ?? fat298 ?? 0;
      carbs = carbs205 ?? carbs2052 ?? sugarsFallback ?? 0;

      if (calories208 !== null) {
        calories = calories208;
      } else if (calories957 !== null) {
        calories = calories957;
      } else if (calories958 !== null) {
        calories = calories958;
      } else if (caloriesKj !== null) {
        calories = caloriesKj;
      } else if (protein > 0 || fat > 0 || carbs > 0) {
        calories = protein * 4 + fat * 9 + carbs * 4;
      }
    }

    // Only scale to 100g when values came from per-serving labelNutrients.
    // foodNutrients from USDA FDC are already normalized per 100g!
    let scaleFactor = 1;
    if (
      usedLabelNutrients &&
      food.dataType === 'Branded' &&
      food.servingSize &&
      food.servingSizeUnit
    ) {
      const servingGrams = convertToGrams(food.servingSize, food.servingSizeUnit);
      if (servingGrams && servingGrams > 0 && servingGrams !== 100) {
        scaleFactor = 100 / servingGrams;
      }
    }

    const scaledCalories = Math.round(calories * scaleFactor);
    const scaledProtein = Math.round(protein * scaleFactor * 10) / 10;
    const scaledFat = Math.round(fat * scaleFactor * 10) / 10;
    const scaledCarbs = Math.round(carbs * scaleFactor * 10) / 10;

    // Enhanced description format with data type indicator
    let typeIndicator = '';
    if (food.dataType === 'Foundation') {
      typeIndicator = ' [Foundation]';
    } else if (food.dataType === 'SR Legacy') {
      typeIndicator = ' [USDA SR]';
    } else if (food.dataType === 'Branded' && food.brandOwner) {
      typeIndicator = ` [${food.brandOwner}]`;
    }

    return `Per ${standardGrams}g - Calories: ${scaledCalories}kcal | Fat: ${scaledFat}g | Carbs: ${scaledCarbs}g | Protein: ${scaledProtein}g${typeIndicator}`;
  } catch {
    return `Per 100g${food.dataType === 'Foundation' ? ' [Foundation]' : ''}`;
  }
}

/**
 * Enhanced unit conversion with more comprehensive mappings
 * @param value Numeric value
 * @param unit Unit string
 * @returns number | null
 */
function convertToGrams(value: number, unit: string): number | null {
  const unitLower = unit.toLowerCase().trim();

  // Enhanced conversions mapping
  const conversions: Record<string, number> = {
    // Weight units
    g: 1,
    grm: 1,
    gram: 1,
    grams: 1,
    oz: 28.35,
    ounce: 28.35,
    ounces: 28.35,
    lb: 453.592,
    lbs: 453.592,
    pound: 453.592,
    pounds: 453.592,
    kg: 1000,
    kilogram: 1000,
    kilograms: 1000,

    // Volume units (approximate for water-like density)
    ml: 1,
    mlt: 1,
    milliliter: 1,
    milliliters: 1,
    l: 1000,
    liter: 1000,
    liters: 1000,
    'fl oz': 29.5735, // US fluid ounce
    'fl. oz': 29.5735,
    'fluid ounce': 29.5735,
    'fluid ounces': 29.5735,

    // Common kitchen measurements
    cup: 240,
    cups: 240,
    c: 240,
    tbsp: 15,
    tablespoon: 15,
    tablespoons: 15,
    tsp: 5,
    teaspoon: 5,
    teaspoons: 5,
    t: 5,

    // Common serving sizes
    serving: 100, // Default assumption
    portion: 100,
    piece: 100,
    slice: 30,
    medium: 150,
    large: 200,
    small: 75,

    // Package sizes
    container: 150,
    package: 100,
    can: 200,
    bottle: 300,
  };

  const multiplier = conversions[unitLower];
  return multiplier ? value * multiplier : null;
}

/**
 * Enhanced search with better error handling and fallback strategies
 * @param app The Obsidian App instance
 * @param query Search query string
 * @param page Page number (0-based)
 * @param pageSize Number of results per page
 * @param apiKey USDA FDC API key
 * @returns Promise<UsdaFoodResult[]> Array of food results
 */
export async function searchFoodsWithFallback(
  app: App,
  query: string,
  page: number,
  pageSize: number,
  apiKey: string,
  dataTypes?: string[]
): Promise<UsdaFoodResult[]> {
  try {
    // First attempt: Full search with requested data types
    const results = await searchFoods(app, query, page, pageSize, apiKey, dataTypes);

    if (results.length > 0) {
      return results;
    }

    // Fallback 1: Try with simplified query (remove special characters)
    const simplifiedQuery = query.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
    if (simplifiedQuery !== query && simplifiedQuery.length > 0) {
      const fallbackResults = await searchFoods(
        app,
        simplifiedQuery,
        page,
        pageSize,
        apiKey,
        dataTypes
      );
      if (fallbackResults.length > 0) {
        return fallbackResults;
      }
    }

    // Fallback 2: Try Foundation foods only when not restricted to another type
    if (!dataTypes || dataTypes.includes('Foundation')) {
      const foundationOnlyBody = {
        query: query.trim(),
        dataType: ['Foundation'],
        pageSize: Math.min(pageSize, 50),
        pageNumber: page + 1,
        requireAllWords: false,
      };

      const foundationResponse = await requestUrl({
        url: `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${apiKey}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(foundationOnlyBody),
      });

      const foundationData = foundationResponse.json as UsdaApiResponse;
      if (foundationData && foundationData.foods) {
        const foundationFoods = foundationData.foods
          .map((food) => processFoodItem(food))
          .filter((food): food is UsdaFoodResult => food !== null);

        if (foundationFoods.length > 0) {
          return foundationFoods.slice(0, pageSize);
        }
      }
    }

    return [];
  } catch {
    return [];
  }
}
