/**
 * Parse a gram value from a string or number.
 * - Prefers a number explicitly attached to `g` (e.g. `"1 cup (240g)"` -> `240`, `".5g"` -> `0.5`).
 * - Falls back to a strict plain number (e.g. `"100"`, `100`, `".5"`).
 * - Rejects negative and non-finite values.
 */
export function parseGrams(value: string | number): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : NaN;
  }
  const str = typeof value === 'string' ? value.trim() : String(value ?? '').trim();
  if (!str) return NaN;

  // 1. Strict plain number (reject negative values like "-50")
  if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(str)) {
    const n = parseFloat(str);
    return Number.isFinite(n) && n >= 0 ? n : NaN;
  }

  // 2. Number directly attached to a gram unit (handles "240g", "1 cup (240g)", ".5g"; rejects "-50g")
  const gramMatch = str.match(/(?:^|[^0-9.-])(\d+(?:\.\d+)?|\.\d+)\s*(?:g|grams?)\b/i);
  if (gramMatch) {
    const n = parseFloat(gramMatch[1]);
    return Number.isFinite(n) && n >= 0 ? n : NaN;
  }

  return NaN;
}

/**
 * Validate and parse a positive gram serving-size value (used for `serving_size`
 * and `default_serving_size` frontmatter properties).
 * Returns `null` when the value is absent, non-gram (e.g. `"1 cup"`, `"2 oz"`), or `<= 0`.
 */
export function parseStrictServingGrams(raw: unknown): number | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const str = String(raw).trim();
  if (!str) return null;
  const isPlainNumber = /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(str);
  const isGramString = /(?:^|[^0-9.-])(?:\d+(?:\.\d+)?|\.\d+)\s*(?:g|grams?)\b/i.test(str);
  if (!isPlainNumber && !isGramString) return null;
  const grams = parseGrams(str);
  return Number.isFinite(grams) && grams > 0 ? grams : null;
}

/**
 * Canonical filename sanitizer shared by LiveSearchModal, ManualFoodEntryModal, and DataManager.
 * Removes OS-disallowed characters, strips leading/trailing dots & whitespace, and enforces a fallback.
 */
export function sanitizeFoodFileName(rawName: string, fallback = 'Food Item'): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .substring(0, 100)
    .replace(/^[.\s]+|[.\s]+$/g, '');
  return cleaned || fallback;
}

/**
 * Normalizes a name by removing special characters
 * @param name The name to normalize
 * @returns Normalized string
 */
export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Extracts the serving size from a food description
 * @param description The food description text
 * @returns The extracted serving size or "Unknown" if not found
 */
export function extractServingSize(description: string): string {
  try {
    const regex = /Per\s*(\d+(\.\d+)?)\s*(g|medium|large|slice|cup|tbsp|oz)\b/i;
    const match = description.match(regex);
    return match ? `${match[1]}${match[3]}` : 'Unknown';
  } catch (error) {
    console.error('Error extracting serving size:', error);
    return 'Unknown';
  }
}

export interface ParsedMacroFoodLine {
  foodQuery: string;
  specifiedQuantity: number | null;
  timestamp: string | null;
  comment: string | null;
}

/**
 * Returns true if a trimmed macros block line is a Markdown bullet item (`-` or `*`).
 */
export function isBulletLine(trimmedLine: string): boolean {
  return trimmedLine.startsWith('-') || trimmedLine.startsWith('*');
}

/**
 * Parse a food item line from a macros code block, safely handling
 * optional leading bullet (`- ` or `* `), comments (`// ...`), timestamps (`@HH:MM`),
 * and optional quantity (`:150g` or `:150`).
 *
 * Strips comments and timestamps BEFORE checking for `:` so lines like
 * `Apple @08:30` or `Apple // snack: sweet` are never misparsed as quantities.
 */
export function parseMacroFoodLine(rawLine: string): ParsedMacroFoodLine {
  let working = rawLine.trim();
  if (isBulletLine(working)) {
    working = working.substring(1).trim();
  }

  let comment: string | null = null;
  const commentIndex = working.indexOf('//');
  if (commentIndex !== -1) {
    comment = working.substring(commentIndex + 2).trim();
    working = working.substring(0, commentIndex).trim();
  }

  let timestamp: string | null = null;
  const timestampMatch = working.match(/\s*@(\d{1,2}:\d{2})(?:\s|$)/);
  if (timestampMatch) {
    timestamp = timestampMatch[1];
    working = working.replace(/\s*@\d{1,2}:\d{2}(?=\s|$)/, ' ').trim();
  }

  let foodQuery = working;
  let specifiedQuantity: number | null = null;

  const lastColon = working.lastIndexOf(':');
  if (lastColon !== -1) {
    const left = working.substring(0, lastColon).trim();
    const right = working.substring(lastColon + 1).trim();
    const qtyMatch = right.match(/^(\d+(?:\.\d+)?|\.\d+)\s*g?$/i);
    if (left && qtyMatch) {
      const parsed = parseFloat(qtyMatch[1]);
      if (Number.isFinite(parsed)) {
        foodQuery = left;
        specifiedQuantity = parsed;
      }
    } else if (left && right === '') {
      foodQuery = left;
    }
  }

  return { foodQuery, specifiedQuantity, timestamp, comment };
}

/**
 * Extracts nutritional data from a food description
 * @param description The food description text
 * @returns Object containing extracted nutritional values
 */
export function extractNutritionalData(description: string): {
  calories: string;
  fat: string;
  carbs: string;
  protein: string;
} {
  try {
    const caloriesMatch = description.match(/Calories:\s*(\d+(?:\.\d+)?)\s*kcal/i);
    const fatMatch = description.match(/Fat:\s*(\d+(?:\.\d+)?)\s*g/i);
    const carbsMatch = description.match(/Carbs:\s*(\d+(?:\.\d+)?)\s*g/i);
    const proteinMatch = description.match(/Protein:\s*(\d+(?:\.\d+)?)\s*g/i);
    return {
      calories: caloriesMatch ? caloriesMatch[1] : '',
      fat: fatMatch ? fatMatch[1] : '',
      carbs: carbsMatch ? carbsMatch[1] : '',
      protein: proteinMatch ? proteinMatch[1] : '',
    };
  } catch (error) {
    console.error('Error extracting nutritional data:', error);
    return { calories: '', fat: '', carbs: '', protein: '' };
  }
}

/**
 * Helper function to escape special characters in regular expressions
 * @param str The string to escape
 * @returns Escaped string safe for regex usage
 */
export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
