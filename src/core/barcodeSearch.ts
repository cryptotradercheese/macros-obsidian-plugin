import { App } from 'obsidian';
import { offResultToUnified, UnifiedFoodResult, usdaResultToUnified } from './search';
import { getOffProductDetails, OffFoodResult } from './openFoodFacts';

export interface BarcodeSearchOptions {
  openFoodFacts?: { enabled: boolean };
  usda?: { enabled: boolean; apiKey: string };
}

/**
 * Enhanced search for a product by barcode across available databases
 * Priority: Open Food Facts (has excellent barcode support) -> USDA (limited)
 */
export async function searchByBarcode(
  app: App,
  barcode: string,
  sources: BarcodeSearchOptions,
  userLocale = 'en'
): Promise<UnifiedFoodResult[]> {
  const results: UnifiedFoodResult[] = [];

  // Validate and clean barcode format
  const cleanedBarcode = cleanBarcode(barcode);
  if (!isValidBarcode(cleanedBarcode)) {
    throw new Error(`Invalid barcode format: ${barcode}`);
  }

  const tasks: Promise<UnifiedFoodResult[]>[] = [];

  // Run Open Food Facts and USDA in parallel with per-source timeout (preserving OFF-first order)
  const BARCODE_TIMEOUT_MS = 8000;
  const withTimeout = (p: Promise<UnifiedFoodResult[]>): Promise<UnifiedFoodResult[]> => {
    let timerId: number | undefined;
    const timeoutPromise = new Promise<UnifiedFoodResult[]>((resolve) => {
      timerId = window.setTimeout(() => resolve([]), BARCODE_TIMEOUT_MS);
    });
    return Promise.race([
      p.finally(() => {
        if (timerId !== undefined) window.clearTimeout(timerId);
      }),
      timeoutPromise,
    ]);
  };

  if (sources.openFoodFacts?.enabled !== false) {
    tasks.push(
      withTimeout(
        searchOpenFoodFactsByBarcode(app, cleanedBarcode, userLocale)
          .then((r) => (r ? [r] : []))
          .catch(() => [])
      )
    );
  }

  if (sources.usda?.enabled && sources.usda.apiKey) {
    tasks.push(
      withTimeout(searchUsdaByBarcode(app, cleanedBarcode, sources.usda.apiKey).catch(() => []))
    );
  }

  const settled = await Promise.all(tasks);
  for (const batch of settled) {
    results.push(...batch);
  }

  return results;
}

/**
 * Search Open Food Facts by barcode with multiple fallback methods
 */
async function searchOpenFoodFactsByBarcode(
  app: App,
  barcode: string,
  userLocale: string
): Promise<UnifiedFoodResult | null> {
  try {
    // Method 1: Direct product lookup by barcode
    const directProduct = await getOffProductDetails(app, barcode, userLocale);

    if (directProduct) {
      return convertToUnifiedResult(directProduct);
    }

    // Method 2: Try alternative barcode formats via direct product lookup
    const alternativeFormats = generateBarcodeAlternatives(barcode);

    for (const altBarcode of alternativeFormats) {
      const altProduct = await getOffProductDetails(app, altBarcode, userLocale);
      if (altProduct) {
        return convertToUnifiedResult(altProduct);
      }
    }

    // Method 3: Search by barcode text (skipDirectLookup avoids repeating getOffProductDetails)
    const { searchOpenFoodFacts } = await import('./openFoodFacts');
    const searchResults = await searchOpenFoodFacts(app, barcode, 0, 5, userLocale, {
      skipDirectLookup: true,
    });

    if (searchResults.length > 0) {
      const exactMatch = searchResults.find(
        (result) => result.code === barcode || alternativeFormats.includes(result.code)
      );
      if (exactMatch) {
        return convertToUnifiedResult(exactMatch);
      }
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Convert OffFoodResult to UnifiedFoodResult
 */
function convertToUnifiedResult(product: OffFoodResult): UnifiedFoodResult {
  return offResultToUnified(product);
}

/**
 * Generate valid alternative barcode formats to try (UPC-A <-> EAN-13 <-> GTIN-14).
 */
function generateBarcodeAlternatives(barcode: string): string[] {
  const alternatives: string[] = [];

  if (barcode.length === 12) {
    // UPC-A -> EAN-13 (including US/Canada codes starting with 0)
    alternatives.push('0' + barcode);
  } else if (barcode.length === 13 && barcode.startsWith('0')) {
    // EAN-13 -> UPC-A
    alternatives.push(barcode.substring(1));
  } else if (barcode.length === 14 && barcode.startsWith('0')) {
    // GTIN-14 -> EAN-13 (and UPC-A if leading 00)
    alternatives.push(barcode.substring(1));
    if (barcode.startsWith('00')) {
      alternatives.push(barcode.substring(2));
    }
  }

  return Array.from(new Set(alternatives)).filter((alt) => alt !== barcode);
}

/**
 * Search USDA by barcode (limited support)
 * USDA doesn't have direct barcode search, but we can try UPC field matching
 */
async function searchUsdaByBarcode(
  app: App,
  barcode: string,
  apiKey: string
): Promise<UnifiedFoodResult[]> {
  try {
    const { searchFoods } = await import('./usda');

    // Try searching by UPC number (original and alternate EAN/UPC form)
    const upcQuery = formatBarcodeForUsda(barcode);
    const candidateCodes = Array.from(new Set([barcode, upcQuery]));
    const stripLeadingZeros = (code: string) => code.replace(/^0+/, '');
    const normalizedCandidates = new Set(candidateCodes.map(stripLeadingZeros));

    const matchResults = (items: Awaited<ReturnType<typeof searchFoods>>) =>
      items.filter((result) => {
        const normalizedUpc = result.gtinUpc ? result.gtinUpc.replace(/[^\d]/g, '') : '';
        if (
          normalizedUpc &&
          (candidateCodes.includes(normalizedUpc) ||
            normalizedCandidates.has(stripLeadingZeros(normalizedUpc)))
        ) {
          return true;
        }
        const ingredientsText = Array.isArray(result.ingredients)
          ? result.ingredients.join(' ')
          : '';
        const searchText = `${result.description} ${ingredientsText}`.toLowerCase();
        return candidateCodes.some((c) => searchText.includes(c.toLowerCase()));
      });

    let matchingResults = matchResults(await searchFoods(app, barcode, 0, 10, apiKey, ['Branded']));

    // If querying original barcode found nothing and alternate UPC/EAN differs, query USDA with it too
    if (matchingResults.length === 0 && upcQuery !== barcode) {
      matchingResults = matchResults(await searchFoods(app, upcQuery, 0, 10, apiKey, ['Branded']));
    }

    // Convert to UnifiedFoodResult format
    return matchingResults.map(usdaResultToUnified);
  } catch {
    return [];
  }
}

/**
 * Clean and normalize barcode
 */
function cleanBarcode(barcode: string): string {
  // Remove any spaces, dashes, or other non-digit characters
  return barcode.replace(/[^\d]/g, '');
}

/**
 * Validate barcode format
 */
function isValidBarcode(barcode: string): boolean {
  // Check if it's all digits and has valid length
  if (!/^\d+$/.test(barcode)) {
    return false;
  }

  // Common barcode lengths:
  // EAN-8: 8 digits
  // EAN-13: 13 digits
  // UPC-A: 12 digits
  // UPC-E: 8 digits (can be expanded to 12)
  // Code 128: variable length
  // ITF-14: 14 digits
  const validLengths = [8, 12, 13, 14]; // Most common formats

  return validLengths.includes(barcode.length) || (barcode.length >= 6 && barcode.length <= 18);
}

/**
 * Format barcode for USDA search
 */
function formatBarcodeForUsda(barcode: string): string {
  // Clean the barcode
  const cleaned = barcode;

  // For USDA, try searching with and without leading zeros
  if (cleaned.length === 12) {
    // UPC-A, try with leading zero for EAN-13
    return `0${cleaned}`;
  }

  if (cleaned.length === 13 && cleaned.startsWith('0')) {
    // EAN-13 starting with 0, try without leading zero for UPC-A
    return cleaned.substring(1);
  }

  return cleaned;
}

/**
 * Enhanced barcode validation with checksum verification
 */
export function validateBarcodeChecksum(barcode: string): boolean {
  const cleaned = cleanBarcode(barcode);

  if (cleaned.length === 14) {
    return validateGtin14Checksum(cleaned);
  } else if (cleaned.length === 13) {
    return validateEan13Checksum(cleaned);
  } else if (cleaned.length === 12) {
    return validateUpcAChecksum(cleaned);
  } else if (cleaned.length === 8) {
    // Accept valid EAN-8 OR valid 8-digit UPC-E (expanded to UPC-A)
    return validateEan8Checksum(cleaned) || validateUpcEChecksum(cleaned);
  }

  return /^\d+$/.test(cleaned);
}

function validateGtin14Checksum(gtin: string): boolean {
  if (gtin.length !== 14 || !/^\d+$/.test(gtin)) return false;
  let sum = 0;
  for (let i = 0; i < 13; i++) {
    const digit = parseInt(gtin[i], 10);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  const checksum = (10 - (sum % 10)) % 10;
  return checksum === parseInt(gtin[13], 10);
}

export function expandUpcEToUpcA(upce: string): string | null {
  if (upce.length !== 8 || !/^[01]\d{7}$/.test(upce)) return null;
  const ns = upce[0];
  const d1 = upce[1];
  const d2 = upce[2];
  const d3 = upce[3];
  const d4 = upce[4];
  const d5 = upce[5];
  const d6 = upce[6];
  const check = upce[7];
  let body: string;
  if (d6 === '0' || d6 === '1' || d6 === '2') {
    body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  } else if (d6 === '3') {
    body = `${d1}${d2}${d3}00000${d4}${d5}`;
  } else if (d6 === '4') {
    body = `${d1}${d2}${d3}${d4}00000${d5}`;
  } else {
    body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  }
  return `${ns}${body}${check}`;
}

function validateUpcEChecksum(upce: string): boolean {
  const expanded = expandUpcEToUpcA(upce);
  return expanded ? validateUpcAChecksum(expanded) : false;
}

function validateEan13Checksum(ean: string): boolean {
  if (ean.length !== 13 || !/^\d+$/.test(ean)) return false;

  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = parseInt(ean[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }

  const checksum = (10 - (sum % 10)) % 10;
  return checksum === parseInt(ean[12]);
}

function validateUpcAChecksum(upc: string): boolean {
  if (upc.length !== 12 || !/^\d+$/.test(upc)) return false;

  let sum = 0;
  for (let i = 0; i < 11; i++) {
    const digit = parseInt(upc[i]);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }

  const checksum = (10 - (sum % 10)) % 10;
  return checksum === parseInt(upc[11]);
}

function validateEan8Checksum(ean: string): boolean {
  if (ean.length !== 8 || !/^\d+$/.test(ean)) return false;

  let sum = 0;
  for (let i = 0; i < 7; i++) {
    const digit = parseInt(ean[i]);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }

  const checksum = (10 - (sum % 10)) % 10;
  return checksum === parseInt(ean[7]);
}
