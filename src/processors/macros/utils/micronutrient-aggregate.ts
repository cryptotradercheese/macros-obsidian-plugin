import MacrosPlugin from '../../../main';
import { extractMicronutrients, parseMacroFoodLine } from '../../../utils';

export interface MicronutrientAggregateResult {
  /** Map of micronutrient key -> total scaled amount across all foods. */
  totals: Record<string, number>;
  /** Number of food items successfully resolved and processed. */
  resolvedCount: number;
  /** Food queries that could not be resolved to a file (for diagnostics). */
  unresolved: string[];
  /** Whether any food provided at least one micronutrient value. */
  hasAnyData: boolean;
}

/**
 * Parse a single food item reference ("Food Name" or "Food Name:120g")
 * into a query and optional quantity.
 */
function parseFoodReference(text: string): { query: string; quantity: number | null } {
  const { foodQuery, specifiedQuantity } = parseMacroFoodLine(text);
  return { query: foodQuery, quantity: specifiedQuantity };
}

/**
 * Accumulate one food item's micronutrients into the running totals.
 */
function accumulateFood(
  plugin: MacrosPlugin,
  result: MicronutrientAggregateResult,
  query: string,
  quantity: number | null
): void {
  if (!query || query.trim() === '') return;

  const file = plugin.findFoodFile(query);
  if (!file) {
    result.unresolved.push(query);
    return;
  }

  const micros = extractMicronutrients(plugin.app, file, quantity);
  result.resolvedCount += 1;

  const keys = Object.keys(micros);
  if (keys.length > 0) {
    result.hasAnyData = true;
  }

  for (const key of keys) {
    result.totals[key] = (result.totals[key] || 0) + micros[key];
  }
}

/**
 * Walk the lines of a macros block (foods, meals, groups and their bullet
 * items) and aggregate every food's micronutrient contribution.
 *
 * Mirrors the traversal used by the macros table's group processing so the
 * micronutrient totals stay consistent with the macro totals.
 */
export function aggregateMicronutrientsFromLines(
  lines: string[],
  plugin: MacrosPlugin
): MicronutrientAggregateResult {
  const result: MicronutrientAggregateResult = {
    totals: {},
    resolvedCount: 0,
    unresolved: [],
    hasAnyData: false,
  };

  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim();
    if (line === '') continue;

    const lower = line.toLowerCase();

    // Skip a stray id line or standalone comment line if present
    if (lower.startsWith('id:') || line.startsWith('//') || line.startsWith('#')) continue;

    if (lower.startsWith('meal:') || lower.startsWith('group:')) {
      // Consume bullet items (- or *) belonging to this meal/group
      let j = i + 1;
      while (j < lines.length) {
        const next = (lines[j] ?? '').trim();
        if (next.startsWith('//') || next.startsWith('#')) {
          j++;
          continue;
        }
        if (!next.startsWith('-') && !next.startsWith('*')) {
          break;
        }
        const itemText = next.substring(1).trim();
        const { query, quantity } = parseFoodReference(itemText);
        accumulateFood(plugin, result, query, quantity);
        j++;
      }
      i = j - 1;
    } else if (!line.startsWith('-') && !line.startsWith('*')) {
      // Standalone food item
      const { query, quantity } = parseFoodReference(line);
      accumulateFood(plugin, result, query, quantity);
    }
    // Orphan bullet lines (not under a meal/group) are ignored, matching the
    // macros table behaviour.
  }

  return result;
}

/**
 * Aggregate micronutrients across multiple macros block IDs.
 */
export async function aggregateMicronutrientsForIds(
  ids: string[],
  plugin: MacrosPlugin
): Promise<MicronutrientAggregateResult> {
  const combined: MicronutrientAggregateResult = {
    totals: {},
    resolvedCount: 0,
    unresolved: [],
    hasAnyData: false,
  };

  const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter((id) => id !== '')));
  for (const id of uniqueIds) {
    const lines = await plugin.getFullMacrosData(id);
    if (!lines || lines.length === 0) continue;

    const partial = aggregateMicronutrientsFromLines(lines, plugin);
    combined.resolvedCount += partial.resolvedCount;
    combined.unresolved.push(...partial.unresolved);
    if (partial.hasAnyData) combined.hasAnyData = true;
    for (const key of Object.keys(partial.totals)) {
      combined.totals[key] = (combined.totals[key] || 0) + partial.totals[key];
    }
  }

  return combined;
}
