import { db } from "../db.js";
import { analyzeIngredientsTextWithAI } from "./ai.js";

export interface CleanProduct {
  barcode: string;
  name: string;
  brand: string;
  category: string;
  healthScore: number;
  novaGroup: number;
  ingredientsText: string;
  additives: Array<{
    name: string;
    functionDesc: string;
    riskLevel: "low" | "moderate" | "high";
    clinicalEvidence: string;
  }>;
  allergens: string[];
  deductions: Array<{
    title: string;
    points: number;
    reason: string;
  }>;
  alternatives: Array<{
    name: string;
    score: number;
    nova: number;
    note: string;
  }>;
}

const USER_AGENT = process.env.OPEN_FOOD_FACTS_USER_AGENT || "ScanBeforeEat - Web - 1.0 - admin@scanbeforeeat.com";

const HIGH_RISK_OFF_CODES = new Set([
  "E102", "E110", "E129", "E150D", "E171", "E250", "E251",
  "E319", "E320", "E321", "E433", "E466", "E950", "E951", "E955",
]);

const MODERATE_RISK_OFF_CODES = new Set([
  "E133", "E211", "E340", "E407", "E450", "E451", "E471",
  "E551", "E621", "E627", "E631", "E635",
]);

const LOW_RISK_OFF_CODES = new Set([
  "E300", "E330", "E410", "E412", "E415", "E500", "E501", "E508",
]);

export async function fetchFromOpenFoodFacts(barcode: string): Promise<CleanProduct | null> {
  try {
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
    });

    if (!res.ok) return null;
    const json = await res.json();
    if (!json || json.status !== 1 || !json.product) return null;

    const p = json.product;
    const name = p.product_name || p.product_name_en || p.generic_name || "Audited Food Product";
    const brand = p.brands || p.brand_owner || "Packaged Grocery";
    const category = p.categories?.split(",")?.[0]?.trim() || "General Packaged Food";
    const rawIngredientsText = (p.ingredients_text || p.ingredients_text_en || "").trim();
    const additivesTagsPre: string[] = Array.isArray(p.additives_tags) ? p.additives_tags : [];
    const nutrimentsPre = p.nutriments || {};
    const hasNutrimentData =
      Number(nutrimentsPre.salt_100g) > 0 ||
      Number(nutrimentsPre.sodium_100g) > 0 ||
      Number(nutrimentsPre.sugars_100g) > 0 ||
      Number(nutrimentsPre["saturated-fat_100g"]) > 0;
    const hasNovaOrNutriscore =
      Boolean(Number(p.nova_group)) ||
      (typeof p.nutriscore_grade === "string" && p.nutriscore_grade.trim().length > 0);
    const hasKnownFoodRiskName =
      /\b(maida|refined\s+wheat|maggi|masala|noodle|ramen|dorito|cola|soda|chips|biscuit|cookie|nutella)\b/i.test(
        `${name} ${category}`
      );

    // Never fabricate a 100/100 score when Open Food Facts only has an empty stub with zero ingredient/nutrition data
    if (
      rawIngredientsText.length < 5 &&
      additivesTagsPre.length === 0 &&
      !hasNutrimentData &&
      !hasNovaOrNutriscore &&
      !hasKnownFoodRiskName
    ) {
      return null;
    }

    const ingredientsText =
      rawIngredientsText ||
      (name ? `${name} by ${brand}. Category: ${category}` : "Label ingredients unavailable.");

    // Run AI / Deterministic Toxicology Analysis on ingredients + product name
    const aiAnalysis = await analyzeIngredientsTextWithAI(ingredientsText, `${name} (${brand})`);

    let healthScore = aiAnalysis.healthScore;
    let novaGroup = Math.max(Number(p.nova_group) || 1, aiAnalysis.novaGroup || 1);
    const deductions = [...aiAnalysis.deductions];
    if (deductions.length === 0) {
      deductions.push({
        title: "Base Scientific Baseline",
        points: 100,
        reason: "Initial unpenalized score",
      });
    }

    // Harmonize additives detected by AI with explicit Open Food Facts tags AND apply deductions!
    const combinedAdditives = [...aiAnalysis.additives];
    const additivesTags: string[] = Array.isArray(p.additives_tags) ? p.additives_tags : [];
    for (const tag of additivesTags) {
      const code = tag.replace(/^en:/, "").toUpperCase();
      const baseCode = code.replace(/[A-Z]+$/, (m) => (code === "E150D" ? m : ""));
      const alreadyTracked = combinedAdditives.some((a) => {
        const upperName = a.name.toUpperCase();
        return upperName.includes(code) || (baseCode.length >= 4 && upperName.includes(baseCode));
      });

      if (!alreadyTracked) {
        let riskLevel: "low" | "moderate" | "high" = "moderate";
        let clinicalEvidence = "Recognized European Food Safety Authority (EFSA) food additive.";
        let penalty = 8;

        if (HIGH_RISK_OFF_CODES.has(code) || HIGH_RISK_OFF_CODES.has(baseCode)) {
          riskLevel = "high";
          clinicalEvidence = "Classified as high-precautionary synthetic additive under EFSA/IARC toxicology standards.";
          penalty = 18;
          novaGroup = Math.max(novaGroup, 4);
        } else if (MODERATE_RISK_OFF_CODES.has(code) || MODERATE_RISK_OFF_CODES.has(baseCode)) {
          riskLevel = "moderate";
          clinicalEvidence = "Industrial food additive linked to ultra-processed matrix or metabolic/neuro-sensory caution.";
          penalty = 12;
          novaGroup = Math.max(novaGroup, 4);
        } else if (LOW_RISK_OFF_CODES.has(code) || LOW_RISK_OFF_CODES.has(baseCode)) {
          riskLevel = "low";
          clinicalEvidence = "Common acidity regulator, stabilizer, or natural-origin functional additive.";
          penalty = 4;
        }

        combinedAdditives.push({
          name: `${code} (${tag.replace(/^en:/, "")})`,
          functionDesc: "Food Technology Functional Additive",
          riskLevel,
          clinicalEvidence,
        });

        deductions.push({
          title: `OpenFoodFacts Flagged Additive (${code})`,
          points: -penalty,
          reason: clinicalEvidence,
        });
        healthScore -= penalty;
      }
    }

    // Apply Open Food Facts Nutriments penalties (Salt/Sodium, Sugars, Saturated Fat)
    const nutriments = p.nutriments || {};
    const salt100g = Number(nutriments.salt_100g);
    const sodium100g = Number(nutriments.sodium_100g);
    const effectiveSalt = !isNaN(salt100g) && salt100g > 0 ? salt100g : !isNaN(sodium100g) && sodium100g > 0 ? sodium100g * 2.5 : 0;

    if (effectiveSalt >= 2.0) {
      const saltPenalty = effectiveSalt >= 5.0 ? 20 : 12;
      deductions.push({
        title: `Excessive Sodium / Salt (${effectiveSalt.toFixed(1)}g per 100g)`,
        points: -saltPenalty,
        reason: "WHO recommends < 5g salt/day; high sodium density drives hypertension and cardiovascular load.",
      });
      healthScore -= saltPenalty;
    }

    const sugars100g = Number(nutriments.sugars_100g);
    if (!isNaN(sugars100g) && sugars100g >= 15.0) {
      const alreadyHasSugar = deductions.some((d) => d.title.toLowerCase().includes("sugar"));
      if (!alreadyHasSugar || sugars100g >= 25.0) {
        const sugarPenalty = sugars100g >= 25.0 ? 16 : 10;
        deductions.push({
          title: `High Sugar Density (${sugars100g.toFixed(1)}g per 100g)`,
          points: -sugarPenalty,
          reason: "High free-sugar concentration elevates glycemic load and metabolic syndrome risk.",
        });
        healthScore -= sugarPenalty;
      }
    }

    const satFat100g = Number(nutriments["saturated-fat_100g"]);
    if (!isNaN(satFat100g) && satFat100g >= 5.0) {
      const satFatPenalty = satFat100g >= 10.0 ? 15 : 10;
      deductions.push({
        title: `High Saturated Fat (${satFat100g.toFixed(1)}g per 100g)`,
        points: -satFatPenalty,
        reason: "Elevated saturated fatty acid load associated with higher LDL cholesterol.",
      });
      healthScore -= satFatPenalty;
    }

    // Apply Nutri-Score guardrails when Open Food Facts reports D or E
    const nutriscore = typeof p.nutriscore_grade === "string" ? p.nutriscore_grade.toLowerCase() : "";
    if (nutriscore === "e" && healthScore > 45) {
      const diff = healthScore - 45;
      deductions.push({
        title: "Nutri-Score Grade E Penalty",
        points: -diff,
        reason: "Classified in the lowest nutritional quality tier (Nutri-Score E).",
      });
      healthScore = 45;
    } else if (nutriscore === "d" && healthScore > 58) {
      const diff = healthScore - 58;
      deductions.push({
        title: "Nutri-Score Grade D Penalty",
        points: -diff,
        reason: "Classified in poor nutritional quality tier (Nutri-Score D).",
      });
      healthScore = 58;
    }

    // Enforce NOVA 4 cap so ultra-processed foods can NEVER score > 58
    if (novaGroup === 4 && healthScore > 58) {
      const diff = healthScore - 58;
      deductions.push({
        title: "Ultra-Processed Food (NOVA 4) Matrix Cap",
        points: -diff,
        reason: "NOVA 4 industrial formulation cannot exceed 58/100 baseline.",
      });
      healthScore = 58;
    }

    // Harmonize Allergens
    const allergens = [...aiAnalysis.allergens];
    const allergensTags: string[] = Array.isArray(p.allergens_tags) ? p.allergens_tags : [];
    for (const tag of allergensTags) {
      const cleanAllergen = tag.replace(/^en:/, "").replace(/-/g, " ");
      const capitalized = cleanAllergen.charAt(0).toUpperCase() + cleanAllergen.slice(1);
      if (!allergens.some((a) => a.toLowerCase() === cleanAllergen.toLowerCase()) && cleanAllergen !== "none") {
        if (allergens.length === 1 && allergens[0] === "None declared") {
          allergens.length = 0;
        }
        allergens.push(capitalized);
      }
    }

    healthScore = Math.max(12, Math.min(100, Math.round(healthScore)));

    const cleanProduct: CleanProduct = {
      barcode,
      name,
      brand,
      category,
      healthScore,
      novaGroup,
      ingredientsText,
      additives: combinedAdditives,
      allergens: allergens.length > 0 ? allergens : ["None declared"],
      deductions,
      alternatives: aiAnalysis.alternatives,
    };

    // Cache in SQLite products table for subsequent requests
    try {
      db.prepare(`
        INSERT OR REPLACE INTO products (
          barcode, name, brand, category, healthScore, novaGroup, ingredientsText, additivesJson, allergensJson, deductionsJson, alternativesJson
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        barcode,
        name,
        brand,
        category,
        healthScore,
        novaGroup,
        ingredientsText,
        JSON.stringify(combinedAdditives),
        JSON.stringify(cleanProduct.allergens),
        JSON.stringify(cleanProduct.deductions),
        JSON.stringify(cleanProduct.alternatives)
      );
    } catch {}

    return cleanProduct;
  } catch {
    return null;
  }
}
