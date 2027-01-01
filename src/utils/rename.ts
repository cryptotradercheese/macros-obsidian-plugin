import { Vault, TFile, normalizePath } from 'obsidian';

interface MatchResult {
  line: number;
  content: string;
  preview: string;
}

interface AffectedFile {
  file: TFile;
  matches: MatchResult[];
}

/**
 * Check whether a file path lives inside a normalized folder path.
 * Handles vault root ("/" or "") and avoids sibling-folder prefix collisions
 * (e.g. "Nutrition" does NOT match "Nutrition Notes/foo.md").
 */
export function isPathInFolder(filePath: string, folderPath: string): boolean {
  const normalizedFile = normalizePath(filePath);
  const normalizedFolder = normalizePath(folderPath || '').replace(/^\/+|\/+$/g, '');
  if (!normalizedFolder) {
    return true;
  }
  return normalizedFile.startsWith(`${normalizedFolder}/`);
}

/**
 * Check whether a macro line is a structural directive (`id:`, `meal:`, `group:`)
 * rather than a food reference.
 */
function isDirectiveLine(line: string): boolean {
  return /^\s*(?:id|meal|group)\s*:/i.test(line);
}

/**
 * Build regex matching a food reference in a macro block line, supporting both:
 * - `food: 150g` / `- food:150g @12:00 // comment`
 * - bare default-serving lines: `food`, `- food`, `food @08:30`, `food // comment`
 */
function buildFoodLineRegex(foodName: string, caseSensitive: boolean): RegExp {
  const escapedFoodName = escapeRegExp(foodName);
  const flags = caseSensitive ? '' : 'i';
  return new RegExp(
    `^(\\s*(?:[-*]\\s*)?)${escapedFoodName}((?:\\s*:\\s*|\\s+@\\d{1,2}:\\d{2}|\\s*\\/\\/|\\s*$).*)$`,
    flags
  );
}

/**
 * Scan the vault for files containing references to a food name in `macros` blocks
 */
export async function scanVaultForFoodReferences(
  vault: Vault,
  foodName: string,
  caseSensitive: boolean,
  excludeFolder: string
): Promise<AffectedFile[]> {
  const affectedFiles: AffectedFile[] = [];
  const markdownFiles = vault.getMarkdownFiles();

  const normalizedExclude = normalizePath(excludeFolder || '').replace(/^\/+|\/+$/g, '');
  const foodKeyRegex = buildFoodLineRegex(foodName, caseSensitive);

  for (const file of markdownFiles) {
    // Skip files in the exclude folder (the nutrition folder itself), unless vault root
    if (normalizedExclude && isPathInFolder(file.path, normalizedExclude)) {
      continue;
    }

    try {
      const content = await vault.cachedRead(file);
      const lines = content.split(/\r?\n/);
      const matches: MatchResult[] = [];

      let inMacroBlock = false;
      let blockType = '';

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const lineNumber = i + 1;

        // Only scan exact `macros` code blocks (NOT `macroscalc`, `macrospc`, `macros-*`, etc.)
        const fenceMatch = line.match(/^\s*(```|~~~)\s*macros\s*$/i);
        if (fenceMatch && !inMacroBlock) {
          inMacroBlock = true;
          blockType = fenceMatch[1];
          continue;
        }

        // Check for end of macro block
        if (inMacroBlock && line.match(new RegExp(`^\\s*${escapeRegExp(blockType)}\\s*$`))) {
          inMacroBlock = false;
          blockType = '';
          continue;
        }

        // If we're in a macro block, check for food name matches
        if (inMacroBlock && !isDirectiveLine(line)) {
          const match = line.match(foodKeyRegex);
          if (match) {
            matches.push({
              line: lineNumber,
              content: line,
              preview: truncatePreview(line, 120),
            });
          }
        }
      }

      if (matches.length > 0) {
        affectedFiles.push({ file, matches });
      }
    } catch (error) {
      console.error(`Error reading file ${file.path}:`, error);
    }
  }

  return affectedFiles;
}

/**
 * Create a backup of a file before modification (with timestamp to avoid same-day overwrites)
 */
export async function createBackup(vault: Vault, file: TFile): Promise<void> {
  try {
    const now = new Date();
    const dateStr = now.toISOString().split('T')[0]; // YYYY-MM-DD
    const timeStr = now.toISOString().split('T')[1].replace(/[:.]/g, '-').replace(/Z$/, '');

    // Create backup path
    const backupDir = '.macros-backups';
    const dateDirPath = normalizePath(`${backupDir}/${dateStr}/${timeStr}`);
    const backupPath = normalizePath(`${dateDirPath}/${file.path}`);

    // Ensure backup directory structure exists
    const backupDirParts = backupPath.split('/');
    backupDirParts.pop(); // Remove filename

    let currentPath = '';
    for (const part of backupDirParts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const normalizedPath = normalizePath(currentPath);

      if (!(await vault.adapter.exists(normalizedPath))) {
        await vault.adapter.mkdir(normalizedPath);
      }
    }

    // Read original content and write backup
    const content = await vault.cachedRead(file);
    await vault.adapter.write(backupPath, content);
  } catch (error) {
    console.error(`Error creating backup for ${file.path}:`, error);
    throw error;
  }
}

/**
 * Replace food name in macro block lines
 */
export function replaceFoodNameInLine(
  line: string,
  oldName: string,
  newName: string,
  caseSensitive: boolean
): string {
  if (isDirectiveLine(line)) {
    return line;
  }

  const pattern = buildFoodLineRegex(oldName, caseSensitive);
  return line.replace(pattern, (_match, prefix: string, suffix: string) => {
    return `${prefix}${newName}${suffix}`;
  });
}

/**
 * Check if a line is within a macro code block
 */
export function isInMacroBlock(
  lines: string[],
  targetLineIndex: number
): { inBlock: boolean; blockType: string } {
  let inBlock = false;
  let blockType = '';

  for (let i = 0; i <= targetLineIndex; i++) {
    const line = lines[i];

    // Check for start of exact `macros` code block
    const fenceMatch = line.match(/^\s*(```|~~~)\s*macros\s*$/i);
    if (fenceMatch && !inBlock) {
      inBlock = true;
      blockType = fenceMatch[1];
      continue;
    }

    // Check for end of macro block
    if (inBlock && line.match(new RegExp(`^\\s*${escapeRegExp(blockType)}\\s*$`))) {
      inBlock = false;
      blockType = '';
    }
  }

  return { inBlock, blockType };
}

/**
 * Extract food names from macro block content
 */
export function extractFoodNamesFromBlock(blockContent: string[]): string[] {
  const foodNames: string[] = [];

  for (const line of blockContent) {
    // Skip empty lines and comments
    if (!line.trim() || line.trim().startsWith('#')) {
      continue;
    }

    // Match food entries (name before first colon)
    const match = line.match(/^\s*(?:[-*]\s*)?([^:]+):/);
    if (match) {
      const foodName = match[1].trim();
      if (foodName && !foodNames.includes(foodName)) {
        foodNames.push(foodName);
      }
    }
  }

  return foodNames;
}

/**
 * Validate that a food name replacement is safe
 */
export function validateFoodNameReplacement(
  oldName: string,
  newName: string,
  existingFoodNames: string[],
  caseSensitive: boolean
): { valid: boolean; reason?: string } {
  // Check if new name is empty
  if (!newName.trim()) {
    return { valid: false, reason: 'New name cannot be empty' };
  }

  // Check if new name already exists
  const compareFunc = caseSensitive
    ? (a: string, b: string) => a === b
    : (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

  const nameExists = existingFoodNames.some(
    (name) => compareFunc(name, newName) && !compareFunc(name, oldName)
  );

  if (nameExists) {
    return { valid: false, reason: `Food name "${newName}" already exists` };
  }

  // Check for problematic characters
  if (newName.includes(':')) {
    return { valid: false, reason: 'Food name cannot contain colon (:)' };
  }

  return { valid: true };
}

/**
 * Escape special regex characters
 */
function escapeRegExp(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Truncate text for preview display
 */
function truncatePreview(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }

  return text.substring(0, maxLength - 3) + '...';
}

/**
 * Get all food names from a macro block
 * Fixed: Removed async promise executor anti-pattern
 */
export function getAllFoodNamesFromVault(vault: Vault, nutritionFolder: string): Promise<string[]> {
  // Convert to async function instead of using async promise executor
  return getAllFoodNamesFromVaultAsync(vault, nutritionFolder);
}

/**
 * Helper function to get all food names from vault (async implementation)
 */
async function getAllFoodNamesFromVaultAsync(
  vault: Vault,
  nutritionFolder: string
): Promise<string[]> {
  const foodNames: string[] = [];
  const markdownFiles = vault.getMarkdownFiles();

  for (const file of markdownFiles) {
    if (isPathInFolder(file.path, nutritionFolder)) {
      // Extract food name from filename (without extension)
      const fileName = file.basename;
      if (fileName && !foodNames.includes(fileName)) {
        foodNames.push(fileName);
      }
    }
  }

  return foodNames;
}
