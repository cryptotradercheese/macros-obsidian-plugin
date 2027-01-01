# Post-Fix Independent Code Review Log (`6990e64..60c1f75`)

- **Branch:** `fix/plugin-repair-and-testing`
- **Base commit:** `6990e64`
- **Reviewed HEAD:** `60c1f75` (Chunk 1 reviewed at `d680c77` + `60c1f75` caffeine lines verified; Chunks 2–5 reviewed at `60c1f75`)
- **Review Strategy:** 5 independent subsystem review agents (all Gemini). Progress was persisted after every chunk.

## Overall Consolidated Summary

- **Round-1 Review Status:** **COMPLETE (5/5 chunks DONE)** — 39 raw findings / **38 unique verified bugs** (0 Critical, **13 High**, **15 Medium**, **10 Low**)
- **Resolution & Round-2 Verification Status:** **ALL 38 FIXED & INDEPENDENTLY VERIFIED CLEAN (0 remaining issues)**
  - **Round-2 Independent Verification (Chunks 1–3, 23/23 findings):** `VERDICT: CLEAN (0 issues found)`
  - **Round-2 Independent Verification (Chunks 4–5, 16/16 findings):** First pass verified 14/16 clean and caught 2 remaining edge cases in Chunk 5 (identical duplicate `meal:`/`group:` headers without timestamps; interleaved `//`/`#` comments during meal/group deletion). Both were fixed (`TableRenderer.ts`, `RowRenderer.ts`, `GroupRenderer.ts`), covered by unit tests, and re-verified by the independent reviewer: **`VERDICT: CLEAN (0 issues found)`**.
  - **Build & Test Verification:** `typecheck` 0 errors, `lint` 0 errors, Jest **6/6 suites, 86/86 passed**, production build SHA-256 `3c3e7e3f4f95bb7067cc0b8faab9dec2dc0733d4c4c7f54cffaae2595fb7e728` installed in Obsidian, live Obsidian 1.16.2 E2E **9/9 passed, 0 uncaught errors**.
  - *Cross-confirmed overlap:* Chunk 2 #1 and Chunk 5 #1 independently flagged the same root cause (`getCurrentEnergyUnitString()` returning localized `'кДж'` in Russian, breaking all `=== 'kJ'` callers).
  - *Shared pattern across 3 files:* Chunk 3 #3 (`LiveSearchModal.ts`, `ManualFoodEntryModal.ts`) and Chunk 4 #5 (`DataManager.ts`) flagged the same vault-root case-insensitive conflict check bug (`f.parent?.path === ''` when Obsidian root `.path` is `'/'`).

## Review Progress Checklist

| Chunk | Subsystem | Round-1 Review | Fix & Round-2 Verification |
|---|---|---|---|
| 1 | API Clients, Search, Fuse & Barcode | `DONE` — 8 findings (3H, 3M, 2L) | `FIXED & VERIFIED CLEAN (0 issues)` |
| 2 | Frontmatter, Templater, Merge & Nutrition Utils | `DONE` — 8 findings (2H, 3M, 3L) | `FIXED & VERIFIED CLEAN (0 issues)` |
| 3 | UI Modals | `DONE` — 7 findings (2H, 3M, 2L) | `FIXED & VERIFIED CLEAN (0 issues)` |
| 4 | Managers, Core Lifecycle, Settings, Rename, Tooltips & i18n | `DONE` — 9 findings (3H, 4M, 2L) | `FIXED & VERIFIED CLEAN (0 issues)` |
| 5 | Processors, Metrics & Charts | `DONE` — 7 findings (4H, 2M, 1L) | `FIXED & VERIFIED CLEAN (0 issues)` |

---

## Chunk 1 — API Clients, Search, Fuse & Barcode (`DONE`)

**Verdict:** `ISSUES FOUND (8)` — 0 Critical, 3 High, 3 Medium, 2 Low.

### HIGH
1. **OFF `energy_100g` misread as kcal when `energy_unit === 'kcal'` (4.184× overcount & dropped `kj`)** — `src/core/openFoodFacts.ts:466-481`
   - In OFF, `energy_100g` is always stored in kJ; `energy_unit` only records the display unit of `energy_value`. Skipping `energy_100g` for `kj` and falling back to `calories = energy_100g` when `energy_unit === 'kcal'` inflates kcal by 4.184× and drops `kj`.
   - **Fix:** Always treat `nutriments['energy_100g']` as kJ: `kj = rawEnergyKj ?? parseOffNumber(nutriments['energy_100g'])`; derive `calories` from `rawKcal ?? (kj / 4.184)`.
2. **OFF `alcohol_100g` accepted as grams when `alcohol_unit` is absent/empty (`% vol` mislabeled as grams)** — `src/core/openFoodFacts.ts:249-266`
   - `if (alcoholUnit && !['g', ...].includes(alcoholUnit))` passes when `alcohol_unit` is omitted/empty, defaulting to `'g'` even though OFF's default unit for `alcohol_100g` is `% vol`. Also verify mass-unit `alcohol_100g` isn't double-scaled when `alcohol_unit === 'mg'`.
   - **Fix:** Require an explicit mass unit (reject empty `alcoholUnit`); only accept `'g'` or avoid double-scaling already-normalized `_100g` values.
3. **Early return in `extractUsdaMicronutrients` makes `labelNutrients` fallback unreachable when `foodNutrients` is empty** — `src/core/usda.ts:491-494, 549-581`
   - Returns `undefined` when `foodNutrients` is empty before reaching the `labelNutrients` fallback.
   - **Fix:** Only return early when BOTH `foodNutrients` is empty AND `!food.labelNutrients`; guard the `foodNutrients` loop separately.

### MEDIUM
4. **Image-upload barcode scanning still emits raw numeric ZXing format IDs** — `src/utils/BarcodeScanner.ts:469-474, 534-539`
   - `tryDirectImageScan` and `tryOptimizedCanvasScan` call `result.getBarcodeFormat().toString()` instead of `BarcodeUtils.formatZxingBarcodeFormat(...)`.
5. **Incomplete GTIN-14 & UPC-E expansion across OFF/USDA barcode lookup + all-zero `gtinUpc` edge case** — `src/core/barcodeSearch.ts:126-143, 161-170, 230-245`, `src/core/search.ts:328-336`
   - `formatBarcodeForUsda` doesn't handle GTIN-14 or UPC-E; `generateBarcodeAlternatives` & `searchOpenFoodFactsById` don't expand 8-digit UPC-E via `expandUpcEToUpcA`; `stripLeadingZeros('00000000')` produces `""`.
6. **Negative nutrient values not rejected in USDA `foodNutrients` and FatSecret parsers** — `src/core/usda.ts:506, 619, 695`, `src/core/api.ts:371, 386, 482`
   - Reject `< 0` consistently alongside `Number.isFinite(...)`.

### LOW
7. **Async barcode scan callback can fire after scanner stopped or modal closed** — `src/utils/BarcodeScanner.ts:274-289, 855-874`
   - Check `this.scanning` after `await decodeFromCanvas` and `this.closed` after `await scanImageFile`.
8. **`mergeAndDedupeResults` `isExperimental` priority mismatch & `normalizeNameForDedupe` strips `"off"` without word boundaries** — `src/core/search.ts:429-439, 458-468, 504`
   - Share one `getPriority` helper; add word boundaries and stop stripping standalone `"off"` (corrupts `"Beef Offal"` / `"Skin Off"`).

---

## Chunk 2 — Frontmatter, Templater, Merge & Nutrition Utils (`DONE`)

**Verdict:** `ISSUES FOUND (8)` — 0 Critical, 2 High, 3 Medium, 3 Low.

### HIGH
1. **`getCurrentEnergyUnitString()` localization breaks all 8 `=== 'kJ'` callers in non-English locales (e.g. Russian)** — `src/utils/formatters.ts:415-418`
   - Returning `t('units.kj')` (`'кДж'` in Russian) breaks `currentEnergyUnit === 'kJ'` across `ChartManager`, `MacrosCalcRenderer`, and all 5 built-in metrics.
   - **Fix:** Return `'kJ' | 'kcal'` from `getCurrentEnergyUnitString()` (callers already use `t('units.kj')`/`t('units.kcal')` for display).
2. **`safeSerializeFoodContext()` silently drops `food.ingredients` in the `parse_template` fallback path** — `src/core/templater.ts:177-188, 220-222, 364-375`
   - Flat `WeakSet` treats non-circular shared references (`ctx.raw.ingredients === ctx.ingredients`) as circular and replaces top-level `ctx.ingredients` with `undefined`.
   - **Fix:** Track active ancestor stack (not flat `WeakSet`) in `JSON.stringify` replacer, and copy `ctx.ingredients = [...input.ingredients]` in `buildFoodTemplateContext()`.

### MEDIUM
3. **`normalizeScientificNotation()` skips CRLF (`\r\n`) frontmatter lines & can touch `#` comments / block scalars** — `src/core/templater.ts:383-398`
   - `[ \t]*$` does not match `\r\n`; allow `\r?` before `$` and restrict to top-level non-comment keys (`/^([^\s#:][^:\r\n]*:[ \t]*)(-?\d+(?:\.\d+)?[eE][+-]\d+)([ \t]*\r?)$/gm`).
4. **`getSummaryHeader()` returns raw missing translation key `'table.summary.macrosSummaryFor'` on invalid `YYYY-MM-DD` dates** — `src/utils/formatters.ts:176-178`
   - **Fix:** Return `t('table.summary.macrosSummary')` (or `t('table.summary.date', { date: id })`).
5. **`areValuesEqual()` lacks array/object equality, causing false-positive diffs on `ingredients` in `'update-existing'` mode** — `src/utils/nutrition/foodNoteMerge.ts:213-217, 262-267`
   - **Fix:** Add recursive structural equality for arrays and plain objects in `areValuesEqual()`.

### LOW
6. **`previewFoodMergeCounts()` and `mergeFoodNoteFile()` ignore `incoming.parseError`** — `src/utils/nutrition/foodNoteMerge.ts:309-315, 344-351`
   - **Fix:** Throw if `incoming.parseError` is set.
7. **`getEquivalentKeys()` misses transitive equivalence when `incomingKey` is a user alias for a built-in equivalence group** — `src/utils/nutrition/foodNoteMerge.ts:145-175`
   - **Fix:** Expand `BUILTIN_EQUIVALENCE_GROUPS` after `propertyAliases` as well (until fixpoint).
8. **`getRecommendedValue()` returns adult `400 mg` caffeine limit for children/infants (`< 14`), 4× higher than teen `100 mg`** — `src/utils/nutrition/micronutrients.ts:816-831, 900-926`
   - **Fix:** For pediatric groups (`infant_*`, `child_*`, `*_9_13`), fall back through younger brackets (`child_1_3` → `child_4_8` → `*_9_13` → `*_14_18`) before adult brackets.

---

## Chunk 3 — UI Modals (`DONE`)

**Verdict:** `ISSUES FOUND (7)` — 0 Critical, 2 High, 3 Medium, 2 Low.

### HIGH
1. **`FoodResultsModal` leaks global `activeDocument` `keydown` listener because `this.component.load()` is never called (systemic across modals using `new Component()`)** — `src/ui/modals/FoodResultsModal.ts:28, 60-74, 87-107` (and all other modals creating `new Component()`)
   - In Obsidian's `Component` lifecycle, `unload()` returns immediately when `_loaded === false`. Because `this.component.load()` is never called in `onOpen()`, `this.component.unload()` in `onClose()` is a no-op and `handleKeyNav` remains permanently bound to `activeDocument`, intercepting `ArrowDown`/`ArrowUp`/`Enter` across Obsidian even after close.
   - **Fix:** Call `this.component.load()` in `onOpen()` of `FoodResultsModal` and all other modals instantiating `new Component()`; bind `keydown` to `this.contentEl.ownerDocument`; guard `if (this.isClosed) return;` in `handleKeyNav`; clear `this.results = []` in `onClose()`.
2. **`LiveFoodSearchModal.handleSearchInput` leaves stale `this.results` selectable on empty input and does not increment `searchGeneration` against in-flight barcode/pagination requests** — `src/ui/live-search/LiveSearchModal.ts:520-604, 630-698, 1957-2169`
   - Clearing the search input empties DOM `resultsContainer` without clearing `this.results`/`this.allResults`, so pressing `ArrowDown` + `Enter` opens `FileNameModal` for an invisible stale result. Also, `handleSearchInput` never increments `this.searchGeneration` or resets `this.isLoadingMore`, letting in-flight `performBarcodeSearch()` or `loadMoreResults()` overwrite cleared/new searches.
   - **Fix:** Increment `this.searchGeneration++`, reset `this.isLoadingMore = false`, and null `this.searchTimeout` at the start of `handleSearchInput`; when `!searchTerm`, also clear `this.results`, `this.allResults`, `this.currentSearchTerm`, `this.effectiveSearchTerm`, and unload/null `this.resultsComponent`.

### MEDIUM
3. **Case-insensitive duplicate food note check fails when `storageFolder` is vault root (`'/'`)** — `src/ui/live-search/LiveSearchModal.ts:1465-1484`, `src/ui/modals/ManualFoodEntryModal.ts:719-736`
   - Checks `f.parent?.path === (folder === '/' ? '' : folder)`, which is always `false` for vault-root files because Obsidian's root `TFolder.path` is `'/'`, not `''`. Bypasses `FoodConflictModal` and throws `"File already exists"` on case-insensitive filesystems.
   - **Fix:** Compare normalized paths directly: `normalizePath(f.path).toLowerCase() === filePath.toLowerCase()`.
4. **`LiveFoodSearchModal.performApiSearch` passes untrimmed API keys (and `FoodEntrySelectionModal` checks untrimmed truthiness)** — `src/ui/live-search/LiveSearchModal.ts:881-893, 949-1052`, `src/ui/modals/FoodEntrySelectionModal.ts:154-166`
   - Pasted keys with leading/trailing spaces pass tab enablement (`.trim()`) but fail page-0 API requests with 403 / OAuth signature errors; whitespace-only keys show as available in `FoodEntrySelectionModal`.
   - **Fix:** Trim `usdaApiKey`, `fatSecretApiKey`, `fatSecretApiSecret` once at the top of `performApiSearch()` and in `FoodEntrySelectionModal.getAvailableDataSources()`.
5. **`ContextMenuManager` breaks popout windows, leaks an untracked styling timer, and prematurely restores tooltips on native menus** — `src/ui/modals/ContextMenuManager.ts:31-62, 154-209`
   - Synthetic `MouseEvent` drops `view` (rendering in `activeDocument`), 150ms `.menu` DOM polling restores tooltips while macOS native menus are still open, and `applyMenuStyling()`'s `setTimeout(..., 0)` is untracked.
   - **Fix:** Resolve `doc = (event.view || activeWindow || window).document`, use `menu.showAtPosition({ x, y }, doc)` + `menu.onHide(cleanup)`, pass `doc` to tooltip helpers, and cancel the styling timer in `cleanup()`.

### LOW
6. **Async `onOpen()` missing `isClosed` guard after `await loadData()` and untracked focus timers** — `src/ui/modals/AddToMacrosModal.ts:74-103, 482-494, 544-552`, `src/ui/modals/EditMealTemplateModal.ts:52-68`, `src/ui/modals/AddMealTemplateModal.ts:47-67`, `src/ui/live-search/LiveSearchModal.ts:2285-2289`
   - **Fix:** Guard `if (this.isClosed) return;` after `await this.loadData()` and track/clear all focus timers in `onClose()` with `isConnected` guards.
7. **Missing `catch` / in-memory rollback when `saveSettings()` rejects in meal template modals** — `src/ui/modals/AddFoodToMealModal.ts:118-133`, `src/ui/modals/AddMealTemplateModal.ts:504-524`, `src/ui/modals/EditMealTemplateModal.ts:495-509`
   - **Fix:** Snapshot/rollback in-memory state on `saveSettings()` failure, re-enable buttons, and show an error Notice in `AddFoodToMealModal`.

---

## Chunk 4 — Managers, Core Lifecycle, Settings, Rename, Tooltips & i18n (`DONE`)

**Verdict:** `ISSUES FOUND (9)` — 0 Critical, 3 High, 4 Medium, 2 Low.

### HIGH
1. **[Zero-Fabrication / Per-100g Violation] `DataManager.createFoodItemCallback()` mislabels unconvertible non-mass FatSecret servings as per-100g** — `src/managers/DataManager.ts:439-448, 514-563, 948-956`
   - `DataManager.extractServingSize()` falls back to `'100g'` on no regex match (e.g. `'Per 1 cookie'`, `'Per 1 serving'`, `'Per 100ml'`). Even when `parseFatSecretDescriptionGrams(rawDescriptionForServing)` rightly returns `null`, the next `if (sourceServingGrams === null)` branch parses `servingStr` (`'100g'`) as `100` grams and writes per-serving values under `per 100g`.
   - **Fix:** Return `''` (or `'Unknown'`) from `DataManager.extractServingSize()` on no match, and use `if (rawDescriptionForServing) { sourceServingGrams = parseFatSecretDescriptionGrams(rawDescriptionForServing); } else { ... }` so a rejected raw description never falls back to synthetic `servingStr`.
2. **[Data Loss] `DataManager.parseExistingMacrosContent()` deletes meal/group items following `//` or `#` comment lines and corrupts `#` comments into `:100g` foods** — `src/managers/DataManager.ts:1359-1399`
   - Unlike `MacroService.ts`, `parseExistingMacrosContent()` does not skip `//` or `#` lines; they enter the standalone branch, reset `currentSectionKey = null`, and silently drop all subsequent `- item` lines in that meal/group (and rewrite `# comment` as `# comment:100g`).
   - **Fix:** Skip (or preserve without clearing `currentSectionKey`) `//` and `#` comment lines before section/item classification.
3. **[Data Loss / Concurrency Race] `DataManager.updateMacrosCodeBlock()` uses non-atomic `cachedRead` + `vault.modify` and wipes `additionalMacros.set(id, [])` instead of removing only processed items** — `src/managers/DataManager.ts:1254-1291`
   - Concurrent edits to the note or items pushed into `additionalMacros` while `vault.modify` is awaiting are overwritten / permanently discarded.
   - **Fix:** Snapshot pending items before processing, update the block inside atomic `vault.process(file, (liveContent) => ...)`, and splice only `snapshot.length` items on success.

### MEDIUM
4. **[CRLF Corruption] `DataManager.updateMacrosBlock()` and `updateMacrosCodeBlock()` rewrite CRLF (`\r\n`) blocks with LF (`\n`)** — `src/managers/DataManager.ts:225-237, 1270-1273, 1525`
   - Hardcodes `'\n'` instead of detecting `const eol = liveContent.includes('\r\n') ? '\r\n' : '\n'`. Also emits an extra blank line when `updatedContent` is empty at line 1272.
   - **Fix:** Preserve detected `eol` across block generation and avoid extra blank line when empty.
5. **Vault-root case-insensitive duplicate detection fails in `DataManager.createFoodItemCallback()` when `storageFolder === '/'`** — `src/managers/DataManager.ts:835-847`
   - Same bug as Chunk 3 #3: `f.parent?.path === ''` never matches Obsidian root `f.parent.path === '/'`.
   - **Fix:** Compare `normalizePath(f.path).toLowerCase() === filePath.toLowerCase()`.
6. **Debounced savers in `NutritionalSettingTab` are not cancelled/flushed on `hide()`, tab switch, or plugin unload (+ unhandled rejection)** — `src/settings/StorageService.ts:470-486, 542-545, 945-954`
   - `debouncedFolderSave` (300ms) and `persistAliases` (250ms) can fire after plugin unload, re-arming `RefreshManager` or mutating detached DOM; `persistAliases` wraps an `async` callback in `debounce()` without `try/catch`.
   - **Fix:** Track debouncers on `NutritionalSettingTab`, cancel/flush in `cleanupActiveTabResources()` and `hide()` (and call `hide()` on unload), and wrap `persistAliases` body in `try/catch`.
7. **`TooltipManager.hideTooltip()` creates a tooltip DOM node in `activeDocument` on popout/null hide; mobile `attachTooltip()` misses `<svg>` targets** — `src/utils/TooltipManager.ts:268-271, 348-355`
   - Calling `ensureTooltipEl()` inside `hideTooltip()` creates a fresh tooltip element in `activeDocument.body` when hiding a popout or null tooltip; `targetNode.instanceOf(HTMLElement)` returns `false` on `<svg>`/`<path>` inside icon buttons.
   - **Fix:** Use `const el = tooltipEl; if (!el) ...` in `hideTooltip()` (matching `forceHide()`), and check `targetNode.instanceOf(Element)` in `attachTooltip()`.

### LOW
8. **`ChartManager.drawMacrospc()` skips cleanup of previous `Chart` instance and `activeListeners` entry on early no-data / no-macros returns** — `src/managers/ChartManager.ts:81-89, 183-186, 295-300, 427-431`
   - **Fix:** Destroy previous `containerChartIds.get(el)` chart and remove `prevListener` at the start of `drawMacrospc()`.
9. **Comma-formatted calories in `DataManager.extractNutritionalData` and `folder === ''` in `RefreshManager.isFoodFile`** — `src/managers/DataManager.ts:965-968`, `src/managers/RefreshManager.ts:190`
   - **Fix:** Match `[\d,]+(?:\.\d+)?` and strip commas in `extractNutritionalData`; check `folder === '/' || folder === ''` in `RefreshManager.isFoodFile()`.

---

## Chunk 5 — Processors, Metrics & Charts (`DONE`)

**Verdict:** `ISSUES FOUND (7)` — 0 Critical, 4 High, 2 Medium, 1 Low.

### HIGH
1. **[Cross-confirmed with Chunk 2 #1] kJ energy-unit conversion broken in Russian locale across all `macroscalc` metrics, line chart, and fallback table** — `src/utils/formatters.ts:415-418`, `src/processors/macroscalc/MacrosCalcRenderer.ts:1553-1554, 1728-1748`, `src/processors/macroscalc/metrics/builtins/{Adherence,Extremes,Ratios,TotalsAndAverages,Trends}Metric.ts`
   - `getCurrentEnergyUnitString()` returns localized `'кДж'` in Russian, causing `=== 'kJ'` checks to evaluate to `false` (rendering kcal under `кДж` or kJ numbers under a `Калории (ккал)` header in `renderFallbackTable`).
   - **Fix:** Return canonical `'kJ' | 'kcal'` from `getCurrentEnergyUnitString()` (or export `isKjEnergyUnit()`), never localized display strings.
2. **`*` bullet syntax broken across `macros` table, micronutrient aggregators, `TableRenderer`, and `MacrosCalcRenderer` detail rows (silent 0-kcal divergence from `MacroService`)** — `src/processors/macros/utils/group-utils.ts:37, 48, 52, 123, 176`, `src/processors/macros/utils/micronutrient-aggregate.ts:84, 91`, `src/processors/macrosmicro/aggregate.ts:84, 91`, `src/processors/macros/components/TableRenderer.ts:117, 348, 498`, `src/processors/macroscalc/MacrosCalcRenderer.ts:1144, 1147`
   - `MacroService`, `GroupRenderer`, `RowRenderer`, and `DataManager` support `*` bullets, but the above files only check `startsWith('-')`, causing `macros` tables and micronutrient summaries to silently drop `*` items (0 kcal) while `macroscalc`/`macrospc` count them.
   - **Fix:** Use a shared `isBulletLine(trimmed)` (`startsWith('-') || startsWith('*')`) across all parsers/aggregators/renderers and preserve the original bullet character when rewriting lines.
3. **Duplicate meal/group names and duplicate food items inside a meal/group delete or overwrite the wrong row (or fail)** — `src/processors/macros/components/RowRenderer.ts:607-624, 683`, `src/processors/macros/components/TableRenderer.ts:266, 310-374, 409`
   - `updateLocalMealItem` does not receive `row.macroLine` (always edits the first matching food name), and both `removeMealItemFromBlock` and `updateLocalMealItem` locate the meal/group by cleaned name (`group.name`) rather than `group.macroLine`, failing or modifying the wrong section when two sections share a name (e.g. `meal: Snack @10:00` and `meal: Snack @15:00`).
   - **Fix:** Pass `group.macroLine` and `row.macroLine` into both functions; match exact section header and exact bullet line first before falling back to cleaned name / foodQuery.
4. **`MacrosCalcRenderer.render()` async race causes duplicate DOM rendering and leaks `IntersectionObserver`/`ResizeObserver` on unload, triggered on every edit by duplicate `vault.on('modify')` listener** — `src/processors/macroscalc/MacrosCalcRenderer.ts:176-413, 1506-1516, 1684-1707`, `src/processors/macroscalc/index.ts:31-45`
   - Two overlapping `render()` calls (triggered on every edit by `RefreshManager` at 350ms + duplicate `vault.on('modify')` in `macroscalc/index.ts` at 400ms whose debouncer is never cancelled on unload) both clear `this.el`, await `loadChart()`, and append duplicate fragments; unloading mid-`loadChart()` attaches observers to a detached canvas after `destroyCharts()` ran.
   - **Fix:** Add a `renderGeneration` guard in `MacrosCalcRenderer` (checked before `el.empty()`, before `el.appendChild()`, and immediately after `await loadChart()`), and remove the duplicate `vault.on('modify')` listener from `src/processors/macroscalc/index.ts`.

### MEDIUM
5. **`TableRenderer.updateMacroLineQuantity` swallows errors (and returns silently on `updateInProgress`), leaving quantity cell stuck on `"(updating...)"`** — `src/processors/macros/components/TableRenderer.ts:401-404, 437-440`, `src/processors/macros/components/RowRenderer.ts:812-841`
   - **Fix:** Rethrow errors from `updateMacroLineQuantity` (removing duplicate `Notice`) and revert `quantityCell` when `updateInProgress` blocks the edit.
6. **`MacrosCalcRenderer.renderExpandableDetailRow` ignores `@H:MM` single-digit timestamps and renders bogus empty 0-kcal rows for `//` and `#` comments** — `src/processors/macroscalc/MacrosCalcRenderer.ts:1077-1155`
   - **Fix:** Match `/@(\d{1,2}:\d{2})(?=\s|$)/`, skip lines starting with `//` or `#`, and return early from `renderFoodItemRowFromLine` when `!parsed.foodQuery`.

### LOW
7. **`MacrosCalcRenderer.getSummaryLabel` still hardcodes English month names for same-month date ranges** — `src/processors/macroscalc/MacrosCalcRenderer.ts:756-776`
   - **Fix:** Reuse localized `monthKeys` (`t('dates.months.' + monthKeys[...])`) in the same-month branch.

---

## Prioritized Fix Order (All 38 Unique Findings)

1. **Data Accuracy & Zero-Fabrication / Data Loss (High):**
   - Chunk 1 #1 (`openFoodFacts.ts` `energy_100g` always kJ), #2 (`openFoodFacts.ts` `alcohol_100g` require explicit mass unit), #3 (`usda.ts` unreachable `labelNutrients` fallback)
   - Chunk 4 #1 (`DataManager.ts` non-mass FatSecret serving mislabeled per-100g), #2 (`DataManager.ts` `//`/`#` comments deleting meal items), #3 (`DataManager.ts` non-atomic `updateMacrosCodeBlock` + queue wipe)
   - Chunk 2 #1 / Chunk 5 #1 (`formatters.ts` `getCurrentEnergyUnitString()` breaking Russian kJ everywhere)
   - Chunk 2 #2 (`templater.ts` `safeSerializeFoodContext` dropping `food.ingredients`)
   - Chunk 5 #2 (`*` bullet syntax broken across `macros` table, aggregators & `MacrosCalcRenderer`), #3 (duplicate meal/group & duplicate food item edit/delete)
2. **Global Leaks, Races & Broken UX (High):**
   - Chunk 3 #1 (`FoodResultsModal` + all modals missing `this.component.load()` leaking `activeDocument` `keydown`), #2 (`LiveFoodSearchModal` stale results on empty input + `searchGeneration` race)
   - Chunk 5 #4 (`MacrosCalcRenderer` concurrent `render()` race + observer leak + duplicate `vault.on('modify')` in `macroscalc/index.ts`)
3. **Edge-Case & Cross-Window Correctness (Medium — 15 items):**
   - Chunk 1 #4–#6; Chunk 2 #3–#5; Chunk 3 #3–#5; Chunk 4 #4–#7; Chunk 5 #5–#6
4. **Polish & Minor Edge Cases (Low — 10 items):**
   - Chunk 1 #7–#8; Chunk 2 #6–#8; Chunk 3 #6–#7; Chunk 4 #8–#9; Chunk 5 #7
