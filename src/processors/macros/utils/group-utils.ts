import MacrosPlugin from '../../../main';
import { Group, MacroRow, isBulletLine, parseMacroFoodLine } from '../../../utils';
import { processFoodItem } from '../macrosUtils';
import { t } from '../../../lang/I18nManager';

function isCommentLine(trimmedLine: string): boolean {
  return trimmedLine.startsWith('//') || trimmedLine.startsWith('#');
}

/**
 * Process lines from the macros code block into structured group data
 * Enhanced with group: syntax support for inline meal definitions
 * @param lines Array of text lines from the macros block
 * @param plugin Reference to the macros plugin
 * @returns Array of Group objects
 */
export function processLinesIntoGroups(lines: string[], plugin: MacrosPlugin): Group[] {
  const groups: Group[] = [];
  const otherGroup: Group = {
    name: t('table.summary.otherItems'),
    count: 1,
    rows: [],
    total: { calories: 0, protein: 0, fat: 0, carbs: 0 },
  };

  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim();

    // Skip empty lines, comment lines, or stray id: directive lines
    if (line === '' || line.toLowerCase().startsWith('id:') || isCommentLine(line)) {
      continue;
    }

    if (line.toLowerCase().startsWith('meal:')) {
      // Start of a meal template section
      const group = processMealLineWithBullets(lines, i, plugin);
      if (group) {
        groups.push(group);

        // Skip over the bullet points (and interleaved comments) for this meal
        while (i + 1 < lines.length) {
          const next = (lines[i + 1] ?? '').trim();
          if (isBulletLine(next) || isCommentLine(next)) {
            i++;
          } else {
            break;
          }
        }
      }
    } else if (line.toLowerCase().startsWith('group:')) {
      // NEW: Start of an inline group section
      const group = processGroupLineWithBullets(lines, i, plugin);
      if (group) {
        groups.push(group);

        // Skip over the bullet points (and interleaved comments) for this group
        while (i + 1 < lines.length) {
          const next = (lines[i + 1] ?? '').trim();
          if (isBulletLine(next) || isCommentLine(next)) {
            i++;
          } else {
            break;
          }
        }
      }
    } else if (!isBulletLine(line)) {
      // Regular food item not part of a meal or group
      if (line.trim().length > 0) {
        const foodName = extractFoodName(line);

        if (foodName.trim() === '') {
          plugin.logger.debug(`Skipping empty food line: "${line}"`);
          continue;
        }

        const row = processItemLine(line, plugin);
        if (row) {
          otherGroup.rows.push(row);
          otherGroup.total.calories += row.calories;
          otherGroup.total.protein += row.protein;
          otherGroup.total.fat += row.fat;
          otherGroup.total.carbs += row.carbs;
        }
      }
    }
  }

  if (otherGroup.rows.length > 0) {
    groups.push(otherGroup);
  }

  return groups;
}

/**
 * Extract the food name from a macro line, handling potential empty lines
 */
function extractFoodName(line: string): string {
  if (!line || line.trim() === '') {
    return '';
  }
  return parseMacroFoodLine(line).foodQuery;
}

/**
 * Process a meal line and its bullet points into a group
 * @param lines All lines from the macros block
 * @param mealLineIndex Index of the meal line
 * @param plugin Reference to the macros plugin
 * @returns Group object or null if meal not found
 */
export function processMealLineWithBullets(
  lines: string[],
  mealLineIndex: number,
  plugin: MacrosPlugin
): Group | null {
  const mealLine = (lines[mealLineIndex] ?? '').trim();

  // Extract clean meal name (strip both // comments and @HH:MM timestamps)
  let mealName = mealLine.substring(5).trim(); // Remove 'meal:' prefix
  const commentIdx = mealName.indexOf('//');
  if (commentIdx !== -1) {
    mealName = mealName.substring(0, commentIdx).trim();
  }
  mealName = mealName.replace(/\s*@\d{1,2}:\d{2}(?=\s|$)/g, '').trim();

  const group: Group = {
    name: mealName,
    count: 1,
    rows: [],
    total: { calories: 0, protein: 0, fat: 0, carbs: 0 },
    macroLine: mealLine,
  };

  // Process the bullet point items directly from the code block
  let currentIndex = mealLineIndex + 1;
  while (currentIndex < lines.length) {
    const bulletLine = (lines[currentIndex] ?? '').trim();
    if (isCommentLine(bulletLine)) {
      currentIndex++;
      continue;
    }
    if (!isBulletLine(bulletLine)) {
      break;
    }
    const itemText = bulletLine.substring(1).trim(); // Remove the bullet
    const { foodQuery, specifiedQuantity } = parseMacroFoodLine(itemText);

    const row = processFoodItem(plugin, foodQuery, specifiedQuantity);
    if (row) {
      row.macroLine = itemText;
      group.rows.push(row);
      group.total.calories += parseFloat(row.calories.toFixed(1));
      group.total.protein += parseFloat(row.protein.toFixed(1));
      group.total.fat += parseFloat(row.fat.toFixed(1));
      group.total.carbs += parseFloat(row.carbs.toFixed(1));
    }

    currentIndex++;
  }

  return group;
}

/**
 * NEW: Process an inline group line and its bullet points into a group
 * @param lines All lines from the macros block
 * @param groupLineIndex Index of the group line
 * @param plugin Reference to the macros plugin
 * @returns Group object or null if group not found
 */
export function processGroupLineWithBullets(
  lines: string[],
  groupLineIndex: number,
  plugin: MacrosPlugin
): Group | null {
  const groupLine = (lines[groupLineIndex] ?? '').trim();

  // Extract clean group name (strip both // comments and @HH:MM timestamps)
  let groupName = groupLine.substring(6).trim(); // Remove 'group:' prefix
  const commentIdx = groupName.indexOf('//');
  if (commentIdx !== -1) {
    groupName = groupName.substring(0, commentIdx).trim();
  }
  groupName = groupName.replace(/\s*@\d{1,2}:\d{2}(?=\s|$)/g, '').trim();

  const group: Group = {
    name: groupName,
    count: 1,
    rows: [],
    total: { calories: 0, protein: 0, fat: 0, carbs: 0 },
    macroLine: groupLine,
  };

  // Process the bullet point items directly from the code block
  let currentIndex = groupLineIndex + 1;
  while (currentIndex < lines.length) {
    const bulletLine = (lines[currentIndex] ?? '').trim();
    if (isCommentLine(bulletLine)) {
      currentIndex++;
      continue;
    }
    if (!isBulletLine(bulletLine)) {
      break;
    }
    const itemText = bulletLine.substring(1).trim(); // Remove the bullet
    const { foodQuery, specifiedQuantity } = parseMacroFoodLine(itemText);

    const row = processFoodItem(plugin, foodQuery, specifiedQuantity);
    if (row) {
      row.macroLine = itemText;
      group.rows.push(row);
      group.total.calories += parseFloat(row.calories.toFixed(1));
      group.total.protein += parseFloat(row.protein.toFixed(1));
      group.total.fat += parseFloat(row.fat.toFixed(1));
      group.total.carbs += parseFloat(row.carbs.toFixed(1));
    }

    currentIndex++;
  }

  return group;
}
/**
 * Process a single food item line
 * @param line The food item line text
 * @param plugin Reference to the macros plugin
 * @returns MacroRow object or null if food not found
 */
export function processItemLine(line: string, plugin: MacrosPlugin): MacroRow | null {
  const { foodQuery, specifiedQuantity } = parseMacroFoodLine(line);

  const row = processFoodItem(plugin, foodQuery, specifiedQuantity);
  if (row) {
    row.macroLine = line;
  }
  return row;
}
