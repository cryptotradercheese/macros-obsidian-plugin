import { App, TFile } from 'obsidian';
import {
  parseMacroFoodLine,
  extractServingSize,
  processNutritionalData,
  findMatchingFoodFile,
  ProgressBarFactory,
  formatServing,
  formatCalorieTooltip,
  getRecommendedValue,
  extractMicronutrients,
  MICRONUTRIENT_MAP,
} from '../utils';
import {
  formatGramAmount,
  toCanonicalMicronutrient,
  toGramsMicronutrient,
} from '../utils/nutrition/micronutrients';
import { isPathInFolder, replaceFoodNameInLine } from '../utils/rename';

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
