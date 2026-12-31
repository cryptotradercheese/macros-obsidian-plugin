import { App, TFile } from 'obsidian';
import {
  parseMacroFoodLine,
  extractServingSize,
  processNutritionalData,
  findMatchingFoodFile,
  openCreatedFoodNote,
  ProgressBarFactory,
  formatServing,
  formatCalorieTooltip,
  getRecommendedValue,
  extractMicronutrients,
  MICRONUTRIENT_MAP,
  parseAliasInput,
  formatAliasInput,
  sanitizePropertyAliases,
  setActivePropertyAliases,
  resolveFrontmatterValue,
  hasFrontmatterProperty,
} from '../utils';
import {
  formatGramAmount,
  toCanonicalMicronutrient,
  toGramsMicronutrient,
} from '../utils/nutrition/micronutrients';
import { isPathInFolder, replaceFoodNameInLine } from '../utils/rename';
import { formatMetadataNumberInputs } from '../managers/PropertiesNumberFormatter';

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

function attachCreateDiv(el: HTMLElement): void {
  if (!el.createDiv) {
    el.createDiv = function (
      this: HTMLElement,
      opts?: { cls?: string; text?: string }
    ): HTMLDivElement {
      const div = this.ownerDocument.createElement('div');
      if (opts?.cls) div.className = opts.cls;
      if (opts?.text !== undefined) div.textContent = opts.text;
      attachCreateDiv(div);
      this.appendChild(div);
      return div;
    };
  }
}

describe('parseMacroFoodLine', () => {
  test('parses standard food:quantity with timestamp and comment', () => {
    const res = parseMacroFoodLine('Chicken Breast:150g @12:30 // post workout');
    expect(res).toEqual({
      foodQuery: 'Chicken Breast',
      specifiedQuantity: 150,
      timestamp: '12:30',
      comment: 'post workout',
    });
  });

  test('does not misparse timestamp colon as quantity on bare food line', () => {
    const res = parseMacroFoodLine('- Apple @08:30');
    expect(res).toEqual({
      foodQuery: 'Apple',
      specifiedQuantity: null,
      timestamp: '08:30',
      comment: null,
    });
  });

  test('does not misparse colon inside comment as quantity', () => {
    const res = parseMacroFoodLine('Oats // note: soaked overnight');
    expect(res).toEqual({
      foodQuery: 'Oats',
      specifiedQuantity: null,
      timestamp: null,
      comment: 'note: soaked overnight',
    });
  });

  test('supports food names containing colons with quantity', () => {
    const res = parseMacroFoodLine('Brand: Greek Yogurt: 200g');
    expect(res).toEqual({
      foodQuery: 'Brand: Greek Yogurt',
      specifiedQuantity: 200,
      timestamp: null,
      comment: null,
    });
  });
});

describe('extractServingSize & formatServing', () => {
  test('does not falsely match "1 glass" as "1g"', () => {
    expect(extractServingSize('Per 1 glass - Calories: 120kcal')).toBe('Unknown');
    expect(extractServingSize('Per 100g - Calories: 165kcal')).toBe('100g');
    expect(extractServingSize('Per 1 cup - Calories: 200kcal')).toBe('1cup');
  });

  test('formatServing uses word boundary for units', () => {
    expect(formatServing('100g')).toContain('100');
    expect(formatServing('1 glass')).toBe('1 glass');
    expect(formatServing('150')).toContain('150');
  });
});

describe('processNutritionalData', () => {
  function makeMockApp(frontmatter: Record<string, unknown> | undefined): App {
    return {
      metadataCache: {
        getFileCache: () => (frontmatter ? { frontmatter } : null),
      },
    } as unknown as App;
  }

  test('accepts numeric serving_size in frontmatter', () => {
    const file = makeTFile('Nutrition/Oats.md');
    const app = makeMockApp({
      calories: 389,
      protein: 16.9,
      fat: 6.9,
      carbs: 66.3,
      serving_size: 100,
    });
    const res = processNutritionalData(app, file, 50);
    expect(res).not.toBeNull();
    expect(res?.calories).toBeCloseTo(194.5, 1);
    expect(res?.protein).toBeCloseTo(8.45, 1);
  });

  test('returns null when stored serving size is 0 or negative (no Infinity/NaN)', () => {
    const file = makeTFile('Nutrition/Bad.md');
    const app = makeMockApp({
      calories: 100,
      protein: 10,
      fat: 5,
      carbs: 10,
      serving_size: '0g',
    });
    expect(processNutritionalData(app, file, 100)).toBeNull();
  });

  test('defaults to 100g when serving_size is omitted from food frontmatter', () => {
    const file = makeTFile('Nutrition/Chicken.md');
    const app = makeMockApp({
      calories: 144,
      protein: 28.04,
      fat: 3.57,
      carbs: 0,
    });
    const res = processNutritionalData(app, file, 50);
    expect(res).not.toBeNull();
    expect(res?.calories).toBeCloseTo(72, 1);
    expect(res?.protein).toBeCloseTo(14.0, 1);

    const nonFoodFile = makeTFile('Notes/Journal.md');
    const nonFoodApp = makeMockApp({
      tags: ['journal'],
    });
    expect(processNutritionalData(nonFoodApp, nonFoodFile, 100)).toBeNull();
  });
});

describe('micronutrients teen DRI & unit conversion', () => {
  test('preserves teen (14-18) DRI overrides instead of adult symmetric values', () => {
    const teenMale = { sex: 'male' as const, age: 16, lifeStage: 'none' as const };
    const teenFemale = { sex: 'female' as const, age: 16, lifeStage: 'none' as const };
    expect(getRecommendedValue(MICRONUTRIENT_MAP['phosphorus'], teenMale)).toBe(1250);
    expect(getRecommendedValue(MICRONUTRIENT_MAP['phosphorus'], teenFemale)).toBe(1250);
    expect(getRecommendedValue(MICRONUTRIENT_MAP['copper'], teenMale)).toBe(890);
    expect(getRecommendedValue(MICRONUTRIENT_MAP['biotin'], teenMale)).toBe(25);
    expect(getRecommendedValue(MICRONUTRIENT_MAP['zinc'], teenFemale)).toBe(9);
  });

  test('converts copper mg to canonical µg and normalizes all mass units to grams', () => {
    expect(toCanonicalMicronutrient('copper', 0.9, 'mg')).toBeCloseTo(900, 4);
    expect(toCanonicalMicronutrient('iron', 0.002, 'g')).toBeCloseTo(2, 4);
    expect(toGramsMicronutrient('niacin', 9.634, 'mg')).toBe(0.009634);
    expect(toGramsMicronutrient('vitamin_b12', 0.27, 'ug')).toBe(2.7e-7);
    expect(formatGramAmount(2.7e-7)).toBe('0.00000027');
    expect(formatGramAmount(0.009634)).toBe('0.009634');
    expect(formatGramAmount(41.7)).toBe('41.7');
  });

  test('extractMicronutrients reads gram frontmatter (fiber, sugar, salt, mg/µg vitamins) and converts to display units', () => {
    const file = makeTFile('Nutrition/TestOff.md');
    const mockApp = {
      metadataCache: {
        getFileCache: () => ({
          frontmatter: {
            serving_size: '100g',
            fiber: 4.5,
            sugars: 12,
            salt: 0.8,
            potassium: 0.284, // 284 mg stored in grams
            vitamin_b12: 0.00000027, // 0.27 µg stored in grams
          },
        }),
      },
    } as unknown as App;
    const micros = extractMicronutrients(mockApp, file, 50);
    expect(micros.fiber).toBeCloseTo(2.25, 2);
    expect(micros.sugar).toBeCloseTo(6, 2);
    expect(micros.salt).toBeCloseTo(0.4, 2);
    expect(micros.potassium).toBeCloseTo(142, 4); // 284mg * 0.5
    expect(micros.vitamin_b12).toBeCloseTo(0.135, 6); // 0.27µg * 0.5
  });
});

describe('ProgressBarFactory & formatters', () => {
  test('renders 0% without overflow when target is 0', () => {
    const host = document.body.appendChild(document.createElement('div'));
    attachCreateDiv(host);
    ProgressBarFactory.createEnhancedTargetBar(host, 100, 0, 'protein');
    expect(host.querySelector('.overflow-indicator')).toBeNull();
    expect(host.querySelector('.progress-width-0')).not.toBeNull();
    host.remove();
  });

  test('does not give 0g bar the 5px micro-value width class', () => {
    const host = document.body.appendChild(document.createElement('div'));
    attachCreateDiv(host);
    ProgressBarFactory.createMacroProgressBar(host, 0, 'protein');
    expect(host.querySelector('.progress-width-5px')).toBeNull();
    expect(host.querySelector('.progress-width-0')).not.toBeNull();

    const host2 = document.body.appendChild(document.createElement('div'));
    attachCreateDiv(host2);
    ProgressBarFactory.createMacroProgressBar(host2, 2, 'protein');
    expect(host2.querySelector('.progress-width-5px')).not.toBeNull();
    host.remove();
    host2.remove();
  });

  test('formatCalorieTooltip does not say "Over" when remaining is 0', () => {
    const tip = formatCalorieTooltip(2000, 2000, 100);
    expect(tip.toLowerCase()).not.toContain('over');
    expect(tip).toContain('0');
  });
});

describe('findMatchingFoodFile & rename utilities', () => {
  test('matches file basename cleanly without broken /.md$/ regex', () => {
    const files = [makeTFile('Nutrition/Chicken Breast.md'), makeTFile('Nutrition/Cmd Food.md')];
    expect(findMatchingFoodFile(files, 'Chicken Breast')?.path).toBe('Nutrition/Chicken Breast.md');
    expect(findMatchingFoodFile(files, 'Cmd Food')?.path).toBe('Nutrition/Cmd Food.md');
  });

  test('isPathInFolder handles root folder and avoids sibling prefix collision', () => {
    expect(isPathInFolder('Nutrition/Chicken.md', 'Nutrition')).toBe(true);
    expect(isPathInFolder('Nutrition Notes/Chicken.md', 'Nutrition')).toBe(false);
    expect(isPathInFolder('Any/File.md', '')).toBe(true);
    expect(isPathInFolder('Any/File.md', '/')).toBe(true);
  });

  test('replaceFoodNameInLine handles bare lines, timestamps, comments, directives, and $ tokens', () => {
    expect(
      replaceFoodNameInLine('Chicken:150g @12:00 // lunch', 'Chicken', 'Roast $& Chicken', false)
    ).toBe('Roast $& Chicken:150g @12:00 // lunch');
    expect(replaceFoodNameInLine('- Chicken @08:30', 'Chicken', 'Turkey', false)).toBe(
      '- Turkey @08:30'
    );
    expect(replaceFoodNameInLine('meal: Chicken', 'Chicken', 'Turkey', false)).toBe(
      'meal: Chicken'
    );
    expect(replaceFoodNameInLine('group: Chicken', 'Chicken', 'Turkey', false)).toBe(
      'group: Chicken'
    );
    expect(replaceFoodNameInLine('id: Chicken', 'Chicken', 'Turkey', false)).toBe('id: Chicken');
  });
});

describe('configurable frontmatter property aliases', () => {
  afterEach(() => {
    setActivePropertyAliases({});
  });

  test('parseAliasInput preserves commas inside names and splits on semicolons or newlines', () => {
    expect(parseAliasInput('vitamin A, retinol; vitA\nVitamin A, Retinol ; ')).toEqual([
      'vitamin A, retinol',
      'vitA',
    ]);
    expect(formatAliasInput(['vitamin A, retinol', 'vitA'])).toBe('vitamin A, retinol; vitA');
    expect(
      sanitizePropertyAliases({
        vitamin_a: ['vitamin A, retinol', '  '],
        saturated_fat: 'saturatedFat; satFat',
        empty_prop: '',
      })
    ).toEqual({
      vitamin_a: ['vitamin A, retinol'],
      saturated_fat: ['saturatedFat', 'satFat'],
    });
  });

  test('resolveFrontmatterValue and hasFrontmatterProperty honor canonical keys, aliases, case-insensitive fallback, explicit 0, and empty keys', () => {
    const aliases = {
      vitamin_a: ['vitamin A, retinol'],
      biotin: ['vitamin B7, biotin'],
      calories: ['kcal'],
    };
    const fm = {
      'vitamin A, retinol': 0.0005,
      'Vitamin B7, Biotin': 0,
      kcal: null,
    };

    expect(resolveFrontmatterValue(fm, 'vitamin_a', aliases)).toBe(0.0005);
    expect(resolveFrontmatterValue(fm, 'biotin', aliases)).toBe(0);
    expect(resolveFrontmatterValue(fm, 'calories', aliases)).toBeUndefined();
    expect(hasFrontmatterProperty(fm, 'calories', aliases)).toBe(true);
    expect(hasFrontmatterProperty(fm, 'protein', aliases)).toBe(false);

    // Canonical key takes precedence when non-nullish
    expect(
      resolveFrontmatterValue(
        { vitamin_a: 0.0001, 'vitamin A, retinol': 0.0009 },
        'vitamin_a',
        aliases
      )
    ).toBe(0.0001);
  });

  test('processNutritionalData and extractMicronutrients resolve user-configured aliases (explicit and active)', () => {
    const file = makeTFile('Nutrition/CustomTemplateFood.md');
    const mockApp = {
      metadataCache: {
        getFileCache: () => ({
          frontmatter: {
            energyKcal: 200,
            proteinG: 20,
            fatG: 10,
            carbsG: 15,
            saturatedFat: 3.2,
            addedSugar: 0,
            'vitamin A, retinol': 0.00045, // 450 µg in grams
            'vitamin B7, biotin': 0.000015, // 15 µg in grams
            'vitamin C, ascorbic acid': 0.04, // 40 mg in grams
          },
        }),
      },
    } as unknown as App;

    // Without aliases, custom keys are NOT hardcoded so nothing matches
    expect(processNutritionalData(mockApp, file, 50)).toBeNull();
    expect(extractMicronutrients(mockApp, file, 50)).toEqual({});

    // With user-configured aliases active, macros and micronutrients resolve and scale accurately
    setActivePropertyAliases({
      calories: ['energyKcal'],
      protein: ['proteinG'],
      fat: ['fatG'],
      carbs: ['carbsG'],
      saturated_fat: ['saturatedFat'],
      added_sugar: ['addedSugar'],
      vitamin_a: ['vitamin A, retinol'],
      biotin: ['vitamin B7, biotin'],
      vitamin_c: ['vitamin C, ascorbic acid'],
    });

    const macros = processNutritionalData(mockApp, file, 50);
    expect(macros).not.toBeNull();
    expect(macros?.calories).toBeCloseTo(100, 4);
    expect(macros?.protein).toBeCloseTo(10, 4);
    expect(macros?.fat).toBeCloseTo(5, 4);
    expect(macros?.carbs).toBeCloseTo(7.5, 4);

    const micros = extractMicronutrients(mockApp, file, 50);
    expect(micros.saturated_fat).toBeCloseTo(1.6, 4);
    expect(micros.added_sugar).toBe(0);
    expect(micros.vitamin_a).toBeCloseTo(225, 4);
    expect(micros.biotin).toBeCloseTo(7.5, 4);
    expect(micros.vitamin_c).toBeCloseTo(20, 4);
  });
});

describe('openCreatedFoodNote', () => {
  test('respects none, current-tab, and new-tab modes and active flag', async () => {
    const file = makeTFile('Nutrition/Avocado.md');
    const currentLeaf = { openFile: jest.fn().mockResolvedValue(undefined) };
    const newLeaf = { openFile: jest.fn().mockResolvedValue(undefined) };
    const getLeaf = jest.fn((arg: unknown) => (arg === 'tab' ? newLeaf : currentLeaf));
    const app = { workspace: { getLeaf } } as unknown as App;

    // Mode 'none' -> does not touch workspace
    await openCreatedFoodNote(app, file, 'none');
    expect(getLeaf).not.toHaveBeenCalled();

    // Mode 'current-tab' -> workspace.getLeaf(false) + openFile(file, { active: true })
    await openCreatedFoodNote(app, file, 'current-tab');
    expect(getLeaf).toHaveBeenCalledWith(false);
    expect(currentLeaf.openFile).toHaveBeenCalledWith(file, { active: true });

    // Mode 'new-tab' with active=false -> workspace.getLeaf('tab') + openFile(file, { active: false })
    await openCreatedFoodNote(app, file, 'new-tab', false);
    expect(getLeaf).toHaveBeenCalledWith('tab');
    expect(newLeaf.openFile).toHaveBeenCalledWith(file, { active: false });
  });
});

describe('formatMetadataNumberInputs (Obsidian Properties UI)', () => {
  test('converts unfocused scientific-notation number inputs to plain decimals without touching focused or normal inputs', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const vitK = document.createElement('input');
    vitK.type = 'number';
    vitK.className = 'metadata-input metadata-input-number';
    vitK.value = '2e-7';

    const vitB12 = document.createElement('input');
    vitB12.type = 'number';
    vitB12.className = 'metadata-input metadata-input-number';
    vitB12.value = '2.7e-7';

    const focusedInput = document.createElement('input');
    focusedInput.type = 'number';
    focusedInput.className = 'metadata-input metadata-input-number';
    focusedInput.value = '5e-8';

    const normalInput = document.createElement('input');
    normalInput.type = 'number';
    normalInput.className = 'metadata-input metadata-input-number';
    normalInput.value = '0.0097';

    container.append(vitK, vitB12, focusedInput, normalInput);
    focusedInput.focus();

    const count = formatMetadataNumberInputs(container);
    expect(count).toBe(2);
    expect(vitK.value).toBe('0.0000002');
    expect(vitB12.value).toBe('0.00000027');
    expect(focusedInput.value).toBe('5e-8');
    expect(normalInput.value).toBe('0.0097');

    container.remove();
  });
});
