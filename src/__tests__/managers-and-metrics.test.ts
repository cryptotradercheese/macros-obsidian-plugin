import { App, TFile, TFolder } from 'obsidian';
import { DataManager } from '../managers/DataManager';
import { MacroService } from '../macros/MacroService';
import { MetricsCalculator } from '../processors/macroscalc/metrics/MetricsCalculator';
import { TotalsAndAveragesMetric } from '../processors/macroscalc/metrics/builtins/TotalsAndAveragesMetric';
import { TrendsMetric } from '../processors/macroscalc/metrics/builtins/TrendsMetric';
import { MetricData } from '../processors/macroscalc/metrics/MetricsRegistry';
import { registerCommands } from '../commands/CommandRegistrar';
import { RenameWatcher } from '../managers/RenameWatcher';
import MacrosPlugin from '../main';

function makeTFile(path: string): TFile {
  const file = new TFile();
  const normalized = path
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
  const parts = normalized.split('/');
  const name = parts[parts.length - 1] || '';
  const dotIdx = name.lastIndexOf('.');
  file.path = normalized;
  file.name = name;
  file.basename = dotIdx > 0 ? name.slice(0, dotIdx) : name;
  file.extension = dotIdx > 0 ? name.slice(dotIdx + 1) : '';
  return file;
}

function createMockPlugin(
  activeFile?: TFile,
  initialContent = ''
): {
  plugin: MacrosPlugin;
  getSavedContent: () => string;
} {
  const chicken = makeTFile('Nutrition/Chicken Breast.md');
  const rice = makeTFile('Nutrition/Brown Rice.md');
  const nutritionFolder = new TFolder();
  nutritionFolder.path = 'Nutrition';
  nutritionFolder.name = 'Nutrition';
  nutritionFolder.children = [chicken, rice];

  const files = [chicken, rice];
  const frontmatters: Record<string, Record<string, unknown>> = {
    'Nutrition/Chicken Breast.md': {
      calories: 165,
      protein: 31,
      fat: 3.6,
      carbs: 0,
      serving_size: '100g',
    },
    'Nutrition/Brown Rice.md': {
      calories: 112,
      protein: 2.6,
      fat: 0.9,
      carbs: 23.5,
      serving_size: '100g',
    },
  };

  let savedContent = initialContent;

  const mockApp = {
    vault: {
      getMarkdownFiles: () => (activeFile ? [...files, activeFile] : files),
      getFiles: () => (activeFile ? [...files, activeFile] : files),
      getAbstractFileByPath: () => null,
      getFolderByPath: (p: string) => (p === 'Nutrition' ? nutritionFolder : null),
      cachedRead: jest.fn(() => Promise.resolve(savedContent)),
      read: jest.fn(() => Promise.resolve(savedContent)),
      create: jest.fn((_path: string, content: string) => {
        savedContent = content;
        return Promise.resolve(makeTFile(_path));
      }),
      modify: jest.fn((_file: TFile, content: string) => {
        savedContent = content;
        return Promise.resolve();
      }),
      process: jest.fn((_file: TFile, fn: (data: string) => string) => {
        savedContent = fn(savedContent);
        return Promise.resolve(savedContent);
      }),
    },
    metadataCache: {
      getFileCache: (file: TFile) =>
        frontmatters[file.path] ? { frontmatter: frontmatters[file.path] } : null,
      trigger: jest.fn(),
    },
    workspace: {
      getActiveFile: () => activeFile ?? null,
    },
  } as unknown as App;

  const plugin = {
    app: mockApp,
    settings: {
      storageFolder: 'Nutrition',
      mealTemplates: [
        {
          name: 'Lunch Bowl',
          items: ['Chicken Breast:150g', 'Brown Rice:200g'],
        },
      ],
      energyUnit: 'kcal',
      dailyCaloriesTarget: 2000,
      dailyProteinTarget: 150,
      dailyFatTarget: 65,
      dailyCarbsTarget: 200,
    },
    logger: {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    },
    refreshMacrosTables: jest.fn(),
    redrawAllMacrospc: jest.fn().mockResolvedValue(undefined),
    redrawAllMacrocalc: jest.fn().mockResolvedValue(undefined),
  } as unknown as MacrosPlugin;

  return { plugin, getSavedContent: () => savedContent };
}

describe('DataManager group/meal/timestamp/comment preservation', () => {
  test('updateMacrosCodeBlock preserves existing group: blocks, meal: blocks, @HH:MM timestamps, and // comments', async () => {
    const noteFile = makeTFile('Daily/2026-12-30.md');
    const initialNote = [
      '# Daily Log',
      '```macros',
      'id: 2026-12-30',
      'group: Morning Shake @07:30 // pre-gym',
      '- Chicken Breast:100g @07:35 // weird shake',
      'meal: Lunch Bowl',
      '- Chicken Breast:150g',
      '- Brown Rice:200g',
      'Brown Rice:100g @19:00 // dinner side',
      '```',
    ].join('\n');

    const { plugin, getSavedContent } = createMockPlugin(noteFile, initialNote);
    const dm = new DataManager(plugin);
    plugin.dataManager = dm;

    dm.additionalMacros.set('2026-12-30', ['Chicken Breast:50g']);
    await dm.updateMacrosCodeBlock();

    const updated = getSavedContent();
    expect(updated).toMatch(/group:\s*Morning Shake @07:30 \/\/ pre-gym/);
    expect(updated).toContain('- Chicken Breast:100g @07:35 // weird shake');
    expect(updated).toMatch(/meal:\s*Lunch Bowl/);
    expect(updated).toContain('Brown Rice:100g @19:00 // dinner side');
    expect(updated).toContain('Chicken Breast:50g');
    // Must NEVER corrupt a group directive into "group:0g"
    expect(updated).not.toMatch(/^group:\s*0g/im);
  });

  test('createFoodItemCallback writes empty YAML properties when API omits macros and preserves explicit 0', async () => {
    const { plugin, getSavedContent } = createMockPlugin();
    const dm = new DataManager(plugin);
    plugin.dataManager = dm;

    const handler = dm.createFoodItemCallback();
    await handler({
      id: 'usda_1750351',
      name: 'Oil, olive, extra light',
      description: 'Per 100g - Fat: 92.9g [Foundation]',
      gramsServing: 100,
      source: 'usda',
      isFoundation: true,
      dataType: 'Foundation',
      fat: 92.9,
      raw: { fdcId: 1750351, fat: 92.9 },
    });

    const partialNote = getSavedContent();
    expect(partialNote).toMatch(/^calories:$/m);
    expect(partialNote).toMatch(/^protein:$/m);
    expect(partialNote).toMatch(/^fat: 92\.9$/m);
    expect(partialNote).toMatch(/^carbs:$/m);
    expect(partialNote).toMatch(/^- \*\*Calories:\*\*$/m);
    expect(partialNote).toMatch(/^- \*\*Protein:\*\*$/m);
    expect(partialNote).toMatch(/^- \*\*Carbohydrates:\*\*$/m);
    expect(partialNote).not.toContain('N/A');
    expect(partialNote).toContain('- **Fat:** 92.9g');

    await handler({
      id: 'usda_2705964',
      name: 'Chicken breast, rotisserie, skin not eaten',
      description:
        'Per 100g - Calories: 144kcal | Fat: 3.57g | Carbs: 0g | Protein: 28.04g [Survey (FNDDS)]',
      gramsServing: 100,
      source: 'usda',
      isSurvey: true,
      dataType: 'Survey (FNDDS)',
      calories: 144,
      protein: 28.04,
      fat: 3.57,
      carbs: 0,
      micronutrients: { fiber: 0, sugar: 0, niacin: 0.009634, vitamin_b12: 2.7e-7 },
      raw: { fdcId: 2705964, calories: 144, protein: 28.04, fat: 3.57, carbs: 0 },
    });

    const zeroCarbNote = getSavedContent();
    expect(zeroCarbNote).toMatch(/^calories: 144$/m);
    expect(zeroCarbNote).toMatch(/^protein: 28\.04$/m);
    expect(zeroCarbNote).toMatch(/^fat: 3\.57$/m);
    expect(zeroCarbNote).toMatch(/^carbs: 0$/m);
    expect(zeroCarbNote).toMatch(/^fiber: 0$/m);
    expect(zeroCarbNote).toMatch(/^sugar: 0$/m);
    expect(zeroCarbNote).toMatch(/^niacin: 0\.009634$/m);
    expect(zeroCarbNote).toMatch(/^vitamin_b12: 0\.00000027$/m);
    expect(zeroCarbNote).toMatch(/^source: usda$/m);
    expect(zeroCarbNote).toMatch(
      /^source_url: "https:\/\/fdc\.nal\.usda\.gov\/food-details\/2705964\/nutrients"$/m
    );
    expect(zeroCarbNote).toContain(
      '[USDA FoodData Central](https://fdc.nal.usda.gov/food-details/2705964/nutrients)'
    );
    expect(zeroCarbNote).not.toMatch(/^serving_size:/m);
    expect(zeroCarbNote).not.toMatch(/^vitamin_c:/m);

    // USDA Branded with single-string ingredients writes a 1-item YAML list into frontmatter and body
    await handler({
      id: 'usda_2511625',
      name: 'OREO CEREAL',
      description: 'Per 100g - Calories: 400kcal [Post]',
      gramsServing: 100,
      source: 'usda',
      isBranded: true,
      dataType: 'Branded',
      brandName: 'Post Consumer Brands, LLC',
      ingredients: ['CORN FLOUR, SUGAR, WHOLE GRAIN OAT FLOUR'],
      calories: 400,
      protein: 5.5,
      fat: 5,
      carbs: 84,
      raw: { fdcId: 2511625 },
    });

    const brandedNote = getSavedContent();
    expect(brandedNote).toContain('ingredients:\n  - "CORN FLOUR, SUGAR, WHOLE GRAIN OAT FLOUR"');
    expect(brandedNote).toContain('## Ingredients\n- CORN FLOUR, SUGAR, WHOLE GRAIN OAT FLOUR');

    // USDA Survey (FNDDS) with multi-item ingredients list writes a multi-item YAML list
    await handler({
      id: 'usda_2705787',
      name: 'Cheese Pizza Topping',
      description: 'Per 100g - Calories: 220kcal [Survey (FNDDS)]',
      gramsServing: 100,
      source: 'usda',
      isSurvey: true,
      dataType: 'Survey (FNDDS)',
      ingredients: [
        'Sauce, pasta, spaghetti/marinara, ready-to-serve',
        'Cheese, mozzarella, low moisture, part-skim',
      ],
      calories: 220,
      protein: 14,
      fat: 11,
      carbs: 15,
      raw: { fdcId: 2705787 },
    });

    const surveyNote = getSavedContent();
    expect(surveyNote).toContain(
      'ingredients:\n  - "Sauce, pasta, spaghetti/marinara, ready-to-serve"\n  - "Cheese, mozzarella, low moisture, part-skim"'
    );

    // Non-100g legacy FatSecret FoodItem is normalized to per 100g (no redundant serving_size)
    await handler({
      food_id: '555',
      food_name: 'Peanut Butter Spoon',
      food_url: 'https://foods.fatsecret.com/calories-nutrition/generic/peanut-butter',
      food_description: 'Per 50g - Calories: 294kcal | Fat: 25g | Carbs: 10g | Protein: 12.5g',
    });

    const normalizedNote = getSavedContent();
    expect(normalizedNote).not.toMatch(/^serving_size:/m);
    expect(normalizedNote).toMatch(/^source: fatsecret$/m);
    expect(normalizedNote).toMatch(
      /^source_url: "https:\/\/foods\.fatsecret\.com\/calories-nutrition\/generic\/peanut-butter"$/m
    );
    expect(normalizedNote).toMatch(/^calories: 588$/m);
    expect(normalizedNote).toMatch(/^fat: 50$/m);
    expect(normalizedNote).toMatch(/^carbs: 20$/m);
    expect(normalizedNote).toMatch(/^protein: 25$/m);
  });

  test('createFoodItemCallback honors openCreatedFoodNote setting (none / current-tab / new-tab)', async () => {
    const { plugin } = createMockPlugin();
    const currentLeaf = { openFile: jest.fn().mockResolvedValue(undefined) };
    const newLeaf = { openFile: jest.fn().mockResolvedValue(undefined) };
    const getLeaf = jest.fn((arg: unknown) => (arg === 'tab' ? newLeaf : currentLeaf));
    (plugin.app.workspace as unknown as { getLeaf: typeof getLeaf }).getLeaf = getLeaf;

    const dm = new DataManager(plugin);
    const handler = dm.createFoodItemCallback();

    plugin.settings.openCreatedFoodNote = 'none';
    await handler({
      food_id: '101',
      food_name: 'Food None',
      food_description: 'Per 100g - Calories: 100kcal | Fat: 1g | Carbs: 10g | Protein: 5g',
    });
    expect(getLeaf).not.toHaveBeenCalled();

    plugin.settings.openCreatedFoodNote = 'current-tab';
    await handler({
      food_id: '102',
      food_name: 'Food Current',
      food_description: 'Per 100g - Calories: 100kcal | Fat: 1g | Carbs: 10g | Protein: 5g',
    });
    expect(getLeaf).toHaveBeenCalledWith(false);
    expect(currentLeaf.openFile).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'Nutrition/Food Current.md' }),
      { active: true }
    );

    plugin.settings.openCreatedFoodNote = 'new-tab';
    await handler({
      food_id: '103',
      food_name: 'Food New Tab',
      food_description: 'Per 100g - Calories: 100kcal | Fat: 1g | Carbs: 10g | Protein: 5g',
    });
    expect(getLeaf).toHaveBeenCalledWith('tab');
    expect(newLeaf.openFile).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'Nutrition/Food New Tab.md' }),
      { active: true }
    );
  });
});

describe('MacroService calculations with meal: and group: blocks', () => {
  afterEach(() => {
    MacroService.unload();
  });

  test('calculateMacrosFromLinesAsync counts foods inside group: and meal: sections with comments/timestamps', async () => {
    const { plugin } = createMockPlugin();
    plugin.dataManager = new DataManager(plugin);
    const service = MacroService.init(plugin);

    const lines = [
      'group: Breakfast @08:00',
      '- Chicken Breast:100g @08:05 // lean',
      'meal: Lunch Bowl',
      '- Brown Rice:200g // steamed',
    ];

    const totals = await service.calculateMacrosFromLinesAsync(lines);
    expect(totals.calories).toBeCloseTo(389, 1);
    expect(totals.protein).toBeCloseTo(36.2, 1);
    expect(totals.fat).toBeCloseTo(5.4, 1);
    expect(totals.carbs).toBeCloseTo(47, 1);
  });
});

describe('MetricsCalculator & Built-in Metrics', () => {
  test('calculateStreak requires consecutive calendar days when dates are provided', () => {
    const dataWithGap = [
      { date: new Date(2026, 11, 27), value: 2000 },
      { date: new Date(2026, 11, 29), value: 2000 },
      { date: new Date(2026, 11, 30), value: 2000 },
    ];
    expect(MetricsCalculator.calculateStreak(dataWithGap, 2000, 10)).toBe(2);

    const consecutive = [
      { date: new Date(2026, 11, 28), value: 2000 },
      { date: new Date(2026, 11, 29), value: 2050 },
      { date: new Date(2026, 11, 30), value: 1950 },
    ];
    expect(MetricsCalculator.calculateStreak(consecutive, 2000, 10)).toBe(3);
  });

  test('TotalsAndAveragesMetric divides by active logged days (breakdown.length), not unlogged dateIds', () => {
    const metric = new TotalsAndAveragesMetric();
    const data: MetricData = {
      id: 'calc-test',
      totals: { calories: 4000, protein: 300, fat: 120, carbs: 400 },
      targets: { calories: 2000, protein: 150, fat: 65, carbs: 200 },
      breakdown: [
        { id: '2026-12-28', totals: { calories: 2000, protein: 150, fat: 60, carbs: 200 } },
        { id: '2026-12-30', totals: { calories: 2000, protein: 150, fat: 60, carbs: 200 } },
      ],
      dateIds: [
        '2026-12-24',
        '2026-12-25',
        '2026-12-26',
        '2026-12-27',
        '2026-12-28',
        '2026-12-29',
        '2026-12-30',
      ],
    };

    const values = metric.calculate(data);
    const avgCalStr = String(values[1].value);
    // 4000 / 2 = 2000 (formatted as 2,000 or 2000 depending on locale)
    expect(avgCalStr.replace(/,/g, '')).toContain('2000');
  });

  test('TrendsMetric handles < 2 days gracefully and computes 2-day rolling average for 2 days', () => {
    const metric = new TrendsMetric();

    const oneDayData: MetricData = {
      id: 'calc-1',
      totals: { calories: 2000, protein: 150, fat: 60, carbs: 200 },
      targets: { calories: 2000, protein: 150, fat: 65, carbs: 200 },
      breakdown: [
        { id: '2026-12-30', totals: { calories: 2000, protein: 150, fat: 60, carbs: 200 } },
      ],
      dateIds: ['2026-12-30'],
    };
    const oneDayRes = metric.calculate(oneDayData);
    expect(oneDayRes).toHaveLength(1);

    const twoDayData: MetricData = {
      id: 'calc-2',
      totals: { calories: 4200, protein: 300, fat: 120, carbs: 420 },
      targets: { calories: 2000, protein: 150, fat: 65, carbs: 200 },
      breakdown: [
        { id: '2026-12-29', totals: { calories: 2000, protein: 140, fat: 60, carbs: 200 } },
        { id: '2026-12-30', totals: { calories: 2200, protein: 160, fat: 60, carbs: 220 } },
      ],
      dateIds: ['2026-12-29', '2026-12-30'],
    };
    const twoDayRes = metric.calculate(twoDayData);
    expect(twoDayRes.length).toBeGreaterThanOrEqual(4);
    expect(String(twoDayRes[0].value).replace(/,/g, '')).toContain('2100');
  });
});

describe('CommandRegistrar & RenameWatcher settings wiring', () => {
  test('toggle-debug-mode command dynamically respects developerModeEnabled via checkCallback', () => {
    const registered: Array<{ id: string; checkCallback?: (checking: boolean) => boolean }> = [];
    let debugState = false;
    const mockPlugin = {
      settings: { developerModeEnabled: false, fatSecretApiKey: '', fatSecretApiSecret: '' },
      logger: {
        debug: jest.fn(),
        error: jest.fn(),
        getDebugMode: () => debugState,
        setDebugMode: (v: boolean) => {
          debugState = v;
        },
      },
      addCommand: (cmd: { id: string; checkCallback?: (checking: boolean) => boolean }) => {
        registered.push(cmd);
      },
      dataManager: { createFoodItemCallback: () => jest.fn() },
    } as unknown as MacrosPlugin;

    registerCommands(mockPlugin);
    const dbgCmd = registered.find((c) => c.id === 'toggle-debug-mode');
    expect(dbgCmd).toBeDefined();
    expect(dbgCmd?.checkCallback?.(true)).toBe(false);

    mockPlugin.settings.developerModeEnabled = true;
    expect(dbgCmd?.checkCallback?.(true)).toBe(true);
    expect(dbgCmd?.checkCallback?.(false)).toBe(true);
    expect(debugState).toBe(true);
  });

  test('RenameWatcher updates frontmatter aliases when includeAliasesOnRename is enabled', async () => {
    const fm: Record<string, unknown> = { aliases: ['Old Oats', 'Breakfast Grain'] };
    const renamedFile = makeTFile('Nutrition/New Oats.md');

    let renameHandler: ((file: TFile, oldPath: string) => void) | null = null;
    const mockPlugin = {
      settings: {
        followRenamesEnabled: true,
        includeAliasesOnRename: true,
        caseSensitiveFoodMatch: true,
        storageFolder: 'Nutrition',
        mealTemplates: [],
        autoConfirmRenames: true,
        backupOnRename: false,
      },
      app: {
        vault: {
          on: (_event: string, cb: (file: TFile, oldPath: string) => void) => {
            renameHandler = cb;
            return {};
          },
          getMarkdownFiles: () => [],
        },
        fileManager: {
          processFrontMatter: async (
            _file: TFile,
            fn: (frontmatter: Record<string, unknown>) => void
          ) => {
            fn(fm);
          },
        },
      },
      registerEvent: jest.fn(),
      logger: { debug: jest.fn(), error: jest.fn() },
      saveSettings: jest.fn(),
    } as unknown as MacrosPlugin;

    const watcher = new RenameWatcher(mockPlugin);
    watcher.init();
    expect(renameHandler).not.toBeNull();
    if (renameHandler) {
      renameHandler(renamedFile, 'Nutrition/Old Oats.md');
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(fm.aliases).toEqual(['New Oats', 'Breakfast Grain']);
  });
});
