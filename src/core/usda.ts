import { App, requestUrl } from 'obsidian';
import { cleanGramAmount, toGramsMicronutrient } from '../utils/nutrition/micronutrients';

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
  '255': 'water', // Water (g)
  '207': 'ash', // Ash (g)
  '221': 'alcohol', // Alcohol, ethyl (g)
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
  foodCategory?: string;
  ingredients?: string;
  isFoundation: boolean;
  isBranded: boolean;
  isSrLegacy: boolean;
  isSurvey: boolean;
  isExperimental: boolean;
  /** Per-100g macros reported by USDA; undefined when not reported by the API. */
  calories?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  /** Concrete URL for this specific food on fdc.nal.usda.gov. */
  sourceUrl: string;
  /** Canonical micronutrient amounts per 100g, converted to grams (`g`). */
  micronutrients?: Record<string, number>;
}

interface UsdaApiResponse {
  foods: UsdaFood[];
  totalHits: number;
  currentPage: number;
  totalPages: number;
}

interface UsdaInputFood {
  foodDescription?: string;
  ingredientDescription?: string;
  rank?: number;
}

interface UsdaDetailNutrient {
  nutrient?: {
    id?: number;
    name?: string;
    number?: string;
    unitName?: string;
  };
  amount?: number;
  // Flat search fields may also be present
  nutrientId?: number;
  nutrientName?: string;
  nutrientNumber?: string;
  unitName?: string;
  value?: number;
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
  foodCategory?: string | { id?: number; code?: string; description?: string };
  brandedFoodCategory?: string;
  wweiaFoodCategory?: { wweiaFoodCategoryDescription?: string; wweiaFoodCategoryCode?: number };
  finalFoodInputFoods?: UsdaInputFood[];
  inputFoods?: UsdaInputFood[];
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
      dataTypes && dataTypes.length > 0
        ? dataTypes
        : ['Foundation', 'SR Legacy', 'Survey (FNDDS)', 'Branded'];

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
 * Normalize a USDA `/fdc/v1/food/{fdcId}` detail payload (which wraps each
 * nutrient as `{ nutrient: { id, name, number, unitName }, amount }`) into
 * the flat `UsdaFood` shape expected by `processFoodItem`.
 */
function normalizeUsdaDetailFood(
  raw: Omit<UsdaFood, 'foodNutrients'> & {
    foodNutrients?: UsdaDetailNutrient[];
  }
): UsdaFood {
  const flatNutrients: UsdaNutrient[] = [];
  if (Array.isArray(raw.foodNutrients)) {
    for (const entry of raw.foodNutrients) {
      if (!entry) continue;
      if (entry.nutrient) {
        if (entry.amount == null || !Number.isFinite(entry.amount)) continue;
        flatNutrients.push({
          nutrientId: entry.nutrient.id ?? 0,
          nutrientName: entry.nutrient.name ?? '',
          nutrientNumber: String(entry.nutrient.number ?? ''),
          unitName: entry.nutrient.unitName ?? '',
          value: entry.amount,
        });
      } else if (entry.value != null && Number.isFinite(entry.value)) {
        flatNutrients.push({
          nutrientId: entry.nutrientId ?? 0,
          nutrientName: entry.nutrientName ?? '',
          nutrientNumber: String(entry.nutrientNumber ?? ''),
          unitName: entry.unitName ?? '',
          value: entry.value,
        });
      }
    }
  }
  return {
    ...raw,
    foodNutrients: flatNutrients,
  };
}

/**
 * Fetch a single USDA FoodData Central entry directly by its numeric FDC ID
 * (`GET /fdc/v1/food/{fdcId}`). Supports all 5 USDA data types (Foundation,
 * SR Legacy, Survey (FNDDS), Branded, Experimental).
 */
export async function getUsdaFoodById(
  _app: App,
  fdcId: string | number,
  apiKey: string
): Promise<UsdaFoodResult | null> {
  const cleanId = String(fdcId).trim();
  if (!/^\d+$/.test(cleanId) || !apiKey) {
    return null;
  }

  try {
    const response = await requestUrl({
      url: `https://api.nal.usda.gov/fdc/v1/food/${encodeURIComponent(cleanId)}?api_key=${apiKey}`,
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    if (response.status !== 200 || !response.json) {
      return null;
    }

    const raw = response.json as Omit<UsdaFood, 'foodNutrients'> & {
      foodNutrients?: UsdaDetailNutrient[];
    };
    if (!raw || typeof raw.fdcId !== 'number' || !raw.description) {
      return null;
    }

    return processFoodItem(normalizeUsdaDetailFood(raw));
  } catch {
    return null;
  }
}

/**
 * Extract ingredients string from a USDA food item:
 * - Branded foods report `ingredients` directly.
 * - Survey (FNDDS) foods report recipe components in `finalFoodInputFoods`
 *   (from `/foods/search`) or `inputFoods` (from `/food/{fdcId}`).
 *   Foundation `inputFoods` are analytical lab samples, not recipe ingredients,
 *   so we never extract from them.
 */
function extractUsdaIngredients(food: UsdaFood): string | undefined {
  if (typeof food.ingredients === 'string' && food.ingredients.trim().length > 0) {
    return food.ingredients.trim();
  }

  if (food.dataType === 'Survey (FNDDS)') {
    const sourceList =
      Array.isArray(food.finalFoodInputFoods) && food.finalFoodInputFoods.length > 0
        ? [...food.finalFoodInputFoods].sort(
            (a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER)
          )
        : Array.isArray(food.inputFoods) && food.inputFoods.length > 0
          ? food.inputFoods
          : [];

    if (sourceList.length > 0) {
      const seen = new Set<string>();
      const names: string[] = [];
      for (const entry of sourceList) {
        const label = (entry.ingredientDescription || entry.foodDescription || '').trim();
        if (!label) continue;
        const lower = label.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        names.push(label);
      }
      if (names.length > 0) {
        return names.join('; ');
      }
    }
  }

  return undefined;
}

/**
 * Extract a human-readable category string from either `/foods/search`
 * (`foodCategory: string`) or `/food/{fdcId}` (`foodCategory.description`,
 * `brandedFoodCategory`, `wweiaFoodCategory.wweiaFoodCategoryDescription`).
 */
function extractUsdaCategory(food: UsdaFood): string | undefined {
  if (typeof food.foodCategory === 'string' && food.foodCategory.trim().length > 0) {
    return food.foodCategory.trim();
  }
  if (
    food.foodCategory &&
    typeof food.foodCategory === 'object' &&
    typeof food.foodCategory.description === 'string' &&
    food.foodCategory.description.trim().length > 0
  ) {
    return food.foodCategory.description.trim();
  }
  if (typeof food.brandedFoodCategory === 'string' && food.brandedFoodCategory.trim().length > 0) {
    return food.brandedFoodCategory.trim();
  }
  if (
    food.wweiaFoodCategory &&
    typeof food.wweiaFoodCategory.wweiaFoodCategoryDescription === 'string' &&
    food.wweiaFoodCategory.wweiaFoodCategoryDescription.trim().length > 0
  ) {
    return food.wweiaFoodCategory.wweiaFoodCategoryDescription.trim();
  }
  return undefined;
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

    // Extract only macros explicitly reported by USDA (never synthesize or default to 0)
    const macros = extractUsdaMacros(food);

    // Create display description - always show as 100g
    const displayDescription = createDisplayDescription(food, gramsServing, macros);

    const isFoundation = food.dataType === 'Foundation';
    const isBranded = food.dataType === 'Branded';
    const isSrLegacy = food.dataType === 'SR Legacy';
    const isSurvey = food.dataType === 'Survey (FNDDS)';
    const isExperimental = food.dataType === 'Experimental';

    return {
      fdcId: food.fdcId,
      description: food.description,
      brandName: food.brandOwner || food.brandName,
      gtinUpc: food.gtinUpc,
      gramsServing,
      displayDescription,
      dataType: food.dataType,
      foodCategory: extractUsdaCategory(food),
      ingredients: extractUsdaIngredients(food),
      isFoundation,
      isBranded,
      isSrLegacy,
      isSurvey,
      isExperimental,
      calories: macros.calories,
      protein: macros.protein,
      fat: macros.fat,
      carbs: macros.carbs,
      sourceUrl: `https://fdc.nal.usda.gov/food-details/${food.fdcId}/nutrients`,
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

    // Convert value to grams (`g`). Special case: Vitamin D IU (#324) has an
    // exact universal conversion (1 IU = 0.025 µg = 2.5e-8 g).
    let converted: number | null;
    if (num === '324' && (nutrient.unitName || '').trim().toLowerCase() === 'iu') {
      converted = cleanGramAmount(nutrient.value * 0.025 * 1e-6);
    } else {
      converted = toGramsMicronutrient(key, nutrient.value, nutrient.unitName || '');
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

interface ExtractedUsdaMacros {
  calories?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
}

/**
 * Extract per-100g macronutrients explicitly reported by USDA.
 * Never fabricates values or defaults missing nutrients to 0:
 *  - `undefined` means the USDA entry has no data for that nutrient.
 *  - `0` means USDA explicitly reported 0.
 */
function extractUsdaMacros(food: UsdaFood): ExtractedUsdaMacros {
  let calories: number | undefined;
  let protein: number | undefined;
  let fat: number | undefined;
  let carbs: number | undefined;

  const hasFoodNutrients = Array.isArray(food.foodNutrients) && food.foodNutrients.length > 0;
  let usedLabelNutrients = false;

  if (hasFoodNutrients) {
    // USDA FDC `foodNutrients` are already normalized per 100g (or 100ml).
    // Foundation Foods may report Energy under 957/958 (Atwater kcal) or 268 (kJ)
    // instead of 208 (kcal), Fat under 298 (Total fat NLEA) instead of 204, and
    // Carbs under 205.2 (by summation) instead of 205.
    let calories208: number | undefined;
    let calories957: number | undefined;
    let calories958: number | undefined;
    let caloriesKj: number | undefined;
    let fat204: number | undefined;
    let fat298: number | undefined;
    let carbs205: number | undefined;
    let carbs2052: number | undefined;

    for (const nutrient of food.foodNutrients) {
      if (nutrient.value == null || !Number.isFinite(nutrient.value)) continue;
      const unitLower = (nutrient.unitName || '').toLowerCase();
      switch (String(nutrient.nutrientNumber)) {
        case '208': // Energy (kcal)
          if (unitLower === 'kcal') {
            calories208 = nutrient.value;
          } else if (unitLower === 'kj' && caloriesKj === undefined) {
            caloriesKj = Math.round((nutrient.value / 4.184) * 10) / 10;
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
        case '268': // Energy (kJ) — exact unit conversion to kcal
          if (unitLower === 'kj') {
            caloriesKj = Math.round((nutrient.value / 4.184) * 10) / 10;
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
      }
    }

    fat = fat204 ?? fat298;
    carbs = carbs205 ?? carbs2052;
    calories = calories208 ?? calories957 ?? calories958 ?? caloriesKj;
  } else if (food.labelNutrients) {
    // Fallback for branded records that only carry per-serving labelNutrients
    usedLabelNutrients = true;
    const readLabel = (entry?: { value: number }): number | undefined =>
      entry && entry.value != null && Number.isFinite(entry.value) ? entry.value : undefined;

    calories = readLabel(food.labelNutrients.calories);
    protein = readLabel(food.labelNutrients.protein);
    fat = readLabel(food.labelNutrients.fat);
    carbs = readLabel(food.labelNutrients.carbohydrates);
  }

  // Only scale to 100g when values came from per-serving labelNutrients.
  // foodNutrients from USDA FDC are already normalized per 100g.
  // If labelNutrients cannot be converted to a gram serving, do not mislabel
  // per-serving values as per 100g.
  if (usedLabelNutrients) {
    const servingGrams =
      food.servingSize && food.servingSizeUnit
        ? convertToGrams(food.servingSize, food.servingSizeUnit)
        : null;
    if (!servingGrams || servingGrams <= 0) {
      return {};
    }
    if (servingGrams !== 100) {
      const scaleFactor = 100 / servingGrams;
      if (calories !== undefined) calories = Math.round(calories * scaleFactor * 10) / 10;
      if (protein !== undefined) protein = Math.round(protein * scaleFactor * 100) / 100;
      if (fat !== undefined) fat = Math.round(fat * scaleFactor * 100) / 100;
      if (carbs !== undefined) carbs = Math.round(carbs * scaleFactor * 100) / 100;
    }
  }

  return { calories, protein, fat, carbs };
}

/**
 * Enhanced display description creator that reflects only reported nutrition data
 * @param food USDA food item
 * @param _gramsServing Serving size (always 100g)
 * @param macros Extracted per-100g macros (undefined when not reported)
 * @returns string
 */
function createDisplayDescription(
  food: UsdaFood,
  _gramsServing: number,
  macros: ExtractedUsdaMacros
): string {
  try {
    const standardGrams = 100;

    const parts: string[] = [];
    if (macros.calories !== undefined) {
      parts.push(
        `Calories: ${Number.isInteger(macros.calories) ? macros.calories : Math.round(macros.calories * 10) / 10}kcal`
      );
    }
    if (macros.fat !== undefined) {
      parts.push(
        `Fat: ${Number.isInteger(macros.fat) ? macros.fat : Math.round(macros.fat * 100) / 100}g`
      );
    }
    if (macros.carbs !== undefined) {
      parts.push(
        `Carbs: ${Number.isInteger(macros.carbs) ? macros.carbs : Math.round(macros.carbs * 100) / 100}g`
      );
    }
    if (macros.protein !== undefined) {
      parts.push(
        `Protein: ${Number.isInteger(macros.protein) ? macros.protein : Math.round(macros.protein * 100) / 100}g`
      );
    }

    // Enhanced description format with data type indicator
    let typeIndicator = '';
    if (food.dataType === 'Foundation') {
      typeIndicator = ' [Foundation]';
    } else if (food.dataType === 'SR Legacy') {
      typeIndicator = ' [USDA SR]';
    } else if (food.dataType === 'Survey (FNDDS)') {
      typeIndicator = ' [Survey (FNDDS)]';
    } else if (food.dataType === 'Experimental') {
      typeIndicator = ' [Experimental]';
    } else if (food.dataType === 'Branded' && food.brandOwner) {
      typeIndicator = ` [${food.brandOwner}]`;
    } else if (food.dataType === 'Branded') {
      typeIndicator = ' [Branded]';
    }

    return parts.length > 0
      ? `Per ${standardGrams}g - ${parts.join(' | ')}${typeIndicator}`
      : `Per ${standardGrams}g${typeIndicator}`;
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

  // Only convert true mass units; never guess gram weights for volume or count units.
  const conversions: Record<string, number> = {
    g: 1,
    grm: 1,
    gram: 1,
    grams: 1,
    mg: 0.001,
    milligram: 0.001,
    milligrams: 0.001,
    oz: 28.3495,
    ounce: 28.3495,
    ounces: 28.3495,
    lb: 453.592,
    lbs: 453.592,
    pound: 453.592,
    pounds: 453.592,
    kg: 1000,
    kilogram: 1000,
    kilograms: 1000,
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
