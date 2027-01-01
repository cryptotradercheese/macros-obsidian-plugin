# Macros Plugin — Found Issues & Fixes Log (Before / After)

- **Branch:** `fix/plugin-repair-and-testing`
- **Status Legend:** `[FIXED]` implemented in code · `[IN PROGRESS]` currently being worked on · `[PENDING]` queued · `[VERIFIED]` confirmed via unit & live Obsidian E2E tests

---

## Batch 1 — Shared Utilities (Parsing, Nutrition, Micronutrients, Progress Bars, Formatters, Files, DOM, Events, Rename)

### 1.1 `[FIXED]` Timestamps (`@HH:MM`) and comments (`// ...`) with colons break food line parsing
- **Severity:** Critical
- **Files:** `src/utils/parsing/index.ts`, `src/utils/parsingUtils.ts` (wired into processors & MacroService in Batches 3–4)
- **Before:** Callers split food lines on `:` without stripping `// comments` or `@HH:MM` timestamps first. Default-serving lines like `Apple @08:30` split into `food = "Apple @08"` and `qty = 30g`; lines like `Apple // snack: sweet` failed file lookup completely.
- **Fix:** Added shared `parseMacroFoodLine(rawLine)` that strips leading `-`, extracts `// comment`, extracts `@HH:MM` timestamp, and only then parses optional trailing `:quantity` using `lastIndexOf(':')`.
- **After:** All formats (`Apple`, `Apple:150g`, `- Apple:150g @08:30 // comment`, `Apple @08:30`, `Apple // snack: sweet`) parse deterministically into `{ foodQuery, specifiedQuantity, timestamp, comment }`.

### 1.2 `[FIXED]` `extractServingSize` matches non-gram units starting with `g` (`"1 glass"`, `"1 gal"`) as `"1g"`
- **Severity:** High
- **Files:** `src/utils/parsing/index.ts`, `src/utils/nutritionUtils.ts`, `src/core/search.ts`
- **Before:** Regex `/Per\s*(\d+(\.\d+)?)\s*(g|medium|...)/i` lacked `\b`, so `"Per 1 glass"` matched `"1g"`, passing the `.endsWith('g')` check and storing `serving_size: 1g` (100x wrong calorie calculation per 100g).
- **Fix:** Added word boundary `\b` after the unit alternation in all `extractServingSize` / FatSecret serving regexes.
- **After:** `"Per 1 glass"` and `"Per 1 gal"` no longer match as `"1g"`; genuine `"Per 100g"` / `"Per 50 g"` still match accurately.

### 1.3 `[FIXED]` `processNutritionalData` divides by zero on `serving_size: 0g` and rejects numeric `serving_size: 100`
- **Severity:** High
- **Files:** `src/utils/nutrition/index.ts`, `src/utils/nutritionUtils.ts`
- **Before:** Only checked `storedServing.toLowerCase().includes('g')` (rejecting YAML numeric `serving_size: 100`) and never checked `storedServingGrams <= 0` (producing `Infinity`/`NaN` macros on `0g`).
- **Fix:** Accept both plain numeric values (`/^\d+(?:\.\d+)?$/`) and gram strings (`/\d+(?:\.\d+)?\s*g\b/i`), reject explicit non-gram units, and return `null` when `storedServingGrams <= 0`.
- **After:** Numeric `serving_size: 100` works consistently with `extractMicronutrients`, and `0g` safely returns `null` instead of poisoning totals with `Infinity`/`NaN`.

### 1.4 `[FIXED]` 9 teen (14–18) DRI targets overwritten by adult values in `micronutrients.ts`
- **Severity:** High
- **Files:** `src/utils/nutrition/micronutrients.ts`
- **Before:** `...symmetric(male, female)` was spread *after* explicit `male_14_18`/`female_14_18` keys for 9 nutrients (including phosphorus: 1250 mg overwritten by 700 mg, plus thiamin, riboflavin, biotin, choline, zinc, copper, manganese, molybdenum).
- **Fix:** Passed `{ teen: [teenMale, teenFemale] }` directly to `symmetric(...)` for all affected nutrients.
- **After:** Teen (14–18) DRI recommendations match official values for all micronutrients.

### 1.5 `[FIXED]` `ProgressBarFactory` renders `+9900%` overflow on `target <= 0` and 5px colored bar on `0g`
- **Severity:** High
- **Files:** `src/utils/progress-bars.ts`
- **Before:** `createEnhancedTargetBar` replaced `target <= 0` with `target = 1` (producing `10000%` / `+9900%` red overflow); `createMacroProgressBar` applied `progress-width-5px` for `value < 5` including `0`.
- **Fix:** Guarded `target > 0 && Number.isFinite(target)` (otherwise `percentage = 0`), guarded `Number.isFinite(value)`, and restricted micro-bar to `safeValue > 0 && safeValue < 5`.
- **After:** Zero targets display `0%` cleanly without false overflow, and `0g` renders an empty `progress-width-0` bar.

### 1.6 `[FIXED]` `formatters.ts` edge cases (`remaining === 0` showing "Over", `formatServing` splitting `"100grams"`)
- **Severity:** Low
- **Files:** `src/utils/formatters.ts`
- **Before:** Fallback `formatCalorieTooltip` used `else` for `remaining <= 0`, showing `"0.0 kcal Over"` at exact target; `formatServing` lacked `\b`, turning `"100grams"` into `"100 grams"` (or `"100 克rams"` in `zh-CN`).
- **Fix:** Changed fallback branch to `else if (remaining < 0)` and added `\b` to `formatServing` regex.
- **After:** Exact target no longer says "Over"; non-`g` words starting with `g` are untouched.

### 1.7 `[FIXED]` `findMatchingFoodFile` unescaped `/.md$/` regex and `.md` matching in partial search
- **Severity:** Medium
- **Files:** `src/utils/fileUtils.ts`, `src/utils/file/index.ts`
- **Before:** Used `f.name.replace(/.md$/, '')` (unescaped dot) and ran partial matching against `f.name` (including `.md`), causing queries like `"md"` to match every file in the folder. Also failed when duplicate basenames existed across subfolders.
- **Fix:** Switched both exact and partial matching to `f.basename.toLowerCase()` and returned `exactMatches[0]` when `exactMatches.length >= 1`.
- **After:** Matching operates cleanly on basenames only without `.md` false positives.

### 1.8 `[FIXED]` Fragile manual inline `style` parsing in `DOMUtils` & no-op `EventManager.cleanup()`
- **Severity:** Medium
- **Files:** `src/utils/DOMUtils.ts`, `src/utils/EventManager.ts`
- **Before:** `DOMUtils` split `style` attributes on `;` manually; `EventManager.registerDomEvent` delegated to `plugin.registerDomListener` without tracking locally, making `eventManager.cleanup()` a no-op that leaked listeners until plugin unload.
- **Fix:** Used `element.style.setProperty`/`removeProperty` in `DOMUtils`; tracked listeners directly in `EventManager.eventListeners` so `cleanup()` removes them.
- **After:** CSS custom properties update cleanly without clobbering other styles, and `EventManager.cleanup()` actually removes all listeners it registered.

### 1.9 `[FIXED]` `FolderSuggest` stale folder cache & missing `change` event on selection
- **Severity:** High
- **Files:** `src/utils/FolderSuggest.ts`
- **Before:** Folders were loaded only once in the constructor (missing newly created/renamed folders), and `selectSuggestion` only fired `input` (while Settings listened on `change`/`blur`, losing selections if closed via Escape).
- **Fix:** Reload folders in `getSuggestions()` and trigger both `input` and `change` in `selectSuggestion()`.
- **After:** Newly created folders appear immediately and selecting a folder persists immediately.

### 1.10 `[FIXED]` `rename.ts` misses bare food lines, `$` replacement injection, sibling-folder prefix collision, and directive collision
- **Severity:** High
- **Files:** `src/utils/rename.ts`
- **Before:** Regex required `:` (missing bare food lines like `Apple` or `Apple @08:30`), `startsWith(excludeFolder)` lacked trailing `/` (skipping `Nutrition Notes/...`), `line.replace(..., '$1' + newName + ...)` corrupted `$` sequences in `newName`, and foods named `meal`/`group`/`id` could corrupt directives.
- **Fix:** Added `isPathInFolder()` with normalized trailing `/`, skipped `id:`/`meal:`/`group:` directives, matched both `food:qty` and bare `food` (including `@HH:MM` and `// comment`), and used a function replacer in `replaceFoodNameInLine()`.
- **After:** Renames safely update all food line styles, ignore directives, never corrupt `$` characters, and never misclassify sibling folders.

---

## Batch 2 — Core APIs, Search, Barcode & I18n

### 2.1 `[FIXED]` USDA Branded foods double-scaled by `100 / servingGrams`
- **Severity:** Critical
- **Files:** `src/core/usda.ts`
- **Before:** USDA `/fdc/v1/foods/search` returns `foodNutrients` already per 100g across all data types, yet both `createDisplayDescription()` (fallback path) and `extractUsdaMicronutrients()` multiplied `foodNutrients` by `100 / servingGrams` again — inflating macros & micronutrients by 3–10x on small-serving branded foods. `convertToGrams()` also lacked `'grm'` and `'mlt'`.
- **Fix:** Only scale by `100 / servingGrams` when values actually came from per-serving `labelNutrients`; never rescale `foodNutrients`. Added `'grm'` and `'mlt'` to `convertToGrams()`.
- **After:** USDA Branded food calories, macros, and micronutrients match actual per-100g nutrition values.

### 2.2 `[FIXED]` USDA 0-based vs 1-based pagination, `usda-branded`/`usda-legacy` tab starvation, and missing `gtinUpc`
- **Severity:** High
- **Files:** `src/core/usda.ts`, `src/core/search.ts`
- **Before:** Passed 0-based `page` directly as 1-based `pageNumber` (breaking Load More after page 1); `searchFoods()` always fetched all 3 types and sliced `.slice(0, pageSize)`, starving `usda-branded`/`usda-legacy` tabs to 0 results; `gtinUpc` was ignored.
- **Fix:** Sent `pageNumber: page + 1`, added optional `dataTypes?: string[]` to `searchFoods()`/`searchFoodsWithFallback()`/`searchUsda()`, and captured `gtinUpc` on `UsdaFoodResult`.
- **After:** Pagination advances properly, single-type USDA tabs query only their requested type with full page size, and UPCs are available for barcode matching.

### 2.3 `[FIXED]` FatSecret OAuth 1.0a signature failure on `'`, `(`, `)`, `!`, `*`
- **Severity:** High
- **Files:** `src/core/api.ts`
- **Before:** Used plain `encodeURIComponent`, which does not encode `!`, `'`, `(`, `)`, `*` as required by RFC 5849 §3.6, causing FatSecret signature errors on queries like `"McDonald's"` or `"chicken (raw)"`, and silently swallowed `json.error`.
- **Fix:** Added RFC 5849 `oauthPercentEncode()` for signature base string and signing key in both `fetchFoodData()` and `buildSignedFatSecretUrl()`, and logged `json.error`.
- **After:** Queries with apostrophes/parentheses sign validly with FatSecret OAuth 1.0a.

### 2.4 `[FIXED]` `search.ts` Unicode deduplication collapse, FatSecret ID collisions, dropped Foundation micronutrients, and timer leak
- **Severity:** High
- **Files:** `src/core/search.ts`
- **Before:** `normalizeNameForDedupe` stripped non-ASCII chars via `[^\w\s]` (collapsing all `zh-CN`/`ru`/`ja`/`ko`/`ar` foods to `""` -> 1 result); `searchFatSecret` generated colliding IDs from `food_name` instead of `food_id`; `searchFoundationFoodsOnly` dropped `micronutrients`; `withTimeout` never cleared its `setTimeout`.
- **Fix:** Switched regexes to Unicode `/[^\p{L}\p{N}\s]/gu`, keyed FatSecret IDs by `fs_${item.food_id}`, copied `micronutrients` in `searchFoundationFoodsOnly` (using `dataTypes: ['Foundation']`), and cleared timeout handles in `.finally()`.
- **After:** Non-Latin searches preserve all distinct foods, FatSecret items have unique IDs, Foundation tab includes micronutrients, and search timeouts don't leak timers.

### 2.5 `[FIXED]` `barcodeSearch.ts` returning wrong products on miss, dropping micronutrients, duplicating alternatives, and failing USDA UPC match
- **Severity:** High
- **Files:** `src/core/barcodeSearch.ts`
- **Before:** Fallback Method 2 returned `searchResults[0]` even when the barcode didn't match (returning an unrelated product and blocking Method 3 alternative EAN/UPC lookup); `convertToUnifiedResult` and `searchUsdaByBarcode` dropped `micronutrients`; `generateBarcodeAlternatives` pushed duplicates; USDA search checked description/ingredients instead of `gtinUpc`.
- **Fix:** Reordered Method 2 (alternative barcode direct lookups) before Method 3 (text search requiring exact barcode match), deduplicated alternatives with `Set`, preserved `micronutrients`, and matched USDA results against `gtinUpc`.
- **After:** Barcode lookups only return matching products, try deduplicated EAN/UPC variants properly, and preserve micronutrients.

### 2.6 `[FIXED]` `fuseSearch.ts` unreachable `ies`/`es` branches & `< 2` char cache returning all docs
- **Severity:** High
- **Files:** `src/core/fuseSearch.ts`
- **Before:** `endsWith('s')` preceded `endsWith('ies')` and `endsWith('es')`, making both unreachable (`berries` -> `berrie`, `tomatoes` -> `tomatoe`); `fuseSearch` returned every cached document for queries `< 2` chars.
- **Fix:** Checked `ies` then `es` then `s` (excluding original term from variants), and returned `[]` for queries `< 2` chars.
- **After:** Plural/singular fallback variants work properly and short queries never dump stale cached results.

### 2.7 `[IN PROGRESS]` Open Food Facts API v2 `?q=` pollution, `energy-kj_100g` fallback, `completeness` scale, localized fields & connectivity error propagation
- **Severity:** High
- **Files:** `src/core/openFoodFacts.ts`
- **Planned Fix:** Remove broken v2 `?q=` free-text search from `searchOpenFoodFacts`, fall back to `energy-kj_100g / 4.184`, fix `completeness > 0.5` and `!= null` macro scoring in `assessDataQuality`, include dynamic localized fields, and propagate network failures for connection testing.

### 2.8 `[IN PROGRESS]` `I18nManager` missing fallback `'en'` preload, locale detection bugs, missing `barcode.*` keys, and translation defects
- **Severity:** High / Medium
- **Files:** `src/lang/I18nManager.ts`, `src/lang/translations/{en,es,ru,zh-CN}.ts`
- **Planned Fix:** Always preload fallback `'en'` translations, fix `detectUserLocale` (`zh*` mapping, remove dead `userInterfaceMode` & duplicate `moment` check), add missing `barcode.*` + command + enabled/disabled keys to all 4 locales, fix Russian plural templates (`дн.`/`табл.`), fix `tooltips.calories` `{remaining}`, fix `individualFoods` spacing & duplicate keys in `es`/`zh-CN`.

---

## Batches 3–5 (Queued)
*(Will be logged in full detail with Before / Fix / After as each batch is implemented and verified.)*
- **Batch 3:** `MacroService`, `DataManager`, `RefreshManager`, `ChartManager`, `ChartLoader`, `RenameWatcher`, `IDSuggestionManager`, `CommandRegistrar`, `RibbonManager`, `main.ts`
- **Batch 4:** All 4 code-block processors (`macros`, `macrospc`, `macroscalc`, `macrosmicro`), `TableRenderer`, `RowRenderer`, `GroupRenderer`, `MicronutrientRenderer`, `TableHeader`, `Dashboard`, `MacrosCalcRenderer`, `MetricsEditModal`, `MetricsCalculator`, all builtin metrics
### 2.6 Open Food Facts API — `src/core/openFoodFacts.ts` `[VERIFIED]`
- **Before:** Used broken v2 `?q=` free-text search; ignored `energy-kj_100g` when `energy-kcal_100g` was missing; `assessDataQuality()` treated `0` protein/carbs/fat as missing and used wrong completeness threshold; Test Connection swallowed network errors and returned false success.
- **Fix:** Removed broken v2 free-text search; added `energy-kj_100g / 4.184` fallback; used `!= null` checks and `completeness > 0.5`; added dynamic localized field selection and `options?: { throwOnError?: boolean }`.
- **After:** Accurate kJ→kcal conversion, accurate quality ratings for zero-macro foods (e.g. olive oil), and honest error reporting on Test Connection (verified live when OFF returned HTTP 503 and again when HTTP 200 succeeded).

### 2.7 I18n Manager & Translations — `src/lang/I18nManager.ts`, `src/lang/translations/{en,es,ru,zh-CN}.ts` `[VERIFIED]`
- **Before:** English fallback locale was not always preloaded; `zh*` detection differed between Obsidian and browser locales; dead `vault.config.userInterfaceMode` check; `barcode.*` and `general.enabled`/`general.disabled` keys were missing; `en.ts` had template/spacing typos; `ru.ts` had broken plural templates (`дн.{days}`, `табл.{tables}`).
- **Fix:** Always preloaded `'en'` fallback; unified `zh* -> 'zh-CN'`; removed `globalThis` warning; added all missing keys across all 4 locales (`en`, `es`, `ru`, `zh-CN`) and verified 0 missing keys across all 4 locale files via automated audit script.
- **After:** Zero missing translation keys across all 4 locales; live notices render properly localized text.

---

## Batch 3 — Managers, MacroService, Commands & Ribbon

### 3.1 `group:` Support in Macro Calculations — `src/macros/MacroService.ts` `[VERIFIED]`
- **Before:** `getActualCaloriesFromItems()`, `calculateMacrosFromLinesAsync()`, and `processNutritionalDataFromLines()` only recognized `meal:` directives, causing `group:` sections to log `Food file not found for: group` and drop all grouped foods from `macrospc` and `macroscalc` totals.
- **Fix:** Recognized both `meal:` and `group:` headers and parsed every food line with shared `parseMacroFoodLine()`.
- **After:** All `group:` and `meal:` foods, timestamps, and comments are accurately tallied across `macros`, `macrospc`, and `macroscalc`.

### 3.2 Block Serialization, YAML Integrity & Update Queue — `src/managers/DataManager.ts` `[VERIFIED]`
- **Before:** `MacrosStructure` only modeled `meals`, corrupting `group:` lines into `group:0g` and stripping `@HH:MM` timestamps and `// comments` whenever items were added via `AddToMacrosModal`; saving OFF foods could emit duplicate `fiber:` YAML keys and unescaped colons/quotes in YAML strings; micronutrients were scaled even for non-gram servings; `getFilesInFolderRecursive` returned non-`.md` files; `queueUpdate()` leaked timeout timers; string replacement was vulnerable to `$&`/`$'` tokens; OFF save defaulted macros to `0` if `raw.calories` was absent instead of falling back to description; calling `metadataCache.trigger('changed', file)` with 1 arg crashed Obsidian's internal `metadataCache` listeners (`Cannot destructure property 'frontmatter' of 'r' as it is undefined`).
- **Fix:** Rewrote `MacrosStructure` with typed `sections` (`meal` vs `group`) and per-item `timestamp`/`comment`; tracked `emittedFrontmatterKeys` to prevent duplicate `fiber:` and YAML-escaped strings via `JSON.stringify`; restricted micronutrient scaling to gram servings; filtered `.md` only; fixed `queueUpdate()` timer cleanup; used function replacers; fell back to `extractNutritionalDataFromDescription()` when `offData.calories` is not numeric; removed broken 1-arg `metadataCache.trigger('changed', ...)` calls (`vault.modify` already fires valid cache events).
- **After:** Verified in Jest + live Obsidian E2E: `AddToMacrosModal` preserves `group:`, `meal:`, `@HH:MM`, and `// comments`; OFF YAML saves `calories: 539`, single `fiber: 3.4`, escaped quotes, and 0 uncaught Obsidian page errors.

### 3.3 Refresh Coordination & Stale Cache Cleanup — `src/managers/RefreshManager.ts` `[VERIFIED]`
- **Before:** Overlapping `forceCompleteRefresh()` calls were dropped; `refreshAllMacrospc()` re-drew the same container multiple times; disconnected `macroscalc` renderers leaked in `_activeMacrosCalcRenderers`; emptied `macros` blocks left stale cached entries; `refreshMacroscalcElements()` called broken 1-arg `metadataCache.trigger('changed', activeFile)`.
- **Fix:** Queued trailing refresh; deduplicated containers per refresh; pruned disconnected renderers; cleared stale `macroTables` entries; removed broken `metadataCache.trigger('changed', activeFile)`.
- **After:** Live views refresh cleanly with zero uncaught errors.

### 3.4 Chart Lifecycle, Off-Screen Rendering & Async Race Conditions — `src/managers/ChartManager.ts`, `src/utils/ChartLoader.ts`, `src/utils/charts/index.ts`, `src/utils/chartUtils.ts`, `src/utils/visibility.ts` `[VERIFIED]`
- **Before:** Duplicate `chartId` values caused charts with identical IDs to destroy each other; header click listeners stacked on every redraw; `totalMacros <= 0` left a half-rendered blank card; `createLineChart()` used English-only `'calorie'` substring detection; `ChartLoader.destroyChart()` left stale references in `window.macroCharts`; concurrent `drawMacrospc()` calls raced and left blank canvases; Obsidian 1.16 `content-visibility: auto` caused off-screen Reading Mode sections to report `width > 0, height: 0`, triggering premature blank chart draws or missed `IntersectionObserver` callbacks.
- **Fix:** Assigned per-container unique `chartId` + render generation tokens (`WeakMap`); cleaned up previous listeners and visibility disposers; cleared `el` on empty/error states; made calorie/kJ detection locale-independent; deleted `window.macroCharts[id]` on destroy; updated `drawWhenVisible()` to check viewport intersection + `width > 0` and observe both `IntersectionObserver` and `ResizeObserver`.
- **After:** Both `macrospc` (320×320 pie chart) and `macroscalc` (698×350 multi-axis line chart) paint crisp, non-blank canvases reliably in Reading Mode and after live edits.

### 3.5 Rename Watcher & ID Suggestions — `src/managers/RenameWatcher.ts`, `src/managers/IDSuggestionManager.ts`, `src/commands/CommandRegistrar.ts`, `src/managers/RibbonManager.ts`, `src/main.ts` `[VERIFIED]`
- **Before:** `RenameWatcher` used non-existent `workspace.trigger('notice', ...)` (silent failures), lacked a re-entrancy guard when Cancel reverted a rename (causing infinite modal loops), didn't update `mealTemplates`, and used non-atomic reads/writes; `IDSuggestionManager` "Last week" returned wrong overlapping dates; commands/ribbon had hardcoded English labels and unhandled promise rejections; `main.ts:onunload` called duplicate cleanups.
- **Fix:** Replaced with `new Notice(...)`; added `revertingPaths` guard; switched to atomic `vault.process()` + `isPathInFolder()` + `replaceFoodNameInLine()` + `mealTemplates` update; fixed `lastWeek` to exact 7 days `today-13..today-7`; localized commands/ribbon with `.catch()` notices; removed duplicate unload cleanup.
- **After:** Verified in live Obsidian E2E: Cancel reverts rename with zero modal loop, Confirm updates references preserving serving/timestamp/comment, and "Last week" inserts 7 exact non-overlapping dates.

---

## Batch 4 — Code Block Processors (`macros`, `macrospc`, `macroscalc`, `macrosmicro`)

### 4.1 `macros` Table, Row, Group, Dashboard, Header & Micronutrients — `src/processors/macros/**`, `src/processors/macrosmicro/aggregate.ts` `[VERIFIED]`
- **Before:** `macros/index.ts` dropped `- ` bullets from `macroTables`; `group-utils.ts` & micronutrient aggregators misparsed `@HH:MM`/`//` and `id:` lines; `TableRenderer.updateLocalMealItem()` ignored `group:` and stripped timestamps/comments on inline serving edits; `RowRenderer.onRemoveMealItem()` queried global `[data-macros-id]` (removing items from the wrong block on multi-block notes!) and had a case-sensitive `Meal:` bug; `GroupRenderer` had double-escaped `/\\s+/g`; `MicronutrientRenderer` hid pinned rows when `!hasAnyData` and didn't clamp progress bar width; `dashboard.ts` divided by 0 on zero targets; `TableHeader` queried global DOM instead of host block.
- **Fix:** Preserved bullets; switched all parsers to `parseMacroFoodLine()`; supported `meal:` & `group:` + preserved `@HH:MM` and `//` on inline edits; passed exact `macrosId` and fixed case-insensitive matching; fixed regex & `CSS.escape`; clamped micronutrient bars and showed pinned rows; guarded zero targets; scoped `TableHeader` to host `this.el`.
- **After:** Verified in live Obsidian E2E: inline serving edit inside `group:` updates `150g` → `180g` while preserving `@18:05 // grilled`; right-click comment on Day 2 edits Day 2 only.

### 4.2 `macrospc` & `macroscalc` Lifecycle, Charts & Metrics — `src/processors/macrospc/index.ts`, `src/processors/macroscalc/**` `[VERIFIED]`
- **Before:** Neither processor wrapped cleanup in `MarkdownRenderChild` (`ctx.addChild`), leaking observers, vault listeners, and Chart.js instances; `MacrosCalcRenderer` cleared `needsDataRefresh` before checking it, double-converted `kcal -> kJ` in chart tooltips, lost `sortConfig` on re-render, and failed to persist disabled metrics or refresh sibling `macroscalc` blocks from `MetricsEditModal`; `MetricsCalculator.calculateStreak()` counted non-consecutive days with gaps as a single streak; `TotalsAndAveragesMetric` divided by unlogged `dateIds` instead of logged `breakdown.length`; `TrendsMetric` broke on `< 7` days.
- **Fix:** Wrapped both in `MarkdownRenderChild` with proper `onunload()` teardown; fixed `needsDataRefresh`, tooltip double conversion, sort persistence, and full metric config persistence + global refresh; added calendar-day consecutive check to `calculateStreak()`; used `breakdown.length` as denominator; capped `TrendsMetric` rolling window to `Math.min(7, dataPoints.length)` with `< 2` day guard; added kJ tooltip support to `AdherenceMetric` & `RatiosMetric`.
- **After:** Verified in Jest (streak gap, average denominator, 1-day/2-day trends) and live Obsidian E2E (`macrospc`, `macroscalc` trend line, `MetricsEditModal`).

---

## Batch 5 — Settings UI, Modals, BarcodeScanner, TooltipManager & `styles.css`

### 5.1 Settings Tab — `src/settings/StorageService.ts` `[VERIFIED]`
- **Before:** Typing in USDA/FatSecret API key inputs called `setTimeout(() => this.display(), 100)`, destroying DOM and losing focus on every keystroke; `hide()` didn't destroy preview Chart.js or unload `sortableTabOrder`; duplicate `initChartPreview()` call; changing `storageFolder`, targets, colors, tolerances, or micronutrient profile didn't refresh live views or update `basisNote` live; Developer Mode notice displayed `"Success"`/`"Warning"` instead of `"Enabled"`/`"Disabled"` and didn't toggle the active banner live.
- **Fix:** Replaced keystroke full re-render with in-place status banner updates; added `hide()` cleanup + `sortableTabOrder.load()`; removed duplicate preview init; wired live view refreshes + live `basisNote` update on age change; fixed Developer Mode notices to `general.enabled`/`disabled` + live banner toggle; passed `{ throwOnError: true }` to OFF Test Connection.
- **After:** Verified across all 8 Settings tabs in live Obsidian 1.16.2: focus preserved on API key typing (`sameNodeAfterType: true`), 300×300 live preview chart, live age→DRI `basisNote` update (`Males 19–30 years` → `Males 14–18 years`), accurate Developer Mode notices & banner.

### 5.2 All Modals — `src/ui/**` `[VERIFIED]`
- **Before:** `LiveSearchModal` leaked Fuse indexes on close, let stale Fuse cache block new API searches, mismatched keyboard nav with rendered rows, didn't pass `dataTypes` per tab, and could emit duplicate `fiber:` YAML; `ManualFoodEntryModal` hid the Added Items list on single-entry start and renamed the Micronutrient "Add" button via `querySelector('.mod-button')`; `EditMealTemplateModal` mutated `meal.items` in-place so Cancel persisted deletions (and `AddMealTemplateModal.ts` carried a 429-line stale duplicate `EditMealTemplateModal` class); `CustomServingSizeModal` overwrote existing servings with default serving during edit flows; `AddToMacrosModal` broke keyboard nav on custom tab orders and clobbered `AddMealTemplateModal.onClose`; `RenameConfirmationModal` permanently mutated `settings.backupOnRename`; `ToleranceModal` lacked a default severity; `TimestampModal` computed "Now" at modal open instead of click; `FoodEntrySelectionModal` lacked `Notice` error reporting; `ContextMenuManager` could edit wrong matching lines and swallowed removal errors.
- **Fix:** Fixed every modal listed above and replaced the stale duplicate `EditMealTemplateModal` in `AddMealTemplateModal.ts` with a clean re-export from `./EditMealTemplateModal`.
- **After:** Verified every modal live in Obsidian 1.16.2 (`FoodEntrySelectionModal`, `ManualFoodEntryModal`, `LiveFoodSearchModal`, `BarcodeScannerModal`, `AddMealTemplateModal`, `EditMealTemplateModal`, `CustomServingSizeModal`, `AddToMacrosModal`, `CommentModal`, `ToleranceModal`, `MetricsEditModal`, `RenameConfirmationModal`).

### 5.3 Barcode Scanner, TooltipManager & `styles.css` `[VERIFIED]`
- **Before:** `BarcodeScanner` never attached `uploadInput` to DOM, used string hints instead of numeric `DecodeHintType`, blocked UI behind `getUserMedia` on open, and lacked stream cleanup on failure; `TooltipManager` added `window.scrollX/Y` to `position: fixed` tooltips, leaked listeners on `plugin`, and didn't clamp desktop tooltips to viewport; `styles.css` had unscoped `.food-name-content` flex rules that split highlighted search words across lines in `LiveSearchModal`, broken `.foo-modal .modal-content` selectors instead of compound `.foo-modal.modal-content`, clipped barcode controls, invisible mobile tooltip text, and cramped table columns.
- **Fix:** Attached `uploadInput` cleanly without `capture="environment"`, used `@zxing/library` `DecodeHintType`, rendered Upload/Manual/Cancel immediately; fixed `TooltipManager` positioning, clamping, `Platform.isMobile`, fade timer cancellation, and element-scoped listeners; scoped `.live-food-search-modal .food-result-name .food-name-content` to `display: block`, fixed all 5 compound modal selectors, fixed barcode/mobile-tooltip/pie-chart/dashboard/table CSS rules.
- **After:** Verified live in Obsidian 1.16.2: `BarcodeScannerModal` renders Upload/Manual/Cancel immediately and decodes synthetic EAN-13 `3017620422003` PNG → Nutella; `LiveSearchModal` renders inline single-line highlighted names; all modals & charts verified visually via screenshots.

---

## Batch 6 — Additional Bugs Caught by Live E2E & Automated Tests

### 6.1 USDA Foundation Foods Showing `0kcal` — `src/core/usda.ts` `[VERIFIED]`
- **Before:** `createDisplayDescription()` only checked nutrient number `'208'` (`Energy`, kcal). Modern USDA Foundation Foods (e.g., `Apples, fuji, with skin, raw`, `Apple juice, with added vitamin C`) report calories under `'957'` (`Energy (Atwater General Factors)`, kcal), `'958'` (`Atwater Specific Factors`, kcal), or `'268'` (`Energy`, kJ), causing them to display `0kcal` despite non-zero carbs/protein/fat.
- **Fix:** Added fallback precedence `'208'` → `'957'` → `'958'` → `'268'` (÷ 4.184) → Atwater `4P + 9F + 4C` fallback if all energy numbers are absent.
- **After:** Verified in Jest + live Obsidian `LiveFoodSearchModal`: `Apples, fuji, with skin, raw` now displays `Calories: 65kcal` and `Apple juice, with added vitamin C` displays `Calories: 48kcal`.

### 6.2 Jest 30 / `jest-environment-jsdom` v29 Version Mismatch — `package.json`, `jest.config.cjs` `[VERIFIED]`
- **Before:** `package.json` pinned `"jest": "^30.4.2"` alongside `"jest-environment-jsdom": "^29.7.0"` and had no Jest config file, causing `npm test` to crash immediately with `TypeError: this._moduleMocker.clearMocksOnScope is not a function`.
- **Fix:** Upgraded `jest-environment-jsdom` to `^30.4.2` (matching Jest 30), added `jest.config.cjs`, `src/__mocks__/obsidian.ts`, and 3 comprehensive unit/DOM test suites (`31` tests).
- **After:** `npm test` passes `3/3` suites (`31/31` tests) cleanly in ~2s with 0 TypeScript or ESLint errors.


---

## Batch 7 — GitHub Bug Issues & 24-Food Three-Way USDA Audit Fixes

### 7.1 USDA Nutrient Mapping & Macro Fallbacks — `src/core/usda.ts` `[VERIFIED]`
- **Before:** 24-food three-way audit (Obsidian plugin vs. `fdc.nal.usda.gov/food-details/<id>/nutrients` web pages vs. direct `api.nal.usda.gov` REST API) exposed:
  - Foundation oils reporting fat under `#298` (`Total fat (NLEA)`) instead of `#204` (`Oil, olive, extra light` `1750351`) saved as **`0 kcal, 0g fat`**.
  - Foundation foods reporting total sugars under `#269.3` (`1105073` Bananas `15.8g`, `747447` Broccoli `1.4g`, `2759004` Chicken Breast Lunchmeat `1.14g`, `2779253` Puffed Oats `1.20g`) dropped all `sugar` data.
  - `#316` (`Molybdenum, Mo`) missing from `USDA_NUTRIENT_NUMBER_TO_KEY` (`2261420` Almond Flour dropped `36.13 µg`).
  - Missing fallback nutrient numbers `#293` (AOAC 2011.25 fiber), `#205.2` (Carbohydrate by summation), `#959` (Vitamin E), `#326`/`#325`/`#324` (Vitamin D3/D2/IU × `0.025 µg/IU`), `#428`/`#429` (Vitamin K MK-4 / Dihydro).
  - Multi-source nutrient resolution could overwrite values unpredictably depending on array order.
- **Fix:** Added all missing USDA nutrient numbers, replaced single-preferred check with ordered `USDA_KEY_PRIORITY` lists, added `#298` fat and `#205.2` carb fallbacks in `createDisplayDescription()`, and added exact `0.025 µg/IU` conversion for Vitamin D `#324`.
- **After:** Re-verified all **24/24 foods** across all 3 sources (`macros-usda-audit.md`) with **0 discrepancies** (`1750351` Olive Oil now `836 kcal, 92.9g fat`; all sugars & molybdenum matched 100%).

### 7.2 Light Theme Error/Success Banner Contrast (GitHub #10 + 4 Related Banners) — `styles.css` `[VERIFIED]`
- **Before:** In Obsidian Light Theme, `--background-modifier-error` and `--background-modifier-error-hover` both resolve to solid `#e93147`, matching `--text-error` (`#e93147`), making text inside `.validation-errors`, `.macros-api-error-message`, `.macroscalc-chart-error`, and `.api-credentials-warning` completely invisible (red on red). Additionally, `.chart-preview-error`, `.api-credentials-warning`, and `.api-credentials-success` used invalid raw `-rgb` triplet variables without `rgba(...)`.
- **Fix:** Updated all 5 error banners and `.api-credentials-success` to translucent `rgba(var(--background-modifier-error-rgb, 233, 49, 71), 0.12)` / `rgba(var(--color-green-rgb, 76, 175, 80), 0.12)` with matching translucent borders and high-contrast text.
- **After:** Visually verified in both Light and Dark themes (`A food item named "Chicken Breast" already exists` is crisp and readable).

### 7.3 Mobile Tab Fade Overlay & Light Theme Macro Pills (GitHub #23) — `styles.css` `[VERIFIED]`
- **Before:** `@media (max-width: 480px)` placed `position: absolute` `::before`/`::after` fade gradients on scrollable `.tabs-container.centered-tabs`, causing the fade strip to overlap the Create Group tab on scroll. `.enhanced-add-to-macros-modal .macros-nutrition-item.{calories,protein,fat,carbs}` used opaque solid backgrounds in Light Theme (while `.theme-dark` overrode them to translucent `rgba(..., 0.2)`).
- **Fix:** Removed the broken mobile scroll-edge pseudo-elements and switched `AddToMacrosModal` macro pills to translucent `rgba(..., 0.15)` backgrounds with matching borders and readable colored text.
- **After:** Visually verified in both Light and Dark themes.

### 7.4 Unified `fiber`, `sugar`, `salt` Frontmatter & Round-Trip (GitHub #46 / #47) — `src/utils/nutrition/micronutrients.ts`, `src/core/openFoodFacts.ts`, `src/managers/DataManager.ts`, `src/ui/live-search/LiveSearchModal.ts` `[VERIFIED]`
- **Before:** `salt` was written as a standalone frontmatter key but missing from `MICRONUTRIENTS` and `OFF_NUTRIMENT_TO_KEY` (so never read back by `extractMicronutrients()`); fallback sugar writes still emitted plural `sugars:`.
- **Fix:** Added `salt` (`g`, upper limit `5g`) to `MICRONUTRIENTS` and `OFF_NUTRIMENT_TO_KEY`; merged optional OFF `fiber`/`sugar`/`salt` into `micronutrients` before the single canonical `MICRONUTRIENT_KEYS` loop in both `DataManager.ts` and `LiveSearchModal.ts`; added backward-compatible `sugars` fallback in `extractMicronutrients()`.
- **After:** Verified in Jest and live Obsidian E2E: single canonical `fiber:`, `sugar:`, `salt:` YAML keys with full round-trip rendering in the live Micronutrients table.

### 7.5 Live Preview / Mobile `+` Button & Modal Button Event Guards (GitHub #35 / #43) — `src/processors/macros/table-header.ts`, `src/ui/modals/AddToMacrosModal.ts`, `src/settings/StorageService.ts` `[VERIFIED]`
- **Before:** `+` and collapse icons only stopped `click` propagation without `preventDefault()` or stopping `mousedown`/`pointerdown`/`touchstart` (allowing CodeMirror 6 Live Preview / iOS to enter edit mode behind the modal); `AddToMacrosModal` buttons lacked `type="button"` and forced `150ms` auto-focus on mobile; Settings meal buttons lacked `stopPropagation()`.
- **Fix:** Added `mousedown`/`pointerdown`/`touchstart` propagation stops and `preventDefault()` in `TableHeader`; added `type="button"` and desktop-only auto-focus (`!Platform.isMobile`) in `AddToMacrosModal`; added `stopPropagation()` in `StorageService`.
- **After:** Verified `type="button"` on all modal buttons and clean `+` behavior in Live Preview & Reading Mode.


---

## Batch 8 — Strict Zero-Fabrication Policy & Full 5-Category USDA Support

### 8.1 Elimination of All Fabricated & Defaulted Nutritional Values — `src/core/usda.ts`, `src/core/openFoodFacts.ts`, `src/core/search.ts`, `src/core/barcodeSearch.ts`, `src/managers/DataManager.ts`, `src/ui/live-search/LiveSearchModal.ts` `[VERIFIED]`
- **Before:**
  - `src/core/usda.ts` synthesized `calories = protein * 4 + fat * 9 + carbs * 4` when USDA omitted Energy (e.g., generating `836 kcal` for `1750351` *Oil, olive, extra light* when USDA has no Energy property), fell back `carbs` to sugars (`#269`/`#269.3`), and defaulted missing macros in both `foodNutrients` and `labelNutrients` to `0`.
  - `src/core/openFoodFacts.ts` defaulted missing `calories`, `protein`, `fat`, and `carbs` to `0` (`?? 0` / `: 0`) and erroneously dropped valid all-zero products (e.g., sparkling water / salt with explicit `0, 0, 0, 0`).
  - `src/managers/DataManager.ts` and `src/ui/live-search/LiveSearchModal.ts` defaulted missing macros to `'0'` / `0`, writing `calories: 0`, `protein: 0`, `fat: 0`, `carbs: 0` into food frontmatter even when the API had no data for those nutrients. `DataManager.extractNutritionalDataFromDescription()` also required `caloriesMatch` to match first, discarding Fat/Protein/Carbs whenever Calories was absent.
- **Fix:**
  - Removed Atwater `4P + 9F + 4C` calorie synthesis and `#269`/`#269.3` sugar-to-carbs fallback completely.
  - Made `calories?`, `protein?`, `fat?`, `carbs?` optional `number | undefined` across `UsdaFoodResult`, `OffFoodResult`, and `UnifiedFoodResult` (`undefined` = not reported by API; `0` = explicitly reported as `0`). Preserved exact per-100g USDA `foodNutrients` precision without destructive 1-decimal rounding.
  - Updated `DataManager.ts` and `LiveSearchModal.ts` to emit **empty YAML properties** (`calories:`, `protein:`, `fat:`, `carbs:`) and empty body lines (`- **Calories:**`) whenever a nutrient is absent from the API (no `0`, no invented `"N/A"`), and omitted absent macros from search descriptions in `usda.ts` and `openFoodFacts.ts`, while preserving explicit `0` when the API reports `0`. Also replaced `'N/A'` fallbacks in `extractNutritionalData()` (`src/utils/parsing/index.ts`, `src/utils/nutritionUtils.ts`) with `''`.
  - Updated `openFoodFacts.ts` to drop products only when all 4 macros are *absent* (`undefined`), keeping legitimate explicit-zero items (e.g., sparkling water).
- **After:** Verified in Jest (`36/36` passing) and live Obsidian 36-food 3-way USDA audit: `1750351` Olive Oil saves `calories:` / `protein:` / `fat: 92.9` / `carbs:`; `359145` Sea Salt saves `calories:` / `protein: 0` / `fat: 0` / `carbs: 0`; `2705964` Rotisserie Chicken saves `carbs: 0`; all 5 Experimental entries save all 4 macro properties empty; live `macros` table renders partial & empty notes cleanly with `hasNaN: false`.

### 8.2 Full Support for All 5 USDA FoodData Central Categories — `src/core/usda.ts`, `src/core/search.ts`, `src/core/barcodeSearch.ts`, `src/ui/live-search/LiveSearchModal.ts`, `styles.css` `[VERIFIED]`
- **Before:** USDA search and `LiveFoodSearchModal` tabs only supported 3 of the 5 USDA FoodData Central data types (`Foundation`, `SR Legacy`, `Branded`), omitting `Survey (FNDDS)` and `Experimental`.
- **Fix:** Added `isSurvey` and `isExperimental` flags, `[Survey (FNDDS)]` and `[Experimental]` display badges, included `'Survey (FNDDS)'` in default multi-type searches and `mergeAndDedupeResults()` priority, added dedicated `USDA | Survey (FNDDS)` and `USDA | Experimental` tabs (with search + infinite scroll pagination) to `LiveFoodSearchModal`, and added Light/Dark theme chip styles in `styles.css`.
- **After:** Verified all 5 USDA categories across 36 foods in live Obsidian 1.16.2 (`10 Foundation`, `8 SR Legacy`, `6 Survey (FNDDS)`, `5 Experimental`, `7 Branded`): **36/36 exact Plugin vs Direct API matches** and **476/476 micronutrient matches** (logged in `/home/noname/Documents/macros-usda-audit.md`).


---

## Batch 9 — Obsidian Templater Integration

### 9.1 Templater Food Note Template Integration — `src/core/templater.ts`, `src/utils/FileSuggest.ts`, `src/settings/StorageService.ts`, `src/settings/settingsSchema.ts`, `src/ui/live-search/LiveSearchModal.ts`, `src/managers/DataManager.ts`, `src/ui/modals/ManualFoodEntryModal.ts`, `src/lang/translations/{en,es,ru,zh-CN}.ts` `[VERIFIED]`
- **Feature:** Added full integration with the Obsidian **Templater** community plugin (`templater-obsidian`) so users can specify a Markdown template file in **Settings → Macros → General → Templater integration** (`templaterEnabled`, `templaterTemplatePath` with `FileSuggest` autocomplete and live availability/file-existence indicators).
- **Implementation:**
  - Created `src/core/templater.ts` with `buildFoodTemplateContext()` exposing `FoodTemplateContext` with full `snake_case` + `camelCase` symmetry across every multi-word property (`serving_size`/`servingSize`, `serving_size_grams`/`servingSizeGrams`, `default_serving_size`/`defaultServingSize`, `default_serving_size_grams`/`defaultServingSizeGrams`, `fdc_id`/`fdcId`, `data_type`/`dataType`, `foundation_food`/`foundationFood`, `off_code`/`offCode`, `nutrition_grade`/`nutritionGrade`, `nova_group`/`novaGroup`, `data_quality`/`dataQuality`, `image_url`/`imageUrl`) plus all 33 canonical vitamins, minerals, and tracked nutrients directly at top level (`niacin`, `vitamin_a`/`vitaminA`, `vitamin_c`/`vitaminC`, `vitamin_d`/`vitaminD`, `vitamin_e`/`vitaminE`, `vitamin_k`/`vitaminK`, `thiamin`, `riboflavin`, `vitamin_b6`/`vitaminB6`, `folate`, `vitamin_b12`/`vitaminB12`, `pantothenic_acid`/`pantothenicAcid`, `biotin`, `choline`, `calcium`, `iron`, `magnesium`, `phosphorus`, `potassium`, `sodium`, `zinc`, `copper`, `manganese`, `selenium`, `iodine`, `chromium`, `molybdenum`, `fiber`, `sugar`, `added_sugar`/`addedSugar`, `saturated_fat`/`saturatedFat`, `cholesterol`, `salt`) alongside `food.micronutrients`.
  - Strictly preserves zero-fabrication: absent macros are `undefined` (never `0` or `"N/A"`), explicit `0` stays `0`.
  - Injects `food` both as a direct template variable (`<%* const food = tp.food; %>`, so `let properties = { title: food.title };` works directly inside `<%* ... %>`) and as `tp.food`, while running Templater's native `functions_generator` + `parser.parse_commands` (with `parse_template` fallback).
  - Guards Templater's "Trigger Templater on new file creation" hook via `start_templater_task` / `end_templater_task`, preserves frontmatter written directly via `app.fileManager.processFrontMatter()`, fires `templater:new-note-from-template`, and deletes orphan empty files on template error.
  - Wired into all 3 food note creation paths: `LiveFoodSearchModal.saveFoodFile()`, `DataManager.createFoodItemCallback()`, and `ManualFoodEntryModal.saveCurrentItem()`.
- **Verified:** 5 new Jest unit tests (`41/41` total passing) + live Obsidian 1.16.2 E2E with real **Templater 2.27.0** testing Settings UI, `let properties = { title: food.title, ... };` with `LiveFoodSearchModal` (full Fuji Apple & partial Olive Oil), `processFrontMatter` with `ManualFoodEntryModal`, and `DataManager.createFoodItemCallback()` — **0 errors**.


### 9.2 Added `water`, `ash`, and `alcohol` — `src/utils/nutrition/micronutrients.ts`, `src/core/usda.ts`, `src/core/templater.ts` `[VERIFIED]`
- **Change:** Added `water` (USDA `#255`, `g`), `ash` (USDA `#207`, `g`), and `alcohol` (USDA `#221` *Alcohol, ethyl*, `g`, `isLimit: true`) to `MICRONUTRIENTS` (now 36 tracked nutrients total), `USDA_NUTRIENT_NUMBER_TO_KEY`, and `FoodTemplateContext` (`food.water`, `food.ash`, `food.alcohol`, and `food.micronutrients.{water,ash,alcohol}`).
- **Verified:** Jest (`42/42` passing), `typecheck` (0 errors), `lint` (0 errors), live Obsidian 1.16.2 save & Micronutrients table round-trip + Templater 2.27.0 rendering on USDA SR Legacy `173190` (*Alcoholic beverage, wine, table, red*: `water: 86.5`, `ash: 0.28`, `alcohol: 10.6`).


### 9.3 Strict Per-100g Normalization Across All Sources — `src/core/search.ts`, `src/core/usda.ts`, `src/managers/DataManager.ts`, `src/ui/live-search/LiveSearchModal.ts`, `src/ui/modals/ManualFoodEntryModal.ts` `[VERIFIED]`
- **Change:** Standardized every food creation and API path so all saved nutrients (macros + micronutrients) are strictly per 100g (`serving_size: 100g`):
  - `searchFatSecret()` normalizes non-100g gram FatSecret entries (e.g. `Per 28g` / `Per 50g`) by `100 / originalGrams` to `Per 100g`.
  - `extractUsdaMacros()` refuses to mislabel per-serving `labelNutrients` as `100g` if `servingSize`/`servingSizeUnit` cannot be converted to grams.
  - `DataManager.createFoodItemCallback()`, `LiveSearchModal.saveFoodFile()`, and `ManualFoodEntryModal.saveCurrentItem()` normalize any non-100g input to per 100g and always store `serving_size: 100g` (while preserving optional `default_serving_size` if explicitly entered).
- **Verified:** Jest (`43/43` passing), `typecheck` (0 errors), `lint` (0 errors), and live Obsidian 1.16.2 checks (`ManualFoodEntryModal` 50g → saved per 100g; all 6 live FatSecret results normalized to `Per 100g`).


### 9.4 All Mass Nutrients Stored in Grams (`g`) — `src/utils/nutrition/micronutrients.ts`, `src/core/usda.ts`, `src/core/openFoodFacts.ts`, `src/core/api.ts`, `src/ui/live-search/LiveSearchModal.ts`, `src/managers/DataManager.ts`, `src/ui/modals/ManualFoodEntryModal.ts` `[VERIFIED]`
- **Change:** Converted all 36 tracked micronutrients (vitamins, minerals, fiber, sugar, added_sugar, saturated_fat, cholesterol, salt, water, ash, alcohol) to **grams (`g`)** across every API extractor (`toGramsMicronutrient`), food note YAML frontmatter (plain decimal strings via `formatGramAmount` without scientific notation, e.g. `vitamin_b12: 0.00000027`, `niacin: 0.009634`, `potassium: 0.284`), markdown bodies (`g`), Manual Entry saves, and Templater `food.*` / `food.micronutrients`. Updated `extractMicronutrients()` to convert stored frontmatter grams into each nutrient's clinical display/DRI unit (`mg` / `µg` / `g`) when rendering the Micronutrients table and comparing against DRI targets.
- **Verified:** Jest (`43/43` passing), `typecheck` (0 errors), `lint` (0 errors), and live Obsidian 1.16.2 end-to-end verification on USDA `2705964` (*Chicken breast, rotisserie, skin not eaten*): plain-decimal gram YAML (`niacin: 0.009634`, `potassium: 0.284`, `vitamin_b12: 0.00000027`, `vitamin_a: 0.000005`, `water: 67.78`), Templater `food` values in grams, and exact Micronutrients table round-trip (`Niacin 9.63 mg`, `Potassium 284 mg`, `Vitamin B12 0.27 µg`).


### 9.5 Preserve Explicit `0` Micronutrients, Remove Redundant `serving_size`, Eliminate Scientific Notation — `src/ui/live-search/LiveSearchModal.ts`, `src/managers/DataManager.ts`, `src/ui/modals/ManualFoodEntryModal.ts`, `src/utils/nutrition/index.ts`, `src/utils/nutritionUtils.ts`, `src/utils/nutrition/micronutrients.ts`, `src/managers/RefreshManager.ts`, `src/core/templater.ts`, `src/core/usda.ts` `[VERIFIED]`
- **Changes:**
  1. Removed `|| microValue === 0` / `&& micronutrients[k] !== 0` skips in `LiveSearchModal.ts` and `DataManager.ts` so explicit API `0` micronutrients (e.g. `fiber: 0`, `sugar: 0`, `vitamin_c: 0`, `alcohol: 0`) are preserved consistently across default notes and Templater, while absent nutrients stay omitted/empty. Also removed non-mass volume/count guesses from `convertToGrams()` in `src/core/usda.ts` (true mass units only).
  2. Removed redundant `serving_size: 100g` (and redundant `default_serving_size: 100g`) from all food note writers (`LiveSearchModal`, `DataManager`, `ManualFoodEntryModal`), and updated `processNutritionalData()`, `extractMicronutrients()`, and `RefreshManager.isFoodFile()` to default to `100g` when `serving_size` is omitted (remaining backward-compatible with legacy notes that specify `serving_size`).
  3. Added `normalizeScientificNotation()` in `src/core/templater.ts` (lookbehind-free for iOS < 16.4 compatibility) so Templater-generated frontmatter and bodies write normal plain decimal numbers (`0.00000027`, never `2.7e-7`).
- **Verified:** Jest (`45/45` passing), `typecheck` (0 errors), `lint` (0 errors), and **15/15** live Obsidian 1.16.2 + Templater 2.27.0 checks on USDA `2705964`.


### 9.6 Concrete Per-Food Source URLs (`source_url` / `sourceUrl`) — `src/core/api.ts`, `src/core/usda.ts`, `src/core/openFoodFacts.ts`, `src/core/search.ts`, `src/core/barcodeSearch.ts`, `src/core/templater.ts`, `src/ui/live-search/LiveSearchModal.ts`, `src/managers/DataManager.ts`, `src/ui/modals/ManualFoodEntryModal.ts` `[VERIFIED]`
- **Change:** Added `source_url` in food note frontmatter, clickable markdown links in the note body, and `source_url` / `sourceUrl` on Templater `FoodTemplateContext` (while keeping `source` as the provider `'usda' | 'openfoodfacts' | 'fatsecret' | 'manual_entry'`):
  - **USDA:** `https://fdc.nal.usda.gov/food-details/<fdcId>/nutrients`
  - **Open Food Facts:** `https://world.openfoodfacts.org/product/<code>`
  - **FatSecret:** `food_url` returned directly by FatSecret (e.g. `https://foods.fatsecret.com/calories-nutrition/usda/almonds`)
  - **Manual entry:** no `source_url` emitted (`undefined`)
- **Verified:** Jest (`45/45` passing), `typecheck` (0 errors), `lint` (0 errors), and live Obsidian 1.16.2 + Templater 2.27.0 checks across USDA (`1750340`), Open Food Facts (`3017620422003`), and FatSecret (`almonds`).


---

## Batch 16 — Whole-Plugin Live UI & Functionality Audit (15 Fixes, `2026-12-30`)

A full live Playwright CDP + visual screenshot audit across all 8 Settings tabs, Obsidian core Settings isolation, all modals, commands, and code blocks uncovered and fixed 15 real UI and functional issues:

1. **Settings two-sidebar layout crushing all tabs to 379px (`styles.css`):**
   - *Before:* `.macros-settings-nav` used `float: left; min-width: 200px;` inside Obsidian's already-sidebarred Settings window, squeezing `.macros-settings-content` into 379px, leaving a 220px white void when scrolling, crushing all 36 micronutrient rows to 78px (`Recommend...`), and clipping API keys.
   - *After:* Converted `.macros-settings-nav` into a clean horizontal top tab bar (`flex-wrap: wrap`) giving all 8 tabs full ~600px width (`0` layout issues across all 8 tabs).
2. **Global unscoped CSS leakage into Obsidian core Settings (`styles.css`):**
   - *Before:* Bare `.setting-item { border-top: 1px solid ... }` and `.setting-item-description { font-style: italic }` leaked into Obsidian's own General/Editor/Appearance settings and drew stray clipped border lines over every rounded card heading.
   - *After:* Removed global `.setting-item` override and scoped description rules strictly to `.macros-settings-content > .setting-item-description` (verified Obsidian General Settings `fontStyle: "normal"`).
3. **`Display → Add to macros tab order` (`SortableTabOrder`) crushed layout & broken drag (`StorageService.ts`, `styles.css`):**
   - *Before:* Mounted inside `.setting-item` horizontal flex row (170px crushed items), HTML5 drag-and-drop failed in popout Settings window, no accessible button controls.
   - *After:* Mounted full-width below the heading, added Move Up (`↑`) / Move Down (`↓`) buttons on every row, and fixed HTML5 drag payload (`text/plain` + `dropEffect: 'move'`).
4. **`Advanced → Developer mode` did not register `macros:toggle-debug-mode` live (`CommandRegistrar.ts`):**
   - *Before:* Command was only registered once in `onload()` if `developerModeEnabled` was true at startup; toggling it on in Settings never made the command available.
   - *After:* Registered with dynamic `checkCallback` so toggling Developer mode immediately enables/disables the command in the Command Palette.
5. **`Advanced → Include aliases in rename` was a dead/unwired toggle (`RenameWatcher.ts`):**
   - *Before:* Setting was saved but never read anywhere in the plugin.
   - *After:* Wired `updateFileAliasesOnRename()` via `app.fileManager.processFrontMatter()` to update matching `aliases` entries (respecting `caseSensitiveFoodMatch`) when a food file is renamed.
6. **`Food Tolerances` tab had no way to add or edit tolerances (`StorageService.ts`):**
   - *Before:* Only offered `View` (brief notice) and `Remove`, with zero Add/Edit capability.
   - *After:* Added `Add food tolerance` input + `+ Add food tolerance` button and per-item `Edit` button wired to `ToleranceModal`.
7. **`Micronutrients` tab crushed rows, scroll jumps on per-row reset, and greyed-out pinned summary (`StorageService.ts`, `styles.css`):**
   - *Before:* All 36 rows truncated (`Recommend...`), per-row reset called `this.display()` jumping scroll to top, `pinnedSummary.setDisabled(true)` disabled the entire row, and `Sex`/`Life stage` lost scroll position.
   - *After:* Full-width layout with compact `100px` inputs, in-place per-row reset (`scrollTop` unchanged), disabled only the `Unpin all` button, and added `displayPreservingScroll()`.
8. **`General → Macro templates` dropdown scroll jump & `>= 0` macro targets (`StorageService.ts`):**
   - *Before:* Selecting a preset called `this.display()` after 100ms, jumping scroll to top; protein/fat/carbs rejected `0`.
   - *After:* Syncs all 5 target inputs (`kcal`, `kJ`, `protein`, `fat`, `carbs`) in place without scroll jump and allows `>= 0` values.
9. **`Food Sources → Open Food Facts` toggle scroll jump (`StorageService.ts`):**
   - *Before:* Called `this.display()` after 100ms, jumping scroll by ~350px.
   - *After:* Updates OFF status banner in place (`scrollTop` unchanged).
10. **`Meal Templates → Remove` 300ms delayed full redraw (`StorageService.ts`):**
    - *After:* Uses immediate `displayPreservingScroll()`.
11. **`Support` tab 400px blank broken `<iframe>` (`StorageService.ts`, `styles.css`):**
    - *Before:* Buy Me a Coffee iframe rendered an empty 400px grey box.
    - *After:* Replaced with a direct styled `☕ Buy Me a Coffee` button link.
12. **`LiveFoodSearchModal` highlight word-splitting gap (`styles.css`):**
    - *Before:* `.food-result-name strong` had `padding: 1px 2px`, inserting a visible gap inside words (`Apple s, fuji`).
    - *After:* Changed to `padding: 1px 0` (`Apples, fuji`).
13. **`FoodEntrySelectionModal` vertical stacking & clipping (`styles.css`):**
    - *Before:* `min-width: 250px` + `gap: 2rem` forced cards to stack vertically and clipped `Manual entry`.
    - *After:* Adjusted to `min-width: 200px; gap: 1.25rem; padding: 1.5rem 1.25rem` so both cards sit cleanly side-by-side.
14. **`CustomServingSizeModal` zero spacing between input and `Submit` button (`styles.css`):**
    - *After:* Added clean vertical margin, full-width input, and right-aligned button row with gap.
15. **`BarcodeScannerModal` hardcoded Windows text on Linux & awkward `Cancel` wrap (`BarcodeUtils.ts`, `BarcodeScanner.ts`):**
    - *Before:* Always displayed Windows camera privacy instructions on Linux/macOS and appended `.camera-error-message` inside `.barcode-scanner-controls` flex row.
    - *After:* OS-aware instructions (`Platform.isWin` / `Platform.isMacOS` / Linux) and moved `.camera-error-message` cleanly below `.barcode-scanner-controls`.

## Feature: Duplicate food note merge (`Cancel` / `Fill missing` / `Update existing`) — Commit `0673bcb`
- **Before**: Saving an API or manual food note with the same filename as an existing note was blocked with a duplicate-name error; merging properties from a second API entry into an existing note was not possible.
- **After**: Saving with an existing filename opens `FoodConflictModal` showing live preview property counts and three actions:
  1. **Cancel** — keeps the existing file unchanged and leaves the save/entry modal open.
  2. **Fill missing** — fills only properties that are empty/absent in the original note from present values in the new note (treating explicit `0` and `false` as present).
  3. **Update existing** — updates all properties present in the new note while preserving every other property (absent in the new note or custom) and preserving the original markdown body and key order.
- Works seamlessly with both Templater templates (`renderFoodNoteWithTemplater`) and default notes, honors bidirectional `propertyAliases`, keeps empty properties as `property:`, and avoids scientific notation in raw YAML.

## Fix: `ingredients` field across sources & Search by ID for all sources
- **Before**:
  - USDA `ingredients` (Branded `ingredients`, Survey (FNDDS) `finalFoodInputFoods`/`inputFoods`) was dropped in `searchUsda`, `searchFoundationFoodsOnly`, `searchUsdaByBarcode`, `LiveSearchModal` tab/pagination mappers, and `DataManager`.
  - Default (non-Templater) frontmatter omitted `ingredients:` for all sources (only writing it in the Markdown body).
  - Open Food Facts `getLocalizedField()` only checked `en`/`fr`/`de`/`es` + user locale, missing regional `ingredients_text_<lang>` fields (e.g. `it`, `ru`, `nl`), and category search omitted `ingredients_text`/`ingredients_text_en`.
  - Searching by numeric ID did a text search for < 8-digit IDs (failing for USDA FDC IDs and FatSecret `food_id`s) and routed 8–14 digit numbers solely into barcode search.
- **After**:
  - All USDA and Open Food Facts mappers preserve `ingredients` consistently into both Templater `food.ingredients` and default YAML frontmatter.
  - Direct numeric ID search works for **all sources** (USDA `/fdc/v1/food/{fdcId}`, FatSecret `food.get.v4`, Open Food Facts `/api/v0|v2/product/{code}`), querying the active tab's source or all enabled sources on the **All** tab.


---

## Comprehensive Full-Codebase Audit & Hardening Pass (86 Bugs Fixed Across All 5 Subsystems) — `2027-01-01`

Following a 5-agent line-by-line audit of the entire repository plus live USDA / Open Food Facts / FatSecret API probes, all 86 verified bugs across API clients, frontmatter/Templater/merge, UI modals, managers/settings/rename/i18n, and processors/metrics/charts were resolved without fabricating any data or adding unrequested UI clutter.

### 1. API Clients, Search, Fuse & Barcode (`src/core/*`, `src/utils/Barcode*.ts`)
- **`src/core/openFoodFacts.ts`**:
  - *Before:* Numeric nutriments passed as strings were dropped; `ecoscore_grade` leaked `"not-applicable"`/`"unknown"`; `nova_groups` could leak `NaN`; `energy-kj_100g`/`energy_100g`, `water`, `ash`, unit-checked `alcohol`, B5/B7 aliases, and `folates` fallback were missing; `getOffProductDetails` issued redundant country/API waterfall requests on `status: 0` / 404 and didn't URL-encode barcodes; `searchOpenFoodFacts` re-triggered barcode lookup on pagination and had a non-transitive comparator; GET requests sent `Content-Type: application/json`; `assessDataQuality` checked raw unlocalized fields.
  - *After:* Added `parseOffNumber`, `normalizeOffGrade` (`a..e` + `nutriscore_grade`), `parseOffNovaGroup` (`1..4` integer validation), `kj` + `energy_100g`, `water`/`ash`/`alcohol`/B5/B7/`folates`, image URL fallbacks, world v2/v0 short-circuiting with `encodeURIComponent`, `skipDirectLookup` & `page > 0` guard, total-order sorting, native `fieldPrefix` priority in `getLocalizedField`, and category search `fields` cleanup.
- **`src/core/usda.ts`**:
  - *Before:* Omitted `categories` (`foodCategory`/`brandedFoodCategory`/`wweiaFoodCategory`) and raw `kj` (nutrient `#268` / `#208`-kJ); `brandOwner` shadowed `brandName`; multi-dataType pagination broke; `labelNutrients` fallback didn't fill missing individual macros or micronutrients; GS1 units (`gm`, `mgm`, `onz`, `lbr`, `kgm`) were unrecognized; duplicate Fallback 2 POST; unencoded `apiKey`; unsorted `/food/{id}` `inputFoods`; `USDA_KEY_PRIORITY` allowed explicit `0` to be downgraded by lower-priority keys.
  - *After:* Extracted `categories` and `kj`, fixed brand precedence, multi-dataType pagination, per-field `labelNutrients` backfill (never fabricating absent values), GS1 mass units, removed duplicate POST, `encodeURIComponent(apiKey)`, sorted `inputFoods` by `sequenceNumber`, and respected priority rank even on explicit `0`.
- **`src/core/api.ts`**:
  - *Before:* `pickGramServing` could pick a `0g` serving or skip valid `oz`/`lb`/`kg` servings; `fetchFatSecretFoodById` dropped `brand_name`, `food_sub_categories`, `food_images`; `measurement_grams` was non-existent; HTTP non-200 wasn't checked consistently; `generateNonce()` used `Math.random()`.
  - *After:* Added `parseFatSecretDescriptionGrams` (`g`, `oz`, `lb`, `kg`, `(Xg)`), replaced `pickGramServing` with `pickMassServing`, extracted brand/categories/images, reused `buildSignedFatSecretUrl`, checked HTTP 200, and switched nonce generation to `crypto.getRandomValues`.
- **`src/core/search.ts`, `src/core/barcodeSearch.ts`, `src/core/fuseSearch.ts`, `src/core/APIService.ts`**:
  - *Before:* `searchFatSecret` failed on comma-formatted numbers (`1,200kcal`) and `Per 0g`; `searchOpenFoodFactsById` skipped 0-prefixed 12-digit UPC-A codes and GTIN-14; `normalizeNameForDedupe` stripped `raw`/`cooked`/`dried`/`frozen`, merging distinct foods; `mergeAndDedupeResults` comparator violated transitivity; `barcodeSearch` ran OFF & USDA sequentially with a 33–49 HTTP waterfall and invalid 11-digit codes, and USDA barcode search ignored `upcQuery`; `fuseSearch` indexed boilerplate `description` and mangled `hummus`/`asparagus`; `APIService.init()` retained stale plugin reference on reload.
  - *After:* Fixed comma parsing & `Per 0g`, expanded all 12-digit UPC-A & 14-digit GTIN-14 + UPC-E checksums, preserved preparation states in dedupe, made comparators transitive, parallelized OFF + USDA barcode lookup with 8s timeout & `skipDirectLookup: true`, wired USDA `upcQuery`, cleaned Fuse keys & `-ss`/`-us`/`-is` variants, and refreshed `APIService.instance.plugin`.
- **`src/utils/BarcodeScanner.ts` & `src/utils/BarcodeUtils.ts`**:
  - *Before:* `isDecoding` could deadlock permanently on error; closing modal during camera `await` leaked webcam `MediaStream`; unguarded `cameraButton` & `navigator.mediaDevices`; numeric ZXing format codes displayed as raw numbers; double `this.close()`; unused `getImageData()` call; mobile permission text showed desktop steps.
  - *After:* Moved `isDecoding = false` to outer `finally` + `stopScanning()`, added `closed` guard after every `await`, added `formatZxingBarcodeFormat()`, guarded media APIs with `OverconstrainedError` fallback, fixed listener cleanup & mobile instructions.

### 2. Frontmatter, Templater, Merge & Nutrition Utilities (`src/core/templater.ts`, `src/utils/*`)
- **`src/utils/parsing/index.ts`, `conversion.ts`, `fileUtils.ts`, `parsingUtils.ts`, `nutritionUtils.ts`**:
  - *Before:* Duplicate/divergent helper implementations; `parseGrams` failed on `"1 cup (240g)"` and `".5g"` and accepted negative numbers; `parseMacroFoodLine` accepted multi-dot decimals (`1.2.3g`).
  - *After:* Consolidated legacy modules into thin re-exports of canonical utils; fixed `parseGrams`, added `parseStrictServingGrams` and shared `sanitizeFoodFileName`, rejected multi-dot/negative values.
- **`src/utils/nutrition/index.ts`, `micronutrients.ts`, `propertyAliases.ts`**:
  - *Before:* `processNutritionalData` & `extractMicronutrients` ignored `default_serving_size` when `specifiedQuantity == null`; `kj` was not supported as an energy fallback or Property Alias; explicit trailing units (`mg`/`µg`/`g`) on micronutrient values were ignored; `infant_0_6`/`infant_7_12` fell back to adults; `mergeMacroLines` destroyed `meal:`/`group:` sections, bullets, timestamps, and comments; `resolveFrontmatterValue` could shadow valid aliases with `null`/empty strings.
  - *After:* Resolved `default_serving_size` cleanly when `specifiedQuantity == null`, added `kj` fallback & Property Alias (`serving_size` intentionally excluded from Settings UI), parsed explicit micronutrient mass units, fixed infant DRI fallback to `child_1_3`, rewrote `mergeMacroLines` to preserve sections/bullets/timestamps/comments, and hardened `propertyAliases` with `hasOwnProperty` and non-empty checks.
- **`src/utils/nutrition/foodNoteMerge.ts`**:
  - *Before:* Invalid YAML frontmatter silently wiped all existing properties; `splitFrontmatter` failed on trailing spaces; camelCase/snake_case metadata (`sourceUrl` vs `source_url`, `brand` vs `brand_name`, `ecoscore` vs `ecoScore`) duplicated keys; `update-existing` overwrote `created` and reported unchanged keys as written; CRLF `: null` stripping missed lines.
  - *After:* Aborts merge cleanly on YAML parse error, preserves non-object leading `---`, added `BUILTIN_EQUIVALENCE_GROUPS` + case-insensitive key resolution, preserves existing `created` and skips identical values in `writtenKeys`, fixed CRLF `: null` stripping and empty frontmatter handling.
- **`src/core/templater.ts` & `Templates/Food.md`**:
  - *Before:* `normalizeScientificNotation` mutated markdown body text outside frontmatter and missed `e+` notation; `const food = ...` conflicted with user templates; fallback `parse_template` didn't escape `%>` or bind `tp.food`; `beforeOnDisk` / `current_functions_object` weren't restored in `finally`; `Templates/Food.md` leaked `globalThis.food` and wrote empty strings instead of empty YAML keys.
  - *After:* Scoped `normalizeScientificNotation` strictly to unquoted YAML scalar values in leading frontmatter (+ `e+`), switched prelude to `var food`, escaped `%>` and bound `tp.food` in fallback, moved restorations to `finally`, and updated `Templates/Food.md` to local `const _food` + CRLF-safe `: null` cleanup.
- **`src/utils/energyUtils.ts` & `src/utils/formatters.ts`**:
  - *Before:* Accepted multi-dot decimals; `setFormatterPlugin` didn't accept `null` on unload; `formatChartTitle` accepted rolled-over dates like `2025-02-31`; `formatRemaining` could emit `-0.0`; `getCurrentEnergyUnitString` wasn't localized.
  - *After:* Fixed strict decimal/date validation, `setFormatterPlugin(null)`, `-0.0` rounding guard, and localized unit labels.

### 3. UI Modals (`src/ui/**`)
- **`src/ui/live-search/LiveSearchModal.ts`**:
  - *Before:* Stale async search / tab-switch / infinite-scroll races could overwrite the active tab; `selectedIndex` wasn't reset across tabs/searches; `loadMoreResults` ignored OFF quality filter and variant terms; 2s barcode timer wiped user input; USDA+OFF omitted `'all'` tab; default frontmatter missed `kj`/`categories`/`ecoscore`/`completeness: 0`/`image_url` and unquoted `source_url`; mutated cached `food.name`; re-renders accumulated DOM listeners on `this.component`; duplicate FatSecret `food.get.v4` call on ID search.
  - *After:* Added monotonic `searchGeneration` + tab guards across search/barcode/pagination, reset `selectedIndex`, tracked & cleared all timers in `onClose()`, preserved barcode input on miss, unified canonical frontmatter & `sanitizeFoodFileName()` + case-insensitive duplicate checks, used child `resultsComponent` unloaded per render, avoided duplicate FatSecret detail fetches, and refreshed macro tables on create.
- **`src/ui/modals/EditMealTemplateModal.ts`**:
  - *Before:* Orphaned/deleted food files in a meal template were invisible and impossible to remove (Save stayed disabled); didn't guard non-array `meal.items` or double-click Save.
  - *After:* Renders selected items directly from `workingItems` by index (marking missing foods clearly as `(missing)`), bases Save enabled state on `workingItems.length > 0`, adds `isSubmitting` guard, and only refreshes settings tab when mounted.
- **`src/ui/modals/ManualFoodEntryModal.ts`**:
  - *Before:* Leaving Default Serving blank when entered serving != 100g dropped `default_serving_size`; `kjInput` and micronutrient inputs lacked finite validation; removing the last added item didn't reset button labels; no `isSubmitting` guard; didn't refresh open macro tables on create.
  - *After:* Defaults `default_serving_size` to non-100g entered serving when blank, validates all numeric/kJ/micronutrient fields with field names, updates button text on item removal, adds `isSubmitting` guard, uses `sanitizeFoodFileName()` + case-insensitive duplicate checks, and refreshes tables.
- **`src/ui/modals/AddToMacrosModal.ts`, `AddMealTemplateModal.ts`, `AddFoodToMealModal.ts`, `CustomServingSizeModal.ts`**:
  - *Before:* Partial `addToMacrosTabOrder` broke tabs; foods named `"meal"` collided with `interactive:meal:`; failed `handleConfirm` duplicated queued items; `calculateMealNutrition` scanned the vault inside an O(M×I×N) loop; `AddFoodToMealModal` double-click `×` could delete 2 items and Escape skipped settings refresh; `CustomServingSizeModal` didn't await/catch async submit or strictly validate `default_serving_size`.
  - *After:* Normalized tab order, encoded individual foods as `interactive:food:...`, added `isSubmitting` + rollback, hoisted vault scan to O(N), guarded double-click/re-render listener leaks, validated `default_serving_size` via `parseStrictServingGrams`, and rejected `//` and `@HH:MM` in meal/group names.
- **`src/ui/modals/CommentModal.ts`, `ContextMenuManager.ts`, `TimestampModal.ts`, `ToleranceModal.ts`, `RenameConfirmationModal.ts`, `FoodEntrySelectionModal.ts`, `FoodSearchModal.ts`, `FoodResultsModal.ts`, `FoodConflictModal.ts`**:
  - *Before:* Multiline comments broke single-line macros blocks; `ContextMenuManager` parsed timestamps inside `//` comments, broke duplicate meal/group/food targeting, used `window.innerWidth` in popouts, and had a 5s timer clobbering tooltips; `TimestampModal` didn't zero-pad `9:05` and called `.select()` on `<input type="time">`; `ToleranceModal` overwrote `dateAdded` on edit; `RenameConfirmationModal` treated Escape differently from Cancel and previewed truncated lines; `FoodEntrySelectionModal` wasn't keyboard-focusable; `FoodResultsModal` rebuilt DOM on every arrow key.
  - *After:* Flattened comment newlines, stripped comments before timestamp parsing & accepted `@\d{1,2}:\d{2}`, disambiguated exact meal/group/bullet lines, clamped popout menu bounds with clean observer teardown, zero-padded `<input type="time">` without `.select()`, preserved `dateAdded`, made Escape consistent with Cancel in `RenameConfirmationModal`, added keyboard accessibility & non-destructive arrow highlighting, and completed `src/ui/index.ts` exports.

### 4. Managers, Lifecycle, Settings, Rename, Tooltips & i18n (`src/main.ts`, `src/managers/*`, `src/settings/*`, `src/macros/*`, `src/lang/*`)
- **`src/managers/DataManager.ts`**:
  - *Before:* Non-gram legacy FatSecret servings were mislabeled as `100g`; default frontmatter keys (`brands`/`brand_name`/`ecoScore`) diverged from `LiveSearchModal`; `updateMacrosCodeBlock` collapsed distinct timestamps/comments, cleared `additionalMacros` before `vault.modify()` succeeded, ignored non-active files, and failed on CRLF; `updateMacrosBlock` wasn't serialized via `queueUpdate`/`vault.process`; `findFoodFile` didn't support subfolder queries or filter non-food notes in root vaults.
  - *After:* Properly scaled mass servings and cleared unconvertible per-serving macros instead of mislabeling as 100g, unified canonical frontmatter keys + `kj` + quoted `source_url`, keyed merge maps by `name|timestamp|comment`, cleared `additionalMacros` only after `vault.modify()` succeeds, added vault fallback lookup & CRLF support, serialized `updateMacrosBlock` via `queueUpdate` + `vault.process`, and added subfolder + root-vault food filtering.
- **`src/utils/rename.ts` & `src/managers/RenameWatcher.ts`**:
  - *Before:* Bare food lines failed to match on CRLF or trailing spaces; scanner matched `macroscalc` and `macros-*` blocks; same-day backups overwrote each other; `RenameWatcher` didn't migrate `foodTolerances`, trusted stale line indices inside `vault.process()`, triggered on non-food notes in root vaults, mishandled `aliases: null` + `alias`, and cleared `revertingPaths` before async rename events fired.
  - *After:* Fixed `\s*$` + CRLF handling, restricted scanning strictly to exact `macros` blocks, added timestamped backup folders, migrated `foodTolerances` on rename, re-scanned `macros` blocks live inside `vault.process()` preserving CRLF/LF, guarded root-vault non-food notes, fixed `aliases`/`alias` key selection, and deferred `revertingPaths` cleanup.
- **`src/utils/TooltipManager.ts`**:
  - *Before:* `MutationObserver` killed tooltips on every unrelated DOM mutation; recreated tooltips lost hover listeners; `disableTooltips` toggle didn't stop already-attached tooltips; used `window.innerWidth` in popouts; mobile `click` unconditionally prevented default on inputs/buttons.
  - *After:* Only hides on mutation when active target detaches, binds hover listeners inside `ensureTooltipEl()` with fade cancellation, checks `disableTooltips` inside `show()`, uses `ownerDocument.defaultView`, and skips `preventDefault()` on interactive controls.
- **`src/main.ts`, `ManagerRegistry.ts`, `PluginBootstrap.ts`, `MacroService.ts`, `RefreshManager.ts`, `ChartManager.ts`, `IDSuggestionManager.ts`, `CommandRegistrar.ts`, `MacrosState.ts`, `StorageService.ts`, `settingsSchema.ts`, `I18nManager.ts`**:
  - *Before:* `onunload()` didn't reset `setFormatterPlugin(null)` and called `refreshMarkdownViews()` synchronously; `loadSettings()` had unreachable `fatSecretEnabled === undefined` and shallow `micronutrientProfile`; `MacroService` broke on unnamed sections, `*` bullets, and comments; `ChartManager` didn't register empty `macrospc` containers, leaked disposers/listeners on unload, ignored dark/light theme colors, and didn't convert line-chart calorie datasets to kJ; `IDSuggestionManager` ignored `~~~` fences and suggested `ids:` inside `macros`; `MacrosState` grew `uiCollapseStates` unboundedly; `StorageService` didn't persist disabled API flags when keys cleared, wiped `macroTables` on alias edits, and left stale micronutrient placeholders; `I18nManager` logged on every `t()` lookup and `es`/`ru`/`zh-CN` missed `{remaining}` in `tooltips.calories`.
  - *After:* Fixed all lifecycle/settings/theme/kJ/registration/cleanup/i18n bugs, bounded `uiCollapseStates` to 500 entries, debounced folder & alias saves with collision notices, and added `{remaining}` to `es`, `ru`, and `zh-CN`.

### 5. Processors, Metrics & Charts (`src/processors/**`, `src/utils/ChartLoader.ts`, `src/utils/charts/*`, `src/utils/progress-bars.ts`, `src/utils/visibility.ts`)
- **`src/processors/macros/**`**:
  - Fixed `RowRenderer.ts` (`extractFoodName` + exact line match for meal item removal, `@\d{1,2}:\d{2}`, rounding remaining before `< 0` check, finite inline-edit restoration, `.toFixed(1)` tooltips, direct DOM listeners to prevent plugin leaks, `DeleteConfirmationModal` submit guard).
  - Fixed `GroupRenderer.ts` (`@\d{1,2}:\d{2}`, context menu on both `meal:` and `group:`, `safeAttachTooltip` with `removeGroup` vs `removeMeal`, unique section slugs for duplicate headers, exact `group.macroLine` removal + `*` bullets, direct DOM listeners).
  - Fixed `TableRenderer.ts`, `MicronutrientRenderer.ts`, `dashboard.ts`, `macros/index.ts`, `table-header.ts`, `group-utils.ts`, `micronutrient-aggregate.ts`, `macrosUtils.ts` (unloaded child lifecycle, scoped header dashboard lookup, `*` bullets, comment/timestamp handling, duplicate group totals, non-negative safe progress percentages, no listener leaks).
- **`src/processors/macroscalc/**`, `macrosmicro/**`, `macrospc/**`, `ChartLoader.ts`, `charts/index.ts`, `chartUtils.ts`, `progress-bars.ts`, `visibility.ts`**:
  - Fixed `MacrosCalcRenderer.ts` & all built-in metrics (`AdherenceMetric`, `ExtremesMetric`, `RatiosMetric`, `TotalsAndAveragesMetric`, `TrendsMetric`, `MetricsCalculator`, `MetricsEditModal`) for kJ consistency, division-by-zero/NaN guards, proper chart destruction on re-render/unload, deterministic sorting, and numeric validation.
  - Fixed `macrosmicro` aggregation & rendering (`default_serving_size`, explicit units, zero-target limits), `macrospc` dimension parsing, `ChartLoader` safe destruction, `charts/index.ts` (non-negative clamping, localized labels, `ChartLoader.destroyChart` cleanup) + `chartUtils.ts` thin re-export, and `visibility.ts` cross-window observers.


---

## Update: Store `ingredients` as a YAML List (`string[]`) — `2027-01-01`
- **Before**: `ingredients` was flattened into a single string across all sources (joining USDA Survey (FNDDS) `finalFoodInputFoods`/`inputFoods` with `'; '` and using OFF's raw `ingredients_text` string).
- **After**: `ingredients` is always represented as `string[] | undefined` and emitted as a YAML list in both default frontmatter (`LiveSearchModal.ts`, `DataManager.ts`) and Templater (`templater.ts`, `Templates/Food.md`):
  - **API returns a list** → stored as a multi-item YAML list:
    - USDA Survey (FNDDS): `finalFoodInputFoods[]` / `inputFoods[]` ordered by `rank` / `sequenceNumber`.
    - Open Food Facts: structured `product.ingredients[]` `.text` items (added `'ingredients'` to `searchOffByCategory` `fields`).
  - **API returns a single string** → wrapped as a 1-item YAML list `[text]`:
    - USDA Branded (`food.ingredients`) and Open Food Facts products that only expose `ingredients_text` / `ingredients_text_<lang>`.
  - **API returns no ingredients** (USDA Foundation/SR Legacy/Experimental, FatSecret) → `undefined` (empty `ingredients:` in Templater, omitted in default frontmatter).
