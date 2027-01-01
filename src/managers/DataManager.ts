import { Notice, TFolder, TFile, normalizePath } from 'obsidian';
import MacrosPlugin from '../main';
import { processNutritionalData } from '../utils/nutritionUtils';
import { parseMacroFoodLine, sanitizeFoodFileName } from '../utils/parsing/index';
import {
  fetchFatSecretMicronutrients,
  FoodItem,
  parseFatSecretDescriptionGrams,
} from '../core/api';
import { UnifiedFoodResult } from '../core/search';
import { OffFoodResult } from '../core/openFoodFacts';
import { hasFrontmatterProperty } from '../utils/nutrition/propertyAliases';
import {
  buildFoodTemplateContext,
  createFoodNoteWithTemplater,
  renderFoodNoteWithTemplater,
  shouldUseTemplater,
} from '../core/templater';
import {
  MICRONUTRIENT_KEYS,
  MICRONUTRIENT_MAP,
  formatGramAmount,
} from '../utils/nutrition/micronutrients';
import { openCreatedFoodNote } from '../utils/file';
import { mergeFoodNoteFile, previewFoodMergeCounts } from '../utils/nutrition/foodNoteMerge';
import { promptFoodConflictAction } from '../ui/modals/FoodConflictModal';
import { t } from '../lang/I18nManager';

// Constant used for interactive lines in macros blocks.
const INTERACTIVE_PREFIX = 'interactive:';

interface StructuredFoodItem {
  foodName: string;
  quantity: number;
  timestamp?: string | null;
  comment?: string | null;
}

interface StructuredSection {
  type: 'meal' | 'group';
  name: string;
  items: Map<string, StructuredFoodItem>; // lowerFoodName -> item
}

// Type definitions for the structured data
interface MacrosStructure {
  sections: Map<string, StructuredSection>; // `${type}:${lowerName}` -> section
  individualItems: Map<string, StructuredFoodItem>; // lowerFoodName -> item
}

interface NewItemsStructure {
  sections: Map<string, StructuredSection>;
  individualItems: Map<string, StructuredFoodItem>;
}

/**
 * DataManager
 * -----------
 * Manages all data-related operations for the Macros Plugin,
 * including cache management, file operations, and data fetching.
 */
export class DataManager {
  private plugin: MacrosPlugin;

  // Maps and caches moved from main class
  additionalMacros: Map<string, string[]> = new Map();
  macroTables: Map<string, string[]> = new Map();
  macrospcContainers: Map<string, Set<HTMLElement>> = new Map();
  macrocalcContainers: Set<HTMLElement> = new Set();
  _registeredDomElements: { el: HTMLElement; type: string; handler: EventListener }[] = [];

  // File cache system
  private fileCache: Map<string, TFile[]> = new Map();
  private contentCache: Map<string, string> = new Map();

  // CONCURRENCY LOCK: A simple update mutex to serialize file modifications
  private updateMutex: Promise<void> = Promise.resolve();

  constructor(plugin: MacrosPlugin) {
    this.plugin = plugin;
    this.additionalMacros = new Map();
  }

  /**
   * Register a DOM event for proper cleanup during plugin unload
   * @param el The HTML element to attach the event to
   * @param type The event type (e.g., 'click')
   * @param handler The event handler function
   */
  public registerDomEvent(el: HTMLElement, type: string, handler: EventListener): void {
    el.addEventListener(type, handler);
    this._registeredDomElements.push({ el, type, handler });
  }

  /**
   * Invalidates the file cache. Call this on file modifications.
   */
  invalidateFileCache(): void {
    this.fileCache.clear();
    this.contentCache.clear();
  }

  /**
   * Clears all caches and data structures. More comprehensive than invalidateFileCache.
   */
  clearAllCaches(): void {
    this.fileCache.clear();
    this.contentCache.clear();
    this.macroTables.clear();
    this.additionalMacros.clear();
  }

  /**
   * Reads the content of a file, with caching for performance
   * @param file The file to read
   * @param forceRefresh Whether to force a fresh read
   * @returns The file content as a string
   */
  async readFileContent(file: TFile, forceRefresh = false): Promise<string> {
    try {
      // Check if we need to bypass the cache
      if (forceRefresh || !this.contentCache.has(file.path)) {
        const content = await this.plugin.app.vault.cachedRead(file);
        this.contentCache.set(file.path, content);
        return content;
      }

      return this.contentCache.get(file.path) || '';
    } catch (error) {
      this.plugin.logger.error(`Error reading file ${file.path}:`, error);
      throw error;
    }
  }

  /**
   * Gets the active file in the editor
   * @returns The active file or null if none
   */
  getActiveFile(): TFile | null {
    return this.plugin.app.workspace.getActiveFile();
  }

  /**
   * Centralizes the logic for finding and extracting macros blocks from files
   * @param id The ID of the macros block
   * @param includeAllLines Whether to include bullet points
   * @returns The extracted lines or null if not found
   */
  async getMacrosBlockContent(id: string, includeAllLines = true): Promise<string[] | null> {
    try {
      const files = this.plugin.app.vault.getMarkdownFiles();

      const safeId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(
        '```[\\t ]*macros\\s+id:[\\t ]*' + safeId + '[\\t ]*\\r?\\n([\\s\\S]*?)```',
        'mi'
      );

      for (const file of files) {
        try {
          // Read the full file content
          const content = await this.readFileContent(file);

          // Look for macros blocks with this ID
          const match = content.match(regex);

          if (match) {
            // Get all lines from the match
            const lines = match[1]
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter((line) => line !== '');

            // If we need all lines, return them; otherwise filter out bullet points
            if (includeAllLines) {
              this.plugin.logger.debug(
                `Found ${lines.length} lines for ID: ${id} (including bullets)`
              );
              return lines;
            } else {
              const filteredLines = lines.filter(
                (line) => !line.startsWith('-') && !line.startsWith('*')
              );
              this.plugin.logger.debug(
                `Found ${filteredLines.length} lines for ID: ${id} (excluding bullets)`
              );
              return filteredLines;
            }
          }
        } catch (error) {
          this.plugin.logger.error(`Error reading file for ID ${id}:`, error);
        }
      }

      this.plugin.logger.debug(`No macros block found for ID: ${id}`);
      return null;
    } catch (error) {
      this.plugin.logger.error(`Error getting macros block content for ID ${id}:`, error);
      return null;
    }
  }

  /**
   * Modifies a macros block in a file
   * @param id The ID of the macros block
   * @param newLines The new lines to put in the block
   * @returns Whether the update was successful
   */
  async updateMacrosBlock(id: string, newLines: string[]): Promise<boolean> {
    let updated = false;
    try {
      await this.queueUpdate(async () => {
        const files = this.plugin.app.vault.getMarkdownFiles();
        const safeId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(
          '```[\\t ]*macros\\s+id:[\\t ]*' + safeId + '[\\t ]*\\r?\\n([\\s\\S]*?)```',
          'mi'
        );

        for (const file of files) {
          const content = await this.readFileContent(file, true);
          if (!regex.test(content)) continue;

          let replacedInProcess = false;
          await this.plugin.app.vault.process(file, (liveContent) => {
            const liveMatch = liveContent.match(regex);
            if (!liveMatch) return liveContent;
            const eol = liveContent.includes('\r\n') ? '\r\n' : '\n';
            const newBlock =
              '```macros' +
              eol +
              'id: ' +
              id +
              (newLines.length > 0 ? eol + newLines.join(eol) : '') +
              eol +
              '```';
            replacedInProcess = true;
            return liveContent.replace(liveMatch[0], () => newBlock);
          });

          if (replacedInProcess) {
            this.invalidateFileCache();
            this.macroTables.set(id, newLines);
            this.plugin.logger.debug(`Updated macros block for ID: ${id}`);
            updated = true;
            return;
          }
        }

        this.plugin.logger.debug(`Could not find macros block for ID: ${id} to update`);
      });
      return updated;
    } catch (error) {
      this.plugin.logger.error(`Error updating macros block for ID ${id}:`, error);
      return false;
    }
  }

  /**
   * Creates a reusable callback function for handling selected food items
   * Updated to work with both FatSecret and USDA (UnifiedFoodResult) formats
   * FIXED: Proper file existence checking and error handling
   */
  createFoodItemCallback() {
    return async (selectedFood: UnifiedFoodResult | FoodItem) => {
      try {
        let foodName: string;
        let servingSize: string;
        let rawDescriptionForServing = '';
        let nutritionalData: {
          calories: string;
          kj?: string;
          protein: string;
          fat: string;
          carbs: string;
          fiber?: string;
          sugars?: string;
          salt?: string;
        };
        let additionalMetadata: {
          source: string;
          brands?: string;
          categories?: string;
          ingredients?: string[];
          nutritionGrade?: string;
          novaGroup?: number;
          ecoscore?: string;
          dataQuality?: string;
          completeness?: number;
          imageUrl?: string;
        } = {
          source: 'unknown',
        };

        // Check if this is a UnifiedFoodResult (from the new search system).
        // The legacy FatSecret FoodItem has no `source` field.
        if ('source' in selectedFood) {
          foodName = selectedFood.name;

          if (selectedFood.source === 'openfoodfacts') {
            // Handle Open Food Facts format
            servingSize = `${selectedFood.gramsServing}g`;

            // Extract nutrition from structured fields or raw OffFoodResult; never default missing values to 0
            const offData =
              selectedFood.raw && typeof selectedFood.raw === 'object'
                ? (selectedFood.raw as Partial<OffFoodResult>)
                : undefined;
            const hasStructuredOff =
              selectedFood.calories !== undefined ||
              selectedFood.kj !== undefined ||
              selectedFood.protein !== undefined ||
              selectedFood.fat !== undefined ||
              selectedFood.carbs !== undefined ||
              (offData &&
                (typeof offData.calories === 'number' ||
                  typeof offData.kj === 'number' ||
                  typeof offData.protein === 'number' ||
                  typeof offData.fat === 'number' ||
                  typeof offData.carbs === 'number'));
            if (hasStructuredOff) {
              const cal = selectedFood.calories ?? offData?.calories;
              const kjVal = selectedFood.kj ?? offData?.kj;
              const prot = selectedFood.protein ?? offData?.protein;
              const f = selectedFood.fat ?? offData?.fat;
              const c = selectedFood.carbs ?? offData?.carbs;
              nutritionalData = {
                calories: cal != null && Number.isFinite(cal) ? cal.toString() : '',
                kj: kjVal != null && Number.isFinite(kjVal) ? kjVal.toString() : undefined,
                protein: prot != null && Number.isFinite(prot) ? prot.toString() : '',
                fat: f != null && Number.isFinite(f) ? f.toString() : '',
                carbs: c != null && Number.isFinite(c) ? c.toString() : '',
                fiber: offData?.fiber?.toString(),
                sugars: offData?.sugars?.toString(),
                salt: offData?.salt?.toString(),
              };
            } else {
              // Fallback: parse from description (leaves missing fields empty)
              nutritionalData = this.extractNutritionalDataFromDescription(
                selectedFood.description
              );
            }

            // Set Open Food Facts specific metadata
            additionalMetadata = {
              source: 'openfoodfacts',
              brands: selectedFood.brandName,
              categories: selectedFood.categories,
              ingredients: selectedFood.ingredients,
              nutritionGrade: selectedFood.nutritionGrade,
              novaGroup: selectedFood.novaGroup,
              ecoscore: selectedFood.ecoscore,
              dataQuality: selectedFood.dataQuality,
              completeness: selectedFood.completeness,
              imageUrl: selectedFood.imageUrl,
            };
          } else if (selectedFood.source === 'usda') {
            // Handle USDA format: use structured fields when available, else parse description without fabricating 0s
            servingSize = `${selectedFood.gramsServing}g`;
            const usdaRaw =
              selectedFood.raw && typeof selectedFood.raw === 'object'
                ? (selectedFood.raw as {
                    calories?: number;
                    kj?: number;
                    protein?: number;
                    fat?: number;
                    carbs?: number;
                  })
                : undefined;
            const hasStructuredUsda =
              selectedFood.calories !== undefined ||
              selectedFood.kj !== undefined ||
              selectedFood.protein !== undefined ||
              selectedFood.fat !== undefined ||
              selectedFood.carbs !== undefined ||
              (usdaRaw !== undefined &&
                (typeof usdaRaw.calories === 'number' ||
                  typeof usdaRaw.kj === 'number' ||
                  typeof usdaRaw.protein === 'number' ||
                  typeof usdaRaw.fat === 'number' ||
                  typeof usdaRaw.carbs === 'number'));

            if (hasStructuredUsda) {
              const cal = selectedFood.calories ?? usdaRaw?.calories;
              const kjVal = selectedFood.kj ?? usdaRaw?.kj;
              const prot = selectedFood.protein ?? usdaRaw?.protein;
              const f = selectedFood.fat ?? usdaRaw?.fat;
              const c = selectedFood.carbs ?? usdaRaw?.carbs;
              nutritionalData = {
                calories: cal != null && Number.isFinite(cal) ? cal.toString() : '',
                kj: kjVal != null && Number.isFinite(kjVal) ? kjVal.toString() : undefined,
                fat: f != null && Number.isFinite(f) ? f.toString() : '',
                carbs: c != null && Number.isFinite(c) ? c.toString() : '',
                protein: prot != null && Number.isFinite(prot) ? prot.toString() : '',
              };
            } else {
              nutritionalData = this.extractNutritionalDataFromDescription(
                selectedFood.description
              );
            }

            additionalMetadata = {
              source: 'usda',
              ...(selectedFood.brandName && { brands: selectedFood.brandName }),
              ...(selectedFood.categories && { categories: selectedFood.categories }),
              ...(selectedFood.ingredients && { ingredients: selectedFood.ingredients }),
            };
          } else {
            // Handle FatSecret format (normalize to per 100g)
            const hasStructuredFs =
              selectedFood.calories !== undefined ||
              selectedFood.protein !== undefined ||
              selectedFood.fat !== undefined ||
              selectedFood.carbs !== undefined;
            if (hasStructuredFs) {
              servingSize = `${selectedFood.gramsServing || 100}g`;
              nutritionalData = {
                calories:
                  selectedFood.calories != null && Number.isFinite(selectedFood.calories)
                    ? selectedFood.calories.toString()
                    : '',
                kj:
                  selectedFood.kj != null && Number.isFinite(selectedFood.kj)
                    ? selectedFood.kj.toString()
                    : undefined,
                protein:
                  selectedFood.protein != null && Number.isFinite(selectedFood.protein)
                    ? selectedFood.protein.toString()
                    : '',
                fat:
                  selectedFood.fat != null && Number.isFinite(selectedFood.fat)
                    ? selectedFood.fat.toString()
                    : '',
                carbs:
                  selectedFood.carbs != null && Number.isFinite(selectedFood.carbs)
                    ? selectedFood.carbs.toString()
                    : '',
              };
            } else {
              const fsRaw = selectedFood.raw as { food_description?: string } | undefined;
              if (fsRaw && fsRaw.food_description) {
                rawDescriptionForServing = fsRaw.food_description;
                servingSize = this.extractServingSize(fsRaw.food_description);
                nutritionalData = this.extractNutritionalData(fsRaw.food_description);
              } else {
                rawDescriptionForServing = selectedFood.description || '';
                servingSize = `${selectedFood.gramsServing}g`;
                nutritionalData = this.extractNutritionalDataFromDescription(
                  selectedFood.description
                );
              }
            }

            additionalMetadata = {
              source: 'fatsecret',
              ...(selectedFood.brandName && { brands: selectedFood.brandName }),
              ...(selectedFood.categories && { categories: selectedFood.categories }),
              ...(selectedFood.imageUrl && { imageUrl: selectedFood.imageUrl }),
            };
          }
        } else {
          // Handle legacy FoodItem format (existing code)
          foodName = selectedFood.food_name;
          rawDescriptionForServing = selectedFood.food_description || '';
          servingSize = this.extractServingSize(selectedFood.food_description);
          nutritionalData = this.extractNutritionalData(selectedFood.food_description);
          additionalMetadata = {
            source: 'fatsecret',
            ...(selectedFood.brand_name && { brands: selectedFood.brand_name }),
          };
        }

        // Validate that we have the required data
        if (!foodName) {
          throw new Error('Food name is missing');
        }

        // Narrowed views for the branches below (selectedFood is a union here).
        const unified: UnifiedFoodResult | undefined =
          'source' in selectedFood ? selectedFood : undefined;
        const legacyItem: FoodItem | undefined =
          'source' in selectedFood ? undefined : selectedFood;

        // ---- Resolve micronutrients ----------------------------------------
        // USDA and Open Food Facts attach canonical micronutrients (per 100g)
        // directly to the unified result. FatSecret text search only returns macros,
        // whereas ID search already populated unified.micronutrients.
        let micronutrients: Record<string, number> = {};
        const hasPrepopulatedMicros = unified?.micronutrients !== undefined;
        if (unified?.micronutrients && typeof unified.micronutrients === 'object') {
          micronutrients = { ...unified.micronutrients };
        }

        if (!hasPrepopulatedMicros && additionalMetadata.source === 'fatsecret') {
          const foodId: string | undefined =
            (unified?.raw as { food_id?: string } | undefined)?.food_id ?? legacyItem?.food_id;
          const fsKey = this.plugin.settings.fatSecretApiKey?.trim();
          const fsSecret = this.plugin.settings.fatSecretApiSecret?.trim();
          if (foodId && fsKey && fsSecret) {
            try {
              const fsMicros = await fetchFatSecretMicronutrients(
                this.plugin.app,
                String(foodId),
                fsKey,
                fsSecret
              );
              if (fsMicros) {
                micronutrients = fsMicros.micronutrients;
              }
            } catch (microErr) {
              this.plugin.logger.error('Error fetching FatSecret micronutrients:', microErr);
            }
          }
        }

        // Standardize saved macros to per 100g whenever a valid mass serving is known.
        // If a legacy FatSecret serving cannot be converted to grams (e.g. "1 cup" with no "(Xg)"),
        // never mislabel per-serving macros as per-100g.
        const servingStr = String(servingSize).trim();
        let sourceServingGrams: number | null = null;
        if (rawDescriptionForServing) {
          sourceServingGrams = parseFatSecretDescriptionGrams(rawDescriptionForServing);
        } else if (/^\d+(?:\.\d+)?$/.test(servingStr) || /^\d+(?:\.\d+)?\s*g$/i.test(servingStr)) {
          const parsed = parseFloat(servingStr);
          if (Number.isFinite(parsed) && parsed > 0) sourceServingGrams = parsed;
        } else if (servingStr) {
          sourceServingGrams = parseFatSecretDescriptionGrams(`Per ${servingStr}`);
        }

        if (sourceServingGrams !== null && sourceServingGrams > 0) {
          if (sourceServingGrams !== 100) {
            const scaleTo100g = 100 / sourceServingGrams;
            const scaleStr = (raw: string | undefined, decimals: number): string => {
              if (!raw) return '';
              const n = parseFloat(raw);
              if (!Number.isFinite(n)) return '';
              const factor = Math.pow(10, decimals);
              return (Math.round(n * scaleTo100g * factor) / factor).toString();
            };
            nutritionalData = {
              ...nutritionalData,
              calories: scaleStr(nutritionalData.calories, 1),
              kj: nutritionalData.kj ? scaleStr(nutritionalData.kj, 1) : undefined,
              protein: scaleStr(nutritionalData.protein, 2),
              fat: scaleStr(nutritionalData.fat, 2),
              carbs: scaleStr(nutritionalData.carbs, 2),
            };
          }
          servingSize = '100g';
        } else {
          // Cannot convert non-mass serving (e.g. "1 cup") to per-100g; clear unscalable macros
          // rather than mislabeling per-serving values as per 100g.
          nutritionalData = {
            ...nutritionalData,
            calories: '',
            kj: undefined,
            protein: '',
            fat: '',
            carbs: '',
          };
          servingSize = '100g';
        }

        // Merge optional Open Food Facts fiber/sugar/salt into micronutrients so
        // every tracked nutrient flows through the single canonical MICRONUTRIENT_KEYS loop.
        const mergeOptionalMicro = (key: string, raw?: string) => {
          if (micronutrients[key] != null || !raw) return;
          const parsed = parseFloat(raw);
          if (Number.isFinite(parsed) && parsed >= 0) {
            micronutrients[key] = parsed;
          }
        };
        mergeOptionalMicro('fiber', nutritionalData.fiber);
        mergeOptionalMicro('sugar', nutritionalData.sugars);
        mergeOptionalMicro('salt', nutritionalData.salt);

        // Create safe filename for file operations
        const safeFileName = this.createSafeFileName(foodName);

        // Emit empty properties (e.g. `calories:`) when the source API reported no data
        const formatYamlVal = (v: string): string => (v !== '' ? ` ${v}` : '');
        const formatBodyVal = (v: string, unit: string): string => (v !== '' ? ` ${v}${unit}` : '');

        // Enhanced frontmatter (all nutrients stored per 100g; serving_size omitted as redundant)
        let frontmatter = `---
calories:${formatYamlVal(nutritionalData.calories)}${nutritionalData.kj ? `\nkj: ${nutritionalData.kj}` : ''}
protein:${formatYamlVal(nutritionalData.protein)}
fat:${formatYamlVal(nutritionalData.fat)}
carbs:${formatYamlVal(nutritionalData.carbs)}`;

        // Track emitted optional keys to prevent duplicate YAML keys
        const emittedFrontmatterKeys = new Set<string>([
          'calories',
          'kj',
          'protein',
          'fat',
          'carbs',
        ]);

        // Add micronutrient keys in grams (read back by extractMicronutrients()).
        // Preserve explicit 0 reported by the API; only skip absent/non-finite keys.
        for (const key of MICRONUTRIENT_KEYS) {
          if (emittedFrontmatterKeys.has(key)) continue;
          const value = micronutrients[key];
          if (value == null || !Number.isFinite(value)) continue;
          frontmatter += `\n${key}: ${formatGramAmount(value)}`;
          emittedFrontmatterKeys.add(key);
        }

        // Resolve concrete per-food source URL (USDA food-details, OFF product page, FatSecret food_url)
        const fdcId =
          additionalMetadata.source === 'usda' && unified?.id
            ? unified.id.replace(/^usda_/i, '')
            : undefined;
        const offCode =
          additionalMetadata.source === 'openfoodfacts' && unified?.id
            ? unified.id.replace(/^off_/i, '')
            : undefined;
        const fsUrl =
          (unified?.raw as { food_url?: string } | undefined)?.food_url ?? legacyItem?.food_url;
        const resolvedSourceUrl =
          unified?.sourceUrl ||
          (additionalMetadata.source === 'usda' && fdcId
            ? `https://fdc.nal.usda.gov/food-details/${fdcId}/nutrients`
            : additionalMetadata.source === 'openfoodfacts' && offCode
              ? `https://world.openfoodfacts.org/product/${offCode}`
              : additionalMetadata.source === 'fatsecret' && fsUrl
                ? fsUrl
                : '');
        // Add source-specific metadata (unified canonical YAML keys)
        frontmatter += `\nsource: ${additionalMetadata.source}`;
        if (resolvedSourceUrl) {
          frontmatter += `\nsource_url: ${JSON.stringify(resolvedSourceUrl)}`;
        }

        if (additionalMetadata.source === 'openfoodfacts') {
          if (offCode) {
            frontmatter += `\noff_code: ${JSON.stringify(offCode)}`;
          }
        } else if (additionalMetadata.source === 'usda') {
          if (fdcId) {
            frontmatter += `\nfdc_id: ${fdcId}`;
          }
          if (unified?.dataType) {
            frontmatter += `\ndata_type: ${JSON.stringify(unified.dataType)}`;
          }
          if (unified?.isFoundation) {
            frontmatter += `\nfoundation_food: true`;
          }
        }

        if (additionalMetadata.brands) {
          frontmatter += `\nbrand: ${JSON.stringify(additionalMetadata.brands)}`;
        }
        if (additionalMetadata.categories) {
          frontmatter += `\ncategories: ${JSON.stringify(additionalMetadata.categories)}`;
        }
        if (
          Array.isArray(additionalMetadata.ingredients) &&
          additionalMetadata.ingredients.length > 0
        ) {
          frontmatter += `\ningredients:\n${additionalMetadata.ingredients.map((item) => `  - ${JSON.stringify(item)}`).join('\n')}`;
        }
        if (additionalMetadata.nutritionGrade) {
          frontmatter += `\nnutrition_grade: ${JSON.stringify(additionalMetadata.nutritionGrade)}`;
        }
        if (
          typeof additionalMetadata.novaGroup === 'number' &&
          Number.isInteger(additionalMetadata.novaGroup) &&
          additionalMetadata.novaGroup >= 1 &&
          additionalMetadata.novaGroup <= 4
        ) {
          frontmatter += `\nnova_group: ${additionalMetadata.novaGroup}`;
        }
        if (additionalMetadata.ecoscore) {
          frontmatter += `\necoscore: ${JSON.stringify(additionalMetadata.ecoscore)}`;
        }
        if (additionalMetadata.dataQuality) {
          frontmatter += `\ndata_quality: ${JSON.stringify(additionalMetadata.dataQuality)}`;
        }
        if (
          typeof additionalMetadata.completeness === 'number' &&
          Number.isFinite(additionalMetadata.completeness)
        ) {
          frontmatter += `\ncompleteness: ${additionalMetadata.completeness}`;
        }
        if (additionalMetadata.imageUrl) {
          frontmatter += `\nimage_url: ${JSON.stringify(additionalMetadata.imageUrl)}`;
        }

        frontmatter += `\ncreated: ${new Date().toISOString()}
---

# ${foodName}`;

        // Enhanced content with Open Food Facts information
        if (additionalMetadata.source === 'openfoodfacts') {
          frontmatter += `

## Product Information
`;
          if (additionalMetadata.brands) {
            frontmatter += `**Brands:** ${additionalMetadata.brands}  \n`;
          }
          if (additionalMetadata.categories) {
            frontmatter += `**Categories:** ${additionalMetadata.categories}  \n`;
          }
          if (additionalMetadata.nutritionGrade) {
            frontmatter += `**Nutrition Grade:** ${additionalMetadata.nutritionGrade.toUpperCase()} (Nutri-Score)  \n`;
          }
          if (
            typeof additionalMetadata.novaGroup === 'number' &&
            Number.isInteger(additionalMetadata.novaGroup) &&
            additionalMetadata.novaGroup >= 1 &&
            additionalMetadata.novaGroup <= 4
          ) {
            const novaLabels = [
              '',
              'Unprocessed or minimally processed',
              'Processed culinary ingredients',
              'Processed foods',
              'Ultra-processed foods',
            ];
            frontmatter += `**Processing Level:** NOVA ${additionalMetadata.novaGroup} (${novaLabels[additionalMetadata.novaGroup]})  \n`;
          }
          if (additionalMetadata.ecoscore) {
            frontmatter += `**Environmental Impact:** Eco-Score ${additionalMetadata.ecoscore.toUpperCase()}  \n`;
          }
        }

        frontmatter += `

## Nutritional Information (per ${servingSize})
- **Calories:**${formatBodyVal(nutritionalData.calories, ' kcal')}
- **Protein:**${formatBodyVal(nutritionalData.protein, 'g')}
- **Fat:**${formatBodyVal(nutritionalData.fat, 'g')}
- **Carbohydrates:**${formatBodyVal(nutritionalData.carbs, 'g')}`;

        // Add a readable micronutrient breakdown for any nutrients reported by the source (including explicit 0).
        const microKeysPresent = MICRONUTRIENT_KEYS.filter(
          (k) => micronutrients[k] != null && Number.isFinite(micronutrients[k])
        );
        if (microKeysPresent.length > 0) {
          frontmatter += `

## Micronutrients (per ${servingSize})`;
          for (const key of microKeysPresent) {
            const def = MICRONUTRIENT_MAP[key];
            const label = def ? def.label : key;
            frontmatter += `\n- **${label}:** ${formatGramAmount(micronutrients[key])}g`;
          }
        }

        // Add ingredients if available
        if (
          Array.isArray(additionalMetadata.ingredients) &&
          additionalMetadata.ingredients.length > 0
        ) {
          frontmatter += `

## Ingredients
${additionalMetadata.ingredients.map((item) => `- ${item}`).join('\n')}`;
        }

        // Add source attribution
        frontmatter += `

**Source:** `;
        if (additionalMetadata.source === 'openfoodfacts') {
          frontmatter += resolvedSourceUrl
            ? `[Open Food Facts](${resolvedSourceUrl})`
            : 'Open Food Facts (Community Database)';
          if (additionalMetadata.dataQuality) {
            frontmatter += ` - Data Quality: ${additionalMetadata.dataQuality.charAt(0).toUpperCase() + additionalMetadata.dataQuality.slice(1)}`;
          }
        } else if (additionalMetadata.source === 'usda') {
          frontmatter += resolvedSourceUrl
            ? `[USDA FoodData Central](${resolvedSourceUrl})`
            : 'USDA FoodData Central';
        } else {
          frontmatter += resolvedSourceUrl
            ? `[FatSecret](${resolvedSourceUrl})`
            : 'FatSecret Platform API';
        }

        // Add data quality notice for Open Food Facts
        if (
          additionalMetadata.source === 'openfoodfacts' &&
          additionalMetadata.dataQuality !== 'high'
        ) {
          frontmatter += `

> **Note:** This data comes from the Open Food Facts community database. Please verify nutrition information if accuracy is critical for your needs.`;
        }

        // File creation / duplicate merge logic (existing code + Templater integration)
        const folderPath = normalizePath(this.plugin.settings.storageFolder);
        const filePath = normalizePath(`${folderPath}/${safeFileName}.md`);

        const buildFoodContext = () => {
          const parseOptNum = (s: string | undefined): number | undefined => {
            if (!s) return undefined;
            const n = parseFloat(s);
            return Number.isFinite(n) ? n : undefined;
          };
          return buildFoodTemplateContext({
            title: foodName.trim(),
            description: unified?.description ?? legacyItem?.food_description ?? '',
            source: additionalMetadata.source,
            sourceUrl: resolvedSourceUrl || undefined,
            calories: parseOptNum(nutritionalData.calories),
            kj: parseOptNum(nutritionalData.kj),
            protein: parseOptNum(nutritionalData.protein),
            fat: parseOptNum(nutritionalData.fat),
            carbs: parseOptNum(nutritionalData.carbs),
            micronutrients,
            brand: additionalMetadata.brands,
            fdcId,
            dataType: unified?.dataType,
            foundationFood: unified?.isFoundation ? true : undefined,
            offCode,
            categories: additionalMetadata.categories,
            ingredients: additionalMetadata.ingredients,
            nutritionGrade: additionalMetadata.nutritionGrade,
            novaGroup: additionalMetadata.novaGroup,
            ecoscore: additionalMetadata.ecoscore,
            dataQuality: additionalMetadata.dataQuality,
            completeness: additionalMetadata.completeness,
            imageUrl: additionalMetadata.imageUrl,
            raw: unified?.raw ?? legacyItem,
          });
        };

        let existingAbstract = this.plugin.app.vault.getAbstractFileByPath?.(filePath);
        if (!(existingAbstract instanceof TFile)) {
          const targetPathLower = filePath.toLowerCase();
          existingAbstract =
            this.plugin.app.vault
              .getMarkdownFiles()
              .find((f) => normalizePath(f.path).toLowerCase() === targetPathLower) ?? null;
        }
        if (existingAbstract instanceof TFile) {
          const incomingMarkdown = shouldUseTemplater(this.plugin.settings)
            ? await renderFoodNoteWithTemplater(
                this.plugin.app,
                this.plugin.settings.templaterTemplatePath,
                existingAbstract,
                buildFoodContext()
              )
            : frontmatter;
          const existingContent = await this.plugin.app.vault.read(existingAbstract);
          const previewCounts = previewFoodMergeCounts(
            existingContent,
            incomingMarkdown,
            this.plugin.settings.propertyAliases
          );
          const action = await promptFoodConflictAction(
            this.plugin.app,
            safeFileName,
            previewCounts
          );
          if (action === 'cancel') {
            return;
          }
          const mergeRes = await mergeFoodNoteFile(
            this.plugin.app,
            existingAbstract,
            incomingMarkdown,
            action,
            this.plugin.settings.propertyAliases
          );
          if (action === 'fill-missing') {
            new Notice(
              mergeRes.writtenKeys.length > 0
                ? t('food.conflict.filledNotice', {
                    count: String(mergeRes.writtenKeys.length),
                    name: safeFileName,
                  })
                : t('food.conflict.nothingToFillNotice', { name: safeFileName })
            );
          } else {
            new Notice(
              t('food.conflict.updatedNotice', {
                count: String(mergeRes.writtenKeys.length),
                name: safeFileName,
              })
            );
          }
          this.invalidateFileCache();
          this.plugin.refreshMacrosTables?.();
          await openCreatedFoodNote(
            this.plugin.app,
            mergeRes.file,
            this.plugin.settings.openCreatedFoodNote,
            true
          );
          return;
        }

        try {
          let createdFile: TFile;
          if (shouldUseTemplater(this.plugin.settings)) {
            createdFile = await createFoodNoteWithTemplater(
              this.plugin.app,
              this.plugin.settings.templaterTemplatePath,
              filePath,
              buildFoodContext()
            );
          } else {
            const folder = this.plugin.app.vault.getFolderByPath(folderPath);
            if (!folder) {
              await this.plugin.app.vault.createFolder(folderPath);
            }
            createdFile = await this.plugin.app.vault.create(filePath, frontmatter);
          }
          this.invalidateFileCache();
          this.plugin.refreshMacrosTables?.();
          await openCreatedFoodNote(
            this.plugin.app,
            createdFile,
            this.plugin.settings.openCreatedFoodNote,
            true
          );
        } catch (createError) {
          if (createError instanceof Error && createError.message.includes('already exists')) {
            throw new Error(
              'File was created by another process. Please try again with a different name.'
            );
          }
          throw createError;
        }
      } catch (error) {
        this.plugin.logger.error('Error creating food file:', error);
        throw error;
      }
    };
  }
  /**
   * Helper method to extract serving size (keep existing implementation)
   */
  private extractServingSize(description: string): string {
    try {
      const regex = /Per\s*(\d+(\.\d+)?)\s*(g|medium|large|slice|cup|tbsp|oz)/i;
      const match = description.match(regex);
      return match ? `${match[1]}${match[3]}` : '';
    } catch (error) {
      console.error('Error extracting serving size:', error);
      return '';
    }
  }

  /**
   * Helper method to extract nutritional data (supports comma-formatted numbers)
   */
  private extractNutritionalData(description: string): {
    calories: string;
    fat: string;
    carbs: string;
    protein: string;
  } {
    try {
      const stripCommas = (val: string) => val.replace(/,/g, '');
      const caloriesMatch = description.match(/Calories:\s*([\d,]+(?:\.\d+)?)kcal/i);
      const fatMatch = description.match(/Fat:\s*([\d,]+(?:\.\d+)?)g/i);
      const carbsMatch = description.match(/Carbs:\s*([\d,]+(?:\.\d+)?)g/i);
      const proteinMatch = description.match(/Protein:\s*([\d,]+(?:\.\d+)?)g/i);
      return {
        calories: caloriesMatch ? stripCommas(caloriesMatch[1]) : '',
        fat: fatMatch ? stripCommas(fatMatch[1]) : '',
        carbs: carbsMatch ? stripCommas(carbsMatch[1]) : '',
        protein: proteinMatch ? stripCommas(proteinMatch[1]) : '',
      };
    } catch (error) {
      console.error('Error extracting nutritional data:', error);
      return { calories: '', fat: '', carbs: '', protein: '' };
    }
  }

  /**
   * Helper method to extract nutritional data from generic description.
   * Returns empty strings for nutrients not present in the description (never fabricates 0).
   */
  private extractNutritionalDataFromDescription(description: string): {
    calories: string;
    fat: string;
    carbs: string;
    protein: string;
  } {
    // Try multiple patterns for different description formats
    const patterns = [
      // USDA format: "Per 100g - Calories: 52kcal | Fat: 0.2g | Carbs: 13.8g | Protein: 0.3g"
      {
        calories: /Calories:\s*(\d+(?:\.\d+)?)kcal/i,
        fat: /Fat:\s*(\d+(?:\.\d+)?)g/i,
        carbs: /Carbs:\s*(\d+(?:\.\d+)?)g/i,
        protein: /Protein:\s*(\d+(?:\.\d+)?)g/i,
      },
      // Alternative format
      {
        calories: /(\d+(?:\.\d+)?)\s*kcal/i,
        fat: /Fat[:\s]*(\d+(?:\.\d+)?)g/i,
        carbs: /Carb[s]?[:\s]*(\d+(?:\.\d+)?)g/i,
        protein: /Protein[:\s]*(\d+(?:\.\d+)?)g/i,
      },
    ];

    for (const pattern of patterns) {
      const caloriesMatch = description.match(pattern.calories);
      const fatMatch = description.match(pattern.fat);
      const carbsMatch = description.match(pattern.carbs);
      const proteinMatch = description.match(pattern.protein);

      if (caloriesMatch || fatMatch || carbsMatch || proteinMatch) {
        return {
          calories: caloriesMatch?.[1] ?? '',
          fat: fatMatch?.[1] ?? '',
          carbs: carbsMatch?.[1] ?? '',
          protein: proteinMatch?.[1] ?? '',
        };
      }
    }

    // No nutritional data present in description
    return { calories: '', fat: '', carbs: '', protein: '' };
  }

  /**
   * Helper method to create a safe filename from food name
   * FIXED: More robust filename sanitization
   */
  private createSafeFileName(foodName: string): string {
    return sanitizeFoodFileName(foodName);
  }

  /**
   * Returns the list of files in the given folder, using a cache for performance.
   */
  getFilesInFolder(folderPath: string): TFile[] {
    try {
      // Normalize the path before cache lookup
      const normalizedPath = normalizePath(folderPath);

      const cached = this.fileCache.get(normalizedPath);
      if (cached !== undefined) return cached;

      // Get the folder
      const folder = this.plugin.app.vault.getFolderByPath(normalizedPath);
      if (!folder) {
        return [];
      }

      // Gather markdown files recursively
      const files: TFile[] = [];
      this.getFilesInFolderRecursive(folder, files);

      // Cache and return results
      this.fileCache.set(normalizedPath, files);
      return files;
    } catch (error) {
      this.plugin.logger.error(`Error getting files in folder ${folderPath}:`, error);
      return [];
    }
  }

  /**
   * Helper method to recursively get markdown files in a folder and its subfolders
   */
  private getFilesInFolderRecursive(folder: TFolder, files: TFile[]): void {
    folder.children.forEach((child) => {
      if (child instanceof TFile && child.extension === 'md') {
        files.push(child);
      } else if (child instanceof TFolder) {
        this.getFilesInFolderRecursive(child, files);
      }
    });
  }

  /**
   * Find a matching food file by name or partial name
   * Centralized implementation that replaces duplicated code in other components
   * @param foodQuery The food name to search for
   * @returns The matching file or null if not found
   */
  findFoodFile(foodQuery: string): TFile | null {
    if (!foodQuery || foodQuery.trim() === '') {
      return null;
    }

    const folderPath = normalizePath(this.plugin.settings.storageFolder);
    let files = this.getFilesInFolder(folderPath);

    // When storageFolder is the vault root, restrict to notes carrying food frontmatter
    // so ordinary vault notes do not collide with or make food queries ambiguous.
    if (folderPath === '/' || folderPath === '') {
      const aliases = this.plugin.settings.propertyAliases;
      files = files.filter((f) => {
        const fm = this.plugin.app.metadataCache.getFileCache(f)?.frontmatter as
          | Record<string, unknown>
          | undefined;
        if (!fm) return false;
        return (
          hasFrontmatterProperty(fm, 'calories', aliases) ||
          hasFrontmatterProperty(fm, 'kj', aliases) ||
          hasFrontmatterProperty(fm, 'protein', aliases) ||
          hasFrontmatterProperty(fm, 'fat', aliases) ||
          hasFrontmatterProperty(fm, 'carbs', aliases) ||
          hasFrontmatterProperty(fm, 'default_serving_size', aliases) ||
          hasFrontmatterProperty(fm, 'serving_size', aliases)
        );
      });
    }

    const trimmedQuery = foodQuery.trim();
    const queryLower = trimmedQuery.toLowerCase();

    // Support subfolder-qualified queries like "Brand/Milk" (relative to storageFolder)
    if (trimmedQuery.includes('/')) {
      const normalizedRelQuery = normalizePath(trimmedQuery).replace(/\.md$/i, '').toLowerCase();
      const folderPrefix =
        folderPath === '/' || folderPath === '' ? '' : `${folderPath.toLowerCase()}/`;
      const pathMatch = files.find((f) => {
        const fullNoExt = f.path.replace(/\.md$/i, '').toLowerCase();
        const relNoExt =
          folderPrefix && fullNoExt.startsWith(folderPrefix)
            ? fullNoExt.substring(folderPrefix.length)
            : fullNoExt;
        return relNoExt === normalizedRelQuery || fullNoExt === normalizedRelQuery;
      });
      if (pathMatch) {
        return pathMatch;
      }
    }

    // Look for exact basename match first (case insensitive)
    const exactMatches = files.filter((f) => f.basename.toLowerCase() === queryLower);
    if (exactMatches.length >= 1) {
      return exactMatches[0];
    }

    // If no exact match, look for partial basename matches
    const partialMatches = files.filter((f) => f.basename.toLowerCase().includes(queryLower));
    if (partialMatches.length === 1) {
      return partialMatches[0];
    }

    // If multiple partial matches, log a warning and return null
    if (partialMatches.length > 1) {
      this.plugin.logger.warn(
        `Ambiguous food query "${foodQuery}" matches multiple files: [${partialMatches.map((f) => f.name).join(', ')}]. Please disambiguate.`
      );
      return null;
    }

    return null;
  }

  /**
   * Find all food files matching a search term
   * @param searchTerm The search term
   * @returns Array of matching files
   */
  findFoodFiles(searchTerm: string): TFile[] {
    if (!searchTerm || searchTerm.trim() === '') {
      return [];
    }

    const folderPath = normalizePath(this.plugin.settings.storageFolder);
    const files = this.getFilesInFolder(folderPath);

    const searchTermLower = searchTerm.trim().toLowerCase();
    return files.filter((f) => f.basename.toLowerCase().includes(searchTermLower));
  }

  /**
   * Gets all food files available in the storage folder
   * @returns Array of all food files
   */
  getAllFoodFiles(): TFile[] {
    // Normalize the folder path
    const folderPath = normalizePath(this.plugin.settings.storageFolder);

    // Get and return all files from the folder
    return this.getFilesInFolder(folderPath);
  }

  /**
   * Gets all food names available in the storage folder
   * @returns Array of food names (without .md extension)
   */
  getAllFoodNames(): string[] {
    return this.getAllFoodFiles().map((file) => file.name.replace(/\.md$/, ''));
  }

  /**
   * Enqueues an update function to serialize file modifications.
   * @param updateFn A function that returns a Promise<void> with the update logic.
   * @returns A Promise that resolves when the queued update has completed.
   */
  private queueUpdate(updateFn: () => Promise<void>): Promise<void> {
    const prior = this.updateMutex;
    let resolveNext!: () => void;
    this.updateMutex = new Promise<void>((res) => {
      resolveNext = res;
    });

    return (async () => {
      let timerId: number | undefined;
      try {
        await prior;
        const timeoutPromise = new Promise<void>((_resolve, reject) => {
          timerId = window.setTimeout(() => reject(new Error('Update timed out')), 30000);
        });
        await Promise.race([updateFn(), timeoutPromise]);
      } catch (error) {
        this.plugin.logger.error('Error during queued update (or update timed out):', error);
        throw error;
      } finally {
        if (timerId !== undefined) window.clearTimeout(timerId);
        resolveNext();
      }
    })();
  }

  /**
   * Updates the macros code block in the active file by merging static and interactive lines.
   * Preserves meal: and group: sections, timestamps (@HH:MM), and comments (// ...).
   */
  async updateMacrosCodeBlock(): Promise<void> {
    await this.queueUpdate(async () => {
      const pendingIds = Array.from(this.additionalMacros.entries())
        .filter(([, items]) => items && items.length > 0)
        .map(([id]) => id);
      if (pendingIds.length === 0) return;

      // Prefer the active file first, and fall back to locating each pending ID across the vault
      const candidateFiles: TFile[] = [];
      const seenPaths = new Set<string>();
      const activeFile = this.plugin.app.workspace.getActiveFile();
      if (activeFile) {
        candidateFiles.push(activeFile);
        seenPaths.add(activeFile.path);
      }

      // Snapshot pending items per ID so concurrent pushes during async vault.process() are never lost
      const pendingSnapshots = new Map<string, string[]>();
      for (const id of pendingIds) {
        const items = this.additionalMacros.get(id);
        if (items && items.length > 0) {
          pendingSnapshots.set(id, [...items]);
        }
      }

      const remainingIds = new Set(pendingSnapshots.keys());
      const regex = /```[\t ]*macros\s+id:[\t ]*(\S+)[\t ]*\r?\n([\s\S]*?)```/gi;

      try {
        const updateFile = async (file: TFile): Promise<boolean> => {
          const previewContent = await this.readFileContent(file, true);
          regex.lastIndex = 0;
          let hasTargetBlock = false;
          let previewMatch: RegExpExecArray | null;
          while ((previewMatch = regex.exec(previewContent)) !== null) {
            if (remainingIds.has(previewMatch[1])) {
              hasTargetBlock = true;
              break;
            }
          }
          if (!hasTargetBlock) return false;

          let updatedAny = false;
          const updatedIdsInFile: string[] = [];
          let finalContent = '';

          await this.plugin.app.vault.process(file, (liveContent) => {
            const eol = liveContent.includes('\r\n') ? '\r\n' : '\n';
            updatedAny = false;
            updatedIdsInFile.length = 0;

            const replaced = liveContent.replace(
              regex,
              (fullMatch: string, id: string, blockContent: string) => {
                const snapshotForId = pendingSnapshots.get(id);
                if (!snapshotForId || snapshotForId.length === 0 || !remainingIds.has(id)) {
                  return fullMatch;
                }
                const existingStructure = this.parseExistingMacrosContent(blockContent);
                const newItems = this.processNewInteractiveItems(snapshotForId);
                const mergedStructure = this.mergeIntoExistingStructure(
                  existingStructure,
                  newItems
                );
                const updatedContent = this.generateMacrosBlockContent(mergedStructure, eol);
                updatedAny = true;
                updatedIdsInFile.push(id);
                return (
                  '```macros' +
                  eol +
                  'id: ' +
                  id +
                  (updatedContent.length > 0 ? eol + updatedContent : '') +
                  eol +
                  '```'
                );
              }
            );

            finalContent = replaced;
            return updatedAny ? replaced : liveContent;
          });

          if (updatedAny) {
            // Remove ONLY the processed snapshot prefix so concurrently queued items survive
            for (const id of updatedIdsInFile) {
              const snapshot = pendingSnapshots.get(id);
              const liveQueue = this.additionalMacros.get(id);
              if (snapshot && liveQueue) {
                liveQueue.splice(0, snapshot.length);
              }
              remainingIds.delete(id);
            }
            this.invalidateFileCache();
            this.updateGlobalMacroTableFromContent(finalContent);
          }

          return updatedAny;
        };

        let anyModified = false;
        for (const file of candidateFiles) {
          if (await updateFile(file)) {
            anyModified = true;
          }
        }

        // If any pending ID wasn't in the active file (e.g. user switched pane), locate its file
        if (remainingIds.size > 0) {
          for (const id of [...remainingIds]) {
            const ctx = await this.getDocumentContext(id);
            if (ctx && !seenPaths.has(ctx.file.path)) {
              seenPaths.add(ctx.file.path);
              if (await updateFile(ctx.file)) {
                anyModified = true;
              }
            }
          }
        }

        if (anyModified) {
          this.plugin.refreshMacrosTables();
          await this.plugin.redrawAllMacrospc();
          await this.plugin.redrawAllMacrocalc();
        }
      } catch (error) {
        this.plugin.logger.error('Error updating macros code block:', error);
        throw error;
      }
    });
  }

  private addFoodToMap(map: Map<string, StructuredFoodItem>, item: StructuredFoodItem): void {
    // Key by food name + timestamp + comment so distinct timestamped/commented entries are preserved
    const key = `${item.foodName.toLowerCase()}|${item.timestamp || ''}|${item.comment || ''}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...item });
    } else {
      existing.quantity = Math.round((existing.quantity + item.quantity) * 100) / 100;
    }
  }

  private addSectionToMap(
    sections: Map<string, StructuredSection>,
    type: 'meal' | 'group',
    name: string,
    items: Map<string, StructuredFoodItem>
  ): void {
    const key = `${type}:${name.toLowerCase()}`;
    const existing = sections.get(key);
    if (!existing) {
      const copy = new Map<string, StructuredFoodItem>();
      for (const [k, v] of items) copy.set(k, { ...v });
      sections.set(key, { type, name, items: copy });
    } else {
      for (const v of items.values()) {
        this.addFoodToMap(existing.items, v);
      }
    }
  }

  /**
   * Parse existing macros block content into a structured format preserving
   * both `meal:` and `group:` sections as well as timestamps & comments.
   */
  private parseExistingMacrosContent(blockContent: string): MacrosStructure {
    const lines = blockContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.startsWith(INTERACTIVE_PREFIX));

    const structure: MacrosStructure = {
      sections: new Map(),
      individualItems: new Map(),
    };

    let currentSectionKey: string | null = null;

    for (const line of lines) {
      // Skip standalone comment lines without resetting active meal/group section context
      if (line.startsWith('//') || line.startsWith('#')) {
        continue;
      }
      const lower = line.toLowerCase();
      if (lower.startsWith('meal:') || lower.startsWith('group:')) {
        const type: 'meal' | 'group' = lower.startsWith('group:') ? 'group' : 'meal';
        const name = line.substring(type === 'group' ? 6 : 5).trim();
        currentSectionKey = `${type}:${name.toLowerCase()}`;
        if (!structure.sections.has(currentSectionKey)) {
          structure.sections.set(currentSectionKey, { type, name, items: new Map() });
        }
      } else if ((line.startsWith('-') || line.startsWith('*')) && currentSectionKey) {
        const item = this.parseItemText(line.substring(1).trim());
        const section = structure.sections.get(currentSectionKey);
        if (item.foodName && section) {
          this.addFoodToMap(section.items, item);
        }
      } else if (!line.startsWith('-') && !line.startsWith('*') && !lower.startsWith('id:')) {
        currentSectionKey = null;
        const item = this.parseItemText(line);
        if (item.foodName) {
          this.addFoodToMap(structure.individualItems, item);
        }
      }
    }

    return structure;
  }

  /**
   * Process new interactive items into structured format (preserving meal vs group types
   * and finalizing any active group before starting a new meal, group, or standalone food).
   */
  private processNewInteractiveItems(interactiveItems: string[]): NewItemsStructure {
    const newItems: NewItemsStructure = {
      sections: new Map(),
      individualItems: new Map(),
    };

    let currentGroupName: string | null = null;
    let currentGroupItems = new Map<string, StructuredFoodItem>();

    const finalizeCurrentGroup = () => {
      if (currentGroupName && currentGroupItems.size > 0) {
        this.addSectionToMap(newItems.sections, 'group', currentGroupName, currentGroupItems);
      }
      currentGroupName = null;
      currentGroupItems = new Map();
    };

    for (const item of interactiveItems) {
      const cleanItem = item.startsWith(INTERACTIVE_PREFIX)
        ? item.substring(INTERACTIVE_PREFIX.length)
        : item;
      const lower = cleanItem.toLowerCase();

      if (lower.startsWith('food:')) {
        // Explicit food prefix eliminates collision with foods named "meal" or "group"
        finalizeCurrentGroup();
        const parsed = this.parseItemText(cleanItem.substring(5).trim());
        if (parsed.foodName) {
          this.addFoodToMap(newItems.individualItems, parsed);
        }
      } else if (lower.startsWith('meal:')) {
        finalizeCurrentGroup();
        const mealName = cleanItem.substring(5).trim();
        const mealTemplate = this.plugin.settings.mealTemplates.find(
          (m) => m.name.toLowerCase() === mealName.toLowerCase()
        );

        if (mealTemplate) {
          const mealItems = new Map<string, StructuredFoodItem>();
          for (const templateItem of mealTemplate.items) {
            const parsed = this.parseItemText(templateItem);
            if (parsed.foodName) {
              this.addFoodToMap(mealItems, parsed);
            }
          }
          this.addSectionToMap(newItems.sections, 'meal', mealName, mealItems);
        }
      } else if (lower.startsWith('group:')) {
        finalizeCurrentGroup();
        currentGroupName = cleanItem.substring(6).trim();
        currentGroupItems = new Map();
      } else if (cleanItem.startsWith('-') && currentGroupName) {
        const parsed = this.parseItemText(cleanItem.substring(1).trim());
        if (parsed.foodName) {
          this.addFoodToMap(currentGroupItems, parsed);
        }
      } else if (!cleanItem.startsWith('-')) {
        finalizeCurrentGroup();
        const parsed = this.parseItemText(cleanItem);
        if (parsed.foodName) {
          this.addFoodToMap(newItems.individualItems, parsed);
        }
      }
    }

    finalizeCurrentGroup();
    return newItems;
  }

  /**
   * Merge new items into existing structure
   */
  private mergeIntoExistingStructure(
    existing: MacrosStructure,
    newItems: NewItemsStructure
  ): MacrosStructure {
    const merged: MacrosStructure = {
      sections: new Map(),
      individualItems: new Map(),
    };

    for (const sec of existing.sections.values()) {
      this.addSectionToMap(merged.sections, sec.type, sec.name, sec.items);
    }
    for (const sec of newItems.sections.values()) {
      this.addSectionToMap(merged.sections, sec.type, sec.name, sec.items);
    }
    for (const item of existing.individualItems.values()) {
      this.addFoodToMap(merged.individualItems, item);
    }
    for (const item of newItems.individualItems.values()) {
      this.addFoodToMap(merged.individualItems, item);
    }

    return merged;
  }

  private formatStructuredFoodLine(item: StructuredFoodItem, prefix = ''): string {
    let line = `${prefix}${item.foodName}:${item.quantity}g`;
    if (item.timestamp) {
      line += ` @${item.timestamp}`;
    }
    if (item.comment) {
      line += ` // ${item.comment}`;
    }
    return line;
  }

  /**
   * Generate macros block content from structured data
   */
  private generateMacrosBlockContent(structure: MacrosStructure, eol = '\n'): string {
    const lines: string[] = [];

    for (const section of structure.sections.values()) {
      lines.push(`${section.type}:${section.name}`);
      for (const item of section.items.values()) {
        lines.push(this.formatStructuredFoodLine(item, '- '));
      }
    }

    for (const item of structure.individualItems.values()) {
      lines.push(this.formatStructuredFoodLine(item));
    }

    return lines.join(eol);
  }

  /**
   * Parse item text to extract food name, quantity, timestamp, and comment safely.
   */
  private parseItemText(itemText: string): StructuredFoodItem {
    const { foodQuery, specifiedQuantity, timestamp, comment } = parseMacroFoodLine(itemText);
    const foodName = foodQuery.trim();

    if (specifiedQuantity != null && !isNaN(specifiedQuantity)) {
      return { foodName, quantity: specifiedQuantity, timestamp, comment };
    }

    // No explicit quantity specified -> resolve default serving size from food file
    const matchingFile = this.findFoodFile(foodName);
    if (matchingFile) {
      const nutrition = processNutritionalData(this.plugin.app, matchingFile);
      if (nutrition && nutrition.serving) {
        const defaultQuantity = parseFloat(nutrition.serving.replace(/g$/i, '')) || 100;
        return { foodName, quantity: defaultQuantity, timestamp, comment };
      }
    }

    return { foodName, quantity: 100, timestamp, comment };
  }

  /**
   * Updates the global macro table cache by parsing macros blocks from the provided content.
   * Keeps bullet lines intact so MacroService computes meal/group totals accurately.
   */
  updateGlobalMacroTableFromContent(content: string): void {
    try {
      const regex = /```[\t ]*macros\s+id:[\t ]*(\S+)[\t ]*\r?\n([\s\S]*?)```/gi;
      let match: RegExpExecArray | null;

      while ((match = regex.exec(content)) !== null) {
        const id = match[1];
        const blockContent = match[2]
          .trim()
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l !== '');

        this.macroTables.set(id, blockContent);
      }
    } catch (error) {
      this.plugin.logger.error('Error updating global macro table from content:', error);
    }
  }

  /**
   * Loads the macros table from the vault by searching markdown files.
   */
  async loadMacroTableFromVault(id: string): Promise<string[] | null> {
    // Use the central method, filtering out bullet points
    return await this.getMacrosBlockContent(id, false);
  }

  /**
   * New helper method to get complete macros data including bullet points
   */
  async getFullMacrosData(id: string): Promise<string[]> {
    // Use the central method, keeping all lines
    const lines = await this.getMacrosBlockContent(id, true);
    return lines || [];
  }

  /**
   * A centralized method to load the full document context for a macro block
   * This replaces duplicate code in TableRenderer and MacrosCalcRenderer
   *
   * @param id The ID of the macros block to find
   * @returns An object containing the document context and lines, or null if not found
   */
  async getDocumentContext(id: string): Promise<{
    file: TFile;
    content: string;
    match: RegExpMatchArray;
    allLines: string[];
  } | null> {
    try {
      // Find all markdown files that might contain the block
      const files = this.plugin.app.vault.getMarkdownFiles();

      // Create a safe regex pattern from the ID (case-insensitive id:, CRLF-safe)
      const safeId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(
        '```[\\t ]*macros\\s+id:[\\t ]*' + safeId + '[\\t ]*\\r?\\n([\\s\\S]*?)```',
        'mi'
      );

      for (const file of files) {
        try {
          // Read the full file content - force fresh read
          const content = await this.plugin.app.vault.cachedRead(file);

          // Look for macros blocks with this ID
          const match = content.match(regex);

          if (match) {
            // Get all lines from the match
            const allLines = match[1]
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter((line) => line !== '');

            // Return the full context
            return {
              file,
              content,
              match,
              allLines,
            };
          }
        } catch (error) {
          this.plugin.logger.error(`Error reading file for ID ${id}:`, error);
        }
      }

      this.plugin.logger.debug(`No macros block found for ID: ${id}`);
      return null;
    } catch (error) {
      this.plugin.logger.error(`Error getting document context for ID ${id}:`, error);
      return null;
    }
  }

  /**
   * Cleanup resources when plugin is unloaded
   */
  cleanup(): void {
    // Clean up DOM event listeners
    for (const { el, type, handler } of this._registeredDomElements) {
      try {
        el.removeEventListener(type, handler);
      } catch (error) {
        this.plugin.logger.error(`Error removing event listener of type ${type}:`, error);
      }
    }
    this._registeredDomElements = [];

    // Clear internal data structures
    this.additionalMacros.clear();
    this.macroTables.clear();
    this.macrospcContainers.clear();
    this.macrocalcContainers.clear();
    this.fileCache.clear();
    this.contentCache.clear();
  }
}
