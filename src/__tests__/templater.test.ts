import { App, TFile, TFolder } from 'obsidian';
import {
  FoodTemplateContext,
  buildFoodTemplateContext,
  createFoodNoteWithTemplater,
  isTemplaterAvailable,
  normalizeScientificNotation,
  renderFoodNoteWithTemplater,
  resolveTemplateFile,
  shouldUseTemplater,
} from '../core/templater';

function makeTFile(path: string): TFile {
  const file = new TFile();
  file.path = path;
  const parts = path.split('/');
  file.name = parts[parts.length - 1] || '';
  file.basename = file.name.replace(/\.md$/i, '');
  file.extension = 'md';
  return file;
}

function makeMockApp(options: {
  templateContent?: string;
  templatePath?: string;
  withTemplater?: boolean;
  useFallbackParseOnly?: boolean;
  parseImpl?: (wrapped: string, fnObj?: Record<string, unknown>) => Promise<string>;
}) {
  const files = new Map<string, { file: TFile; content: string }>();
  const folders = new Set<string>(['Nutrition', 'Templates']);

  if (options.templatePath && options.templateContent !== undefined) {
    files.set(options.templatePath, {
      file: makeTFile(options.templatePath),
      content: options.templateContent,
    });
  }

  const events: string[] = [];
  const startTask = jest.fn((p: string) => events.push(`start:${p}`));
  const endTask = jest.fn((p: string) => {
    events.push(`end:${p}`);
    return Promise.resolve();
  });

  const templaterEngine = options.withTemplater
    ? {
        create_running_config: jest.fn(
          (templateFile: TFile | undefined, targetFile: TFile, runMode: number) => ({
            template_file: templateFile,
            target_file: targetFile,
            run_mode: runMode,
            active_file: null,
          })
        ),
        start_templater_task: startTask,
        end_templater_task: endTask,
        ...(options.useFallbackParseOnly
          ? {
              parse_template: jest.fn(async (_cfg: unknown, wrapped: string) =>
                options.parseImpl ? options.parseImpl(wrapped) : wrapped
              ),
            }
          : {
              parse_template: jest.fn(),
              functions_generator: {
                generate_object: jest.fn(() =>
                  Promise.resolve({ date: { now: () => '2026-12-30' } })
                ),
              },
              parser: {
                parse_commands: jest.fn(async (wrapped: string, fnObj: Record<string, unknown>) =>
                  options.parseImpl ? options.parseImpl(wrapped, fnObj) : wrapped
                ),
              },
            }),
      }
    : undefined;

  const mockApp = {
    plugins: {
      plugins: templaterEngine ? { 'templater-obsidian': { templater: templaterEngine } } : {},
    },
    vault: {
      getAbstractFileByPath: (p: string) => files.get(p)?.file ?? null,
      getFolderByPath: (p: string) => (folders.has(p) ? new TFolder() : null),
      createFolder: jest.fn((p: string) => {
        folders.add(p);
        return Promise.resolve();
      }),
      create: jest.fn((p: string, content: string) => {
        events.push(`create:${p}`);
        const f = makeTFile(p);
        files.set(p, { file: f, content });
        return Promise.resolve(f);
      }),
      read: jest.fn((f: TFile) => Promise.resolve(files.get(f.path)?.content ?? '')),
      modify: jest.fn((f: TFile, content: string) => {
        events.push(`modify:${f.path}`);
        const existing = files.get(f.path);
        if (existing) existing.content = content;
        return Promise.resolve();
      }),
      delete: jest.fn((f: TFile) => {
        events.push(`delete:${f.path}`);
        files.delete(f.path);
        return Promise.resolve();
      }),
    },
    workspace: {
      trigger: jest.fn((ev: string) => events.push(`trigger:${ev}`)),
    },
  } as unknown as App;

  return { mockApp, files, events, startTask, endTask, templaterEngine };
}

const sampleFood: FoodTemplateContext = buildFoodTemplateContext({
  title: 'Apples, fuji, with skin, raw',
  description:
    'Per 100g - Calories: 64.7kcal | Fat: 0.16g | Carbs: 15.7g | Protein: 0.15g [Foundation]',
  source: 'usda',
  sourceUrl: 'https://fdc.nal.usda.gov/food-details/1750340/nutrients',
  calories: 64.7,
  protein: 0.148,
  fat: 0.162,
  carbs: 15.7,
  defaultServingSizeGrams: 150,
  micronutrients: {
    vitamin_c: 4.6,
    niacin: 0.091,
    vitamin_b6: 0.041,
    pantothenic_acid: 0.061,
    potassium: 107,
    saturated_fat: 0.03,
    added_sugar: 0,
    water: 83.6,
    ash: 0.428,
    alcohol: 0,
  },
  fdcId: '1750340',
  dataType: 'Foundation',
  foundationFood: true,
  created: '2026-12-30T00:00:00.000Z',
});

describe('Templater integration (src/core/templater.ts)', () => {
  test('detects Templater availability, resolves template files with/without .md, and evaluates shouldUseTemplater', () => {
    const { mockApp: withTp } = makeMockApp({
      withTemplater: true,
      templatePath: 'Templates/Food.md',
      templateContent: '# Template',
    });
    const { mockApp: withoutTp } = makeMockApp({ withTemplater: false });

    expect(isTemplaterAvailable(withTp)).toBe(true);
    expect(isTemplaterAvailable(withoutTp)).toBe(false);
    expect(resolveTemplateFile(withTp, 'Templates/Food.md')?.path).toBe('Templates/Food.md');
    expect(resolveTemplateFile(withTp, 'Templates/Food')?.path).toBe('Templates/Food.md');
    expect(resolveTemplateFile(withTp, 'Templates/Missing.md')).toBeNull();
    expect(
      shouldUseTemplater({ templaterEnabled: true, templaterTemplatePath: 'Templates/Food.md' })
    ).toBe(true);
    expect(
      shouldUseTemplater({ templaterEnabled: false, templaterTemplatePath: 'Templates/Food.md' })
    ).toBe(false);
    expect(shouldUseTemplater({ templaterEnabled: true, templaterTemplatePath: '   ' })).toBe(
      false
    );
  });

  test('buildFoodTemplateContext provides full snake_case + camelCase symmetry and top-level vitamins/minerals', () => {
    expect(sampleFood.foundation_food).toBe(true);
    expect(sampleFood.foundationFood).toBe(true);
    expect(sampleFood.source).toBe('usda');
    expect(sampleFood.source_url).toBe('https://fdc.nal.usda.gov/food-details/1750340/nutrients');
    expect(sampleFood.sourceUrl).toBe('https://fdc.nal.usda.gov/food-details/1750340/nutrients');
    expect('name' in sampleFood).toBe(false);
    expect('brands' in sampleFood).toBe(false);
    expect(sampleFood.default_serving_size).toBe('150g');
    expect(sampleFood.defaultServingSize).toBe('150g');
    expect(sampleFood.default_serving_size_grams).toBe(150);
    expect(sampleFood.defaultServingSizeGrams).toBe(150);
    expect(sampleFood.niacin).toBe(0.091);
    expect(sampleFood.vitamin_c).toBe(4.6);
    expect(sampleFood.vitaminC).toBe(4.6);
    expect(sampleFood.vitamin_b6).toBe(0.041);
    expect(sampleFood.vitaminB6).toBe(0.041);
    expect(sampleFood.pantothenic_acid).toBe(0.061);
    expect(sampleFood.pantothenicAcid).toBe(0.061);
    expect(sampleFood.saturated_fat).toBe(0.03);
    expect(sampleFood.saturatedFat).toBe(0.03);
    expect(sampleFood.added_sugar).toBe(0);
    expect(sampleFood.addedSugar).toBe(0);
    expect(sampleFood.water).toBe(83.6);
    expect(sampleFood.ash).toBe(0.428);
    expect(sampleFood.alcohol).toBe(0);
    expect(sampleFood.vitamin_d).toBeUndefined();
    expect(sampleFood.vitaminD).toBeUndefined();
  });

  test('normalizeScientificNotation converts scientific notation in YAML frontmatter only without touching body text', () => {
    const input =
      '---\nvitamin_b12: 2.7e-7\nvitamin_d: 1e-5\nbig_val: 1.5e+3\nniacin: 0.009634\ncreated: 2026-12-30T09:51:44.796Z\n---\n- B12: 2.7e-7g\n';
    const out = normalizeScientificNotation(input);
    expect(out).toContain('vitamin_b12: 0.00000027');
    expect(out).toContain('vitamin_d: 0.00001');
    expect(out).toContain('big_val: 1500');
    expect(out).toContain('niacin: 0.009634');
    expect(out).toContain('created: 2026-12-30T09:51:44.796Z');
    // Body text outside frontmatter is left completely untouched
    expect(out).toContain('- B12: 2.7e-7g');
  });

  test('binds `food` and `tp.food`, supports `let properties = { title: food.title }`, and guards task lifecycle', async () => {
    const templateBody = [
      '<%*',
      'let properties = {',
      '    title: food.title',
      '};',
      '%>',
      '# <% properties.title %>',
    ].join('\n');

    let capturedWrapped = '';
    let capturedFood: unknown;

    const { mockApp, files, events } = makeMockApp({
      withTemplater: true,
      templatePath: 'Templates/Food.md',
      templateContent: templateBody,
      parseImpl: async (wrapped, fnObj) => {
        capturedWrapped = wrapped;
        capturedFood = fnObj?.food;
        const tp = fnObj as { food: FoodTemplateContext };
        const food = tp.food;
        const properties = {
          title: food.title,
        };
        return Promise.resolve(
          `---\ntitle: ${properties.title}\ncalories: ${food.calories}\n---\n# ${properties.title}`
        );
      },
    });

    const created = await createFoodNoteWithTemplater(
      mockApp,
      'Templates/Food.md',
      'Nutrition/Fuji Apple.md',
      sampleFood
    );

    expect(created.path).toBe('Nutrition/Fuji Apple.md');
    expect(capturedWrapped.startsWith('<%* var food = tp.food; %>')).toBe(true);
    expect(capturedFood).toEqual(sampleFood);
    expect(files.get('Nutrition/Fuji Apple.md')?.content).toContain(
      'title: Apples, fuji, with skin, raw'
    );
    expect(files.get('Nutrition/Fuji Apple.md')?.content).toContain('calories: 64.7');

    // start_templater_task MUST precede vault.create; end_templater_task MUST follow modify
    expect(events.indexOf('start:Nutrition/Fuji Apple.md')).toBeLessThan(
      events.indexOf('create:Nutrition/Fuji Apple.md')
    );
    expect(events.indexOf('modify:Nutrition/Fuji Apple.md')).toBeLessThan(
      events.indexOf('end:Nutrition/Fuji Apple.md')
    );
    expect(events).toContain('trigger:templater:new-note-from-template');
  });

  test('falls back to parse_template with serialized food when parser internals are unavailable', async () => {
    let seenWrapped = '';
    const { mockApp, files } = makeMockApp({
      withTemplater: true,
      useFallbackParseOnly: true,
      templatePath: 'Templates/Food.md',
      templateContent: '<% food.title %>',
      parseImpl: async (wrapped) => {
        seenWrapped = wrapped;
        return Promise.resolve('Rendered via fallback');
      },
    });

    await createFoodNoteWithTemplater(
      mockApp,
      'Templates/Food.md',
      'Nutrition/Fallback.md',
      sampleFood
    );

    expect(seenWrapped).toContain('var food = {');
    expect(seenWrapped).toContain('"title":"Apples, fuji, with skin, raw"');
    expect(files.get('Nutrition/Fallback.md')?.content).toBe('Rendered via fallback');
  });

  test('cleans up created empty file and ends pending task if template execution fails', async () => {
    const { mockApp, files, events } = makeMockApp({
      withTemplater: true,
      templatePath: 'Templates/Broken.md',
      templateContent: '<%* throw new Error("boom"); %>',
      parseImpl: async () => Promise.reject(new Error('Template syntax error')),
    });

    await expect(
      createFoodNoteWithTemplater(
        mockApp,
        'Templates/Broken.md',
        'Nutrition/Broken Food.md',
        sampleFood
      )
    ).rejects.toThrow('Template syntax error');

    expect(files.has('Nutrition/Broken Food.md')).toBe(false);
    expect(events).toContain('delete:Nutrition/Broken Food.md');
    expect(events).toContain('end:Nutrition/Broken Food.md');
  });

  test('throws clear errors when Templater is not enabled or template file is missing', async () => {
    const { mockApp: noTp } = makeMockApp({ withTemplater: false });
    await expect(
      createFoodNoteWithTemplater(noTp, 'Templates/Food.md', 'Nutrition/X.md', sampleFood)
    ).rejects.toThrow(/Templater plugin is not installed or enabled/i);

    const { mockApp: missingFile } = makeMockApp({ withTemplater: true });
    await expect(
      createFoodNoteWithTemplater(missingFile, 'Templates/Nope.md', 'Nutrition/X.md', sampleFood)
    ).rejects.toThrow(/Templater template file not found/i);
  });

  test('renderFoodNoteWithTemplater renders in-memory without altering referenceFile and restores if mutated', async () => {
    const originalDiskContent = '---\ncalories: 50\ncustomKey: keep\n---\nOriginal body\n';
    const refFile = makeTFile('Nutrition/Existing.md');

    const { mockApp, files, events } = makeMockApp({
      withTemplater: true,
      templatePath: 'Templates/Food.md',
      templateContent: '<%* tR = `---\\ncalories: ${food.calories}\\nvitaminK: 2e-7\\n---\\n`; %>',
      parseImpl: async (_wrapped, fnObj) => {
        const tp = fnObj as { food: FoodTemplateContext };
        return `---\ncalories: ${tp.food.calories}\nvitaminK: 2e-7\n---\n`;
      },
    });
    files.set(refFile.path, { file: refFile, content: originalDiskContent });

    const rendered = await renderFoodNoteWithTemplater(
      mockApp,
      'Templates/Food.md',
      refFile,
      sampleFood
    );

    expect(rendered).toContain('calories: 64.7');
    expect(rendered).toContain('vitaminK: 0.0000002');
    expect(rendered).not.toMatch(/2e-7/i);
    expect(files.get(refFile.path)?.content).toBe(originalDiskContent);
    expect(events).not.toContain(`modify:${refFile.path}`);
    expect(events).toContain(`start:${refFile.path}`);
    expect(events).toContain(`end:${refFile.path}`);

    // If a template directly modifies referenceFile on disk (e.g. via processFrontMatter),
    // renderFoodNoteWithTemplater captures the frontmatter and restores original disk content.
    const { mockApp: mutApp, files: mutFiles } = makeMockApp({
      withTemplater: true,
      templatePath: 'Templates/Mutator.md',
      templateContent: '<%* /* calls processFrontMatter */ %>',
      parseImpl: async () => {
        const entry = mutFiles.get(refFile.path);
        if (entry) {
          entry.content = '---\ncalories: 99\n---\n';
        }
        return '';
      },
    });
    mutFiles.set(refFile.path, { file: refFile, content: originalDiskContent });

    const captured = await renderFoodNoteWithTemplater(
      mutApp,
      'Templates/Mutator.md',
      refFile,
      sampleFood
    );
    expect(captured).toContain('calories: 99');
    expect(mutFiles.get(refFile.path)?.content).toBe(originalDiskContent);
  });
});
