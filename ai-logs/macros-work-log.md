# Macros Plugin — Work Log

- **Repository:** `/home/noname/Documents/macros` (branch `fix/plugin-repair-and-testing`, branched from `main` @ `178be15` v2.7.1)
- **Obsidian Version:** 1.16.2 (Flatpak `md.obsidian.Obsidian`, Ubuntu 24.04.5 LTS aarch64, X11)
- **Vault:** `/home/noname/Documents/Obsidian Vault`

---

## Timeline

### 2026-12-29 23:53 — Initial Environment Audit
- Inspected workspace `/home/noname/Documents/macros` and host system.
- Confirmed Flatpak Obsidian 1.16.2 installed; Node.js/npm missing.
- Identified all required packages (`node` v22 LTS via `nvm`, `npm ci`, `playwright-core`, `bwip-js`).

### 2026-12-30 00:02–00:06 — Toolchain & E2E Setup
- Installed `nvm` v0.40.1 and Node.js v22.24.0 / npm v10.9.9 (symlinked into `~/.local/bin`).
- Ran `npm ci` in `/home/noname/Documents/macros` (installed TypeScript 5.9.3, esbuild 0.28.1, ESLint 9.39.4, Jest 30.4.1, etc.).
- Installed `playwright-core` and `bwip-js` in scratch E2E tools folder for CDP automation and synthetic EAN-13 barcode generation.

### 2026-12-30 00:15–00:27 — Branch Creation, Build, Obsidian Install & Live API Verification
- Created git branch `fix/plugin-repair-and-testing`.
- Ran baseline checks: `npm run typecheck` (0 errors), `npm run lint` (0 errors, 52 warnings), `npm run build` (produced `main.js`).
- Installed `main.js`, `manifest.json`, `styles.css` into `/home/noname/Documents/Obsidian Vault/.obsidian/plugins/macros` and enabled community plugins.
- Relaunched Obsidian 1.16.2 with `--remote-debugging-port=9222` and attached via Playwright CDP.
- Verified all 3 live food APIs via the Obsidian plugin UI (`Settings → Macros → Food sources → Test connection`):
  - **USDA FoodData Central:** Passed (`Test connection successful!`).
  - **Open Food Facts:** Passed (`Open Food Facts connection successful! Found 1 results.`).
  - **FatSecret:** Passed (`Test connection successful!`) after configuring Consumer Key + Consumer Secret.

### 2026-12-30 00:27–00:36 — Full Codebase Audit & Live UI/Feature Probe
- Ran 3 parallel line-by-line codebase audits covering:
  1. `src/core/*`, `src/settings/*`, `src/macros/*`, `src/managers/*`, `src/commands/*`, `src/lang/*`
  2. `src/processors/*` (`macros`, `macrospc`, `macroscalc`, `macrosmicro`), `src/utils/{charts,nutrition,parsing}/*`
  3. `src/ui/*` (all modals, `LiveSearchModal`, `ContextMenuManager`), `BarcodeScanner`, `TooltipManager`, `DOMUtils`, `EventManager`, `FolderSuggest`, `rename.ts`, `styles.css`
- Ran live Playwright E2E probes in Obsidian capturing screenshots and DOM/console telemetry across all 8 Settings tabs, Ribbon icon, `FoodEntrySelectionModal`, `ManualFoodEntryModal`, `LiveSearchModal`, `BarcodeScannerModal`, and a test note with `macros`, `macrospc`, `macroscalc`, and `macrosmicro` blocks.
- Confirmed live reproductions of key failures:
  - API key inputs losing focus and detaching from DOM after 100ms on every keystroke.
  - `group:` sections producing 0 kcal and logging `Food file not found for: group` in `macrospc` and `macroscalc`.
  - Blank white half-rendered `macrospc` pie chart container when `totalMacros <= 0`.
  - Broken word-split highlighting (`Banana` / `s, overripe, raw`) in `LiveSearchModal` caused by unscoped `.food-name-content` CSS flex rule.
  - Missing `<input type="file">` in `BarcodeScannerModal` DOM and clipped bottom action buttons.
  - Broken modal CSS selectors (`.foo-modal .modal-content` instead of compound class) causing vertical clipping in `FoodEntrySelectionModal`.
  - Cramped table column wrapping and empty `( %)` target percentage rendering.

### 2026-12-30 00:36–01:28 — Systematic Bug Fixing, Unit Tests & Live E2E Verification (Completed)
- **Batch 1 (Completed):** Fixed shared parsing (`parseMacroFoodLine` stripping `// comments` and `@HH:MM` timestamps before splitting on `:`), `extractServingSize` `\b` boundary, `processNutritionalData` zero/numeric serving handling, 9 overwritten teen (14–18) DRI values in `micronutrients.ts`, `ProgressBarFactory` zero-target & zero-value bugs, `formatters.ts` edge cases, `fileUtils`/`file/index` `.basename` matching, `DOMUtils` native `style.setProperty`/`removeProperty`, `EventManager` cleanup tracking, `FolderSuggest` live folder refresh + `change` event, and `rename.ts` folder-prefix / bare-food / directive-skip / `$`-safe replacement fixes.
- **Batch 2 (Completed):** Fixed `usda.ts` (double-scaling of Branded `foodNutrients`, 1-based pagination, per-dataType queries, `gtinUpc`, Atwater `957`/`958`/`268` calories for Foundation Foods), `openFoodFacts.ts` (removed broken v2 free-text search, kJ→kcal fallback, quality scoring, `throwOnError`), `api.ts` (RFC 5849 OAuth percent-encoding), `search.ts` (Unicode deduplication, FatSecret `food_id` IDs, Foundation micronutrients, timeout timer cleanup), `barcodeSearch.ts` (exact match, deduplicated alternatives, USDA `gtinUpc`, micronutrients), `fuseSearch.ts` (reachable `ies`/`es` variants, `<2` char guard), `I18nManager.ts` (always preload `'en'`, unified `zh*`, removed `globalThis`), and all 4 translation files (`en`, `es`, `ru`, `zh-CN` — audited to 0 missing keys).
- **Batch 3 (Completed):** Fixed `MacroService.ts` (`group:` + `meal:` support), `DataManager.ts` (full `group:`/timestamp/comment preservation, YAML escaping & single `fiber:`, OFF description fallback, removed crashing 1-arg `metadataCache.trigger('changed')`), `RefreshManager.ts` (trailing refresh queue, deduplication, disconnected renderer pruning, removed crashing `metadataCache.trigger`), `ChartManager.ts` & `visibility.ts` (per-container unique IDs, render generation guards, `content-visibility: auto` viewport + `ResizeObserver` visibility detection), `RenameWatcher.ts` (`new Notice`, revert re-entrancy guard, atomic `vault.process`, `mealTemplates` update), `IDSuggestionManager.ts` (7-day `lastWeek`), `CommandRegistrar.ts`, `RibbonManager.ts`, and `main.ts`.
- **Batch 4 (Completed):** Fixed all `macros`, `macrospc`, `macroscalc`, and `macrosmicro` processors, renderers, metrics (`MetricsCalculator`, `TotalsAndAveragesMetric`, `TrendsMetric`, `AdherenceMetric`, `RatiosMetric`), and `MetricsEditModal`.
- **Batch 5 (Completed):** Fixed `StorageService.ts` (in-place API key status banners preserving focus, `hide()` cleanup, live refreshes & `basisNote`, Developer Mode notices), all 12 UI modals (including removing stale 429-line duplicate `EditMealTemplateModal`), `BarcodeScanner.ts`, `TooltipManager.ts`, and `styles.css`.
- **Automated Unit & DOM Tests (Completed):** Aligned `jest-environment-jsdom` to v30, created `jest.config.cjs`, `src/__mocks__/obsidian.ts`, and 3 test suites (`31/31` passing) covering utils, APIs/search, managers, and metrics.
- **Final Build, Install & Live Obsidian 1.16.2 E2E Verification (Completed):**
  - `npm test`: **31/31 passed** (3/3 suites)
  - `npm run typecheck`: **0 errors**
  - `npm run lint`: **0 errors** (52 pre-existing upstream advisory warnings only)
  - `npm run build`: **Succeeded**; installed `main.js`, `manifest.json`, `styles.css` into `/home/noname/Documents/Obsidian Vault/.obsidian/plugins/macros/`.
  - Comprehensive Playwright CDP E2E suite in live Obsidian 1.16.2: **27/27 checks passed, 0 failed, 0 uncaught page errors**, with visual screenshot verification of all Settings tabs, Modals, Barcode Scanner, `macros` tables, `macrospc` pie chart, `macroscalc` trend chart, and `RenameConfirmationModal`.
  - Full test report saved to `/home/noname/Documents/macros-test-results.md`.


### 2026-12-30 01:43–02:02 — GitHub Bug Audit, Light/Dark Visual Verification & 24-Food Three-Way USDA Audit
- Checked all 16 open GitHub issues/PRs and confirmed real desktop & mobile bugs (`#10`, `#23a`, `#23b`, `#35`, `#43`, `#46`/`#47`; `#48` already fixed).
- Conducted a full 24-food three-way USDA FoodData Central audit comparing live Obsidian plugin output against official `fdc.nal.usda.gov/food-details/<id>/nutrients` web pages (headless Chrome) and direct `api.nal.usda.gov` REST API calls (`/food/<id>` + `/foods/search`).
- Discovered and fixed 7 USDA nutrient mapping/macro flaws (`#298` NLEA fat for oils, `#269.3` Foundation sugars, `#293` AOAC fiber, `#316` molybdenum, `#205.2` carbs by summation, `#959` Vitamin E, `#326`/`#325`/`#324` Vitamin D including exact `0.025 µg/IU`, `#428`/`#429` Vitamin K, and deterministic `USDA_KEY_PRIORITY` resolution).
- Fixed all remaining GitHub bugs (`#10` + 4 other Light Theme red-on-red error banners, `#23a`/`#23b` mobile tab fade & Light Theme macro pills, `#46`/`#47` unified `fiber`/`sugar`/`salt` round-trip, `#35`/`#43` pointer/mouse/touch guards & `type="button"`).
- Rebuilt, installed into Obsidian, expanded Jest tests (`33/33` passing, 0 TS/ESLint errors), passed **6/6** deep visual/negative-state/Light&Dark/kJ/round-trip E2E checks with visual screenshot verification, and re-ran the 24-food 3-way USDA audit confirming **0 discrepancies across all 24 foods** (saved to `/home/noname/Documents/macros-usda-audit.md`).


### 2026-12-30 02:58–03:16 — Zero-Fabrication Revision & Full 5-Category USDA Verification
- Audited the entire codebase for any fabricated or defaulted nutritional data following user review.
- Removed Atwater `4P + 9F + 4C` calorie synthesis and `#269`/`#269.3` sugar-to-carbs fallback in `src/core/usda.ts`.
- Eliminated all missing-to-`0` defaults across `src/core/usda.ts`, `src/core/openFoodFacts.ts`, `src/core/search.ts`, `src/core/barcodeSearch.ts`, `src/managers/DataManager.ts`, and `src/ui/live-search/LiveSearchModal.ts`:
  - Absent nutrients now write empty YAML properties (`calories:`, `protein:`, `fat:`, `carbs:`) and empty body lines (`- **Calories:**`), and are omitted from search result descriptions — never `0` and never invented `"N/A"` strings.
  - Explicit API `0` values are strictly preserved as `0` (and OFF no longer drops valid all-zero foods like sparkling water).
  - Direct per-100g USDA `foodNutrients` precision is preserved without destructive 1-decimal rounding.
- Added full support for all 5 USDA FoodData Central categories (`Foundation`, `SR Legacy`, `Survey (FNDDS)`, `Branded`, `Experimental`) including dedicated search tabs, pagination, badges, and Light/Dark chip styles.
- Expanded Jest suite to **36/36 passing** (`npm test`), **0 TS errors**, **0 ESLint errors**, built and installed into Obsidian.
- Completed a 36-food, all-5-category 3-way USDA audit (`10 Foundation`, `8 SR Legacy`, `6 Survey (FNDDS)`, `5 Experimental`, `7 Branded`): **36/36 exact Plugin vs Direct API matches**, **476/476 micronutrient matches**, strict empty-property vs explicit-`0` verification, and live partial/empty food table render check (`hasTable: true, hasNaN: false, hasFat929: true`).
- Re-ran both live Obsidian 1.16.2 E2E suites: **27/27** core E2E checks passed + **6/6** deep visual/negative-state/Light&Dark/kJ/round-trip checks passed, **0 uncaught page errors**.


### 2026-12-30 10:49–11:02 — Empty-Property Polish & Obsidian Templater Integration
- Removed all `"N/A"` placeholder strings across `src/core/usda.ts`, `src/core/openFoodFacts.ts`, `src/managers/DataManager.ts`, `src/ui/live-search/LiveSearchModal.ts`, `src/utils/parsing/index.ts`, and `src/utils/nutritionUtils.ts` (commit `6a21dcb`).
- Installed real **Templater 2.27.0** into the test vault to inspect its runtime engine and verify end-to-end live behavior.
- Built full Templater integration (`src/core/templater.ts`, `src/utils/FileSuggest.ts`, Settings → General UI, all 4 locales `en`/`es`/`ru`/`zh-CN`, and all 3 food creation paths: `LiveFoodSearchModal`, `ManualFoodEntryModal`, `DataManager`).
- Verified `let properties = { title: food.title };`, full `snake_case`/`camelCase` symmetry (`foundation_food`/`foundationFood`, etc.), and top-level access to all 33 canonical vitamins/minerals/nutrients (`food.niacin`, `food.vitaminB6`, `food.potassium`, etc.) in both Jest (`42/42` passing) and live Obsidian 1.16.2 + Templater 2.27.0 E2E (all checks passed, 0 uncaught page errors).

### 2026-12-30 12:22 — Added `water`, `ash`, and `alcohol`
- Mapped USDA `#255` (`water`), `#207` (`ash`), and `#221` (`alcohol`) across `src/utils/nutrition/micronutrients.ts`, `src/core/usda.ts`, and `src/core/templater.ts`.
- Built, installed into Obsidian, and verified live on USDA `173190` (Red Table Wine: `water: 86.5`, `ash: 0.28`, `alcohol: 10.6`) across default frontmatter, Micronutrients table, and Templater 2.27.0 (`42/42` Jest tests passing).

### 2026-12-30 12:41 — Normalized All Nutrients Strictly Per 100g
- Normalized FatSecret (`src/core/search.ts`), `DataManager`, `LiveSearchModal`, `ManualFoodEntryModal`, and USDA `labelNutrients` guard (`src/core/usda.ts`) so all saved nutrients are always per 100g (`serving_size: 100g`).
- Verified in Jest (`43/43` passing, 0 TS/ESLint errors) and live Obsidian 1.16.2 (`ManualFoodEntryModal` 50g input → 100g output; live FatSecret search 6/6 results `Per 100g`).

### 2026-12-30 12:51 — Standardized All Mass Nutrients to Grams (`g`)
- Converted all 36 micronutrients across USDA, Open Food Facts, FatSecret, Manual Food Entry, YAML frontmatter (plain decimal without scientific notation via `formatGramAmount`), and Templater `food.*` to grams (`g`), with `extractMicronutrients()` converting frontmatter grams back to display/DRI units in the Micronutrients table.
- Verified in Jest (`43/43` passing, 0 TS/ESLint errors) and live Obsidian 1.16.2 on USDA `2705964` (exact gram frontmatter + Templater + live Micronutrients table round-trip).

### 2026-12-30 14:17 — Explicit-Zero Micronutrients, Removed Redundant `serving_size`, Eliminated Scientific Notation
- Preserved explicit `0` micronutrients in default notes (matching Templater), removed non-mass guesses from USDA `convertToGrams()`, removed redundant `serving_size` from food frontmatter and adapted all readers (`processNutritionalData`, `extractMicronutrients`, `RefreshManager`) to default to 100g, and normalized negative-exponent scientific notation in Templater output to plain decimals.
- Verified in Jest (`45/45` passing, 0 TS/ESLint errors) and **15/15** live Obsidian 1.16.2 + Templater 2.27.0 checks on USDA `2705964`.

### 2026-12-30 14:21 — Concrete Per-Food Source URLs
- Wired concrete per-food URLs for USDA (`fdc.nal.usda.gov/food-details/<fdcId>/nutrients`), Open Food Facts (`world.openfoodfacts.org/product/<code>`), and FatSecret (`food_url`) into `source_url:` frontmatter, clickable markdown body links, and Templater (`food.source_url` / `food.sourceUrl`), keeping `source` as the provider name.
- Verified in Jest (`45/45` passing, 0 TS/ESLint errors) and live Obsidian 1.16.2 across all 3 APIs + Templater 2.27.0.


### 2026-12-30 15:50–16:10 — Whole-Plugin Live UI & Functionality Audit + 15 Fixes
- Conducted live Playwright CDP layout, functional, and visual screenshot audit across all 8 Settings tabs, Obsidian core Settings isolation, commands, modals, and code blocks.
- Fixed 15 real UI & functional bugs across `StorageService.ts`, `styles.css`, `CommandRegistrar.ts`, `RenameWatcher.ts`, `BarcodeUtils.ts`, `BarcodeScanner.ts`, and all 4 locale files (`en`, `es`, `ru`, `zh-CN`).
- Added unit tests for `CommandRegistrar` dynamic `developerModeEnabled` `checkCallback` and `RenameWatcher` `includeAliasesOnRename` (`50/50` Jest tests passing).
- Re-verified all 19 live Obsidian CDP checks (`19/19 PASS`, `0 FAIL`, `0 pageErrors`) and visually inspected all screenshots.

## 2026-12-31 — Duplicate food note conflict prompt & merge (`0673bcb`)
- Added `FoodConflictModal` (`src/ui/modals/FoodConflictModal.ts`) and merge engine (`src/utils/nutrition/foodNoteMerge.ts`) with three choices when saving a food note whose filename already exists in the storage folder:
  - **Cancel**: leaves the existing note untouched and keeps the naming/manual modal open.
  - **Fill missing**: writes only properties that are absent/empty (`null`, `undefined`, `""`, or missing key) in the original note and present in the new note (explicit `0`, `false`, and valid dates count as present).
  - **Update existing**: writes all present properties from the new note into the original note while preserving all other existing properties (including properties absent in the new note and custom user properties) and the original markdown body.
- Added `renderFoodNoteWithTemplater()` (`src/core/templater.ts`) to render Templater templates in memory without overwriting the existing file before merging, plus bidirectional `propertyAliases` resolution, clean empty YAML formatting (`property:` instead of `property: null`), and plain decimal output (no scientific notation).
- Wired into `LiveFoodSearchModal`, `ManualFoodEntryModal`, and `DataManager.createFoodItemCallback`, with full i18n (`en`, `es`, `ru`, `zh-CN`), unit tests (`src/__tests__/food-note-merge.test.ts` + `src/__tests__/templater.test.ts`: 5/5 suites, 60/60 tests), and live Obsidian 1.16.2 E2E verification across all three modes (real USDA API + Templater `Templates/Food.md`, manual entry, and `propertyAliases`).

## 2027-01-01 — Fix `ingredients` across sources & add Search by ID for all sources
- **Fixed `ingredients` propagation and frontmatter persistence**:
  - Created shared `usdaResultToUnified()` and `offResultToUnified()` mappers in `src/core/search.ts` so every USDA search tab, Foundation search, `loadMoreResults()`, barcode lookup, and ID lookup preserves `ingredients` and `sourceUrl`.
  - Updated `src/core/usda.ts` to extract `ingredients` from USDA Branded `ingredients` and USDA Survey (FNDDS) `finalFoodInputFoods`/`inputFoods` (ignoring Foundation analytical sample `inputFoods`).
  - Updated `src/core/openFoodFacts.ts` (`getLocalizedField` and `searchOffByCategory`) to fall back across any populated 2–3 letter language `ingredients_text_<lang>` field and request `ingredients_text`/`ingredients_text_en`/`ingredients_text_fr` on category search.
  - Updated `src/ui/live-search/LiveSearchModal.ts` and `src/managers/DataManager.ts` so default (non-Templater) YAML frontmatter also writes `ingredients:` alongside Templater `food.ingredients`.
  - Confirmed via live API probe that FatSecret `food.get.v4`/`v5` exposes no ingredients field (left empty).
- **Added Search by plain numeric ID for all sources (USDA, FatSecret, Open Food Facts)**:
  - Added `getUsdaFoodById()` (`src/core/usda.ts`, normalizing nested `/fdc/v1/food/{fdcId}` `foodNutrients` and `ingredients` across all 5 USDA data types).
  - Added `fetchFatSecretFoodById()` (`src/core/api.ts`, calling `food.get.v4` and scaling macros + micronutrients to per-100g).
  - Added `isNumericFoodId()`, `searchUsdaById()`, `searchFatSecretById()`, `searchOpenFoodFactsById()`, and `searchById()` (`src/core/search.ts`) and wired them into `LiveSearchModal.ts` (queries the active tab's source, or all enabled sources on the **All** tab).
- **Verification**: `npm run typecheck` (0 errors), `npm run lint` (0 errors), `npm test` (5/5 suites, 64/64 tests), `npm run build`, vault install, and live Obsidian 1.16.2 E2E verification across USDA Branded/Survey/Foundation IDs, FatSecret ID, and Open Food Facts ID.


### 2027-01-01 — Full-Codebase 5-Subsystem Audit & All 86 Bugs Fixed + Verified
- Conducted a complete 5-subsystem line-by-line audit of the entire codebase (API & Search, Frontmatter/Templater/Merge/Nutrition Utils, UI Modals, Managers/Settings/Rename/Tooltips/i18n, Processors/Metrics/Charts) plus live USDA, Open Food Facts, and FatSecret API probes.
- Fixed all **86 verified bugs** across 60+ TypeScript files and `Templates/Food.md` while strictly honoring zero fabricated data, omitting `serving_size` from frontmatter & Settings Property Aliases, and avoiding unrequested UI extras:
  - **Stage 1 (API, Search, Barcode)**: Hardened `openFoodFacts.ts`, `usda.ts`, `api.ts`, `search.ts`, `barcodeSearch.ts`, `fuseSearch.ts`, `APIService.ts`, `BarcodeScanner.ts`, `BarcodeUtils.ts`.
  - **Stage 2 (Frontmatter, Templater, Merge, Nutrition)**: Hardened `parsing/index.ts`, `nutrition/index.ts`, `micronutrients.ts`, `propertyAliases.ts`, `foodNoteMerge.ts`, `templater.ts`, `energyUtils.ts`, `formatters.ts`, `Templates/Food.md`, and deduplicated legacy utility wrappers into thin re-exports.
  - **Stage 3 (UI Modals)**: Hardened `LiveSearchModal.ts`, `EditMealTemplateModal.ts`, `ManualFoodEntryModal.ts`, `AddToMacrosModal.ts`, `AddMealTemplateModal.ts`, `AddFoodToMealModal.ts`, `CustomServingSizeModal.ts`, `CommentModal.ts`, `ContextMenuManager.ts`, `TimestampModal.ts`, `ToleranceModal.ts`, `RenameConfirmationModal.ts`, `FoodEntrySelectionModal.ts`, `FoodSearchModal.ts`, `FoodResultsModal.ts`, `FoodConflictModal.ts`, `ui/index.ts`.
  - **Stage 4 (Managers, Lifecycle, Settings, Rename, Tooltips, i18n)**: Hardened `DataManager.ts`, `rename.ts`, `RenameWatcher.ts`, `TooltipManager.ts`, `main.ts`, `ManagerRegistry.ts`, `PluginBootstrap.ts`, `MacroService.ts`, `RefreshManager.ts`, `ChartManager.ts`, `IDSuggestionManager.ts`, `CommandRegistrar.ts`, `MacrosState.ts`, `settingsSchema.ts`, `StorageService.ts`, `I18nManager.ts`, and `es.ts`/`ru.ts`/`zh-CN.ts`.
  - **Stage 5 (Processors, Metrics, Charts)**: Hardened all `macros`, `macroscalc`, `macrosmicro`, `macrospc` processors & built-in metrics, `RowRenderer.ts`, `GroupRenderer.ts`, `ChartLoader.ts`, `charts/index.ts`, `chartUtils.ts`, `progress-bars.ts`, `visibility.ts`.
- Added regression unit tests in `src/__tests__/audit-regressions.test.ts` and updated existing test expectations for the new stricter behavior.
- Verified with `npm run typecheck` (0 errors), `npm run lint` (0 errors), `npm test` (6/6 suites, 76/76 tests passing), production build (`ec9744689c2151a6da03e4970217b660f433746ae4ab6fcaf644b0576dc14478`), vault installation, and 18/18 live Obsidian 1.16.2 CDP E2E checks (0 uncaught errors).


### 2027-01-01 — YAML List Format for `ingredients` Across All Sources
- Changed `ingredients` type from `string | undefined` to `string[] | undefined` across `usda.ts`, `openFoodFacts.ts`, `search.ts`, `barcodeSearch.ts`, `templater.ts`, `LiveSearchModal.ts`, `DataManager.ts`, and `Templates/Food.md`.
- List-returning APIs (USDA Survey (FNDDS) `finalFoodInputFoods`/`inputFoods`, Open Food Facts `ingredients[]`) emit multi-item YAML lists; string-returning APIs (USDA Branded `ingredients`, OFF `ingredients_text`-only fallback) emit 1-item YAML lists; absent ingredients remain empty.
- Verified with `npm run typecheck` (0 errors), `npm run lint` (0 errors), `npm test` (6/6 suites, 76/76 passing), production build (`f43fc6f4d23c3ad5007e62370e69dfc045b620c4379934256cd94c70bc171763`), vault install, and live Obsidian 1.16.2 E2E verification across USDA Survey, USDA Branded, Open Food Facts, and USDA Foundation (both default & Templater `Food.md`).


### 2027-01-01 — Caffeine Support (`60c1f75`) & 5-Chunk Independent Post-Fix Code Review
- **Added full `caffeine` support (`60c1f75`)**:
  - Defined `caffeine` in `src/utils/nutrition/micronutrients.ts` (`unit: 'mg'`, `category: 'other'`, `isLimit: true`, FDA/EFSA daily limits: 400 mg adults, 200 mg pregnancy/lactation, 100 mg teens).
  - Mapped across all 3 APIs: USDA `#262` (`src/core/usda.ts`), Open Food Facts `caffeine` (`src/core/openFoodFacts.ts`), FatSecret `caffeine` (`src/core/api.ts`), plus Templater `FoodTemplateContext` (`src/core/templater.ts`) and `/home/noname/Documents/Obsidian Vault/Templates/Food.md`.
  - Updated property reference (`ai-logs/macros-properties-and-templater-reference.md`), added unit tests (`src/__tests__/audit-regressions.test.ts`: 6/6 suites, 77/77 passing), built & installed into Obsidian (`main.js` SHA-256 `8362f1785987e098ca03046fc75558f199c6fca1c32461f0c49c1f946eb649a8`).
- **Completed 5-chunk independent post-fix code review (all Gemini reviewers)** across the full codebase (`6990e64..60c1f75`), persisted in `ai-logs/macros-post-fix-review.md`:
  - Found **39 raw / 38 unique verified bugs** (0 Critical, **13 High**, **15 Medium**, **10 Low**) across all 5 subsystems.
- **Fixed all 38 findings + completed Round-2 independent Gemini verification review**:
  - Fixed all 38 issues across 26 source files (`openFoodFacts.ts`, `usda.ts`, `api.ts`, `barcodeSearch.ts`, `search.ts`, `BarcodeScanner.ts`, `formatters.ts`, `templater.ts`, `foodNoteMerge.ts`, `micronutrients.ts`, `FoodResultsModal.ts`, `LiveSearchModal.ts`, `ManualFoodEntryModal.ts`, `FoodEntrySelectionModal.ts`, `ContextMenuManager.ts`, `AddToMacrosModal.ts`, `EditMealTemplateModal.ts`, `AddMealTemplateModal.ts`, `AddFoodToMealModal.ts`, 6 small modals, `DataManager.ts`, `StorageService.ts`, `PluginBootstrap.ts`, `TooltipManager.ts`, `ChartManager.ts`, `RefreshManager.ts`, `parsing/index.ts`, `utils/index.ts`, `group-utils.ts`, `micronutrient-aggregate.ts`, `macrosmicro/aggregate.ts`, `TableRenderer.ts`, `RowRenderer.ts`, `GroupRenderer.ts`, `MacrosCalcRenderer.ts`, `macroscalc/index.ts`).
  - Added 9 new regression test groups to `src/__tests__/audit-regressions.test.ts` (total **86/86 passing**).
  - Ran 2 independent Gemini Round-2 verification reviewers:
    - Chunks 1–3 (`23/23`): **`VERDICT: CLEAN (0 issues found)`**.
    - Chunks 4–5 (`16/16`): caught 2 remaining edge cases in Chunk 5 (identical duplicate `meal:`/`group:` headers without timestamps; interleaved `//`/`#` comments during meal/group deletion); fixed both + added regression test -> re-verified **`VERDICT: CLEAN (0 issues found)`**.
  - Verified with `typecheck` (0 errors), `lint` (0 errors), Jest (**6/6 suites, 86/86 passed**), production build & vault install (SHA-256 `3c3e7e3f4f95bb7067cc0b8faab9dec2dc0733d4c4c7f54cffaae2595fb7e728`), and live Obsidian 1.16.2 E2E (**9/9 passed, 0 uncaught errors**).
