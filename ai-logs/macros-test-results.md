# Macros Plugin — Verification & Test Results

- **Date:** 2026-12-30
- **Repository:** `/home/noname/Documents/macros`
- **Branch:** `fix/plugin-repair-and-testing`
- **Plugin Version:** `2.7.1`
- **Installed Vault Path:** `/home/noname/Documents/Obsidian Vault/.obsidian/plugins/macros`
- **Obsidian Runtime:** Obsidian 1.16.2 (Electron 45.3.4 / Chromium 156.0.8078.100, Linux aarch64)

---

## 1. Static Analysis & Build Verification

| Check | Command | Result |
|---|---|---|
| TypeScript Typecheck | `npm run typecheck` | **PASS** — 0 errors |
| ESLint (`eslint-plugin-obsidianmd` + Prettier) | `npm run lint` | **PASS** — 0 errors (52 pre-existing upstream warnings) |
| Production Bundle (`esbuild`) | `npm run build` | **PASS** — generated `main.js` (1.4 MB) |
| i18n Key Coverage Audit (`en`, `es`, `ru`, `zh-CN`) | Custom AST/key audit script | **PASS** — 0 missing keys across all 4 locales |

---

## 2. Automated Jest Unit & DOM Test Suite (`npm test`)

**Result:** **3/3 suites passed, 36/36 tests passed, 0 failed**

### `src/__tests__/utils.test.ts` (13 tests)
- `parseMacroFoodLine`: parses `food:qty @HH:MM // comment`, ignores colons in timestamps & comments on bare lines, handles food names containing colons.
- `extractServingSize` & `formatServing`: word-boundary `\b` prevents `"1 glass"` from matching `"1g"`.
- `processNutritionalData`: accepts numeric YAML `serving_size: 100`; rejects `<= 0` serving sizes (no `Infinity`/`NaN`).
- `micronutrients`: preserves teen (14–18) DRI values (`phosphorus` 1250mg, `copper` 890µg, `biotin` 25µg, `zinc` 9mg) and converts `copper` mg → µg.
- `ProgressBarFactory` & `formatters`: `target <= 0` renders 0% with no overflow badge; `0g` doesn't get 5px micro-bar; `remaining === 0` tooltip does not say `"Over"`.
- `findMatchingFoodFile` & `rename.ts`: basename matching without broken `/.md$/`, `isPathInFolder()` root & sibling prefix isolation, `replaceFoodNameInLine()` preserving bare lines, timestamps, comments, `$` tokens, and skipping `id:`/`meal:`/`group:` directives.

### `src/__tests__/apis-and-search.test.ts` (13 tests)
- `src/core/usda.ts`: Branded `foodNutrients` NOT double-scaled, 1-based `pageNumber`, `dataTypes` filter, `gtinUpc` captured; per-serving `labelNutrients` scaled to 100g; Foundation Foods calories extracted from Atwater `957`/`958` & kJ `268`; `#298` NLEA fat & micronutrients mapped WITHOUT fabricating missing calories/protein/carbs or leaking `#269.3` sugars into carbs; `Survey (FNDDS)` explicit `0` carbs preserved; `Experimental` 0-nutrient records keep all 4 macros `undefined`.
- `src/core/openFoodFacts.ts`: `energy-kj_100g / 4.184` fallback, `0`-valued macros scored accurately (`dataQuality: 'high'`), `throwOnError` propagates failures, missing macros stay `undefined`, explicit all-zero items (e.g., sparkling water) are NOT dropped.
- `src/core/api.ts` & `src/core/search.ts`: RFC 5849 OAuth percent-encoding for `! ' ( ) *`, FatSecret unique `fs_<food_id>`, `searchFoundationFoodsOnly` micronutrients preserved, Unicode-aware deduplication preserving Cyrillic names (`Творог` & `Сметана`).
- `src/core/barcodeSearch.ts` & `src/core/fuseSearch.ts`: exact barcode match requirement (never returns unrelated `searchResults[0]`), reachable `ies`/`es` search variants, `< 2` char Fuse query returns `[]`.

### `src/__tests__/managers-and-metrics.test.ts` (10 tests)
- `DataManager.updateMacrosCodeBlock()`: preserves `group:`, `meal:`, `@HH:MM`, and `// comments` when adding items (never corrupts into `group:0g`).
- `DataManager.createFoodItemCallback()`: emits empty YAML properties (`calories:`, `protein:`, `carbs:`) and empty body lines (`- **Calories:**`) when absent from API (never `0` or `"N/A"`), and preserves explicit `0` (`carbs: 0`).
- `MacroService.calculateMacrosFromLinesAsync()`: accurately totals foods inside both `group:` and `meal:` sections with timestamps and comments.
- `MetricsCalculator.calculateStreak()`: enforces consecutive calendar days across date gaps.
- `TotalsAndAveragesMetric`: divides averages by active logged days (`breakdown.length`), not unlogged `dateIds`.
- `TrendsMetric`: handles `< 2` days gracefully and computes 2-day rolling average for 2 days.

---

## 3. Live End-to-End Verification in Obsidian 1.16.2 (Playwright CDP)

**Result:** **27/27 checks passed, 0 failed, 0 uncaught page errors**

| # | Area & Check | Result | Key Verified Output |
|---|---|---|---|
| 1 | Plugin reload & initialization | PASS | v2.7.1 loaded cleanly, all 3 APIs enabled |
| 2 | Settings navigation tabs | PASS | All 8 tabs rendered (`General`, `Display`, `Food sources`, `Meal templates`, `Food tolerances`, `Micronutrients`, `Advanced`, `Support`) |
| 3 | Settings → General | PASS | 6 inputs, 4 dropdowns rendered |
| 4 | Settings → Display | PASS | Live 300×300 Chart.js preview painted non-blank, 3 color pickers, 3 sortable tabs |
| 5 | Settings → Food sources (focus fix) | PASS | Typing/deleting in API key input preserves exact DOM node & focus |
| 6 | Settings → Food sources (live APIs) | PASS | USDA (`Test connection successful!`), FatSecret (`Test connection successful!`), Open Food Facts (`Found 5 results`) |
| 7 | Settings → Meal templates | PASS | Created `E2E Breakfast`; Edit → Remove → Cancel rolled back cleanly without persisting |
| 8 | Settings → Food tolerances | PASS | Tab rendered cleanly |
| 9 | Settings → Micronutrients | PASS | Age `30 → 16` updated DRI note live (`Males 19–30 years` → `Males 14–18 years`) |
| 10 | Settings → Advanced | PASS | Developer mode notices show `Enabled`/`Disabled` + banner toggles live |
| 11 | Settings → Support | PASS | Support links rendered (3 links) |
| 12 | Ribbon icon (`apple`) | PASS | Opens `FoodEntrySelectionModal` cleanly |
| 13 | `ManualFoodEntryModal` | PASS | kJ auto-calc (`208 kcal → 870.3 kJ`), `Add & continue` shows Added items list, Micronutrient `Add` button untouched, both `.md` files saved |
| 14 | `LiveFoodSearchModal` | PASS | `display: block` inline highlights (no word splitting), USDA Foundation `Apples, fuji` shows exact `64.7kcal`, all 8 tabs (incl. all 5 USDA categories) tested, new query `banana` after `apple` not blocked by Fuse |
| 15 | `BarcodeScannerModal` UI | PASS | Renders Camera status, Upload image, Enter manually, Cancel immediately without blocking |
| 16 | `BarcodeScannerModal` image decode | PASS | Decoded synthetic EAN-13 `3017620422003` PNG via ZXing → found **Nutella (Ferrero)** via Open Food Facts |
| 17 | Saved OFF food YAML | PASS | `calories: 539`, `protein: 6.3`, single `fiber: 3.4` key, escaped `brands: "Ferrero: \"Nutella\""` |
| 18 | `macros` code block rendering | PASS | Renders `meal:`, `group:`, foods, summary dashboard, timestamps, comments, `+` button |
| 19 | `AddToMacrosModal` | PASS | Adds `Brown Rice:100g` while preserving `group: Post Workout @18:00 // gym day`, `- E2E Manual Salmon:150g @18:05 // grilled`, `E2E Manual Oats:80g @08:30 // breakfast` (no `group:0g`) |
| 20 | Inline serving edit inside `group:` | PASS | Updated `E2E Manual Salmon:150g` → `180g` while preserving `@18:05 // grilled` |
| 21 | `ContextMenuManager` (multi-block) | PASS | Added comment to Day 2 only (`Comment added successfully`); added tolerance with default Mild severity (`Food tolerance added successfully`) |
| 22 | `macrospc` pie chart | PASS | 320×320 Chart.js pie chart painted non-blank (`1543.1 kcal`, 51% P / 14% F / 35% C), visually verified |
| 23 | `macroscalc` dashboard & trend chart | PASS | 698×350 multi-axis Chart.js line chart painted non-blank + `MetricsEditModal` persisted cleanly, visually verified |
| 24 | `RenameWatcher` & `RenameConfirmationModal` | PASS | Preview accurate; Cancel reverted file without modal loop; `Replace all` updated `E2E Manual Oats` → `E2E Rolled Oats` preserving `:80g @08:30 // breakfast` |
| 25 | `IDSuggestionManager` ("Last week") | PASS | Generates exact 7 non-overlapping days (`2026-12-17`..`2026-12-23`) |
| 26 | Command `macros:force-reload` | PASS | Executed cleanly with 0 page errors |
| 27 | Session stability | PASS | **0 uncaught page errors** across entire session |


---

## 4. Deep Visual, Negative-State, Light/Dark Theme & Round-Trip Verification

**Result:** **6/6 checks passed, 0 failed, 0 uncaught page errors** (all 8 Light & Dark Theme screenshots visually inspected)

| # | Check | Result | Verified Detail |
|---|---|---|---|
| 1 | Issue #10: `ManualFoodEntryModal` duplicate-food error in Light & Dark Theme | PASS | Visible `"A food item named \"Chicken Breast\" already exists"` (`rgba(233, 49, 71, 0.12)` bg, `rgb(233, 49, 71)` text) |
| 2 | Issue #23b: `AddToMacrosModal` macro pills in Light & Dark Theme + `type="button"` | PASS | All 4 macro pills translucent `rgba(..., 0.15)` with crisp text & borders; 0 action buttons missing `type="button"` |
| 3 | `TimestampModal` negative validation (`99:99`) + `Now` button | PASS | Rejected invalid time (`Please enter a valid time in HH:MM format`); `Now` populated live `HH:MM` |
| 4 | Issue #46/#47: `fiber`/`sugar`/`salt` canonical YAML + Micronutrients table round-trip | PASS | `fiberCount=1, sugarCount=1, sugarsPluralCount=0, saltCount=1`; live table rendered `Fiber 2.25 g`, `Sugar 6.1 g`, `Salt 0.42 g` |
| 5 | Energy unit `kJ` mode across `macros` & `macroscalc` | PASS | Exact single `kcal * 4.184` conversion (`chartKjVals: [4372.7, 2083.6]`, no double conversion) |
| 6 | Session stability (Light + Dark theme switches) | PASS | 0 uncaught page errors |

---

## 5. USDA FoodData Central 36-Food, All-5-Category Three-Way Audit

**Result:** **36/36 foods across all 5 USDA categories (`10 Foundation`, `8 SR Legacy`, `6 Survey (FNDDS)`, `5 Experimental`, `7 Branded`) matched Direct USDA API 100% — 0 discrepancies, 476/476 micronutrient matches, strict empty YAML properties for absent nutrients, explicit `0` preserved, and live partial/empty food table render check passed (`hasNaN: false`).**  
Full 36-food 3-way table and findings logged in `/home/noname/Documents/macros-usda-audit.md`.


---

## 6. Obsidian Templater 2.27.0 Live Integration Verification

- **Jest Unit Suite (`src/__tests__/templater.test.ts`):** **6/6 tests passed** (total Jest: **4/4 suites, 42/42 tests passed**), including full `snake_case`/`camelCase` symmetry (`foundation_food`/`foundationFood`, `serving_size_grams`/`servingSizeGrams`, `vitamin_c`/`vitaminC`, `vitamin_b6`/`vitaminB6`, `pantothenic_acid`/`pantothenicAcid`, `saturated_fat`/`saturatedFat`, `added_sugar`/`addedSugar`) and top-level `niacin`/vitamins/minerals.
- **Live Obsidian 1.16.2 + Templater 2.27.0 E2E (`e2e_templater.mjs`):** **All checks passed, 0 uncaught page errors:**
  - Settings → General → Templater integration detected Templater 2.27.0, toggled on cleanly, preserved focus while typing in `FileSuggest`, displayed/cleared missing-file validation warning live, and persisted settings.
  - `LiveFoodSearchModal` + `let properties = { title: food.title, ... };` + `tp.date.now("YYYY-MM-DD")`:
    - Fuji Apple (`1750340`): `title: TP Fuji Apple`, `calories: 64.7`, `protein: 0.148`, `foundation_food: true`, `foundationFood: true`, `potassium: 104`, `niacin: 0.0906`, `vitaminB6: 0.0354`.
    - Partial Olive Oil (`1750351`): empty `calories:`, `protein:`, `carbs:`, `niacin:`, `vitaminB6:`, `fat: 92.9`, zero `"N/A"`.
    - Survey (FNDDS) Rotisserie Chicken (`2705964`): `niacin: 9.634`, `vitaminB6: 0.314`, explicit `carbs: 0`, empty `foundation_food:`/`foundationFood:`.
  - `ManualFoodEntryModal` + direct `await app.fileManager.processFrontMatter(tp.config.target_file, (fm) => Object.assign(fm, properties))`: preserved both generated frontmatter and rendered body (`# TP Manual Oats`, `Source: manual_entry`).
  - `DataManager.createFoodItemCallback()`: rendered via Templater preserving explicit `carbs: 0`.


---

## 7. Whole-Plugin Live UI & Functionality Verification (`2026-12-30`)

- **Jest Unit Suite (`npm test`):** **50/50 passed** (`4/4` suites) — added coverage for `propertyAliases`, dynamic `developerModeEnabled` command `checkCallback`, and `includeAliasesOnRename` frontmatter updates.
- **Live Obsidian 1.16.2 CDP Re-Verification (`verify_all_fixes_live.mjs`):** **19/19 passed, 0 failed, 0 uncaught page errors:**
  - All 8 Settings tabs (`General`, `Display`, `Food sources`, `Meal templates`, `Food tolerances`, `Micronutrients`, `Advanced`, `Support`): full ~600px width, 0 crushed labels, 0 overflows, visually verified.
  - Zero scroll jumps on Macro Template preset (`scroll 719->719`), Open Food Facts toggle (`scroll 1390->1390`), and Micronutrient per-row reset (`scroll 760->760`).
  - `SortableTabOrder` Move Down / Move Up reordering verified (`["meals","foods","group"] -> ["foods","meals","group"] -> ["meals","foods","group"]`).
  - `Food Tolerances` Add + Edit flow via `ToleranceModal` verified.
  - `Developer mode` dynamic command availability (`off=false -> on=true`) verified.
  - `Support` tab clean Buy Me a Coffee link (0 broken iframes) verified.
  - Obsidian core General Settings CSS isolation (`fontStyle: "normal"`) verified.
  - `FoodEntrySelectionModal` side-by-side cards, `LiveFoodSearchModal` zero highlight word gap (`paddingLeft: 0px`), and `BarcodeScannerModal` Linux instructions + clean button bar verified.


---

## 8. Full-Codebase Audit Verification (`2027-01-01`)

- **TypeScript (`npm run typecheck`):** **0 errors**
- **ESLint (`npm run lint`):** **0 errors** (60 pre-existing upstream sentence-case/deprecation warnings, 0 new warnings)
- **Jest Unit Suite (`npm test`):** **6/6 suites, 76/76 tests passed**, including new `src/__tests__/audit-regressions.test.ts` covering `parseGrams`/`parseStrictServingGrams`, `sanitizeFoodFileName`, `parseMacroFoodLine`, `mergeMacroLines`, `default_serving_size` + `kj` fallback + explicit micronutrient units, infant DRI mapping, `mergeFoodNoteFile` invalid-YAML abort & camelCase/snake_case equivalence groups, GTIN-14/UPC-E checksum validation, `parseFatSecretDescriptionGrams`, `generateSearchVariants`, CRLF/exact-fence rename scanning, and `MacroService` `*` bullets/unnamed sections/comments.
- **Production Build & Vault Install:**
  - `main.js` SHA-256: `ec9744689c2151a6da03e4970217b660f433746ae4ab6fcaf644b0576dc14478` (verified identical in `/home/noname/Documents/Obsidian Vault/.obsidian/plugins/macros/main.js`).
- **Live Obsidian 1.16.2 CDP E2E Verification (`e2e_audit_verify.mjs`):** **18/18 passed, 0 failed, 0 uncaught page errors:**
  1. Plugin cleanly disabled & re-enabled in Obsidian 1.16.2 (`v2.7.1`, USDA + FatSecret + Templater available).
  2. `LiveFoodSearchModal` opened with `All` tab + all 5 USDA tabs + Open Food Facts + FatSecret.
  3. Live USDA Branded ID `2511625` (`OREO CEREAL`) lookup verified.
  4. Live USDA Foundation ID `1750340` (`Apples, fuji, with skin, raw`) lookup verified.
  5. Live Open Food Facts barcode `3017620422003` (`Nutella`, `Grade E`, `NOVA 4`) lookup verified.
  6. Live FatSecret ID `4346687` (`Chocolate Sandwich Cookies`) lookup verified.
  7. Default frontmatter creation verified (`kj`, `brand`, `categories`, `ingredients`, quoted `source_url`, plain decimal `vitamin_b12`, explicit `fiber: 0`, no `serving_size`).
  8. Templater `Templates/Food.md` creation verified (no `globalThis.food` leak, populated `categories`, empty `ingredients:`, no `: null`, no scientific notation in YAML).
  9. Empty `macrospc` container registered for live refresh before data existed.
  10. Bare food line (`E2E Yogurt`) in `macros` table rendered `default_serving_size` (`150 g`) and `kj -> kcal` (`150.0 kcal`, `15.0 g` protein).
  11. Initially empty `macrospc` block auto-refreshed into a live rendered pie chart `<canvas>` once food was added.
  12. `macrosmicro` block rendered scaled calcium (`180 mg`).
  13. `macroscalc` block rendered summary & breakdown for `e2e-live-audit`.
  14. `RenameWatcher` updated CRLF `macros` block (`E2E Yogurt -> E2E Greek Yogurt`), preserved CRLF endings, and migrated `foodTolerances` (`e2e yogurt -> e2e greek yogurt`).
  15. Obsidian 1.16.2 Settings window rendered all 8 tabs cleanly (`general`, `display`, `food-sources`, `meal-templates`, `food-tolerances`, `micronutrients`, `advanced`, `support`).
  16. Property Aliases included `kj` and omitted redundant `serving_size`.
  17. `EditMealTemplateModal` displayed orphaned/missing meal items as `(missing)` and allowed removing them while keeping Save enabled.
  18. Zero uncaught page errors across the entire run; all temporary files deleted and `data.json` restored cleanly.


---

## 9. YAML List `ingredients` Verification (`2027-01-01`)

- **TypeScript / ESLint / Jest**: `0` TS errors, `0` ESLint errors, **6/6 suites, 76/76 tests passed**.
- **Production Build & Vault Install**: `main.js` SHA-256 `f43fc6f4d23c3ad5007e62370e69dfc045b620c4379934256cd94c70bc171763` (verified identical in vault).
- **Live Obsidian 1.16.2 E2E Verification**:
  - USDA Survey (FNDDS) `2705787` (Default & Templater): multi-item YAML list (`Sauce, pasta, spaghetti/marinara, ready-to-serve`, `Cheese, mozzarella, low moisture, part-skim`).
  - USDA Branded `2511625` (Default & Templater): 1-item YAML list (`- "CORN FLOUR, SUGAR, ..."`).
  - Open Food Facts `3017620422003` (Templater): 7-item YAML list (`sugar`, `palm oil`, `HAZELNUTS`, `skimmed MILK powder`, `low-fat cocoa`, `lecithins`, `vanillin`).
  - USDA Foundation `1750340` (Templater): empty `ingredients:`.

---

## 10. Post-Fix Review Remediation & Round-2 Independent Verification (`2027-01-01`)

- **TypeScript (`npm run typecheck`):** **0 errors**
- **ESLint (`npm run lint`):** **0 errors** (60 pre-existing upstream sentence-case/deprecation warnings, 0 new warnings)
- **Jest Unit Suite (`npm test`):** **6/6 suites, 86/86 tests passed** (added regression tests for OFF `energy_100g` kJ & `alcohol_unit`, USDA empty-`foodNutrients` `labelNutrients` fallback & negative-value rejection, UPC-E/GTIN-14 barcode expansion, `"off"` word-boundary dedupe, Russian canonical `getCurrentEnergyUnitString()` & invalid date header, Templater shared `ingredients` reference & CRLF scientific notation, `foodNoteMerge` array deep equality / invalid incoming YAML / transitive aliases, pediatric `caffeine` fallback, `DataManager` non-mass FatSecret serving clearing / comment preservation / CRLF preservation / concurrent queue push, `*` bullet aggregation, identical duplicate meal editing/deletion, and meal deletion with interleaved comments).
- **Production Build & Vault Install:**
  - `main.js` SHA-256: `3c3e7e3f4f95bb7067cc0b8faab9dec2dc0733d4c4c7f54cffaae2595fb7e728` (verified identical in `/home/noname/Documents/Obsidian Vault/.obsidian/plugins/macros/main.js`).
- **Live Obsidian 1.16.2 CDP E2E Verification (`e2e_round2_verify.cjs`):** **9/9 passed, 0 failed, 0 uncaught page errors:**
  1. Plugin cleanly disabled & reloaded with new build.
  2. `macros` block rendered single macros table + inline micronutrients table from `*` bullets + `//` and `#` comments (`400 kcal`, `160 mg` caffeine).
  3. `macrospc` block rendered live pie chart `<canvas>`.
  4. `macroscalc` block rendered single dashboard (zero duplicate DOM) with `400 kcal`.
  5. Russian locale + `energyUnit: 'kJ'` converted `400 kcal → 1673.6 кДж` cleanly in `macroscalc` with 1 dashboard after live refresh.
  6. `LiveFoodSearchModal` opened cleanly; clearing search input prevented selecting invisible stale results via `ArrowDown` + `Enter`.
  7. Settings tab mounted and closed cleanly (debounced savers cleaned up).
  8. Zero uncaught page errors across the entire run.
- **Independent Round-2 Verification Review (all Gemini):**
  - Chunks 1–3 (`23/23` findings): **`VERDICT: CLEAN (0 issues found)`**.
  - Chunks 4–5 (`16/16` findings, after fixing 2 subtle Chunk-5 edge cases caught on first pass): **`VERDICT: CLEAN (0 issues found)`**.
