import { App, TFile, parseYaml, stringifyYaml } from 'obsidian';
import { normalizeScientificNotation } from '../../core/templater';
import { PropertyAliasesMap } from './propertyAliases';

export type FoodMergeMode = 'fill-missing' | 'update-existing';
export type FoodConflictAction = 'cancel' | FoodMergeMode;

export interface SplitFrontmatterResult {
  hasFrontmatter: boolean;
  yamlText: string;
  body: string;
}

export interface ParsedFrontmatterResult {
  hasFrontmatter: boolean;
  props: Record<string, unknown>;
  body: string;
  parseError?: string;
}

export interface MergeFrontmatterResult {
  merged: Record<string, unknown>;
  writtenKeys: string[];
  skippedKeys: string[];
}

export interface MergeFoodNoteResult {
  file: TFile;
  writtenKeys: string[];
  skippedKeys: string[];
}

const hasOwn = (obj: Record<string, unknown>, key: string): boolean =>
  Boolean(Object.prototype.hasOwnProperty.call(obj, key));

/**
 * Built-in equivalence groups so merging between default snake_case notes and
 * Templater camelCase notes (e.g. `Food.md`) merges into existing keys instead
 * of duplicating metadata or legacy keys.
 */
const BUILTIN_EQUIVALENCE_GROUPS: readonly (readonly string[])[] = [
  ['sugar', 'sugars'],
  ['brand', 'brands', 'brand_name'],
  ['ecoscore', 'ecoScore'],
  ['source_url', 'sourceUrl'],
  ['fdc_id', 'fdcId'],
  ['data_type', 'dataType'],
  ['foundation_food', 'foundationFood'],
  ['off_code', 'offCode'],
  ['nutrition_grade', 'nutritionGrade'],
  ['nova_group', 'novaGroup'],
  ['data_quality', 'dataQuality'],
  ['image_url', 'imageUrl'],
  ['default_serving_size', 'defaultServingSize'],
];

/**
 * Determine whether a YAML frontmatter value counts as present (non-empty).
 * Explicit `0` and `false` are real reported values and count as present.
 */
export function isPropertyValuePresent(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'boolean') return true;
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  if (Array.isArray(value)) return value.some(isPropertyValuePresent);
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

/**
 * Split a Markdown document into its leading YAML frontmatter text and body.
 */
export function splitFrontmatter(markdown: string): SplitFrontmatterResult {
  const normalized = markdown.replace(/^\uFEFF/, '');
  const match = normalized.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (match) {
    return {
      hasFrontmatter: true,
      yamlText: match[1],
      body: normalized.slice(match[0].length),
    };
  }
  const emptyMatch = normalized.match(/^---[ \t]*\r?\n---[ \t]*(?:\r?\n|$)/);
  if (emptyMatch) {
    return {
      hasFrontmatter: true,
      yamlText: '',
      body: normalized.slice(emptyMatch[0].length),
    };
  }
  return {
    hasFrontmatter: false,
    yamlText: '',
    body: normalized,
  };
}

/**
 * Parse the leading YAML frontmatter of a Markdown document into a plain record.
 * Never silently discards existing frontmatter on YAML syntax errors (sets `parseError`).
 */
export function parseFrontmatterRecord(markdown: string): ParsedFrontmatterResult {
  const { hasFrontmatter, yamlText, body } = splitFrontmatter(markdown);
  if (!hasFrontmatter) {
    return { hasFrontmatter: false, props: {}, body };
  }
  if (!yamlText.trim()) {
    return { hasFrontmatter: true, props: {}, body };
  }
  try {
    const parsed: unknown = parseYaml(yamlText);
    if (parsed === null || parsed === undefined) {
      return { hasFrontmatter: true, props: {}, body };
    }
    if (typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        hasFrontmatter: true,
        props: { ...(parsed as Record<string, unknown>) },
        body,
      };
    }
    // Non-object (e.g. Markdown horizontal rules `---\n# Heading\n---`):
    // treat as plain body so no document text is ever lost.
    return {
      hasFrontmatter: false,
      props: {},
      body: markdown.replace(/^\uFEFF/, ''),
    };
  } catch (err) {
    return {
      hasFrontmatter: true,
      props: {},
      body,
      parseError: err instanceof Error ? err.message : 'Invalid YAML frontmatter',
    };
  }
}

/**
 * Collect all equivalent key names for `incomingKey` (case-insensitive + user
 * propertyAliases + built-in metadata equivalence groups).
 */
function getEquivalentKeys(incomingKey: string, propertyAliases?: PropertyAliasesMap): string[] {
  const candidates: string[] = [incomingKey];
  const lowerSet = new Set<string>([incomingKey.toLowerCase()]);
  const add = (k: string): boolean => {
    const low = k.toLowerCase();
    if (!lowerSet.has(low)) {
      lowerSet.add(low);
      candidates.push(k);
      return true;
    }
    return false;
  };

  let changed = true;
  while (changed) {
    changed = false;
    for (const group of BUILTIN_EQUIVALENCE_GROUPS) {
      if (group.some((k) => lowerSet.has(k.toLowerCase()))) {
        for (const k of group) {
          if (add(k)) changed = true;
        }
      }
    }

    if (propertyAliases) {
      for (const [canonicalKey, aliases] of Object.entries(propertyAliases)) {
        if (!Array.isArray(aliases)) continue;
        const matchesCanonical = lowerSet.has(canonicalKey.toLowerCase());
        const matchesAlias = aliases.some((a) => lowerSet.has(a.toLowerCase()));
        if (matchesCanonical || matchesAlias) {
          if (add(canonicalKey)) changed = true;
          for (const a of aliases) {
            if (add(a)) changed = true;
          }
        }
      }
    }
  }

  return candidates;
}

/**
 * Resolve which key in `existingProps` an incoming key should map to, AND report
 * whether ANY equivalent alias key already holds a present value (avoiding shadowed nulls).
 */
function resolveTargetKey(
  existingProps: Record<string, unknown>,
  incomingKey: string,
  propertyAliases?: PropertyAliasesMap
): { targetKey: string; anyEquivalentPresent: boolean } {
  const equivalents = getEquivalentKeys(incomingKey, propertyAliases);
  const existingKeys = Object.keys(existingProps);

  const matchedExistingKeys: string[] = [];
  for (const candidate of equivalents) {
    if (hasOwn(existingProps, candidate) && !matchedExistingKeys.includes(candidate)) {
      matchedExistingKeys.push(candidate);
      continue;
    }
    const lower = candidate.toLowerCase();
    for (const ek of existingKeys) {
      if (ek.toLowerCase() === lower && !matchedExistingKeys.includes(ek)) {
        matchedExistingKeys.push(ek);
      }
    }
  }

  const presentMatch = matchedExistingKeys.find((k) => isPropertyValuePresent(existingProps[k]));
  if (presentMatch !== undefined) {
    return { targetKey: presentMatch, anyEquivalentPresent: true };
  }
  if (matchedExistingKeys.length > 0) {
    return { targetKey: matchedExistingKeys[0], anyEquivalentPresent: false };
  }
  return { targetKey: incomingKey, anyEquivalentPresent: false };
}

function areValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!areValuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (
    a !== null &&
    b !== null &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    !Array.isArray(a) &&
    !Array.isArray(b) &&
    !(a instanceof Date) &&
    !(b instanceof Date)
  ) {
    const aObj = a as Record<string, unknown>;
    const bObj = b as Record<string, unknown>;
    const aKeys = Object.keys(aObj);
    const bKeys = Object.keys(bObj);
    if (aKeys.length !== bKeys.length) return false;
    for (const key of aKeys) {
      if (!hasOwn(bObj, key) || !areValuesEqual(aObj[key], bObj[key])) {
        return false;
      }
    }
    return true;
  }
  return false;
}

/**
 * Merge incoming food note properties into existing note properties according to `mode`:
 * - `'fill-missing'`: write only properties that are absent/empty in `existingProps`
 *   and present in `incomingProps`.
 * - `'update-existing'`: write all properties that are present in `incomingProps`
 *   into `existingProps`, preserving all other existing properties (including ones
 *   absent in `incomingProps`, existing `created` timestamp, and custom properties).
 */
export function mergeFrontmatterProperties(
  existingProps: Record<string, unknown>,
  incomingProps: Record<string, unknown>,
  mode: FoodMergeMode,
  propertyAliases?: PropertyAliasesMap
): MergeFrontmatterResult {
  const merged: Record<string, unknown> = { ...existingProps };
  const writtenKeys: string[] = [];
  const skippedKeys: string[] = [];

  for (const [incomingKey, incomingVal] of Object.entries(incomingProps)) {
    if (!isPropertyValuePresent(incomingVal)) {
      continue;
    }

    const { targetKey, anyEquivalentPresent } = resolveTargetKey(
      merged,
      incomingKey,
      propertyAliases
    );

    // Never overwrite an existing note's original `created` timestamp on merge
    if (targetKey.toLowerCase() === 'created' && anyEquivalentPresent) {
      skippedKeys.push(targetKey);
      continue;
    }

    if (mode === 'fill-missing') {
      if (!anyEquivalentPresent) {
        merged[targetKey] = incomingVal;
        writtenKeys.push(targetKey);
      } else {
        skippedKeys.push(targetKey);
      }
    } else {
      if (areValuesEqual(merged[targetKey], incomingVal)) {
        skippedKeys.push(targetKey);
      } else {
        merged[targetKey] = incomingVal;
        writtenKeys.push(targetKey);
      }
    }
  }

  return { merged, writtenKeys, skippedKeys };
}

/**
 * Serialize merged frontmatter properties back into Markdown with:
 * - Clean empty YAML properties (`property:` rather than `property: null`), safe on CRLF & multiline scalars
 * - Plain decimal numbers (no scientific notation like `2e-7`)
 * - Untouched original Markdown body
 */
export function serializeMergedMarkdown(
  mergedProps: Record<string, unknown>,
  originalBody: string
): string {
  const sanitizedProps: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(mergedProps)) {
    sanitizedProps[k] = v === undefined ? null : v;
  }
  if (Object.keys(sanitizedProps).length === 0) {
    return originalBody;
  }
  const rawYaml = stringifyYaml(sanitizedProps);
  const cleanYaml = rawYaml.replace(/^([^\s#:][^:\r\n]*): null(\r?)$/gm, '$1:$2');
  const yamlBlock = cleanYaml.endsWith('\n') ? cleanYaml : `${cleanYaml}\n`;
  const combined =
    originalBody.length === 0 ? `---\n${yamlBlock}---\n` : `---\n${yamlBlock}---\n${originalBody}`;
  return normalizeScientificNotation(combined);
}

/**
 * Preview how many properties would be written under each merge mode
 * for a given existing file and incoming note markdown.
 */
export function previewFoodMergeCounts(
  existingMarkdown: string,
  incomingMarkdown: string,
  propertyAliases?: PropertyAliasesMap
): { fillMissingCount: number; updateExistingCount: number } {
  const existing = parseFrontmatterRecord(existingMarkdown);
  if (existing.parseError) {
    throw new Error(
      `Cannot merge: existing note has invalid YAML frontmatter (${existing.parseError})`
    );
  }
  const incoming = parseFrontmatterRecord(incomingMarkdown);
  if (incoming.parseError) {
    throw new Error(
      `Cannot merge: incoming note has invalid YAML frontmatter (${incoming.parseError})`
    );
  }
  const fillRes = mergeFrontmatterProperties(
    existing.props,
    incoming.props,
    'fill-missing',
    propertyAliases
  );
  const updateRes = mergeFrontmatterProperties(
    existing.props,
    incoming.props,
    'update-existing',
    propertyAliases
  );
  return {
    fillMissingCount: fillRes.writtenKeys.length,
    updateExistingCount: updateRes.writtenKeys.length,
  };
}

/**
 * Merge incoming food note properties into an existing food note file on disk.
 */
export async function mergeFoodNoteFile(
  app: App,
  existingFile: TFile,
  incomingMarkdown: string,
  mode: FoodMergeMode,
  propertyAliases?: PropertyAliasesMap
): Promise<MergeFoodNoteResult> {
  const existingContent = await app.vault.read(existingFile);
  const existing = parseFrontmatterRecord(existingContent);
  if (existing.parseError) {
    throw new Error(
      `Cannot merge: existing note has invalid YAML frontmatter (${existing.parseError})`
    );
  }
  const incoming = parseFrontmatterRecord(incomingMarkdown);
  if (incoming.parseError) {
    throw new Error(
      `Cannot merge: incoming note has invalid YAML frontmatter (${incoming.parseError})`
    );
  }

  const { merged, writtenKeys, skippedKeys } = mergeFrontmatterProperties(
    existing.props,
    incoming.props,
    mode,
    propertyAliases
  );

  if (writtenKeys.length > 0) {
    const nextContent = serializeMergedMarkdown(merged, existing.body);
    await app.vault.modify(existingFile, nextContent);
  }

  return { file: existingFile, writtenKeys, skippedKeys };
}
