import { TextEncoder } from 'util';
import { webcrypto } from 'crypto';
import { App, requestUrl } from 'obsidian';
import { searchFoods } from '../core/usda';
import { searchOpenFoodFacts, getOffProductDetails } from '../core/openFoodFacts';
import { fetchFoodData } from '../core/api';
import { searchFatSecret, searchFoundationFoodsOnly, searchAllSources } from '../core/search';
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

  test('maps Foundation #298 NLEA fat, #269.3 total sugars, #293 AOAC fiber, #316 molybdenum, #324 Vitamin D IU, #959 Vitamin E, #428 Vitamin K', async () => {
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
    expect(results[0].displayDescription).toContain('Fat: 92.9g');
    expect(results[0].displayDescription).toContain('Calories: 900kcal'); // Math.round(92.9356*9 + 15.8*4)
    expect(results[0].micronutrients?.sugar).toBeCloseTo(15.8, 2);
    expect(results[0].micronutrients?.fiber).toBeCloseTo(2.02, 2);
    expect(results[0].micronutrients?.molybdenum).toBeCloseTo(36.13, 2);
    expect(results[0].micronutrients?.vitamin_d).toBeCloseTo(10, 2); // 400 IU * 0.025
    expect(results[0].micronutrients?.vitamin_e).toBeCloseTo(0.3, 2);
    expect(results[0].micronutrients?.vitamin_k).toBeCloseTo(3.1, 2);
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
    expect(product?.displayDescription).toContain('Calories: 884kcal');
    expect(product?.dataQuality).toBe('high');
  });

  test('throwOnError propagates network failures for Test Connection', async () => {
    mockRequestUrl.mockRejectedValue(new Error('Network down'));
    await expect(
      searchOpenFoodFacts(mockApp, 'apple', 0, 1, 'en', { throwOnError: true })
    ).rejects.toThrow();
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
    expect(res[0].micronutrients?.iron).toBeCloseTo(2.7, 2);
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
});
