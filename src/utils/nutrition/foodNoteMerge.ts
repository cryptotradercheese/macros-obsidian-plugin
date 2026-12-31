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
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

/**
 * Split a Markdown document into its leading YAML frontmatter text and body.
 */
export function splitFrontmatter(markdown: string): SplitFrontmatterResult {
  const normalized = markdown.replace(/^\uFEFF/, '');
  const match = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (match) {
    return {
      hasFrontmatter: true,
      yamlText: match[1],
      body: normalized.slice(match[0].length),
    };
  }
  const emptyMatch = normalized.match(/^---\r?\n---(?:\r?\n|$)/);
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
 */
export function parseFrontmatterRecord(markdown: string): ParsedFrontmatterResult {
  const { hasFrontmatter, yamlText, body } = splitFrontmatter(markdown);
  if (!hasFrontmatter || !yamlText.trim()) {
    return { hasFrontmatter, props: {}, body };
  }
  try {
    const parsed: unknown = parseYaml(yamlText);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        hasFrontmatter: true,
        props: { ...(parsed as Record<string, unknown>) },
        body,
      };
    }
  } catch {
    // Fall through to empty record if YAML cannot be parsed
  }
  return { hasFrontmatter, props: {}, body };
}

/**
 * Resolve which key in `existingProps` an incoming key should map to:
 *  1. Exact match in `existingProps`
 *  2. Matching property alias (bidirectional: canonical <-> configured alias)
 *  3. Otherwise the incoming key itself (will be appended)
 */
function resolveTargetKey(
  existingProps: Record<string, unknown>,
  incomingKey: string,
  propertyAliases?: PropertyAliasesMap
): string {
  if (incomingKey in existingProps) {
    return incomingKey;
  }

  if (propertyAliases) {
    const existingKeys = Object.keys(existingProps);
    const findExisting = (candidate: string): string | undefined => {
      if (candidate in existingProps) return candidate;
      const lower = candidate.toLowerCase();
      return existingKeys.find((k) => k.toLowerCase() === lower);
    };

    // Case A: incomingKey is a canonical key with configured aliases
    const aliasesForIncoming = propertyAliases[incomingKey];
    if (Array.isArray(aliasesForIncoming)) {
      for (const alias of aliasesForIncoming) {
        const hit = findExisting(alias);
        if (hit !== undefined) return hit;
      }
    }

    // Case B: incomingKey is itself a configured alias for some canonical key
    const incomingLower = incomingKey.toLowerCase();
    for (const [canonicalKey, aliases] of Object.entries(propertyAliases)) {
      if (!Array.isArray(aliases)) continue;
      if (aliases.some((a) => a.toLowerCase() === incomingLower)) {
        const canonicalHit = findExisting(canonicalKey);
        if (canonicalHit !== undefined) return canonicalHit;
        for (const siblingAlias of aliases) {
          const siblingHit = findExisting(siblingAlias);
          if (siblingHit !== undefined) return siblingHit;
        }
      }
    }
  }

  return incomingKey;
}

/**
 * Merge incoming food note properties into existing note properties according to `mode`:
 * - `'fill-missing'`: write only properties that are absent/empty in `existingProps`
 *   and present in `incomingProps`.
 * - `'update-existing'`: write all properties that are present in `incomingProps`
 *   into `existingProps`, preserving all other existing properties (including ones
 *   absent in `incomingProps` or custom properties).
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

    const targetKey = resolveTargetKey(merged, incomingKey, propertyAliases);
    const existingPresent = isPropertyValuePresent(merged[targetKey]);

    if (mode === 'fill-missing') {
      if (!existingPresent) {
        merged[targetKey] = incomingVal;
        writtenKeys.push(targetKey);
      } else {
        skippedKeys.push(targetKey);
      }
    } else {
      merged[targetKey] = incomingVal;
      writtenKeys.push(targetKey);
    }
  }

  return { merged, writtenKeys, skippedKeys };
}

/**
 * Serialize merged frontmatter properties back into Markdown with:
 * - Clean empty YAML properties (`property:` rather than `property: null`)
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
  const rawYaml = stringifyYaml(sanitizedProps);
  const cleanYaml = normalizeScientificNotation(rawYaml.replace(/: null$/gm, ':'));
  const yamlBlock = cleanYaml.endsWith('\n') ? cleanYaml : `${cleanYaml}\n`;
  if (originalBody.length === 0) {
    return `---\n${yamlBlock}---\n`;
  }
  return `---\n${yamlBlock}---\n${originalBody}`;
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
  const incoming = parseFrontmatterRecord(incomingMarkdown);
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
  const incoming = parseFrontmatterRecord(incomingMarkdown);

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
