# Macros Plugin — Complete Properties & Templater Reference

- **Generated:** 2026-12-30
- **Branch / Commit:** `fix/plugin-repair-and-testing` (`fed2ce2`)
- **Units:**
  - All mass nutrients (macronutrients, vitamins, minerals, other tracked nutrients) are stored **per 100g** in **grams (`g`)** using plain decimal numbers (never scientific notation).
  - Energy (`calories`) is stored **per 100g** in **kilocalories (`kcal`)** (`kj` in `kJ` for manual entry only).
  - Missing/unreported nutrients are `undefined` in Templater and empty (`property:`) or omitted in frontmatter; explicit API `0` stays `0`.
- **Templater access:** Every Templater property below is available both as `food.<prop>` (direct variable inside `<%* ... %>` / `<% ... %>`) and as `tp.food.<prop>`.

---

## 1. Core Macronutrients & Energy

| Frontmatter Property | Templater (`snake_case`) | Templater (`camelCase`) | Type                  | Unit        | Read by Plugin? | Notes                                    |
| -------------------- | ------------------------ | ----------------------- | --------------------- | ----------- | --------------- | ---------------------------------------- |
| `calories`           | `food.calories`          | `food.calories`         | `number \| undefined` | kcal / 100g | Yes             | Empty (`calories:`) when absent from API |
| `kj`                 | `food.kj`                | `food.kj`               | `number \| undefined` | kJ / 100g   | No              | Written only by Manual Food Entry        |
| `protein`            | `food.protein`           | `food.protein`          | `number \| undefined` | g / 100g    | Yes             | Empty (`protein:`) when absent from API  |
| `fat`                | `food.fat`               | `food.fat`              | `number \| undefined` | g / 100g    | Yes             | Empty (`fat:`) when absent from API      |
| `carbs`              | `food.carbs`             | `food.carbs`            | `number \| undefined` | g / 100g    | Yes             | Empty (`carbs:`) when absent from API    |

---

## 2. Vitamins (14 Canonical Keys — Stored in Grams `g` per 100g)

All 14 are also accessible inside `food.micronutrients.<snake_case_key>`.

| Frontmatter Property | Templater (`snake_case`) | Templater (`camelCase`) | Nested Map | Type | Frontmatter Unit | Table Display Unit | Read by Plugin? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `vitamin_a` | `food.vitamin_a` | `food.vitaminA` | `food.micronutrients.vitamin_a` | `number \| undefined` | g | µg | Yes |
| `vitamin_c` | `food.vitamin_c` | `food.vitaminC` | `food.micronutrients.vitamin_c` | `number \| undefined` | g | mg | Yes |
| `vitamin_d` | `food.vitamin_d` | `food.vitaminD` | `food.micronutrients.vitamin_d` | `number \| undefined` | g | µg | Yes |
| `vitamin_e` | `food.vitamin_e` | `food.vitaminE` | `food.micronutrients.vitamin_e` | `number \| undefined` | g | mg | Yes |
| `vitamin_k` | `food.vitamin_k` | `food.vitaminK` | `food.micronutrients.vitamin_k` | `number \| undefined` | g | µg | Yes |
| `thiamin` | `food.thiamin` | `food.thiamin` | `food.micronutrients.thiamin` | `number \| undefined` | g | mg | Yes |
| `riboflavin` | `food.riboflavin` | `food.riboflavin` | `food.micronutrients.riboflavin` | `number \| undefined` | g | mg | Yes |
| `niacin` | `food.niacin` | `food.niacin` | `food.micronutrients.niacin` | `number \| undefined` | g | mg | Yes |
| `vitamin_b6` | `food.vitamin_b6` | `food.vitaminB6` | `food.micronutrients.vitamin_b6` | `number \| undefined` | g | mg | Yes |
| `folate` | `food.folate` | `food.folate` | `food.micronutrients.folate` | `number \| undefined` | g | µg | Yes |
| `vitamin_b12` | `food.vitamin_b12` | `food.vitaminB12` | `food.micronutrients.vitamin_b12` | `number \| undefined` | g | µg | Yes |
| `pantothenic_acid` | `food.pantothenic_acid` | `food.pantothenicAcid` | `food.micronutrients.pantothenic_acid` | `number \| undefined` | g | mg | Yes |
| `biotin` | `food.biotin` | `food.biotin` | `food.micronutrients.biotin` | `number \| undefined` | g | µg | Yes |
| `choline` | `food.choline` | `food.choline` | `food.micronutrients.choline` | `number \| undefined` | g | mg | Yes |

---

## 3. Minerals (13 Canonical Keys — Stored in Grams `g` per 100g)

All 13 are also accessible inside `food.micronutrients.<snake_case_key>`.

| Frontmatter Property | Templater (`snake_case`) | Templater (`camelCase`) | Nested Map | Type | Frontmatter Unit | Table Display Unit | Read by Plugin? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `calcium` | `food.calcium` | `food.calcium` | `food.micronutrients.calcium` | `number \| undefined` | g | mg | Yes |
| `iron` | `food.iron` | `food.iron` | `food.micronutrients.iron` | `number \| undefined` | g | mg | Yes |
| `magnesium` | `food.magnesium` | `food.magnesium` | `food.micronutrients.magnesium` | `number \| undefined` | g | mg | Yes |
| `phosphorus` | `food.phosphorus` | `food.phosphorus` | `food.micronutrients.phosphorus` | `number \| undefined` | g | mg | Yes |
| `potassium` | `food.potassium` | `food.potassium` | `food.micronutrients.potassium` | `number \| undefined` | g | mg | Yes |
| `sodium` | `food.sodium` | `food.sodium` | `food.micronutrients.sodium` | `number \| undefined` | g | mg | Yes *(isLimit)* |
| `zinc` | `food.zinc` | `food.zinc` | `food.micronutrients.zinc` | `number \| undefined` | g | mg | Yes |
| `copper` | `food.copper` | `food.copper` | `food.micronutrients.copper` | `number \| undefined` | g | µg | Yes |
| `manganese` | `food.manganese` | `food.manganese` | `food.micronutrients.manganese` | `number \| undefined` | g | mg | Yes |
| `selenium` | `food.selenium` | `food.selenium` | `food.micronutrients.selenium` | `number \| undefined` | g | µg | Yes |
| `iodine` | `food.iodine` | `food.iodine` | `food.micronutrients.iodine` | `number \| undefined` | g | µg | Yes |
| `chromium` | `food.chromium` | `food.chromium` | `food.micronutrients.chromium` | `number \| undefined` | g | µg | Yes |
| `molybdenum` | `food.molybdenum` | `food.molybdenum` | `food.micronutrients.molybdenum` | `number \| undefined` | g | µg | Yes |

---

## 4. Other Tracked Nutrients (10 Canonical Keys — Stored in Grams `g` per 100g)

All 10 are also accessible inside `food.micronutrients.<snake_case_key>`.

| Frontmatter Property | Templater (`snake_case`) | Templater (`camelCase`) | Nested Map | Type | Frontmatter Unit | Table Display Unit | Read by Plugin? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `fiber` | `food.fiber` | `food.fiber` | `food.micronutrients.fiber` | `number \| undefined` | g | g | Yes |
| `sugar` *(legacy read alias: `sugars`)* | `food.sugar` | `food.sugar` | `food.micronutrients.sugar` | `number \| undefined` | g | g | Yes *(isLimit)* |
| `added_sugar` | `food.added_sugar` | `food.addedSugar` | `food.micronutrients.added_sugar` | `number \| undefined` | g | g | Yes *(isLimit)* |
| `saturated_fat` | `food.saturated_fat` | `food.saturatedFat` | `food.micronutrients.saturated_fat` | `number \| undefined` | g | g | Yes *(isLimit)* |
| `cholesterol` | `food.cholesterol` | `food.cholesterol` | `food.micronutrients.cholesterol` | `number \| undefined` | g | mg | Yes *(isLimit)* |
| `salt` | `food.salt` | `food.salt` | `food.micronutrients.salt` | `number \| undefined` | g | g | Yes *(isLimit)* |
| `water` | `food.water` | `food.water` | `food.micronutrients.water` | `number \| undefined` | g | g | Yes |
| `ash` | `food.ash` | `food.ash` | `food.micronutrients.ash` | `number \| undefined` | g | g | Yes |
| `alcohol` | `food.alcohol` | `food.alcohol` | `food.micronutrients.alcohol` | `number \| undefined` | g | g | Yes *(isLimit)* |
| `caffeine` | `food.caffeine` | `food.caffeine` | `food.micronutrients.caffeine` | `number \| undefined` | g | mg | Yes *(isLimit)* |

---

## 5. Default Serving & Legacy Frontmatter Properties

| Frontmatter Property | Templater (`snake_case`) | Templater (`camelCase`) | Type | Read by Plugin? | Notes |
| --- | --- | --- | --- | --- | --- |
| `default_serving_size` | `food.default_serving_size` | `food.defaultServingSize` | `string \| undefined` | Yes | Pre-filled serving when adding food (e.g. `80g`); emitted only when custom (`!== 100g`) |
| *(none in frontmatter)* | `food.default_serving_size_grams` | `food.defaultServingSizeGrams` | `number \| undefined` | — | Numeric grams version of `default_serving_size` |
| `serving_size` *(legacy read-only)* | *(removed)* | *(removed)* | — | Yes (legacy fallback) | Never emitted in frontmatter or Templater; plugin assumes `100g` when absent and still honors explicit values on old notes |
| `sugars` *(legacy read-only alias)* | *(use `food.sugar`)* | *(use `food.sugar`)* | — | Yes (fallback) | Accepted when reading old notes if `sugar` is absent |
| `aliases` *(Obsidian core property)* | *(none)* | *(none)* | — | Yes (optional) | Read by `RenameWatcher` if `includeAliasesOnRename` setting is enabled |

---

## 6. Source, Identity & Metadata Properties

| Frontmatter Property | Templater (`snake_case`) | Templater (`camelCase`) | Type | Read by Plugin? | Notes |
| --- | --- | --- | --- | --- | --- |
| *(H1 heading; sanitized for filename)* | `food.title` | `food.title` | `string` | — | Exact food title from the source API (or manual entry); filename removes unsupported characters (`<>:"/\|?*`) |
| *(note body summary)* | `food.description` | `food.description` | `string` | — | Formatted per-100g summary line |
| `source` | `food.source` | `food.source` | `string` | No | Provider identifier: `'usda'` \| `'openfoodfacts'` \| `'fatsecret'` \| `'manual_entry'` |
| `source_url` | `food.source_url` | `food.sourceUrl` | `string \| undefined` | No | Concrete URL for this specific food (USDA `food-details`, OFF `product`, FatSecret `food_url`; `undefined` for manual entry) |
| `fdc_id` | `food.fdc_id` | `food.fdcId` | `string \| undefined` | No | USDA FoodData Central numeric ID (as string) |
| `data_type` | `food.data_type` | `food.dataType` | `string \| undefined` | No | USDA category (`Foundation`, `SR Legacy`, `Survey (FNDDS)`, `Experimental`, `Branded`) |
| `foundation_food` *(DataManager only)* | `food.foundation_food` | `food.foundationFood` | `boolean \| undefined` | No | `true` for USDA Foundation foods; `undefined` otherwise |
| `brand` *(LiveSearchModal)* / `brand_name` *(DataManager USDA)* / `brands` *(DataManager OFF)* | `food.brand` | `food.brand` | `string \| undefined` | No | Brand / manufacturer name if reported |
| `off_code` | `food.off_code` | `food.offCode` | `string \| undefined` | No | Open Food Facts product barcode / code |
| `categories` *(DataManager OFF only)* | `food.categories` | `food.categories` | `string \| undefined` | No | Open Food Facts categories |
| `ingredients` | `food.ingredients` | `food.ingredients` | `string[] \| undefined` | No | YAML list of ingredients (list from API when returned as a list, or 1-item list when API returns a single string) |
| `nutrition_grade` | `food.nutrition_grade` | `food.nutritionGrade` | `string \| undefined` | No | Open Food Facts Nutri-Score (`a`–`e`) |
| `nova_group` | `food.nova_group` | `food.novaGroup` | `number \| undefined` | No | Open Food Facts NOVA processing level (`1`–`4`) |
| `ecoScore` *(DataManager OFF only)* | `food.ecoscore` | `food.ecoscore` | `string \| undefined` | No | Open Food Facts Eco-Score (`a`–`e`) |
| `data_quality` | `food.data_quality` | `food.dataQuality` | `string \| undefined` | No | Open Food Facts data quality (`'high'` \| `'medium'` \| `'low'`) |
| `completeness` *(DataManager OFF only)* | `food.completeness` | `food.completeness` | `number \| undefined` | No | Open Food Facts completeness score (`0`–`1`) |
| `image_url` *(DataManager OFF only)* | `food.image_url` | `food.imageUrl` | `string \| undefined` | No | Open Food Facts product thumbnail URL |
| `created` | `food.created` | `food.created` | `string` | No | ISO-8601 creation timestamp |
| *(none — Templater only)* | `food.micronutrients` | `food.micronutrients` | `Record<string, number>` | — | Map of all reported canonical micronutrient keys (`snake_case`) → amounts in grams (`g`) |
| *(none — Templater only)* | `food.raw` | `food.raw` | `unknown` | — | Raw source result object (`UsdaFoodResult` / `OffFoodResult` / `FoodItem`) |

---

## 7. Complete Flat Alphabetical Index of All 84 Templater `food.*` Properties

`addedSugar`, `added_sugar`, `alcohol`, `ash`, `biotin`, `brand`, `caffeine`, `calcium`, `calories`, `carbs`, `categories`, `cholesterol`, `choline`, `chromium`, `completeness`, `copper`, `created`, `dataQuality`, `dataType`, `data_quality`, `data_type`, `defaultServingSize`, `defaultServingSizeGrams`, `default_serving_size`, `default_serving_size_grams`, `description`, `ecoscore`, `fat`, `fdcId`, `fdc_id`, `fiber`, `folate`, `foundationFood`, `foundation_food`, `imageUrl`, `image_url`, `ingredients`, `iodine`, `iron`, `kj`, `magnesium`, `manganese`, `micronutrients`, `molybdenum`, `niacin`, `novaGroup`, `nova_group`, `nutritionGrade`, `nutrition_grade`, `offCode`, `off_code`, `pantothenicAcid`, `pantothenic_acid`, `phosphorus`, `potassium`, `protein`, `raw`, `riboflavin`, `salt`, `saturatedFat`, `saturated_fat`, `selenium`, `sodium`, `source`, `sourceUrl`, `source_url`, `sugar`, `thiamin`, `title`, `vitaminA`, `vitaminB12`, `vitaminB6`, `vitaminC`, `vitaminD`, `vitaminE`, `vitaminK`, `vitamin_a`, `vitamin_b12`, `vitamin_b6`, `vitamin_c`, `vitamin_d`, `vitamin_e`, `vitamin_k`, `water`, `zinc`

---

## 8. Example Templater Template

```markdown
<%*
let properties = {
    title: food.title,
    source: food.source,
    source_url: food.source_url,
    calories: food.calories,
    protein: food.protein,
    fat: food.fat,
    carbs: food.carbs,
    water: food.water,
    ash: food.ash,
    alcohol: food.alcohol,
    fiber: food.fiber,
    sugar: food.sugar,
    added_sugar: food.added_sugar,
    saturated_fat: food.saturated_fat,
    cholesterol: food.cholesterol,
    salt: food.salt,
    vitamin_a: food.vitamin_a,
    vitamin_c: food.vitamin_c,
    vitamin_d: food.vitamin_d,
    vitamin_e: food.vitamin_e,
    vitamin_k: food.vitamin_k,
    thiamin: food.thiamin,
    riboflavin: food.riboflavin,
    niacin: food.niacin,
    vitamin_b6: food.vitamin_b6,
    folate: food.folate,
    vitamin_b12: food.vitamin_b12,
    pantothenic_acid: food.pantothenic_acid,
    biotin: food.biotin,
    choline: food.choline,
    calcium: food.calcium,
    iron: food.iron,
    magnesium: food.magnesium,
    phosphorus: food.phosphorus,
    potassium: food.potassium,
    sodium: food.sodium,
    zinc: food.zinc,
    copper: food.copper,
    manganese: food.manganese,
    selenium: food.selenium,
    iodine: food.iodine,
    chromium: food.chromium,
    molybdenum: food.molybdenum,
};
-%>
---
<%* for (const [key, val] of Object.entries(properties)) { -%>
<% key %>:<% val != null ? " " + val : "" %>
<%* } -%>
---

# <% properties.title %>
```
