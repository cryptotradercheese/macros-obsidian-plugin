/**
 * Configurable frontmatter property aliases
 * -----------------------------------------
 * Lets users map custom frontmatter property names (for example from a
 * Templater template, such as `vitamin A, retinol`, `saturatedFat`, or
 * `defaultServingSize`) to the canonical keys that Macros reads from food notes.
 *
 * Intentionally has zero imports from `./micronutrients` to avoid circular
 * initialization; use `buildReadablePropertyDefs(MICRONUTRIENTS)` (re-exported
 * as `READABLE_PROPERTY_DEFS` from `./index`).
 */

export type PropertyAliasGroup = 'macro' | 'serving' | 'vitamin' | 'mineral' | 'other';

export interface PropertyAliasDef {
  /** Canonical plugin frontmatter key (e.g. `vitamin_a`, `saturated_fat`). */
  key: string;
  /** Human-readable display label for the settings UI. */
  label: string;
  /** Grouping for the settings UI. */
  group: PropertyAliasGroup;
}

/** Map of canonical property key -> list of custom frontmatter alias names. */
export type PropertyAliasesMap = Record<string, string[]>;

export const CORE_PROPERTY_DEFS: PropertyAliasDef[] = [
  { key: 'calories', label: 'Calories', group: 'macro' },
  { key: 'kj', label: 'Kilojoules (kJ)', group: 'macro' },
  { key: 'protein', label: 'Protein', group: 'macro' },
  { key: 'fat', label: 'Fat', group: 'macro' },
  { key: 'carbs', label: 'Carbs', group: 'macro' },
  { key: 'default_serving_size', label: 'Default serving size', group: 'serving' },
];

/**
 * Build the complete list of frontmatter properties read by the plugin that
 * can have user-defined aliases configured in settings.
 */
export function buildReadablePropertyDefs(
  micronutrients: ReadonlyArray<{ key: string; label: string; category: PropertyAliasGroup }>
): PropertyAliasDef[] {
  return [
    ...CORE_PROPERTY_DEFS,
    ...micronutrients.map((def) => ({
      key: def.key,
      label: def.label,
      group: def.category,
    })),
  ];
}

/**
 * Active property aliases configured by the loaded plugin instance.
 * Callers may also pass an explicit `aliases` map directly (useful in tests).
 */
let activePropertyAliases: PropertyAliasesMap = {};

export function setActivePropertyAliases(aliases: PropertyAliasesMap | undefined): void {
  activePropertyAliases = sanitizePropertyAliases(aliases);
}

export function getActivePropertyAliases(): PropertyAliasesMap {
  return activePropertyAliases;
}

/**
 * Parse a user-entered alias string into a clean, deduplicated list of aliases.
 * Multiple aliases are separated by semicolons (`;`) or newlines — commas (`,`)
 * are intentionally preserved so names like `vitamin A, retinol` work directly.
 */
export function parseAliasInput(raw: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[;\r\n]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const dedupKey = trimmed.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    result.push(trimmed);
  }
  return result;
}

/**
 * Format a stored alias array for display in a settings text input.
 */
export function formatAliasInput(aliases: readonly string[] | undefined): string {
  if (!Array.isArray(aliases) || aliases.length === 0) return '';
  return aliases.join('; ');
}

/**
 * Sanitize persisted alias settings into a clean `Record<string, string[]>`.
 * Accepts both string arrays and legacy/manually-edited string values.
 */
export function sanitizePropertyAliases(raw: unknown): PropertyAliasesMap {
  const clean: PropertyAliasesMap = {};
  if (!raw || typeof raw !== 'object') return clean;

  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const canonicalKey = key.trim();
    if (!canonicalKey) continue;
    let parsed: string[] = [];
    if (Array.isArray(val)) {
      parsed = parseAliasInput(
        val.filter((item): item is string => typeof item === 'string').join(';')
      );
    } else if (typeof val === 'string') {
      parsed = parseAliasInput(val);
    }
    if (parsed.length > 0) {
      clean[canonicalKey] = parsed;
    }
  }
  return clean;
}

/**
 * Count total configured aliases across all properties.
 */
export function countConfiguredAliases(aliases: PropertyAliasesMap | undefined): number {
  if (!aliases) return 0;
  let total = 0;
  for (const list of Object.values(aliases)) {
    if (Array.isArray(list)) {
      total += list.length;
    }
  }
  return total;
}

const hasOwn = (obj: Record<string, unknown>, key: string): boolean =>
  Boolean(Object.prototype.hasOwnProperty.call(obj, key));

function isNonEmptyFrontmatterVal(val: unknown): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === 'string' && val.trim() === '') return false;
  return true;
}

/**
 * Find the first matching key in `fm` for a candidate property name whose value
 * is non-empty (exact match first, then case-insensitive fallback).
 */
function findMatchingFrontmatterValue(
  fm: Record<string, unknown>,
  candidate: string
): { found: boolean; value: unknown } {
  if (hasOwn(fm, candidate) && isNonEmptyFrontmatterVal(fm[candidate])) {
    return { found: true, value: fm[candidate] };
  }
  const targetLower = candidate.toLowerCase();
  for (const existingKey of Object.keys(fm)) {
    if (existingKey.toLowerCase() === targetLower && isNonEmptyFrontmatterVal(fm[existingKey])) {
      return { found: true, value: fm[existingKey] };
    }
  }
  return { found: false, value: undefined };
}

/**
 * Check whether `fm` contains an own property matching `candidate` (exact or case-insensitive),
 * even if its value is empty / `null`.
 */
function hasMatchingFrontmatterKey(fm: Record<string, unknown>, candidate: string): boolean {
  if (hasOwn(fm, candidate)) return true;
  const targetLower = candidate.toLowerCase();
  return Object.keys(fm).some((existingKey) => existingKey.toLowerCase() === targetLower);
}

/**
 * Resolve a property value from frontmatter using:
 *   1. The canonical key (`canonicalKey`, exact then case-insensitive)
 *   2. Any user-configured aliases for `canonicalKey` (exact, then case-insensitive)
 *   3. Any optional built-in fallback keys (e.g. legacy `sugars` for `sugar`)
 *
 * Returns `undefined` when none of the candidate keys hold a non-empty value.
 * Explicit `0` and `false` values are preserved and returned as-is.
 */
export function resolveFrontmatterValue(
  fm: Record<string, unknown>,
  canonicalKey: string,
  aliases?: PropertyAliasesMap,
  fallbackKeys?: readonly string[]
): unknown {
  const direct = findMatchingFrontmatterValue(fm, canonicalKey);
  if (direct.found) {
    return direct.value;
  }

  const effectiveAliases = aliases ?? activePropertyAliases;
  const configured = hasOwn(effectiveAliases, canonicalKey)
    ? effectiveAliases[canonicalKey]
    : undefined;
  if (Array.isArray(configured)) {
    for (const alias of configured) {
      if (!alias || alias.toLowerCase() === canonicalKey.toLowerCase()) continue;
      const hit = findMatchingFrontmatterValue(fm, alias);
      if (hit.found) {
        return hit.value;
      }
    }
  }

  if (fallbackKeys) {
    for (const fb of fallbackKeys) {
      const hit = findMatchingFrontmatterValue(fm, fb);
      if (hit.found) {
        return hit.value;
      }
    }
  }

  return undefined;
}

/**
 * Check whether a property exists in frontmatter (even if its value is empty / `null`)
 * under its canonical key, any configured alias, or any optional fallback key.
 */
export function hasFrontmatterProperty(
  fm: Record<string, unknown>,
  canonicalKey: string,
  aliases?: PropertyAliasesMap,
  fallbackKeys?: readonly string[]
): boolean {
  if (hasMatchingFrontmatterKey(fm, canonicalKey)) return true;

  const effectiveAliases = aliases ?? activePropertyAliases;
  const configured = hasOwn(effectiveAliases, canonicalKey)
    ? effectiveAliases[canonicalKey]
    : undefined;
  if (Array.isArray(configured)) {
    for (const alias of configured) {
      if (!alias) continue;
      if (hasMatchingFrontmatterKey(fm, alias)) {
        return true;
      }
    }
  }

  if (fallbackKeys) {
    for (const fb of fallbackKeys) {
      if (hasMatchingFrontmatterKey(fm, fb)) return true;
    }
  }

  return false;
}
