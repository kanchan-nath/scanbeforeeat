import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  analyzeIngredientsHeuristic,
  analyzeIngredientsTextWithAI,
  analyzeFoodImageWithAI,
  synthesizeUncatalogedBarcodeResult,
} from "../src/services/ai.js";
import { fetchFromOpenFoodFacts } from "../src/services/openfoodfacts.js";

const DUMMY_PNG_BASE64 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("Toxicology Accuracy — Maida, Maggi Masala, OpenFoodFacts & Ingredient Lens OCR", () => {
  const originalFetch = global.fetch;
  const originalNvidiaKey = process.env.NVIDIA_API_KEY;

  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.NVIDIA_API_KEY;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalNvidiaKey !== undefined) {
      process.env.NVIDIA_API_KEY = originalNvidiaKey;
    } else {
      delete process.env.NVIDIA_API_KEY;
    }
  });

  // =========================================================================
  // 1. Maida (Refined Wheat Flour) must NEVER score 100% safe
  // =========================================================================
  describe("Maida / Refined Wheat Flour Scoring", () => {
    it("penalizes pure Maida (Refined Wheat Flour) and does not return 100/100", () => {
      const result = analyzeIngredientsHeuristic(
        "Refined Wheat Flour (Maida)",
        "Fortune Maida"
      );

      expect(result.isFoodProduct).toBe(true);
      expect(result.healthScore).toBeLessThan(70);
      expect(result.novaGroup).toBeGreaterThanOrEqual(3);
      expect(
        result.additives.some((a) =>
          a.name.toLowerCase().includes("maida") ||
          a.name.toLowerCase().includes("refined wheat")
        )
      ).toBe(true);
      expect(
        result.deductions.some((d) => d.points < 0)
      ).toBe(true);
      expect(
        result.allergens.some((a) => a.toLowerCase().includes("gluten"))
      ).toBe(true);
    });

    it("penalizes bleached / all-purpose refined flour even when only 'Maida' is written", () => {
      const result = analyzeIngredientsHeuristic("Ingredients: 100% Maida", "Packet Maida");

      expect(result.healthScore).toBeLessThan(70);
      expect(result.novaGroup).toBeGreaterThanOrEqual(3);
    });
  });

  // =========================================================================
  // 2. Maggi Masala & Indian FSSAI / INS Label Formats
  // =========================================================================
  describe("Maggi Masala & Indian INS Additive Detection", () => {
    const maggiMasalaLabel =
      "Mixed Spices (29.4%), Sugar, Iodised Salt, Noodle Powder (Refined Wheat Flour (Maida), Palm Oil, Salt, Wheat Gluten, Thickeners (508 & 412), Acidity Regulators (501(i) & 500(i)), Humectant (451(i))), Edible Starch, Edible Vegetable Oil (Palm), Hydrolysed Groundnut Protein, Flavour Enhancer (635), Acidity Regulator (330), Colour (150d), Anticaking Agent (551), Nature-Identical Flavouring Substances";

    it("scores Maggi Masala-ae-Magic as NOVA 4 with healthScore < 50 and detects Indian INS additives", () => {
      const result = analyzeIngredientsHeuristic(maggiMasalaLabel, "Maggi Masala-ae-Magic");

      expect(result.isFoodProduct).toBe(true);
      expect(result.novaGroup).toBe(4);
      expect(result.healthScore).toBeLessThan(50);

      const names = result.additives.map((a) => a.name.toLowerCase());
      expect(names.some((n) => n.includes("maida") || n.includes("refined wheat"))).toBe(true);
      expect(names.some((n) => n.includes("palm"))).toBe(true);
      expect(names.some((n) => n.includes("635") || n.includes("631") || n.includes("inosinate") || n.includes("ribonucleotide"))).toBe(true);
      expect(names.some((n) => n.includes("150d") || n.includes("caramel"))).toBe(true);
      expect(names.some((n) => n.includes("551") || n.includes("silicon dioxide"))).toBe(true);
      expect(names.some((n) => n.includes("hydroly"))).toBe(true);
      expect(names.some((n) => n.includes("flavour") || n.includes("flavor"))).toBe(true);

      // Allergens must detect Gluten (Wheat) and Peanuts (Groundnut)
      const allergens = result.allergens.map((a) => a.toLowerCase());
      expect(allergens.some((a) => a.includes("gluten"))).toBe(true);
      expect(allergens.some((a) => a.includes("peanut"))).toBe(true);
    });

    it("detects INS-prefixed codes (INS 621, INS 635, INS 319, INS 102, INS 150d, INS 451)", () => {
      const insText =
        "Refined Wheat Flour (Maida), Edible Vegetable Oil (Palm), Salt, Flavour Enhancer (INS 621, INS 635), Antioxidant (INS 319), Colour (INS 102, INS 150d), Humectant (INS 451(i))";
      const result = analyzeIngredientsHeuristic(insText, "Indian Instant Masala");

      expect(result.novaGroup).toBe(4);
      expect(result.healthScore).toBeLessThan(40);
      expect(result.additives.length).toBeGreaterThanOrEqual(6);
    });

    it("flags high-salt seasoning mixes even without other additives", () => {
      const saltyMix = "Iodised Salt, Red Chilli Powder, Turmeric, Coriander, Cumin, Maltodextrin";
      const result = analyzeIngredientsHeuristic(saltyMix, "Seasoning Mix");

      expect(result.healthScore).toBeLessThan(85);
      expect(result.additives.some((a) => a.name.toLowerCase().includes("maltodextrin"))).toBe(true);
    });
  });

  // =========================================================================
  // 3. OpenFoodFacts Scoring Integration (additives_tags, nova_group, nutriments)
  // =========================================================================
  describe("OpenFoodFacts Scoring Integrity", () => {
    it("penalizes OFF Maggi Masala even when ingredients_text is empty using additives_tags, nova_group, and nutriments", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: 1,
          product: {
            product_name: "Maggi Masala-ae-Magic",
            brands: "Maggi",
            categories: "Seasonings, Spice mixes",
            ingredients_text: "",
            nova_group: 4,
            nutriscore_grade: "e",
            additives_tags: ["en:e635", "en:e150d", "en:e551", "en:e330", "en:e451"],
            allergens_tags: ["en:gluten", "en:peanuts"],
            nutriments: {
              salt_100g: 34.5,
              sodium_100g: 13.8,
              sugars_100g: 18.2,
              "saturated-fat_100g": 5.5,
            },
          },
        }),
      } as any);

      const product = await fetchFromOpenFoodFacts("8901058851488");

      expect(product).not.toBeNull();
      expect(product!.novaGroup).toBe(4);
      expect(product!.healthScore).toBeLessThan(50);
      expect(product!.healthScore).not.toBe(100);
      expect(product!.additives.length).toBeGreaterThanOrEqual(4);
      expect(product!.deductions.some((d) => d.points < 0)).toBe(true);
    });

    it("penalizes OFF Maida packet even when OFF has no additives_tags or nutriments", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: 1,
          product: {
            product_name: "Fortune Chakki Maida",
            brands: "Fortune",
            categories: "Flours, Refined wheat flour",
            ingredients_text: "Refined Wheat Flour (Maida)",
            nova_group: 3,
            additives_tags: [],
            allergens_tags: ["en:gluten"],
            nutriments: {},
          },
        }),
      } as any);

      const product = await fetchFromOpenFoodFacts("8906007280015");

      expect(product).not.toBeNull();
      expect(product!.healthScore).toBeLessThan(70);
      expect(product!.healthScore).not.toBe(100);
      expect(product!.novaGroup).toBeGreaterThanOrEqual(3);
    });

    it("keeps clean whole foods from OFF at high score (>= 85, NOVA 1)", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: 1,
          product: {
            product_name: "Organic Whole Grain Rolled Oats",
            brands: "Quaker Organic",
            categories: "Cereals, Oats",
            ingredients_text: "100% Organic Whole Grain Rolled Oats",
            nova_group: 1,
            nutriscore_grade: "a",
            additives_tags: [],
            allergens_tags: [],
            nutriments: {
              salt_100g: 0.01,
              sugars_100g: 1.0,
              "saturated-fat_100g": 1.2,
            },
          },
        }),
      } as any);

      const product = await fetchFromOpenFoodFacts("0030000010204");

      expect(product).not.toBeNull();
      expect(product!.healthScore).toBeGreaterThanOrEqual(85);
      expect(product!.novaGroup).toBe(1);
    });
  });

  // =========================================================================
  // 4. Ingredient Lens Image Analysis (No Fake Hardcoded Fallback!)
  // =========================================================================
  describe("Ingredient Lens Image Analysis (OCR + AI Vision Cross-Validation)", () => {
    it("analyzes real OCR extracted text from image instead of returning hardcoded vague fallback", async () => {
      const ocrFromPhoto =
        "Ingredients: Refined Wheat Flour (Maida), Palm Oil, Iodised Salt, Flavour Enhancer (635), Colour (150d), Anticaking Agent (551), Sugar";

      const result = await analyzeFoodImageWithAI(
        DUMMY_PNG_BASE64,
        "image/png",
        undefined,
        ocrFromPhoto
      );

      expect(result.isFoodProduct).toBe(true);
      expect(result.ingredientsText).toBe(ocrFromPhoto);
      expect(result.ingredientsText).not.toContain("Wheat flour, Vegetable oil, Salt, Emulsifier, Citric acid");
      expect(result.novaGroup).toBe(4);
      expect(result.healthScore).toBeLessThan(50);
      expect(result.additives.length).toBeGreaterThanOrEqual(4);
    });

    it("never returns fake hardcoded ingredients or a fake score when image has no OCR text and no Vision API key", async () => {
      const result = await analyzeFoodImageWithAI(DUMMY_PNG_BASE64, "image/png");

      expect(result.ingredientsText).not.toContain("Emulsifier, Citric acid");
      expect(result.isFoodProduct).toBe(false);
      expect(result.errorCode).toBe("NO_INGREDIENTS_DATA");
      expect(result.error).toMatch(/could not read legible ingredients/i);
    });

    it("rejects OpenFoodFacts stub products that have zero ingredients, additives, nutriments, or NOVA data instead of returning 100/100", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: 1,
          product: {
            product_name: "Local Unverified Packet",
            brands: "Unknown Local Brand",
            categories: "Groceries",
            ingredients_text: "",
            additives_tags: [],
            allergens_tags: [],
            nutriments: {},
          },
        }),
      } as any);

      const product = await fetchFromOpenFoodFacts("8909876543210");
      expect(product).toBeNull();
    });

    it("cross-validates NVIDIA Vision LLM output against deterministic toxicology rules so toxic ingredients cannot score 95+", async () => {
      process.env.NVIDIA_API_KEY = "nvapi_test_key_12345";

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  isFoodProduct: true,
                  name: "Maggi Masala",
                  brand: "Nestle",
                  category: "Seasonings",
                  healthScore: 95, // Hallucinated high score!
                  novaGroup: 1, // Hallucinated NOVA 1!
                  ingredientsText:
                    "Refined Wheat Flour (Maida), Palm Oil, Salt, Flavour Enhancer (INS 635), Colour (INS 150d), TBHQ (INS 319)",
                  additives: [],
                  allergens: [],
                  deductions: [],
                  alternatives: [],
                }),
              },
            },
          ],
        }),
      } as any);

      const result = await analyzeFoodImageWithAI(DUMMY_PNG_BASE64, "image/png", "Maggi Masala");

      expect(result.isFoodProduct).toBe(true);
      expect(result.novaGroup).toBe(4);
      expect(result.healthScore).toBeLessThan(50);
      expect(result.additives.length).toBeGreaterThanOrEqual(4);
    });

    it("cross-validates NVIDIA Text LLM output so Maida cannot score 100/100 NOVA 1", async () => {
      process.env.NVIDIA_API_KEY = "nvapi_test_key_12345";

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  isFoodProduct: true,
                  name: "Fortune Maida",
                  brand: "Fortune",
                  category: "Flours",
                  healthScore: 100,
                  novaGroup: 1,
                  ingredientsText: "Refined Wheat Flour (Maida)",
                  additives: [],
                  allergens: [],
                  deductions: [],
                  alternatives: [],
                }),
              },
            },
          ],
        }),
      } as any);

      const result = await analyzeIngredientsTextWithAI("Refined Wheat Flour (Maida)", "Fortune Maida");

      expect(result.healthScore).toBeLessThan(70);
      expect(result.novaGroup).toBeGreaterThanOrEqual(3);
      expect(result.allergens.some((a) => a.toLowerCase().includes("gluten"))).toBe(true);
    });
  });

  // =========================================================================
  // 5. Uncataloged Barcode Conservative Baseline
  // =========================================================================
  describe("Uncataloged Barcode Fallback", () => {
    it("never returns 100/100 or NOVA 1 for an uncataloged barcode", () => {
      const result = synthesizeUncatalogedBarcodeResult("8909999999999");

      expect(result.barcode).toBe("8909999999999");
      expect(result.healthScore).toBeLessThanOrEqual(55);
      expect(result.healthScore).not.toBe(100);
      expect(result.novaGroup).toBe(3);
      expect(result.deductions.some((d) => d.points < 0)).toBe(true);
      expect(result.ingredientsText.toLowerCase()).toContain("ingredient lens");
    });
  });
});
