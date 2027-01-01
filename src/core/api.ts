import { App, requestUrl } from 'obsidian';
import { extractServingSize } from '../utils';
import { toGramsMicronutrient } from '../utils/nutrition/micronutrients';
/*
 * API Integration for Macros Plugin
 * -------------------------------------------
 * Handles API calls to the FatSecret platform.
 * This module:
 *  - Constructs OAuth-signed requests using direct requestUrl method.
 *  - Fetches food data using user-provided search terms.
 *  - Filters and processes API responses to ensure valid serving sizes (in grams).
 *  - Fetches detailed per-serving micronutrient data via food.get.v4.
 */

export interface FoodItem {
  food_id?: string;
  food_name: string;
  brand_name?: string;
  food_type?: string;
  food_description: string;
  food_url?: string;
}

/** Shape of the FatSecret error object returned on failed requests. */
interface FatSecretError {
  code?: string;
  message?: string;
}

/** Response shape for the `foods.search` endpoint. */
interface FatSecretFoodsSearchResponse {
  error?: FatSecretError;
  foods?: {
    food?: FoodItem | FoodItem[];
  };
}

/**
 * A single FatSecret serving node. Known fields are typed explicitly; the
 * index signature covers the per-serving micronutrient fields (all reported as
 * strings) listed in FATSECRET_FIELD_TO_KEY.
 */
interface FatSecretServing {
  metric_serving_unit?: string;
  metric_serving_amount?: string;
  [field: string]: string | undefined;
}

/** Response shape for the `food.get.v4` endpoint. */
interface FatSecretFoodGetResponse {
  error?: FatSecretError;
  food?: {
    food_id?: string;
    food_name?: string;
    brand_name?: string;
    food_type?: string;
    food_url?: string;
    food_sub_categories?: {
      food_sub_category?: string | string[];
    };
    food_images?: {
      food_image?: Array<{ image_url?: string }> | { image_url?: string };
    };
    servings?: {
      serving?: FatSecretServing | FatSecretServing[];
    };
  };
}

/**
 * Mapping of FatSecret serving micronutrient fields to canonical keys, with the
 * unit FatSecret reports each field in. Values are converted into each
 * nutrient's canonical unit (most already match).
 */
const FATSECRET_FIELD_TO_KEY: Record<string, { key: string; unit: string }> = {
  vitamin_a: { key: 'vitamin_a', unit: 'µg' },
  vitamin_c: { key: 'vitamin_c', unit: 'mg' },
  vitamin_d: { key: 'vitamin_d', unit: 'µg' },
  calcium: { key: 'calcium', unit: 'mg' },
  iron: { key: 'iron', unit: 'mg' },
  potassium: { key: 'potassium', unit: 'mg' },
  sodium: { key: 'sodium', unit: 'mg' },
  fiber: { key: 'fiber', unit: 'g' },
  sugar: { key: 'sugar', unit: 'g' },
  added_sugars: { key: 'added_sugar', unit: 'g' },
  saturated_fat: { key: 'saturated_fat', unit: 'g' },
  cholesterol: { key: 'cholesterol', unit: 'mg' },
  caffeine: { key: 'caffeine', unit: 'mg' },
};

/**
 * RFC 5849 §3.6 percent-encoding for OAuth 1.0a signature generation.
 * Unlike encodeURIComponent, also encodes `!`, `'`, `(`, `)`, and `*`.
 */
function oauthPercentEncode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

/**
 * Compute an HMAC-SHA1 signature of `message` keyed by `key` and return it
 * Base64-encoded, using the built-in Web Crypto API (replaces crypto-js).
 */
async function hmacSha1Base64(message: string, key: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(key),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sigBuffer = await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(message));
  const bytes = new Uint8Array(sigBuffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Parse a convertible mass serving weight in grams from a FatSecret `food_description`
 * string (e.g. "Per 100g - ...", "Per 1 oz - ...", "Per 1 serving (28g) - ...").
 */
export function parseFatSecretDescriptionGrams(description: string): number | null {
  if (!description) return null;
  const direct = description.match(
    /Per\s*(\d+(?:\.\d+)?)\s*(g|grams?|oz|ounces?|lb|lbs|pounds?|kg|kilograms?)\b/i
  );
  if (direct) {
    const amount = parseFloat(direct[1]);
    const unit = direct[2].toLowerCase();
    if (!Number.isFinite(amount) || amount <= 0) return null;
    if (unit === 'g' || unit.startsWith('gram')) return amount;
    if (unit === 'oz' || unit.startsWith('ounce')) return amount * 28.3495;
    if (unit === 'lb' || unit === 'lbs' || unit.startsWith('pound')) return amount * 453.592;
    if (unit === 'kg' || unit.startsWith('kilogram')) return amount * 1000;
  }
  const prefix = description.split(' - ')[0] || description;
  const paren = prefix.match(/\((\d+(?:\.\d+)?)\s*(g|grams?|oz|ounces?)\)/i);
  if (paren) {
    const amount = parseFloat(paren[1]);
    const unit = paren[2].toLowerCase();
    if (!Number.isFinite(amount) || amount <= 0) return null;
    return unit === 'g' || unit.startsWith('gram') ? amount : amount * 28.3495;
  }
  const extracted = extractServingSize(description);
  if (extracted.toLowerCase().endsWith('g')) {
    const n = parseFloat(extracted);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

export async function fetchFoodData(
  app: App,
  foodName: string,
  pageNumber: number,
  maxResults: number,
  apiKey: string,
  apiSecret: string
): Promise<FoodItem[]> {
  try {
    const fullUrl = await buildSignedFatSecretUrl(
      {
        method: 'foods.search',
        search_expression: foodName,
        page_number: pageNumber.toString(),
        max_results: maxResults.toString(),
      },
      apiKey,
      apiSecret
    );

    const response = await requestUrl({ url: fullUrl, method: 'GET' });
    if (response.status !== 200 || !response.json) {
      return [];
    }
    const json = response.json as FatSecretFoodsSearchResponse;

    if (json?.error) {
      console.error('FatSecret API error:', json.error.code, json.error.message);
      return [];
    }

    const foods = json?.foods?.food;
    if (foods) {
      const list = Array.isArray(foods) ? foods : [foods];
      return list.filter((food) => parseFatSecretDescriptionGrams(food.food_description) !== null);
    }
    return [];
  } catch (error) {
    console.error('Error fetching food data:', error);
    return [];
  }
}

// Generate a cryptographically random nonce string
function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Build an OAuth 1.0 (HMAC-SHA1) signed FatSecret REST URL for the given
 * method-specific parameters.
 */
async function buildSignedFatSecretUrl(
  methodParams: Record<string, string>,
  apiKey: string,
  apiSecret: string
): Promise<string> {
  const baseUrl = 'https://platform.fatsecret.com/rest/server.api';
  const params: Record<string, string> = {
    format: 'json',
    ...methodParams,
    oauth_consumer_key: apiKey,
    oauth_nonce: generateNonce(),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_version: '1.0',
  };

  const sortedParamKeys = Object.keys(params).sort();
  const paramString = sortedParamKeys
    .map((key) => `${oauthPercentEncode(key)}=${oauthPercentEncode(params[key])}`)
    .join('&');

  const signatureBaseString = [
    'GET',
    oauthPercentEncode(baseUrl),
    oauthPercentEncode(paramString),
  ].join('&');

  const signingKey = `${oauthPercentEncode(apiSecret)}&`;
  const signature = await hmacSha1Base64(signatureBaseString, signingKey);

  const urlParams = new URLSearchParams();
  Object.entries({ ...params, oauth_signature: signature }).forEach(([key, value]) => {
    urlParams.append(key, String(value));
  });

  return `${baseUrl}?${urlParams.toString()}`;
}

/**
 * Result of a FatSecret detail lookup: canonical micronutrient amounts plus the
 * grams the amounts correspond to (so callers can normalise to their own
 * serving size).
 */
export interface FatSecretMicronutrients {
  /** Grams of food the amounts below represent (e.g. 100). */
  servingGrams: number;
  /** Canonical micronutrient key -> amount in grams (`g`). */
  micronutrients: Record<string, number>;
}

/**
 * Detailed FatSecret food returned by direct `food.get.v4` ID lookup,
 * with per-100g macros and micronutrients already extracted.
 */
export interface FatSecretFoodDetail {
  foodId: string;
  name: string;
  brandName?: string;
  categories?: string;
  imageUrl?: string;
  foodUrl?: string;
  gramsServing: number;
  description: string;
  calories?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  micronutrients?: Record<string, number>;
  raw: unknown;
}

/** Pick the most suitable mass-based serving and return its gram weight. */
function pickMassServing(
  servings: FatSecretServing[]
): { serving: FatSecretServing; grams: number } | null {
  const massServings = servings
    .map((s) => {
      const unit = (s?.metric_serving_unit ?? '').toLowerCase().trim();
      const amount = parseFloat(s?.metric_serving_amount ?? '');
      if (!Number.isFinite(amount) || amount <= 0) return null;
      if (unit === 'g' || unit === 'gram' || unit === 'grams') {
        return { serving: s, grams: amount, exact100: amount === 100 };
      }
      if (unit === 'mg' || unit === 'milligram' || unit === 'milligrams') {
        return { serving: s, grams: amount * 0.001, exact100: false };
      }
      if (unit === 'oz' || unit === 'ounce' || unit === 'ounces') {
        return { serving: s, grams: amount * 28.3495, exact100: false };
      }
      if (unit === 'lb' || unit === 'lbs' || unit === 'pound' || unit === 'pounds') {
        return { serving: s, grams: amount * 453.592, exact100: false };
      }
      if (unit === 'kg' || unit === 'kilogram' || unit === 'kilograms') {
        return { serving: s, grams: amount * 1000, exact100: false };
      }
      return null;
    })
    .filter(
      (x): x is { serving: FatSecretServing; grams: number; exact100: boolean } => x !== null
    );

  if (massServings.length === 0) return null;
  const hundred = massServings.find((x) => x.exact100);
  const picked = hundred || massServings[0];
  return { serving: picked.serving, grams: picked.grams };
}

/**
 * Fetch a single FatSecret food directly by its numeric `food_id` via
 * `food.get.v4`, normalized to per 100g (macros + micronutrients).
 */
export async function fetchFatSecretFoodById(
  _app: App,
  foodId: string,
  apiKey: string,
  apiSecret: string
): Promise<FatSecretFoodDetail | null> {
  const cleanId = foodId.trim();
  if (!/^\d+$/.test(cleanId) || !apiKey || !apiSecret) {
    return null;
  }

  try {
    const url = await buildSignedFatSecretUrl(
      { method: 'food.get.v4', food_id: cleanId },
      apiKey,
      apiSecret
    );

    const response = await requestUrl({ url, method: 'GET' });
    if (response.status !== 200 || !response.json) {
      return null;
    }
    const json = response.json as FatSecretFoodGetResponse;
    if (!json || json.error || !json.food || !json.food.food_name) {
      return null;
    }

    const food = json.food;
    const servingsNode = food.servings?.serving;
    const servings: FatSecretServing[] = servingsNode
      ? Array.isArray(servingsNode)
        ? servingsNode
        : [servingsNode]
      : [];

    const picked = pickMassServing(servings);

    let calories: number | undefined;
    let protein: number | undefined;
    let fat: number | undefined;
    let carbs: number | undefined;
    const micronutrients: Record<string, number> = {};

    if (picked) {
      const { serving, grams } = picked;
      const scaleTo100g = 100 / grams;

      const parseScaled = (raw: string | undefined, decimals: number): number | undefined => {
        if (raw == null || raw === '') return undefined;
        const n = parseFloat(raw);
        if (!Number.isFinite(n) || n < 0) return undefined;
        const factor = Math.pow(10, decimals);
        return Math.round(n * scaleTo100g * factor) / factor;
      };

      calories = parseScaled(serving.calories, 1);
      fat = parseScaled(serving.fat, 2);
      carbs = parseScaled(serving.carbohydrate, 2);
      protein = parseScaled(serving.protein, 2);

      for (const [field, { key, unit }] of Object.entries(FATSECRET_FIELD_TO_KEY)) {
        const rawVal = serving[field];
        if (rawVal == null || rawVal === '') continue;
        const value = parseFloat(rawVal);
        if (!Number.isFinite(value) || value < 0) continue;
        const converted = toGramsMicronutrient(key, value * scaleTo100g, unit);
        if (converted != null) {
          micronutrients[key] = converted;
        }
      }
    }

    const subCatsRaw = food.food_sub_categories?.food_sub_category;
    const categories = Array.isArray(subCatsRaw)
      ? subCatsRaw
          .map((s) => s.trim())
          .filter(Boolean)
          .join(', ') || undefined
      : typeof subCatsRaw === 'string'
        ? subCatsRaw.trim() || undefined
        : undefined;

    const imagesRaw = food.food_images?.food_image;
    const imageUrl = Array.isArray(imagesRaw)
      ? imagesRaw.find((img) => img?.image_url)?.image_url
      : imagesRaw?.image_url;

    const descParts: string[] = [];
    if (calories !== undefined) descParts.push(`Calories: ${calories}kcal`);
    if (fat !== undefined) descParts.push(`Fat: ${fat}g`);
    if (carbs !== undefined) descParts.push(`Carbs: ${carbs}g`);
    if (protein !== undefined) descParts.push(`Protein: ${protein}g`);
    const description = descParts.length > 0 ? `Per 100g - ${descParts.join(' | ')}` : 'Per 100g';

    return {
      foodId: String(food.food_id || cleanId),
      name: food.food_name,
      brandName: food.brand_name?.trim() || undefined,
      categories,
      imageUrl,
      foodUrl: food.food_url,
      gramsServing: 100,
      description,
      calories,
      protein,
      fat,
      carbs,
      micronutrients: Object.keys(micronutrients).length > 0 ? micronutrients : undefined,
      raw: {
        food_id: String(food.food_id || cleanId),
        food_name: food.food_name,
        brand_name: food.brand_name,
        food_description: description,
        food_url: food.food_url,
      },
    };
  } catch (error) {
    console.error('Error fetching FatSecret food by ID:', error);
    return null;
  }
}

/**
 * Fetch detailed micronutrient data for a single FatSecret food via
 * `food.get.v4`, normalised to a 100g serving when possible.
 */
export async function fetchFatSecretMicronutrients(
  app: App,
  foodId: string,
  apiKey: string,
  apiSecret: string
): Promise<FatSecretMicronutrients | null> {
  try {
    const url = await buildSignedFatSecretUrl(
      { method: 'food.get.v4', food_id: foodId },
      apiKey,
      apiSecret
    );

    const response = await requestUrl({ url, method: 'GET' });
    if (response.status !== 200 || !response.json) return null;
    const json = response.json as FatSecretFoodGetResponse;
    if (!json || json.error) return null;

    const servingsNode = json.food?.servings?.serving;
    if (!servingsNode) return null;

    const servings: FatSecretServing[] = Array.isArray(servingsNode)
      ? servingsNode
      : [servingsNode];
    const picked = pickMassServing(servings);
    if (!picked) return null;

    const scaleTo100g = 100 / picked.grams;

    const micronutrients: Record<string, number> = {};
    for (const [field, { key, unit }] of Object.entries(FATSECRET_FIELD_TO_KEY)) {
      const raw = picked.serving[field];
      if (raw == null || raw === '') continue;
      const value = parseFloat(raw);
      if (!Number.isFinite(value) || value < 0) continue;

      const converted = toGramsMicronutrient(key, value * scaleTo100g, unit);
      if (converted == null) continue;
      micronutrients[key] = converted;
    }

    if (Object.keys(micronutrients).length === 0) return null;

    return { servingGrams: 100, micronutrients };
  } catch (error) {
    console.error('Error fetching FatSecret micronutrients:', error);
    return null;
  }
}
