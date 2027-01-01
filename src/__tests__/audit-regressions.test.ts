import { App, TFile, Vault } from 'obsidian';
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
import { buildFoodTemplateContext } from '../core/templater';
import { mergeFoodNoteFile } from '../utils/nutrition/foodNoteMerge';
import { validateBarcodeChecksum } from '../core/barcodeSearch';
import { parseFatSecretDescriptionGrams } from '../core/api';
import { generateSearchVariants } from '../core/fuseSearch';
import { replaceFoodNameInLine, scanVaultForFoodReferences } from '../utils/rename';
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
  });
});
