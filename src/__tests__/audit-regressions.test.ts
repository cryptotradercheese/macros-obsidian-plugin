import * as obsidian from 'obsidian';
import { App, TFile, Vault, requestUrl } from 'obsidian';
import {
  parseGrams,
  parseStrictServingGrams,
  sanitizeFoodFileName,
  parseMacroFoodLine,
} from '../utils/parsing/index';
import { mergeMacroLines, processNutritionalData } from '../utils/nutrition/index';
import {
  MICRONUTRIENT_MAP,
  extractMicronutrients,
  getEffectiveTarget,
  resolveLifeStageGroup,
} from '../utils/nutrition/micronutrients';
import {
  buildFoodTemplateContext,
  normalizeScientificNotation,
  renderFoodNoteWithTemplater,
} from '../core/templater';
import {
  mergeFoodNoteFile,
  mergeFrontmatterProperties,
  previewFoodMergeCounts,
} from '../utils/nutrition/foodNoteMerge';
import { generateBarcodeAlternatives, validateBarcodeChecksum } from '../core/barcodeSearch';
import { parseFatSecretDescriptionGrams } from '../core/api';
import { getOffProductDetails } from '../core/openFoodFacts';
import { getUsdaFoodById } from '../core/usda';
import { mergeAndDedupeResults } from '../core/search';
import { generateSearchVariants } from '../core/fuseSearch';
import { replaceFoodNameInLine, scanVaultForFoodReferences } from '../utils/rename';
import {
  getCurrentEnergyUnitString,
  getSummaryHeader,
  setFormatterPlugin,
} from '../utils/formatters';
import { DataManager } from '../managers/DataManager';
import { processLinesIntoGroups } from '../processors/macros/utils/group-utils';
import { aggregateMicronutrientsFromLines } from '../processors/macros/utils/micronutrient-aggregate';
import { MacrosTableRenderer } from '../processors/macros/components/TableRenderer';
import { RowRenderer } from '../processors/macros/components/RowRenderer';
import { MacroService } from '../macros/MacroService';
import MacrosPlugin from '../main';

describe('Audit regression suite', () => {
  test('parseGrams and parseStrictServingGrams handle parenthesized, leading-dot, and invalid values', () => {
    expect(parseGrams('1 cup (240g)')).toBe(240);
    expect(parseGrams('.5g')).toBe(0.5);
    expect(parseGrams('-10g')).toBeNaN();
    expect(parseGrams('100ml')).toBeNaN();

    expect(parseStrictServingGrams('150g')).toBe(150);
    expect(parseStrictServingGrams(200)).toBe(200);
    expect(parseStrictServingGrams('1 cup (240g)')).toBe(240);
    expect(parseStrictServingGrams('1 cup')).toBeNull();
    expect(parseStrictServingGrams('0g')).toBeNull();
    expect(parseStrictServingGrams('-5g')).toBeNull();
  });

  test('sanitizeFoodFileName normalizes invalid characters consistently', () => {
    expect(sanitizeFoodFileName('  Chicken: Breast / Raw*  ')).toBe('Chicken Breast Raw');
    expect(sanitizeFoodFileName('Test...')).toBe('Test');
    expect(sanitizeFoodFileName('???')).toBe('Food Item');
  });

  test('parseMacroFoodLine handles timestamps, comments, and rejects multi-dot numbers', () => {
    const valid = parseMacroFoodLine('Eggs: 150.5g @8:30 // breakfast');
    expect(valid.foodQuery).toBe('Eggs');
    expect(valid.specifiedQuantity).toBe(150.5);
    expect(valid.timestamp).toBe('8:30');
    expect(valid.comment).toBe('breakfast');

    const bad = parseMacroFoodLine('Eggs: 1.2.3g');
    expect(bad.specifiedQuantity).toBeNull();
  });

  test('mergeMacroLines preserves meal/group sections, comments, timestamps, and bullets', () => {
    const input = [
      'meal: Breakfast @08:00 // quick',
      '- Oats: 50g',
      '- Oats: 30g',
      '* Milk: 100g',
      'Apple: 120g @10:00',
      'Apple: 80g @15:00',
      'Banana: 100g',
      'Banana: 50g',
    ];
    const merged = mergeMacroLines(input);
    expect(merged).toEqual([
      'meal: Breakfast @08:00 // quick',
      '- Oats: 50g',
      '- Oats: 30g',
      '* Milk: 100g',
      'Apple: 120g @10:00',
      'Apple: 80g @15:00',
      'Banana:150g',
    ]);
  });

  test('processNutritionalData and extractMicronutrients respect default_serving_size and kJ fallback', () => {
    const mockFile = {
      name: 'Yogurt.md',
      basename: 'Yogurt',
      path: 'Nutrition/Yogurt.md',
    } as TFile;
    const mockApp = {
      metadataCache: {
        getFileCache: () => ({
          frontmatter: {
            kj: 418.4,
            protein: 10,
            fat: 5,
            carbs: 12,
            default_serving_size: '150g',
            calcium: '120mg',
          },
        }),
      },
    } as unknown as App;

    // Without explicit quantity -> uses default_serving_size (150g => 1.5x)
    const nutrition = processNutritionalData(mockApp, mockFile);
    expect(nutrition).not.toBeNull();
    expect(nutrition?.serving).toBe('150g');
    expect(nutrition?.calories).toBeCloseTo(150, 1);
    expect(nutrition?.protein).toBeCloseTo(15, 2);

    // Explicit unit on micronutrient ("120mg" -> 120mg per 100g -> 180mg per 150g)
    const micros = extractMicronutrients(mockApp, mockFile);
    expect(micros.calcium).toBeCloseTo(180, 1);

    // Negative quantity is rejected
    expect(processNutritionalData(mockApp, mockFile, -50)).toBeNull();
  });

  test('resolveLifeStageGroup maps infant ages to infant buckets safely', () => {
    expect(resolveLifeStageGroup({ sex: 'male', age: 0.3, lifeStage: 'none' })).toBe('infant_0_6');
    expect(resolveLifeStageGroup({ sex: 'female', age: 0.8, lifeStage: 'none' })).toBe(
      'infant_7_12'
    );
  });

  test('mergeFoodNoteFile aborts on invalid YAML and merges camelCase/snake_case equivalence groups', async () => {
    const obsidian = await import('obsidian');
    const file = {
      name: 'TestFood.md',
      path: 'Nutrition/TestFood.md',
      basename: 'TestFood',
    } as TFile;
    let diskContent = '---\ncalories: [unclosed\n---\nBody';
    const modifyMock = jest.fn(async (_f: TFile, nextContent: string) => {
      diskContent = nextContent;
    });
    const mockApp = {
      vault: {
        read: jest.fn(async () => diskContent),
        modify: modifyMock,
      },
    } as unknown as App;

    const incoming = '---\ncalories: 100\n---\n';
    const spy = jest.spyOn(obsidian, 'parseYaml').mockImplementationOnce(() => {
      throw new Error('YAML syntax error');
    });
    await expect(mergeFoodNoteFile(mockApp, file, incoming, 'update-existing')).rejects.toThrow(
      /invalid YAML frontmatter/i
    );
    spy.mockRestore();
    expect(modifyMock).not.toHaveBeenCalled();

    diskContent = [
      '---',
      'calories: 100',
      'brand: OldBrand',
      'sourceUrl: "https://old.example"',
      'created: 2026-01-01T00:00:00.000Z',
      '---',
      'Original body',
    ].join('\n');
    const next = [
      '---',
      'calories: 100',
      'brand_name: NewBrand',
      'source_url: "https://new.example"',
      'created: 2027-01-01T00:00:00.000Z',
      '---',
    ].join('\n');
    const res = await mergeFoodNoteFile(mockApp, file, next, 'update-existing');
    expect(res.writtenKeys).toEqual(['brand', 'sourceUrl']);
    expect(diskContent).toContain('brand: NewBrand');
    expect(diskContent).toMatch(/sourceUrl:\s*"?https:\/\/new\.example"?/);
    expect(diskContent).toMatch(/created:\s*"?2026-01-01T00:00:00\.000Z"?/);
    expect(diskContent).not.toContain('brand_name:');
    expect(diskContent).not.toContain('source_url:');
  });

  test('validateBarcodeChecksum validates EAN-13, GTIN-14, and UPC-E', () => {
    expect(validateBarcodeChecksum('3017620422003')).toBe(true); // Nutella EAN-13
    expect(validateBarcodeChecksum('00012345600012')).toBe(true); // Valid GTIN-14
    expect(validateBarcodeChecksum('00012345600019')).toBe(false); // Invalid GTIN-14
    expect(validateBarcodeChecksum('04963406')).toBe(true); // Valid 8-digit UPC-E (expands to 049000006346)
    expect(validateBarcodeChecksum('04963405')).toBe(false); // Invalid 8-digit UPC-E check digit
  });

  test('parseFatSecretDescriptionGrams parses gram, oz, lb, kg, and parenthesized gram servings', () => {
    expect(parseFatSecretDescriptionGrams('Per 100g - Calories: 52kcal')).toBe(100);
    expect(parseFatSecretDescriptionGrams('Per 1 oz - Calories: 120kcal')).toBeCloseTo(28.3495, 3);
    expect(parseFatSecretDescriptionGrams('Per 1 cup (240g) - Calories: 150kcal')).toBe(240);
    expect(parseFatSecretDescriptionGrams('Per 1 medium - Calories: 95kcal')).toBeNull();
  });

  test('generateSearchVariants handles empty string and -ss/-us/-is words without mangling', () => {
    expect(generateSearchVariants('')).toEqual([]);
    expect(generateSearchVariants('hummus')).not.toContain('hummu');
    expect(generateSearchVariants('asparagus')).not.toContain('asparagu');
    expect(generateSearchVariants('apples')).toContain('apple');
  });

  test('rename utilities handle CRLF, trailing spaces, and restrict scanning strictly to macros blocks', async () => {
    expect(replaceFoodNameInLine('Apple   ', 'Apple', 'Green Apple', false)).toBe('Green Apple   ');
    expect(replaceFoodNameInLine('- Apple @8:30', 'Apple', 'Green Apple', false)).toBe(
      '- Green Apple @8:30'
    );

    const file = { path: 'Daily/2027-01-01.md', basename: '2027-01-01' } as TFile;
    const content = [
      '```macros',
      'id: 2027-01-01',
      'Apple',
      '```',
      '```macroscalc',
      'Apple: 100g',
      '```',
      '```macros-custom',
      'Apple: 100g',
      '```',
    ].join('\r\n');

    const mockVault = {
      getMarkdownFiles: () => [file],
      cachedRead: async () => content,
    } as unknown as Vault;

    const affected = await scanVaultForFoodReferences(mockVault, 'Apple', false, 'Nutrition');
    expect(affected).toHaveLength(1);
    expect(affected[0].matches).toHaveLength(1);
    expect(affected[0].matches[0].line).toBe(3);
  });

  test('MacroService supports * bullets, unnamed sections, and ignores comment lines without breaking sections', async () => {
    const mockFile = { name: 'Egg.md', basename: 'Egg', path: 'Nutrition/Egg.md' } as TFile;
    const mockPlugin = {
      app: {
        metadataCache: {
          getFileCache: () => ({
            frontmatter: { calories: 155, protein: 13, fat: 11, carbs: 1.1 },
          }),
        },
      },
      logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
      dataManager: {
        macroTables: new Map(),
        macrospcContainers: new Map(),
        findFoodFile: (q: string) => (q.toLowerCase() === 'egg' ? mockFile : null),
      },
    } as unknown as MacrosPlugin;

    MacroService.unload();
    const service = MacroService.init(mockPlugin);
    const totals = await service.calculateMacrosFromLinesAsync([
      'meal:',
      '// breakfast note',
      '* Egg: 100g',
      '- Egg: 50g',
    ]);
    expect(totals.calories).toBeCloseTo(232.5, 1);
    expect(totals.protein).toBeCloseTo(19.5, 1);
    MacroService.unload();
  });

  test('caffeine is tracked in grams in frontmatter, displayed in mg, has DRI limits, and binds in Templater', () => {
    const def = MICRONUTRIENT_MAP['caffeine'];
    expect(def).toBeDefined();
    expect(def.unit).toBe('mg');
    expect(def.isLimit).toBe(true);
    expect(getEffectiveTarget('caffeine', { sex: 'male', age: 30, lifeStage: 'none' }, {})).toBe(
      400
    );
    expect(
      getEffectiveTarget('caffeine', { sex: 'female', age: 28, lifeStage: 'pregnancy' }, {})
    ).toBe(200);

    // 0.04g caffeine per 100g in frontmatter -> 40mg per 100g (or 100mg per 250g)
    const mockFile = {
      name: 'Coffee.md',
      basename: 'Coffee',
      path: 'Nutrition/Coffee.md',
    } as TFile;
    const mockApp = {
      metadataCache: {
        getFileCache: () => ({
          frontmatter: { calories: 1, protein: 0.1, fat: 0, carbs: 0, caffeine: 0.04 },
        }),
      },
    } as unknown as App;
    const micros = extractMicronutrients(mockApp, mockFile, 250);
    expect(micros.caffeine).toBeCloseTo(100, 1);

    const ctx = buildFoodTemplateContext({
      title: 'Coffee, brewed',
      description: 'Per 100g',
      source: 'usda',
      micronutrients: { caffeine: 0.04 },
    });
    expect(ctx.caffeine).toBe(0.04);
    expect(ctx.micronutrients.caffeine).toBe(0.04);
    // Pediatric caffeine fallback uses teen 100mg limit instead of adult 400mg
    expect(getEffectiveTarget('caffeine', { sex: 'male', age: 10, lifeStage: 'none' }, {})).toBe(
      100
    );
    expect(getEffectiveTarget('caffeine', { sex: 'female', age: 6, lifeStage: 'none' }, {})).toBe(
      100
    );
  });

  test('OFF treats energy_100g as kJ even when energy_unit is kcal, and requires explicit mass unit for alcohol', async () => {
    const reqMock = requestUrl as unknown as jest.Mock;
    reqMock.mockResolvedValueOnce({
      status: 200,
      json: {
        status: 1,
        product: {
          code: '3017620422003',
          product_name: 'Test OFF Product',
          nutriments: {
            energy_100g: 2000,
            energy_unit: 'kcal',
            proteins_100g: 5,
            fat_100g: 10,
            carbohydrates_100g: 50,
            alcohol_100g: 12.5,
          },
        },
      },
    });
    const res1 = await getOffProductDetails({} as App, '3017620422003', 'en');
    expect(res1).not.toBeNull();
    expect(res1?.kj).toBe(2000);
    expect(res1?.calories).toBeCloseTo(478, 0);
    // Omitted alcohol_unit defaults to % vol in OFF -> must be rejected, not mislabeled as grams
    expect(res1?.micronutrients?.alcohol).toBeUndefined();

    // Explicit mass unit alcohol_unit: 'mg' should NOT double-scale already-gram alcohol_100g
    reqMock.mockResolvedValueOnce({
      status: 200,
      json: {
        status: 1,
        product: {
          code: '3017620422004',
          product_name: 'Test OFF Alcohol Mass',
          nutriments: {
            'energy-kcal_100g': 70,
            alcohol_100g: 0.5,
            alcohol_unit: 'mg',
          },
        },
      },
    });
    const res2 = await getOffProductDetails({} as App, '3017620422004', 'en');
    expect(res2?.micronutrients?.alcohol).toBe(0.5);
  });

  test('USDA extractUsdaMicronutrients falls back to labelNutrients when foodNutrients is empty and rejects negative values', async () => {
    const reqMock = requestUrl as unknown as jest.Mock;
    reqMock.mockResolvedValueOnce({
      status: 200,
      json: {
        fdcId: 999001,
        description: 'Branded Snack',
        dataType: 'Branded',
        servingSize: 50,
        servingSizeUnit: 'g',
        foodNutrients: [],
        labelNutrients: {
          calories: { value: 100 },
          protein: { value: -5 },
          sodium: { value: 250 },
          fiber: { value: 3 },
        },
      },
    });
    const res = await getUsdaFoodById({} as App, 999001, 'test-key');
    expect(res).not.toBeNull();
    expect(res?.calories).toBe(200);
    expect(res?.protein).toBeUndefined();
    expect(res?.micronutrients?.fiber).toBe(6);
    expect(res?.micronutrients?.sodium).toBeCloseTo(0.5, 6);
  });

  test('barcode alternatives expand UPC-E and GTIN-14, and mergeAndDedupeResults preserves "off" words', () => {
    const upceAlts = generateBarcodeAlternatives('04210005');
    expect(upceAlts).toContain('042000001005');
    expect(upceAlts).toContain('0042000001005');
    expect(generateBarcodeAlternatives('00123456789012')).toEqual([
      '0123456789012',
      '123456789012',
    ]);

    const merged = mergeAndDedupeResults([
      {
        id: '1',
        name: 'Beef Offal',
        description: 'Per 100g',
        gramsServing: 100,
        source: 'usda',
        isBranded: true,
        raw: {},
      },
      {
        id: '2',
        name: 'Beef al',
        description: 'Per 100g',
        gramsServing: 100,
        source: 'usda',
        isFoundation: true,
        raw: {},
      },
    ]);
    // "Beef Offal" must NOT collide with "Beef al"
    expect(merged).toHaveLength(2);
  });

  test('getCurrentEnergyUnitString returns canonical kJ in Russian locale and getSummaryHeader handles invalid dates', () => {
    setFormatterPlugin({
      settings: { energyUnit: 'kJ' },
      i18nManager: { getCurrentLocale: () => 'ru' },
    } as unknown as MacrosPlugin);
    expect(getCurrentEnergyUnitString()).toBe('kJ');
    const badHeader = getSummaryHeader('2025-02-31');
    expect(badHeader).not.toContain('macrosSummaryFor');
    setFormatterPlugin(null);
  });

  test('Templater parse_template fallback preserves shared ingredients reference and normalizeScientificNotation handles CRLF', async () => {
    const sharedIngredients = ['Water', 'Sugar'];
    const ctx = buildFoodTemplateContext({
      title: 'Soda',
      description: 'Per 100g',
      source: 'usda',
      ingredients: sharedIngredients,
      raw: { ingredients: sharedIngredients },
    });
    expect(ctx.ingredients).toEqual(['Water', 'Sugar']);
    expect(ctx.ingredients).not.toBe(sharedIngredients);

    // Exercise parse_template fallback path (no functions_generator/parser)
    const templateFile = new TFile();
    templateFile.path = 'Templates/Food.md';
    const refFile = new TFile();
    refFile.path = 'Nutrition/Soda.md';
    let capturedContent = '';
    const mockApp = {
      plugins: {
        plugins: {
          'templater-obsidian': {
            templater: {
              create_running_config: () => ({ target_file: refFile, run_mode: 4 }),
              parse_template: async (_cfg: unknown, content: string) => {
                capturedContent = content;
                return '---\ntitle: Soda\n---\n';
              },
            },
          },
        },
      },
      vault: {
        getAbstractFileByPath: (p: string) => (p === 'Templates/Food.md' ? templateFile : null),
        read: async () => '<%* tR = JSON.stringify(food.ingredients); %>',
      },
    } as unknown as App;

    await renderFoodNoteWithTemplater(mockApp, 'Templates/Food.md', refFile, ctx);
    expect(capturedContent).toContain('"ingredients":["Water","Sugar"]');

    // CRLF scientific notation normalization must fix top-level keys and ignore comments & indented scalars
    const crlf =
      '---\r\nvitamin_b12: 2.7e-7\r\n# note: 1e-6\r\ndesc: |\r\n  value: 1e-6\r\n---\r\nBody 2e-5\r\n';
    const normalized = normalizeScientificNotation(crlf);
    expect(normalized).toContain('vitamin_b12: 0.00000027\r\n');
    expect(normalized).toContain('# note: 1e-6\r\n');
    expect(normalized).toContain('  value: 1e-6\r\n');
    expect(normalized).toContain('Body 2e-5');
  });

  test('foodNoteMerge deep-compares arrays, rejects invalid incoming YAML, and resolves transitive aliases', () => {
    const res = mergeFrontmatterProperties(
      { title: 'Soup', ingredients: ['Water', 'Salt'], off_code: '' },
      { title: 'Soup', ingredients: ['Water', 'Salt'], customCode: '12345' },
      'update-existing',
      { off_code: ['customCode'] }
    );
    // Identical ingredients array should NOT be flagged as written
    expect(res.writtenKeys).not.toContain('ingredients');
    expect(res.skippedKeys).toContain('ingredients');
    // Alias maps customCode -> off_code
    expect(res.merged.off_code).toBe('12345');

    // Transitive alias: incomingKey is an alias for canonical 'source_url', existing has 'sourceUrl'
    const trans = mergeFrontmatterProperties(
      { sourceUrl: 'https://old.example' },
      { my_url: 'https://new.example' },
      'fill-missing',
      { source_url: ['my_url'] }
    );
    expect(trans.writtenKeys).toEqual([]);
    expect(trans.merged.sourceUrl).toBe('https://old.example');

    const spy = jest
      .spyOn(obsidian, 'parseYaml')
      .mockImplementationOnce(() => ({ title: 'Good' }))
      .mockImplementationOnce(() => {
        throw new Error('bad incoming YAML');
      });
    try {
      expect(() =>
        previewFoodMergeCounts('---\ntitle: Good\n---\n', '---\nbad: [yaml\n---\n')
      ).toThrow(/incoming note has invalid YAML/i);
    } finally {
      spy.mockRestore();
    }
  });

  test('DataManager clears non-mass FatSecret servings, preserves comments & CRLF, and keeps concurrent queue items', async () => {
    let saved = '';
    const noteFile = new TFile();
    noteFile.path = 'Daily/2027-01-01.md';
    const initialCrlf = [
      '```macros',
      'id: 2027-01-01',
      'meal: Lunch',
      '// Homemade',
      '- Chicken:150g',
      '# Note',
      '- Rice:200g',
      '```',
    ].join('\r\n');
    saved = initialCrlf;

    let dmRef: DataManager;
    let pushedConcurrent = false;
    const mockApp = {
      vault: {
        getMarkdownFiles: () => [noteFile],
        getFiles: () => [noteFile],
        getAbstractFileByPath: () => null,
        getFolderByPath: () => ({}),
        cachedRead: jest.fn(async () => saved),
        read: jest.fn(async () => saved),
        create: jest.fn(async (_p: string, content: string) => {
          saved = content;
          return new TFile();
        }),
        process: jest.fn(async (_f: TFile, fn: (data: string) => string) => {
          if (!pushedConcurrent) {
            pushedConcurrent = true;
            dmRef.additionalMacros.get('2027-01-01')?.push('interactive:food:Apple:100g');
          }
          saved = fn(saved);
          return saved;
        }),
      },
      metadataCache: { getFileCache: () => null },
      workspace: { getActiveFile: () => noteFile },
    } as unknown as App;

    const mockPlugin = {
      app: mockApp,
      settings: {
        storageFolder: 'Nutrition',
        openCreatedFoodNote: 'none',
        propertyAliases: {},
      },
      logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
      refreshMacrosTables: jest.fn(),
      redrawAllMacrospc: jest.fn().mockResolvedValue(undefined),
      redrawAllMacrocalc: jest.fn().mockResolvedValue(undefined),
    } as unknown as MacrosPlugin;

    dmRef = new DataManager(mockPlugin);
    mockPlugin.dataManager = dmRef;

    // 1. updateMacrosCodeBlock preserves items after // and # comments, preserves CRLF, and keeps concurrent queue push
    dmRef.additionalMacros.set('2027-01-01', ['interactive:food:Banana:100g']);
    await dmRef.updateMacrosCodeBlock();
    expect(saved).toContain('\r\n');
    expect(saved).not.toMatch(/(?<!\r)\n/);
    expect(saved).toContain('- Chicken:150g');
    expect(saved).toContain('- Rice:200g');
    expect(saved).not.toContain('# Note:100g');
    expect(dmRef.additionalMacros.get('2027-01-01')).toEqual(['interactive:food:Apple:100g']);

    // 2. Non-mass FatSecret serving ("Per 1 cookie") clears unscalable macros instead of mislabeling per-100g
    const handler = dmRef.createFoodItemCallback();
    await handler({
      food_id: '555',
      food_name: 'Oreo Cookie',
      food_description: 'Per 1 cookie - Calories: 53kcal | Fat: 2.3g | Carbs: 8.3g | Protein: 0.3g',
    });
    expect(saved).toMatch(/^calories:\s*$/m);
    expect(saved).toMatch(/^protein:\s*$/m);
  });

  test('group-utils and aggregateMicronutrientsFromLines support * bullets and comment lines consistently', () => {
    const eggFile = new TFile();
    eggFile.path = 'Nutrition/Egg.md';
    eggFile.basename = 'Egg';
    eggFile.name = 'Egg.md';

    const mockPlugin = {
      app: {
        metadataCache: {
          getFileCache: () => ({
            frontmatter: { calories: 155, protein: 13, fat: 11, carbs: 1.1, iron: 0.0018 },
          }),
        },
      },
      settings: { storageFolder: 'Nutrition', propertyAliases: {} },
      logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
      findFoodFile: (q: string) => (q.toLowerCase() === 'egg' ? eggFile : null),
      dataManager: {
        findFoodFile: (q: string) => (q.toLowerCase() === 'egg' ? eggFile : null),
      },
    } as unknown as MacrosPlugin;

    const lines = ['meal: Breakfast', '// comment inside meal', '* Egg: 100g', '- Egg: 50g'];
    const groups = processLinesIntoGroups(lines, mockPlugin);
    expect(groups).toHaveLength(1);
    expect(groups[0].rows).toHaveLength(2);
    expect(groups[0].total.calories).toBeCloseTo(232.5, 1);

    const micros = aggregateMicronutrientsFromLines(lines, mockPlugin);
    expect(micros.resolvedCount).toBe(2);
    expect(micros.totals.iron).toBeCloseTo(2.7, 1);
  });

  test('identical duplicate meal headers edit/delete the exact item and meal removal handles interleaved comments', async () => {
    let blockLines = [
      'meal: Snack',
      '- Apple:100g',
      'meal: Snack',
      '// afternoon',
      '* Apple:200g',
      '// next meal comment',
      'meal: Dinner',
      '- Rice:150g',
    ];

    const mockPlugin = {
      manifest: { id: 'macros' },
      app: {
        vault: { on: jest.fn() },
        metadataCache: { getFileCache: () => null },
      },
      registerEvent: jest.fn(),
      settings: { storageFolder: 'Nutrition', propertyAliases: {} },
      logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
      forceCompleteReload: jest.fn().mockResolvedValue(true),
      dataManager: {
        getActiveFile: () => new TFile(),
        getDocumentContext: jest.fn(async () => ({ allLines: [...blockLines] })),
        updateMacrosBlock: jest.fn(async (_id: string, next: string[]) => {
          blockLines = next;
          return true;
        }),
      },
    } as unknown as MacrosPlugin;

    const container = document.createElement('div');
    const tableRenderer = new MacrosTableRenderer(mockPlugin, container, '2027-01-01');
    const rowRenderer = new RowRenderer(mockPlugin);

    const internalTable = tableRenderer as unknown as {
      updateLocalMealItem: (
        m: string,
        f: string,
        q: number,
        exact?: string,
        header?: string
      ) => Promise<string[]>;
      removeMacroLine: (l: string) => Promise<void>;
    };

    // 1. Edit Apple:200g inside the SECOND identical `meal: Snack` without touching Apple:100g in the first
    await internalTable.updateLocalMealItem('Snack', 'Apple', 250, 'Apple:200g', 'meal: Snack');
    expect(blockLines).toContain('- Apple:100g');
    expect(blockLines).toContain('* Apple:250g');

    // 2. Delete Apple:250g from the SECOND identical `meal: Snack`
    await rowRenderer.onRemoveMealItem('Snack', 'Apple', 'Apple:250g', '2027-01-01', 'meal: Snack');
    expect(blockLines).toContain('- Apple:100g');
    expect(blockLines).not.toContain('* Apple:250g');

    // 3. Remove a meal containing interleaved comment lines without eating trailing comment before next meal
    blockLines = [
      'meal: Breakfast',
      '- Oats:50g',
      'meal: Lunch',
      '- Chicken:150g',
      '// homemade',
      '- Rice:200g',
      '// before dinner',
      'meal: Dinner',
      '- Fish:120g',
    ];
    await internalTable.removeMacroLine('meal: Lunch');
    expect(blockLines).toEqual([
      'meal: Breakfast',
      '- Oats:50g',
      '// before dinner',
      'meal: Dinner',
      '- Fish:120g',
    ]);
  });
});
