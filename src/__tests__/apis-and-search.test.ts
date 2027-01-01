import { TextEncoder } from 'util';
import { webcrypto } from 'crypto';
import { App, requestUrl } from 'obsidian';
import { getUsdaFoodById, searchFoods } from '../core/usda';
import { searchOpenFoodFacts, getOffProductDetails } from '../core/openFoodFacts';
import { fetchFatSecretFoodById, fetchFoodData } from '../core/api';
import {
  parseFoodIdQuery,
  searchAllSources,
  searchById,
  searchFatSecret,
  searchFoundationFoodsOnly,
  searchUsda,
} from '../core/search';
import { searchByBarcode } from '../core/barcodeSearch';
import {
  buildFuseIndex,
  fuseSearch,
  clearAllIndexes,
  generateSearchVariants,
  unifiedResultToFoodDoc,
} from '../core/fuseSearch';

const mockRequestUrl = requestUrl as unknown as jest.Mock<
  Promise<unknown>,
  [{ url: string; body?: string }]
>;
const mockApp = {} as App;

beforeEach(() => {
  mockRequestUrl.mockReset();
  clearAllIndexes();
});

describe('USDA FoodData Central API (src/core/usda.ts)', () => {
  test('does NOT double-scale Branded foodNutrients (already per 100g) and captures gtinUpc & 1-based page', async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: [
          {
            fdcId: 123456,
            description: 'BRANDED GRANOLA BAR',
            dataType: 'Branded',
            brandName: 'Acme',
            gtinUpc: '012345678905',
            servingSize: 40,
            servingSizeUnit: 'grm',
            foodNutrients: [
              {
                nutrientId: 1008,
                nutrientName: 'Energy',
                nutrientNumber: '208',
                unitName: 'KCAL',
                value: 450,
              },
              {
                nutrientId: 1003,
                nutrientName: 'Protein',
                nutrientNumber: '203',
                unitName: 'G',
                value: 10,
              },
              {
                nutrientId: 1004,
                nutrientName: 'Total lipid (fat)',
                nutrientNumber: '204',
                unitName: 'G',
                value: 18,
              },
              {
                nutrientId: 1005,
                nutrientName: 'Carbohydrate',
                nutrientNumber: '205',
                unitName: 'G',
                value: 62,
              },
            ],
          },
        ],
        totalHits: 1,
        currentPage: 1,
        totalPages: 1,
      },
    });

    const results = await searchFoods(mockApp, 'granola', 0, 20, 'test-key', ['Branded']);
    expect(mockRequestUrl).toHaveBeenCalledTimes(1);
    const reqArg = mockRequestUrl.mock.calls[0][0];
    const body = JSON.parse(reqArg.body || '{}') as { pageNumber: number; dataType: string[] };
    expect(body.pageNumber).toBe(1);
    expect(body.dataType).toEqual(['Branded']);

    expect(results).toHaveLength(1);
    expect(results[0].gtinUpc).toBe('012345678905');
    expect(results[0].sourceUrl).toBe('https://fdc.nal.usda.gov/food-details/123456/nutrients');
    // Must stay 450 kcal / 100g (NOT double-scaled by 100/40 = 1125 kcal!)
    expect(results[0].displayDescription).toContain('Calories: 450kcal');
    expect(results[0].displayDescription).toContain('Protein: 10g');
  });

  test('scales per-serving labelNutrients to 100g when foodNutrients are absent', async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: [
          {
            fdcId: 654321,
            description: 'LABEL ONLY SNACK',
            dataType: 'Branded',
            servingSize: 50,
            servingSizeUnit: 'grm',
            foodNutrients: [],
            labelNutrients: {
              calories: { value: 200 },
              protein: { value: 5 },
              fat: { value: 8 },
              carbohydrates: { value: 25 },
            },
          },
        ],
        totalHits: 1,
        currentPage: 1,
        totalPages: 1,
      },
    });

    const results = await searchFoods(mockApp, 'snack', 0, 10, 'test-key');
    expect(results).toHaveLength(1);
    expect(results[0].displayDescription).toContain('Calories: 400kcal');
    expect(results[0].displayDescription).toContain('Protein: 10g');
  });

  test('extracts Foundation Food calories from Atwater 957/958 or kJ 268 when 208 is absent', async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: [
          {
            fdcId: 1750340,
            description: 'Apples, fuji, with skin, raw',
            dataType: 'Foundation',
            foodNutrients: [
              {
                nutrientId: 2047,
                nutrientName: 'Energy (Atwater General Factors)',
                nutrientNumber: '957',
                unitName: 'KCAL',
                value: 65,
              },
              {
                nutrientId: 1003,
                nutrientName: 'Protein',
                nutrientNumber: '203',
                unitName: 'G',
                value: 0.15,
              },
              {
                nutrientId: 1004,
                nutrientName: 'Total lipid (fat)',
                nutrientNumber: '204',
                unitName: 'G',
                value: 0.16,
              },
              {
                nutrientId: 1005,
                nutrientName: 'Carbohydrate, by difference',
                nutrientNumber: '205',
                unitName: 'G',
                value: 15.7,
              },
            ],
          },
        ],
        totalHits: 1,
        currentPage: 1,
        totalPages: 1,
      },
    });

    const results = await searchFoods(mockApp, 'apple', 0, 10, 'test-key', ['Foundation']);
    expect(results).toHaveLength(1);
    expect(results[0].displayDescription).toContain('Calories: 65kcal');
  });

  test('maps Foundation #298 NLEA fat & micronutrients without fabricating missing calories, protein, or carbs', async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: [
          {
            fdcId: 1750351,
            description: 'Oil, olive, extra light',
            dataType: 'Foundation',
            foodNutrients: [
              {
                nutrientId: 1085,
                nutrientName: 'Total fat (NLEA)',
                nutrientNumber: '298',
                unitName: 'G',
                value: 92.9356,
              },
              {
                nutrientId: 2000,
                nutrientName: 'Sugars, Total',
                nutrientNumber: '269.3',
                unitName: 'G',
                value: 15.8,
              },
              {
                nutrientId: 2033,
                nutrientName: 'Total dietary fiber (AOAC 2011.25)',
                nutrientNumber: '293',
                unitName: 'G',
                value: 2.02,
              },
              {
                nutrientId: 1102,
                nutrientName: 'Molybdenum, Mo',
                nutrientNumber: '316',
                unitName: 'UG',
                value: 36.13,
              },
              {
                nutrientId: 1110,
                nutrientName: 'Vitamin D (D2 + D3), International Units',
                nutrientNumber: '324',
                unitName: 'IU',
                value: 400,
              },
              {
                nutrientId: 2068,
                nutrientName: 'Vitamin E',
                nutrientNumber: '959',
                unitName: 'MG',
                value: 0.3,
              },
              {
                nutrientId: 1183,
                nutrientName: 'Vitamin K (Menaquinone-4)',
                nutrientNumber: '428',
                unitName: 'UG',
                value: 3.1,
              },
              {
                nutrientId: 1051,
                nutrientName: 'Water',
                nutrientNumber: '255',
                unitName: 'G',
                value: 86.5,
              },
              {
                nutrientId: 1007,
                nutrientName: 'Ash',
                nutrientNumber: '207',
                unitName: 'G',
                value: 0.28,
              },
              {
                nutrientId: 1018,
                nutrientName: 'Alcohol, ethyl',
                nutrientNumber: '221',
                unitName: 'G',
                value: 10.6,
              },
            ],
          },
        ],
        totalHits: 1,
        currentPage: 1,
        totalPages: 1,
      },
    });

    const results = await searchFoods(mockApp, 'olive oil', 0, 10, 'test-key', ['Foundation']);
    expect(results).toHaveLength(1);
    expect(results[0].fat).toBeCloseTo(92.9356, 4);
    // Must NEVER fabricate calories (Atwater 4P+9F+4C), default missing protein to 0, or treat sugars as total carbs
    expect(results[0].calories).toBeUndefined();
    expect(results[0].protein).toBeUndefined();
    expect(results[0].carbs).toBeUndefined();
    expect(results[0].displayDescription).toBe('Per 100g - Fat: 92.94g [Foundation]');
    expect(results[0].displayDescription).not.toContain('N/A');
    expect(results[0].displayDescription).not.toContain('Calories:');
    expect(results[0].displayDescription).not.toContain('Carbs:');
    expect(results[0].displayDescription).not.toContain('Protein:');
    expect(results[0].micronutrients?.sugar).toBeCloseTo(15.8, 6);
    expect(results[0].micronutrients?.fiber).toBeCloseTo(2.02, 6);
    expect(results[0].micronutrients?.molybdenum).toBeCloseTo(0.00003613, 10); // 36.13 µg -> g
    expect(results[0].micronutrients?.vitamin_d).toBeCloseTo(0.00001, 10); // 400 IU = 10 µg -> g
    expect(results[0].micronutrients?.vitamin_e).toBeCloseTo(0.0003, 10); // 0.3 mg -> g
    expect(results[0].micronutrients?.vitamin_k).toBeCloseTo(0.0000031, 10); // 3.1 µg -> g
    expect(results[0].micronutrients?.water).toBeCloseTo(86.5, 6);
    expect(results[0].micronutrients?.ash).toBeCloseTo(0.28, 6);
    expect(results[0].micronutrients?.alcohol).toBeCloseTo(10.6, 6);
  });

  test('supports Survey (FNDDS) with explicit 0 carbs and Experimental foods with empty nutrients', async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: [
          {
            fdcId: 2705964,
            description: 'Chicken breast, rotisserie, skin not eaten',
            dataType: 'Survey (FNDDS)',
            foodNutrients: [
              {
                nutrientId: 1008,
                nutrientName: 'Energy',
                nutrientNumber: '208',
                unitName: 'KCAL',
                value: 144,
              },
              {
                nutrientId: 1003,
                nutrientName: 'Protein',
                nutrientNumber: '203',
                unitName: 'G',
                value: 28.04,
              },
              {
                nutrientId: 1004,
                nutrientName: 'Total lipid (fat)',
                nutrientNumber: '204',
                unitName: 'G',
                value: 3.57,
              },
              {
                nutrientId: 1005,
                nutrientName: 'Carbohydrate, by difference',
                nutrientNumber: '205',
                unitName: 'G',
                value: 0,
              },
            ],
          },
        ],
        totalHits: 1,
        currentPage: 1,
        totalPages: 1,
      },
    });

    const fndds = await searchFoods(mockApp, 'chicken', 0, 10, 'test-key', ['Survey (FNDDS)']);
    expect(fndds).toHaveLength(1);
    expect(fndds[0].isSurvey).toBe(true);
    expect(fndds[0].calories).toBe(144);
    expect(fndds[0].protein).toBe(28.04);
    expect(fndds[0].fat).toBe(3.57);
    expect(fndds[0].carbs).toBe(0); // Explicit 0 MUST be preserved
    expect(fndds[0].displayDescription).toContain('Carbs: 0g');
    expect(fndds[0].displayDescription).toContain('[Survey (FNDDS)]');

    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: [
          {
            fdcId: 2715733,
            description: 'A comprehensive characterization of phenolics in honey',
            dataType: 'Experimental',
            foodNutrients: [],
          },
        ],
        totalHits: 1,
        currentPage: 1,
        totalPages: 1,
      },
    });

    const exp = await searchFoods(mockApp, 'honey', 0, 10, 'test-key', ['Experimental']);
    expect(exp).toHaveLength(1);
    expect(exp[0].isExperimental).toBe(true);
    expect(exp[0].calories).toBeUndefined();
    expect(exp[0].protein).toBeUndefined();
    expect(exp[0].fat).toBeUndefined();
    expect(exp[0].carbs).toBeUndefined();
    expect(exp[0].displayDescription).toBe('Per 100g [Experimental]');
    expect(exp[0].displayDescription).not.toContain('N/A');
  });
});

describe('Open Food Facts API (src/core/openFoodFacts.ts)', () => {
  test('converts energy-kj_100g to kcal and rates 0-macro complete items accurately', async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        status: 1,
        product: {
          code: '0000111122223',
          product_name: 'Pure Olive Oil',
          brands: 'TestOil',
          completeness: 0.75,
          nutriments: {
            'energy-kj_100g': 3700,
            proteins_100g: 0,
            fat_100g: 100,
            carbohydrates_100g: 0,
          },
        },
      },
    });

    const product = await getOffProductDetails(mockApp, '0000111122223', 'en');
    expect(product).not.toBeNull();
    expect(product?.sourceUrl).toBe('https://world.openfoodfacts.org/product/0000111122223');
    expect(product?.displayDescription).toContain('Calories: 884kcal');
    expect(product?.dataQuality).toBe('high');
  });

  test('throwOnError propagates network failures for Test Connection', async () => {
    mockRequestUrl.mockRejectedValue(new Error('Network down'));
    await expect(
      searchOpenFoodFacts(mockApp, 'apple', 0, 1, 'en', { throwOnError: true })
    ).rejects.toThrow();
  });

  test('preserves undefined for missing OFF macros and keeps explicit 0-calorie items (e.g. water)', async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        status: 1,
        product: {
          code: '0000000000001',
          product_name: 'Sparkling Water',
          nutriments: {
            'energy-kcal_100g': 0,
            proteins_100g: 0,
            fat_100g: 0,
            carbohydrates_100g: 0,
          },
        },
      },
    });
    const water = await getOffProductDetails(mockApp, '0000000000001', 'en');
    expect(water).not.toBeNull();
    expect(water?.calories).toBe(0);
    expect(water?.protein).toBe(0);

    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        status: 1,
        product: {
          code: '0000000000002',
          product_name: 'Partial Product',
          nutriments: {
            fat_100g: 12.5,
          },
        },
      },
    });
    const partial = await getOffProductDetails(mockApp, '0000000000002', 'en');
    expect(partial).not.toBeNull();
    expect(partial?.fat).toBe(12.5);
    expect(partial?.calories).toBeUndefined();
    expect(partial?.protein).toBeUndefined();
    expect(partial?.carbs).toBeUndefined();
    expect(partial?.displayDescription).toBe('Per 100g - Fat: 12.5g [Open Food Facts]');
    expect(partial?.displayDescription).not.toContain('N/A');
  });
});

describe('FatSecret OAuth & Search (src/core/api.ts & src/core/search.ts)', () => {
  test("RFC 5849 encodes special characters (! ' ( ) *) in FatSecret queries", async () => {
    const win = window as unknown as { TextEncoder?: unknown; crypto?: unknown };
    if (!win.TextEncoder) {
      Object.defineProperty(window, 'TextEncoder', { value: TextEncoder, configurable: true });
    }
    Object.defineProperty(window, 'crypto', { value: webcrypto, configurable: true });

    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: {
          food: [
            {
              food_id: '9988',
              food_name: "Ben & Jerry's (Pint)!",
              food_description:
                'Per 100g - Calories: 250kcal | Fat: 14.0g | Carbs: 28.0g | Protein: 4.0g',
            },
          ],
        },
      },
    });

    const items = await fetchFoodData(mockApp, "Ben & Jerry's (Pint)!", 0, 10, 'key', 'secret');
    expect(items).toHaveLength(1);
    const reqUrl = mockRequestUrl.mock.calls[0][0].url;
    expect(reqUrl).toContain('oauth_signature=');

    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: {
          food: [
            {
              food_id: '777',
              food_name: 'Greek Yogurt',
              food_description:
                'Per 100g - Calories: 59kcal | Fat: 0.4g | Carbs: 3.6g | Protein: 10.0g',
            },
          ],
        },
      },
    });

    const fsResults = await searchFatSecret(mockApp, 'yogurt', 0, 10, 'key', 'secret');
    expect(fsResults).toHaveLength(1);
    expect(fsResults[0].id).toBe('fs_777');
    expect(fsResults[0].gramsServing).toBe(100);
  });

  test('normalizes non-100g FatSecret gram servings (e.g. Per 50g) to per 100g', async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: {
          food: [
            {
              food_id: '888',
              food_name: 'Almonds',
              food_url: 'https://foods.fatsecret.com/calories-nutrition/usda/almonds',
              food_description:
                'Per 50g - Calories: 289kcal | Fat: 24.9g | Carbs: 10.8g | Protein: 10.6g',
            },
          ],
        },
      },
    });

    const results = await searchFatSecret(mockApp, 'almonds', 0, 10, 'key', 'secret');
    expect(results).toHaveLength(1);
    expect(results[0].gramsServing).toBe(100);
    expect(results[0].sourceUrl).toBe(
      'https://foods.fatsecret.com/calories-nutrition/usda/almonds'
    );
    expect(results[0].calories).toBe(578);
    expect(results[0].fat).toBe(49.8);
    expect(results[0].carbs).toBe(21.6);
    expect(results[0].protein).toBe(21.2);
    expect(results[0].description).toBe(
      'Per 100g - Calories: 578kcal | Fat: 49.8g | Carbs: 21.6g | Protein: 21.2g'
    );
  });

  test('searchFoundationFoodsOnly preserves micronutrients and requests Foundation dataType', async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: [
          {
            fdcId: 111,
            description: 'Spinach, raw',
            dataType: 'Foundation',
            foodNutrients: [
              {
                nutrientId: 1008,
                nutrientName: 'Energy',
                nutrientNumber: '208',
                unitName: 'KCAL',
                value: 23,
              },
              {
                nutrientId: 1003,
                nutrientName: 'Protein',
                nutrientNumber: '203',
                unitName: 'G',
                value: 2.9,
              },
              {
                nutrientId: 1004,
                nutrientName: 'Total lipid (fat)',
                nutrientNumber: '204',
                unitName: 'G',
                value: 0.4,
              },
              {
                nutrientId: 1005,
                nutrientName: 'Carbohydrate',
                nutrientNumber: '205',
                unitName: 'G',
                value: 3.6,
              },
              {
                nutrientId: 1089,
                nutrientName: 'Iron',
                nutrientNumber: '303',
                unitName: 'MG',
                value: 2.7,
              },
            ],
          },
        ],
        totalHits: 1,
        currentPage: 1,
        totalPages: 1,
      },
    });

    const res = await searchFoundationFoodsOnly(mockApp, 'spinach', 10, 'key');
    expect(res).toHaveLength(1);
    expect(res[0].micronutrients?.iron).toBeCloseTo(0.0027, 6); // 2.7 mg -> g
  });

  test('deduplication preserves non-ASCII food names (Unicode-aware)', async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        count: 2,
        page: 1,
        page_count: 1,
        page_size: 20,
        products: [
          {
            code: '111',
            product_name: 'Творог',
            nutriments: {
              'energy-kcal_100g': 120,
              proteins_100g: 18,
              fat_100g: 5,
              carbohydrates_100g: 3,
            },
          },
          {
            code: '222',
            product_name: 'Сметана',
            nutriments: {
              'energy-kcal_100g': 200,
              proteins_100g: 3,
              fat_100g: 20,
              carbohydrates_100g: 3,
            },
          },
        ],
      },
    });

    const res = await searchAllSources(
      mockApp,
      'молоко',
      0,
      20,
      {
        fatSecret: { enabled: false, apiKey: '', apiSecret: '' },
        usda: { enabled: false, apiKey: '' },
        openFoodFacts: { enabled: true },
      },
      'ru'
    );
    expect(res).toHaveLength(2);
  });
});

describe('Barcode search & Fuse.js search', () => {
  test('searchByBarcode requires exact barcode match and never returns unrelated text search item', async () => {
    mockRequestUrl.mockImplementation((req: { url: string }) => {
      if (req.url.includes('/api/v2/product/')) {
        return Promise.resolve({ status: 200, json: { status: 0 } });
      }
      return Promise.resolve({
        status: 200,
        json: {
          count: 1,
          page: 1,
          page_count: 1,
          page_size: 5,
          products: [
            {
              code: '9999999999999',
              product_name: 'Unrelated Product',
              nutriments: {
                'energy-kcal_100g': 100,
                proteins_100g: 1,
                fat_100g: 1,
                carbohydrates_100g: 20,
              },
            },
          ],
        },
      });
    });

    const results = await searchByBarcode(mockApp, '3017620422003', {
      openFoodFacts: { enabled: true },
      usda: { enabled: false, apiKey: '' },
    });
    expect(results).toEqual([]);
  });

  test('generateSearchVariants reaches ies/es/s branches and fuseSearch ignores < 2 char queries', () => {
    const berryVariants = generateSearchVariants('berries');
    expect(berryVariants).toContain('berry');

    const tomatoVariants = generateSearchVariants('tomatoes');
    expect(tomatoVariants).toContain('tomato');

    const doc = unifiedResultToFoodDoc({
      id: 'usda_1',
      name: 'Apple',
      description: 'Per 100g - Calories: 52kcal',
      gramsServing: 100,
      source: 'usda',
      raw: {},
    });
    buildFuseIndex('all', [doc]);
    expect(fuseSearch('all', 'a')).toEqual([]);
    expect(fuseSearch('all', 'app')).toHaveLength(1);
  });

  test('extracts ingredients for USDA Branded, USDA Survey (FNDDS), and regional Open Food Facts products', async () => {
    // 1. USDA Branded search -> ingredients & categories flow into UnifiedFoodResult
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: [
          {
            fdcId: 2511625,
            description: 'OREO CEREAL',
            dataType: 'Branded',
            brandOwner: 'Post Consumer Brands, LLC',
            foodCategory: 'Cereal',
            ingredients: 'CORN FLOUR, SUGAR, WHOLE GRAIN OAT FLOUR, COCOA.',
            foodNutrients: [
              {
                nutrientId: 1008,
                nutrientName: 'Energy',
                nutrientNumber: '208',
                unitName: 'KCAL',
                value: 400,
              },
              {
                nutrientId: 1003,
                nutrientName: 'Protein',
                nutrientNumber: '203',
                unitName: 'G',
                value: 5.5,
              },
              {
                nutrientId: 1004,
                nutrientName: 'Fat',
                nutrientNumber: '204',
                unitName: 'G',
                value: 5,
              },
              {
                nutrientId: 1005,
                nutrientName: 'Carbs',
                nutrientNumber: '205',
                unitName: 'G',
                value: 84,
              },
            ],
          },
        ],
        totalHits: 1,
        currentPage: 1,
        totalPages: 1,
      },
    });

    const usdaBranded = await searchUsda(mockApp, 'oreo', 0, 10, 'key', ['Branded']);
    expect(usdaBranded).toHaveLength(1);
    expect(usdaBranded[0].ingredients).toBe('CORN FLOUR, SUGAR, WHOLE GRAIN OAT FLOUR, COCOA.');
    expect(usdaBranded[0].categories).toBe('Cereal');
    expect(usdaBranded[0].sourceUrl).toBe(
      'https://fdc.nal.usda.gov/food-details/2511625/nutrients'
    );

    // 2. USDA Survey (FNDDS) search -> finalFoodInputFoods ordered by rank
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        foods: [
          {
            fdcId: 2707850,
            description: 'Bread, fruit',
            dataType: 'Survey (FNDDS)',
            foodCategory: 'Biscuits, muffins, quick breads',
            finalFoodInputFoods: [
              { foodDescription: 'Sugars, brown', rank: 2 },
              { foodDescription: 'Bananas, ripe and slightly ripe, raw', rank: 1 },
              { foodDescription: 'Sugars, brown', rank: 3 },
            ],
            foodNutrients: [
              {
                nutrientId: 1008,
                nutrientName: 'Energy',
                nutrientNumber: '208',
                unitName: 'KCAL',
                value: 320,
              },
            ],
          },
        ],
        totalHits: 1,
        currentPage: 1,
        totalPages: 1,
      },
    });

    const usdaSurvey = await searchUsda(mockApp, 'bread fruit', 0, 10, 'key', ['Survey (FNDDS)']);
    expect(usdaSurvey).toHaveLength(1);
    expect(usdaSurvey[0].ingredients).toBe('Bananas, ripe and slightly ripe, raw; Sugars, brown');
    expect(usdaSurvey[0].categories).toBe('Biscuits, muffins, quick breads');

    // 3. Open Food Facts product with only non-EN/FR/DE/ES localized ingredients (`ingredients_text_it`)
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        status: 1,
        product: {
          code: '8001234567890',
          product_name: 'Pasta al pomodoro',
          ingredients_text_it: 'Semola di grano duro, acqua, pomodoro',
          nutriments: {
            'energy-kcal_100g': 350,
            proteins_100g: 12,
            fat_100g: 1.5,
            carbohydrates_100g: 70,
          },
        },
      },
    });

    const offProduct = await getOffProductDetails(mockApp, '8001234567890', 'en');
    expect(offProduct?.ingredientsText).toBe('Semola di grano duro, acqua, pomodoro');
  });

  test('getUsdaFoodById normalizes nested /fdc/v1/food/{id} nutrients, ingredients, and categories (and ignores Foundation sample inputFoods)', async () => {
    // Branded detail response
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        fdcId: 2511625,
        description: 'OREO CEREAL',
        dataType: 'Branded',
        brandOwner: 'Post Consumer Brands, LLC',
        brandedFoodCategory: 'Cereal',
        ingredients: 'CORN FLOUR, SUGAR',
        foodNutrients: [
          { nutrient: { id: 1008, number: '208', name: 'Energy', unitName: 'kcal' }, amount: 400 },
          { nutrient: { id: 1003, number: '203', name: 'Protein', unitName: 'g' }, amount: 5.5 },
          { nutrient: { id: 1079, number: '291', name: 'Fiber', unitName: 'g' }, amount: 3.3 },
        ],
      },
    });

    const branded = await getUsdaFoodById(mockApp, '2511625', 'test-key');
    expect(branded).not.toBeNull();
    expect(branded?.fdcId).toBe(2511625);
    expect(branded?.calories).toBe(400);
    expect(branded?.protein).toBe(5.5);
    expect(branded?.micronutrients?.fiber).toBe(3.3);
    expect(branded?.ingredients).toBe('CORN FLOUR, SUGAR');
    expect(branded?.foodCategory).toBe('Cereal');
    expect(branded?.sourceUrl).toBe('https://fdc.nal.usda.gov/food-details/2511625/nutrients');

    // Foundation detail response: inputFoods are lab samples, NOT recipe ingredients
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        fdcId: 1750340,
        description: 'Apples, fuji, with skin, raw',
        dataType: 'Foundation',
        foodCategory: { id: 9, description: 'Fruits and Fruit Juices' },
        inputFoods: [{ foodDescription: 'APPLES, FUJI, WITH SKIN, RAW' }],
        foodNutrients: [
          { nutrient: { id: 1008, number: '957', name: 'Energy', unitName: 'kcal' }, amount: 64.7 },
          { nutrient: { id: 1051, number: '255', name: 'Water', unitName: 'g' }, amount: 83.6 },
        ],
      },
    });

    const foundation = await getUsdaFoodById(mockApp, 1750340, 'test-key');
    expect(foundation?.calories).toBe(64.7);
    expect(foundation?.micronutrients?.water).toBe(83.6);
    expect(foundation?.foodCategory).toBe('Fruits and Fruit Juices');
    expect(foundation?.ingredients).toBeUndefined();
  });

  test('fetchFatSecretFoodById normalizes food.get.v4 macros & micronutrients to per 100g', async () => {
    mockRequestUrl.mockResolvedValueOnce({
      status: 200,
      json: {
        food: {
          food_id: '4346687',
          food_name: 'Chocolate Sandwich Cookies',
          brand_name: 'Oreo',
          food_url:
            'https://foods.fatsecret.com/calories-nutrition/oreo/chocolate-sandwich-cookies',
          servings: {
            serving: [
              {
                metric_serving_amount: '50',
                metric_serving_unit: 'g',
                calories: '235',
                protein: '2.5',
                fat: '10',
                carbohydrate: '35',
                fiber: '1.5',
                sodium: '190',
              },
            ],
          },
        },
      },
    });

    const detail = await fetchFatSecretFoodById(mockApp, '4346687', 'k', 's');
    expect(detail).not.toBeNull();
    expect(detail?.foodId).toBe('4346687');
    expect(detail?.name).toBe('Chocolate Sandwich Cookies');
    expect(detail?.brandName).toBe('Oreo');
    expect(detail?.calories).toBe(470);
    expect(detail?.protein).toBe(5);
    expect(detail?.fat).toBe(20);
    expect(detail?.carbs).toBe(70);
    expect(detail?.micronutrients?.fiber).toBe(3);
    expect(detail?.micronutrients?.sodium).toBeCloseTo(0.38, 6);
  });

  test('parseFoodIdQuery and searchById support plain numeric IDs, explicit prefixes, and USDA/OFF URLs', async () => {
    expect(parseFoodIdQuery('1750340')).toEqual({ kind: 'numeric', id: '1750340' });
    expect(parseFoodIdQuery('usda:1750340')).toEqual({
      kind: 'explicit',
      source: 'usda',
      id: '1750340',
    });
    expect(parseFoodIdQuery('fdc_2511625')).toEqual({
      kind: 'explicit',
      source: 'usda',
      id: '2511625',
    });
    expect(parseFoodIdQuery('fs:4346687')).toEqual({
      kind: 'explicit',
      source: 'fatsecret',
      id: '4346687',
    });
    expect(parseFoodIdQuery('fatsecret_35718')).toEqual({
      kind: 'explicit',
      source: 'fatsecret',
      id: '35718',
    });
    expect(parseFoodIdQuery('off:3017620422003')).toEqual({
      kind: 'explicit',
      source: 'openfoodfacts',
      id: '3017620422003',
    });
    expect(parseFoodIdQuery('https://fdc.nal.usda.gov/food-details/1750340/nutrients')).toEqual({
      kind: 'explicit',
      source: 'usda',
      id: '1750340',
    });
    expect(
      parseFoodIdQuery('https://world.openfoodfacts.org/product/3017620422003/nutella-ferrero')
    ).toEqual({
      kind: 'explicit',
      source: 'openfoodfacts',
      id: '3017620422003',
    });
    expect(parseFoodIdQuery('apple fuji')).toBeNull();

    // Parallel numeric ID lookup across USDA + OFF + FatSecret preserves distinct source hits
    mockRequestUrl.mockImplementation(async (req) => {
      if (req.url.includes('api.nal.usda.gov/fdc/v1/food/4346687')) {
        return {
          status: 200,
          json: {
            fdcId: 4346687,
            description: 'USDA Test Food',
            dataType: 'Branded',
            ingredients: 'OATS, WATER',
            foodNutrients: [
              {
                nutrient: { id: 1008, number: '208', name: 'Energy', unitName: 'kcal' },
                amount: 120,
              },
            ],
          },
        };
      }
      if (req.url.includes('platform.fatsecret.com')) {
        return {
          status: 200,
          json: {
            food: {
              food_id: '4346687',
              food_name: 'FatSecret Test Cookie',
              brand_name: 'Oreo',
              servings: {
                serving: {
                  metric_serving_amount: '100',
                  metric_serving_unit: 'g',
                  calories: '480',
                  protein: '4',
                  fat: '20',
                  carbohydrate: '70',
                },
              },
            },
          },
        };
      }
      return { status: 404, json: { status: 0 } };
    });

    const parsed = parseFoodIdQuery('4346687');
    if (!parsed) throw new Error('Expected numeric ID query to parse');
    const hits = await searchById(
      mockApp,
      parsed,
      {
        usda: { enabled: true, apiKey: 'u-key' },
        fatSecret: { enabled: true, apiKey: 'f-key', apiSecret: 'f-sec' },
        openFoodFacts: { enabled: true },
      },
      'en'
    );
    expect(hits.map((h) => h.id)).toEqual(['usda_4346687', 'fs_4346687']);
    expect(hits[0].ingredients).toBe('OATS, WATER');
    expect(hits[1].brandName).toBe('Oreo');
  });
});
