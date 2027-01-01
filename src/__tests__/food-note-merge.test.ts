import { App, TFile } from 'obsidian';
import {
  isPropertyValuePresent,
  mergeFoodNoteFile,
  mergeFrontmatterProperties,
  parseFrontmatterRecord,
  previewFoodMergeCounts,
  serializeMergedMarkdown,
  splitFrontmatter,
} from '../utils/nutrition/foodNoteMerge';

function makeMockFile(path: string): TFile {
  const file = new TFile();
  file.path = path;
  const parts = path.split('/');
  file.name = parts[parts.length - 1] || '';
  file.basename = file.name.replace(/\.md$/i, '');
  file.extension = 'md';
  return file;
}

describe('foodNoteMerge utilities', () => {
  test('isPropertyValuePresent treats explicit 0, false, and valid Date as present; null/empty/NaN as absent', () => {
    expect(isPropertyValuePresent(0)).toBe(true);
    expect(isPropertyValuePresent(89.5)).toBe(true);
    expect(isPropertyValuePresent(false)).toBe(true);
    expect(isPropertyValuePresent(true)).toBe(true);
    expect(isPropertyValuePresent('usda')).toBe(true);
    expect(isPropertyValuePresent(new Date('2026-12-30T00:00:00.000Z'))).toBe(true);
    expect(isPropertyValuePresent(['tag'])).toBe(true);
    expect(isPropertyValuePresent({ a: 1 })).toBe(true);

    expect(isPropertyValuePresent(undefined)).toBe(false);
    expect(isPropertyValuePresent(null)).toBe(false);
    expect(isPropertyValuePresent('')).toBe(false);
    expect(isPropertyValuePresent('   ')).toBe(false);
    expect(isPropertyValuePresent(Number.NaN)).toBe(false);
    expect(isPropertyValuePresent(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isPropertyValuePresent(new Date('not-a-date'))).toBe(false);
    expect(isPropertyValuePresent([])).toBe(false);
    expect(isPropertyValuePresent({})).toBe(false);
  });

  test('splitFrontmatter and parseFrontmatterRecord handle standard, empty, BOM, CRLF, and body-only notes', () => {
    const standard = '---\ncalories: 89\nsugar:\n---\n# Banana\nBody text\n';
    const parsed = parseFrontmatterRecord(standard);
    expect(parsed.hasFrontmatter).toBe(true);
    expect(parsed.props).toEqual({ calories: 89, sugar: null });
    expect(parsed.body).toBe('# Banana\nBody text\n');

    const withBomCrlf = '\uFEFF---\r\ncalories: 50\r\n---\r\nLine 1\r\n';
    const splitBom = splitFrontmatter(withBomCrlf);
    expect(splitBom.hasFrontmatter).toBe(true);
    expect(splitBom.yamlText).toBe('calories: 50');
    expect(splitBom.body).toBe('Line 1\r\n');

    const emptyFm = '---\n---\nJust body';
    expect(parseFrontmatterRecord(emptyFm)).toEqual({
      hasFrontmatter: true,
      props: {},
      body: 'Just body',
    });

    const noFm = '# Plain note\nNo frontmatter here.';
    expect(parseFrontmatterRecord(noFm)).toEqual({
      hasFrontmatter: false,
      props: {},
      body: noFm,
    });
  });

  test('fill-missing only fills absent/empty properties (including explicit 0) and preserves all existing values & key order', () => {
    const createdDate = new Date('2026-12-30T00:00:00.000Z');
    const existing: Record<string, unknown> = {
      calories: 89,
      protein: 0, // explicit 0 MUST count as already present
      fat: null,
      carbs: '',
      vitaminA: null,
      alcohol: null,
      customFlag: false, // explicit false MUST count as already present
      created: createdDate,
      myCustomProp: 'keep-me',
    };
    const incoming: Record<string, unknown> = {
      calories: 105, // ignored (already present)
      protein: 2.5, // ignored (existing explicit 0 is present)
      fat: 0.33, // filled
      carbs: 22.84, // filled
      vitaminA: 0.000003, // filled
      alcohol: 0, // filled with explicit 0
      vitaminC: null, // ignored (absent in incoming)
      customFlag: true, // ignored (existing false is present)
      created: new Date('2026-12-31T00:00:00.000Z'), // ignored (existing Date is present)
      potassium: 0.358, // appended (new key)
    };

    const res = mergeFrontmatterProperties(existing, incoming, 'fill-missing');
    expect(res.writtenKeys).toEqual(['fat', 'carbs', 'vitaminA', 'alcohol', 'potassium']);
    expect(res.skippedKeys).toEqual(['calories', 'protein', 'customFlag', 'created']);
    expect(res.merged).toEqual({
      calories: 89,
      protein: 0,
      fat: 0.33,
      carbs: 22.84,
      vitaminA: 0.000003,
      alcohol: 0,
      customFlag: false,
      created: createdDate,
      myCustomProp: 'keep-me',
      potassium: 0.358,
    });
    expect(Object.keys(res.merged)).toEqual([
      'calories',
      'protein',
      'fat',
      'carbs',
      'vitaminA',
      'alcohol',
      'customFlag',
      'created',
      'myCustomProp',
      'potassium',
    ]);
  });

  test('update-existing overwrites all properties present in incoming note while preserving all other original properties', () => {
    const existing: Record<string, unknown> = {
      calories: 89,
      protein: 1.09,
      fat: 0.33,
      vitaminB1: 0.000031, // absent in incoming -> MUST be preserved
      vitaminC: null, // absent in incoming -> stays null
      myCustomNote: 'keep-me', // not in incoming -> MUST be preserved
    };
    const incoming: Record<string, unknown> = {
      calories: 95,
      protein: 1.25,
      fat: 0, // explicit 0 IS present -> MUST overwrite 0.33
      vitaminB1: null, // absent in incoming -> MUST NOT overwrite 0.000031
      vitaminC: undefined,
      potassium: 0.358, // new key -> appended
    };

    const res = mergeFrontmatterProperties(existing, incoming, 'update-existing');
    expect(res.writtenKeys).toEqual(['calories', 'protein', 'fat', 'potassium']);
    expect(res.skippedKeys).toEqual([]);
    expect(res.merged).toEqual({
      calories: 95,
      protein: 1.25,
      fat: 0,
      vitaminB1: 0.000031,
      vitaminC: null,
      myCustomNote: 'keep-me',
      potassium: 0.358,
    });
  });

  test('resolves bidirectional propertyAliases when merging between default and Templater-styled notes', () => {
    const aliases = {
      niacin: ['vitaminB3', 'b3'],
      saturated_fat: ['saturatedFat'],
    };

    // Case A: existing uses Templater alias `vitaminB3`, incoming uses canonical `niacin`
    const resA = mergeFrontmatterProperties(
      { calories: 89, vitaminB3: null, saturatedFat: 0.11 },
      { calories: 92, niacin: 0.000665, saturated_fat: 0.15 },
      'fill-missing',
      aliases
    );
    expect(resA.writtenKeys).toEqual(['vitaminB3']);
    expect(resA.merged).toEqual({
      calories: 89,
      vitaminB3: 0.000665,
      saturatedFat: 0.11,
    });
    expect('niacin' in resA.merged).toBe(false);
    expect('saturated_fat' in resA.merged).toBe(false);

    // Case B: existing uses canonical `niacin`, incoming uses alias `vitaminB3`
    const resB = mergeFrontmatterProperties(
      { niacin: 0.0005 },
      { vitaminB3: 0.0009 },
      'update-existing',
      aliases
    );
    expect(resB.writtenKeys).toEqual(['niacin']);
    expect(resB.merged).toEqual({ niacin: 0.0009 });
    expect('vitaminB3' in resB.merged).toBe(false);
  });

  test('serializeMergedMarkdown emits empty `property:`, plain decimal numbers, and untouched body', () => {
    const output = serializeMergedMarkdown(
      {
        title: 'Bananas, raw',
        calories: 89,
        vitaminK: 2e-7,
        vitaminD: null,
        biotin: undefined,
      },
      '\n# My Notes\nCustom body text.\n'
    );

    expect(output).toContain('vitaminK: 0.0000002\n');
    expect(output).toContain('vitaminD:\n');
    expect(output).toContain('biotin:\n');
    expect(output).not.toContain(': null');
    expect(output).not.toMatch(/2e-7/i);
    expect(output.endsWith('---\n\n# My Notes\nCustom body text.\n')).toBe(true);
  });

  test('previewFoodMergeCounts and mergeFoodNoteFile handle disk reads/writes and no-op fill-missing', async () => {
    const existingMd = [
      '---',
      'calories: 89',
      'protein: 1.09',
      'vitaminA:',
      'customTag: organic',
      '---',
      '',
      'Original body',
    ].join('\n');

    const incomingMd = [
      '---',
      'calories: 95',
      'protein: 1.2',
      'vitaminA: 0.000003',
      'vitaminK: 0.0000002',
      '---',
      '',
      'Incoming body that must not replace original body',
    ].join('\n');

    expect(previewFoodMergeCounts(existingMd, incomingMd)).toEqual({
      fillMissingCount: 2, // vitaminA, vitaminK
      updateExistingCount: 4, // calories, protein, vitaminA, vitaminK
    });

    const file = makeMockFile('Nutrition/Banana.md');
    let diskContent = existingMd;
    const modifyMock = jest.fn(async (_f: TFile, next: string) => {
      diskContent = next;
    });
    const mockApp = {
      vault: {
        read: jest.fn(async () => diskContent),
        modify: modifyMock,
      },
    } as unknown as App;

    // 1. Fill missing
    const fillRes = await mergeFoodNoteFile(mockApp, file, incomingMd, 'fill-missing');
    expect(fillRes.writtenKeys).toEqual(['vitaminA', 'vitaminK']);
    expect(modifyMock).toHaveBeenCalledTimes(1);
    expect(diskContent).toContain('calories: 89');
    expect(diskContent).toContain('protein: 1.09');
    expect(diskContent).toContain('vitaminA: 0.000003');
    expect(diskContent).toContain('vitaminK: 0.0000002');
    expect(diskContent).toContain('customTag: organic');
    expect(diskContent).toContain('Original body');
    expect(diskContent).not.toContain('Incoming body');

    // 2. Second fill-missing with same incoming note should be a no-op (no unnecessary disk write)
    const noopRes = await mergeFoodNoteFile(mockApp, file, incomingMd, 'fill-missing');
    expect(noopRes.writtenKeys).toEqual([]);
    expect(modifyMock).toHaveBeenCalledTimes(1);

    // 3. Update existing overwrites changed present incoming keys while skipping already-identical values
    // and preserving customTag & original body
    const updateRes = await mergeFoodNoteFile(mockApp, file, incomingMd, 'update-existing');
    expect(updateRes.writtenKeys).toEqual(['calories', 'protein']);
    expect(modifyMock).toHaveBeenCalledTimes(2);
    expect(diskContent).toContain('calories: 95');
    expect(diskContent).toContain('protein: 1.2');
    expect(diskContent).toContain('vitaminA: 0.000003');
    expect(diskContent).toContain('vitaminK: 0.0000002');
    expect(diskContent).toContain('customTag: organic');
    expect(diskContent).toContain('Original body');
  });
});
