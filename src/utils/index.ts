import { findMatchingFoodFile, openCreatedFoodNote, type OpenCreatedFoodNoteMode } from './file';
import {
  parseGrams,
  isBulletLine,
  parseMacroFoodLine,
  extractServingSize,
  extractNutritionalData,
  escapeRegExp,
  normalizeName,
} from './parsing';
import {
  calculatePieChartAngles,
  createPieChartLegend,
  renderMacronutrientPieChart,
  cleanupMacroCharts,
} from './charts';
import {
  processNutritionalData as processNutritionData,
  mergeMacroLines as mergeMacroLinesNutrition,
  calculateConsistentCalories,
} from './nutrition';

// Import classes for re-export
import { DOMUtils } from './DOMUtils';
import { ChartLoader } from './ChartLoader';

// Export from other modules that don't have conflicts
export * from './constants';
export * from './types';
export * from './formatters';
export * from './MacrosState';
export * from './progress-bars';
export * from './energyUtils'; // Add energy utils export
export {
  TooltipManager,
  attachTooltip,
  attachLazyTooltip,
  safeAttachTooltip,
} from './TooltipManager';

// Export from DOMUtils
export { DOMUtils };

// Export ChartLoader with unique names
export { ChartLoader };
export { ensureChartJsLoaded } from './ChartLoader';

// Explicitly re-export the functions that had ambiguity issues
// File utils
export { findMatchingFoodFile, openCreatedFoodNote };
export type { OpenCreatedFoodNoteMode };

// From parsing
export {
  parseGrams,
  isBulletLine,
  parseMacroFoodLine,
  extractServingSize,
  extractNutritionalData,
  escapeRegExp,
  normalizeName,
};

// From charts
export {
  calculatePieChartAngles,
  createPieChartLegend,
  renderMacronutrientPieChart,
  cleanupMacroCharts,
};

// From nutrition - rename to avoid conflicts
export {
  processNutritionData as processNutritionalData,
  mergeMacroLinesNutrition as mergeMacroLines,
  calculateConsistentCalories,
};

// From nutrition - micronutrient definitions and helpers
export {
  MICRONUTRIENTS,
  MICRONUTRIENT_MAP,
  MICRONUTRIENT_KEYS,
  DEFAULT_MICRONUTRIENT_PROFILE,
  resolveLifeStageGroup,
  getRecommendedValue,
  getRecommendedTargets,
  getEffectiveTarget,
  extractMicronutrients,
  formatMicroAmount,
  READABLE_PROPERTY_DEFS,
  READABLE_PROPERTY_KEYS,
  setActivePropertyAliases,
  getActivePropertyAliases,
  parseAliasInput,
  formatAliasInput,
  sanitizePropertyAliases,
  countConfiguredAliases,
  resolveFrontmatterValue,
  hasFrontmatterProperty,
  isPropertyValuePresent,
  splitFrontmatter,
  parseFrontmatterRecord,
  mergeFrontmatterProperties,
  serializeMergedMarkdown,
  previewFoodMergeCounts,
  mergeFoodNoteFile,
} from './nutrition';
export type {
  MicronutrientCategory,
  MicronutrientDef,
  MicronutrientProfile,
  LifeStage,
  LifeStageGroup,
  Sex,
  PropertyAliasGroup,
  PropertyAliasDef,
  PropertyAliasesMap,
  FoodMergeMode,
  FoodConflictAction,
  MergeFrontmatterResult,
  MergeFoodNoteResult,
} from './nutrition';

// Re-export types to maintain backward compatibility
export type { MacroRow, NutritionData, MacroTotals, DailyTargets, Group } from './types';
