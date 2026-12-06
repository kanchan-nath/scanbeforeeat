import dotenv from "dotenv";
import type { CleanProduct } from "./openfoodfacts.js";

dotenv.config();

function getNvidiaApiKey(): string {
  return process.env.NVIDIA_API_KEY || "";
}

function getNvidiaBaseUrl(): string {
  return process.env.NVIDIA_BASE_URL || "https://integrate.api.nvidia.com/v1";
}

function getNvidiaVisionModel(): string {
  return process.env.NVIDIA_VISION_MODEL || "meta/llama-3.2-11b-vision-instruct";
}

function getNvidiaTextModel(): string {
  return process.env.NVIDIA_TEXT_MODEL || "meta/llama-3.1-70b-instruct";
}

export interface AIAnalysisResult extends CleanProduct {
  isFoodProduct: boolean;
  error?: string;
  errorCode?: string;
  sourceEngine: "nvidia-nim" | "toxicology-heuristic";
}

export function getAiServiceStatus() {
  const apiKey = getNvidiaApiKey();
  return {
    nvidiaConfigured: Boolean(apiKey && apiKey.length > 5),
    model: getNvidiaVisionModel(),
    textModel: getNvidiaTextModel(),
    fallbackReady: true,
    engine: apiKey ? "NVIDIA NIM Cloud Active" : "Scientific Toxicology Engine (Built-in)",
  };
}

// ----------------------------------------------------------------------
// Curated Food Additives, Indian INS/FSSAI Codes & Toxicological Markers
// ----------------------------------------------------------------------
interface AdditiveRule {
  pattern: RegExp;
  code: string;
  name: string;
  functionDesc: string;
  riskLevel: "low" | "moderate" | "high";
  clinicalEvidence: string;
  pointsDeduction: number;
  novaGroupFloor: number;
}

const TOXICOLOGY_RULES: AdditiveRule[] = [
  // Refined Flours & Stripped Starches (High Glycemic / Industrial Milling)
  {
    pattern: /\b(maida|refined\s+wheat\s+flour|bleached\s+(?:wheat\s+|all[- ]?purpose\s+)?flour|all[- ]?purpose\s+flour|enriched\s+bleached\s+flour)\b/i,
    code: "MAIDA",
    name: "Refined Wheat Flour (Maida)",
    functionDesc: "Stripped Refined Starch Base",
    riskLevel: "moderate",
    clinicalEvidence: "Bran and germ stripped during industrial milling; high glycemic index (GI 71-85) linked to blood glucose spikes, insulin resistance, and minimal dietary fiber",
    pointsDeduction: 36,
    novaGroupFloor: 3,
  },
  {
    pattern: /\b(maltodextrin|liquid\s+glucose|glucose\s+syrup|invert\s+sugar\s+syrup)\b/i,
    code: "MALTODEXTRIN",
    name: "Maltodextrin / Industrial Glucose",
    functionDesc: "Ultra-High Glycemic Filler & Carrier",
    riskLevel: "moderate",
    clinicalEvidence: "Glycemic index (85-105) exceeds table sugar; associated with gut microbiota imbalance and rapid postprandial glucose surges",
    pointsDeduction: 14,
    novaGroupFloor: 4,
  },

  // High-Risk Synthetic Dyes & Colorants
  {
    pattern: /\b(tartrazine|(?:e|ins)\s*102|yellow\s*5|fd&c\s*yellow\s*no\.?\s*5)\b|colou?r(?:s|ing)?\s*\([^)]*\b102\b/i,
    code: "E102",
    name: "Tartrazine (E102 / INS 102 / FD&C Yellow 5)",
    functionDesc: "Synthetic Azo Food Dye",
    riskLevel: "high",
    clinicalEvidence: "EFSA Mandatory Warning: Southampton pediatric hyperactivity & histamine reaction link",
    pointsDeduction: 20,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(sunset\s*yellow|(?:e|ins)\s*110|yellow\s*6|fd&c\s*yellow\s*no\.?\s*6)\b|colou?r(?:s|ing)?\s*\([^)]*\b110\b/i,
    code: "E110",
    name: "Sunset Yellow FCF (E110 / INS 110 / FD&C Yellow 6)",
    functionDesc: "Synthetic Azo Food Dye",
    riskLevel: "high",
    clinicalEvidence: "Associated with pediatric restlessness, urticaria, and allergen cross-reactivity",
    pointsDeduction: 20,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(allura\s*red|(?:e|ins)\s*129|red\s*40|fd&c\s*red\s*no\.?\s*40)\b|colou?r(?:s|ing)?\s*\([^)]*\b129\b/i,
    code: "E129",
    name: "Allura Red AC (E129 / INS 129 / FD&C Red 40)",
    functionDesc: "Synthetic Petroleum Dye",
    riskLevel: "high",
    clinicalEvidence: "Gut barrier irritation and gut inflammation documented in peer-reviewed murine models",
    pointsDeduction: 20,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(brilliant\s*blue|(?:e|ins)\s*133|blue\s*1|fd&c\s*blue\s*no\.?\s*1)\b|colou?r(?:s|ing)?\s*\([^)]*\b133\b/i,
    code: "E133",
    name: "Brilliant Blue FCF (E133 / INS 133 / Blue 1)",
    functionDesc: "Synthetic Triarylmethane Colorant",
    riskLevel: "moderate",
    clinicalEvidence: "Low systemic absorption; hypersensitivity reactions reported in sensitive cohorts",
    pointsDeduction: 12,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(titanium\s*dioxide|(?:e|ins)\s*171)\b/i,
    code: "E171",
    name: "Titanium Dioxide (E171 / INS 171)",
    functionDesc: "Inorganic Whitening Pigment",
    riskLevel: "high",
    clinicalEvidence: "Banned in the European Union (2022) due to genotoxicity & nanoparticle accumulation concerns",
    pointsDeduction: 25,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(caramel\s*colou?r(?:\s*(?:iv|4|(?:e|ins)\s*150d))?|(?:e|ins)\s*150d|ammonia\s*sulphite\s*caramel)\b|colou?r(?:s|ing)?\s*\([^)]*\b150d\b/i,
    code: "E150d",
    name: "Sulphite Ammonia Caramel (E150d / INS 150d / Class IV)",
    functionDesc: "Industrial Coloring Agent",
    riskLevel: "high",
    clinicalEvidence: "Contains 4-methylimidazole (4-MEI), listed by IARC as a Group 2B possible human carcinogen",
    pointsDeduction: 18,
    novaGroupFloor: 4,
  },

  // Preservatives & Antioxidants
  {
    pattern: /\b(tbhq|tertiary\s*butylhydroquinone|(?:e|ins)\s*319)\b|antioxidant\s*\([^)]*\b319\b/i,
    code: "E319",
    name: "TBHQ (Tertiary Butylhydroquinone / E319 / INS 319)",
    functionDesc: "Synthetic Phenolic Antioxidant",
    riskLevel: "high",
    clinicalEvidence: "Peer-reviewed studies link chronic high intake to immune dysregulation and T-cell impairment",
    pointsDeduction: 22,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(bha|butylated\s*hydroxyanisole|(?:e|ins)\s*320)\b/i,
    code: "E320",
    name: "BHA (Butylated Hydroxyanisole / E320 / INS 320)",
    functionDesc: "Synthetic Lipid Preservative",
    riskLevel: "high",
    clinicalEvidence: "Classified as reasonably anticipated to be a human carcinogen by the US NTP",
    pointsDeduction: 22,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(bht|butylated\s*hydroxytoluene|(?:e|ins)\s*321)\b/i,
    code: "E321",
    name: "BHT (Butylated Hydroxytoluene / E321 / INS 321)",
    functionDesc: "Synthetic Antioxidant",
    riskLevel: "high",
    clinicalEvidence: "Suspected endocrine disruption and hepatic bioaccumulation in animal toxicology tests",
    pointsDeduction: 18,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(sodium\s*benzoate|(?:e|ins)\s*211)\b|preservative\s*\([^)]*\b211\b/i,
    code: "E211",
    name: "Sodium Benzoate (E211 / INS 211)",
    functionDesc: "Antimicrobial Preservative",
    riskLevel: "moderate",
    clinicalEvidence: "Can form traces of benzene (carcinogen) in the presence of ascorbic acid (Vitamin C)",
    pointsDeduction: 14,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(potassium\s*sorbate|(?:e|ins)\s*202)\b/i,
    code: "E202",
    name: "Potassium Sorbate (E202 / INS 202)",
    functionDesc: "Fungal & Mold Inhibitor",
    riskLevel: "low",
    clinicalEvidence: "Widely evaluated; generally safe at authorized concentrations with low allergenicity",
    pointsDeduction: 6,
    novaGroupFloor: 3,
  },
  {
    pattern: /\b(sodium\s*nitrite|(?:e|ins)\s*250|sodium\s*nitrate|(?:e|ins)\s*251)\b/i,
    code: "E250",
    name: "Sodium Nitrite / Nitrate (E250 / E251)",
    functionDesc: "Curing Agent & Preservative",
    riskLevel: "high",
    clinicalEvidence: "WHO IARC classified processed meats with nitrites as Group 1 carcinogenic (colorectal risk)",
    pointsDeduction: 26,
    novaGroupFloor: 4,
  },

  // Flavor Enhancers & Excitotoxins
  {
    pattern: /\b(msg|monosodium\s*glutamate|(?:e|ins)\s*621)\b|flavo[u]?r\s*enhancer(?:s)?\s*\([^)]*\b621\b/i,
    code: "E621",
    name: "Monosodium Glutamate (MSG / E621 / INS 621)",
    functionDesc: "Umami Excitotoxin Flavor Enhancer",
    riskLevel: "moderate",
    clinicalEvidence: "Hyper-palatability stimulant; triggers neuro-sensory headache symptoms in sensitive cohorts",
    pointsDeduction: 16,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(disodium\s*inosinate|(?:e|ins)\s*631|disodium\s*guanylate|(?:e|ins)\s*627|(?:e|ins)\s*635|disodium\s*5['’]?-?ribonucleotides|ribonucleotides)\b|flavo[u]?r\s*enhancer(?:s)?\s*\([^)]*\b(635|631|627)\b/i,
    code: "E635",
    name: "Disodium 5'-Ribonucleotides (E635 / INS 635 / E631 / E627)",
    functionDesc: "Synergistic Flavor Enhancer",
    riskLevel: "moderate",
    clinicalEvidence: "Purine-rich industrial nucleotides that amplify umami cravings; advised to restrict in hyperuricemia & gout",
    pointsDeduction: 14,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(hydroly[zs]ed\s+(?:vegetable|groundnut|peanut|soy|soya|plant|wheat)\s+protein|hvp|autoly[zs]ed\s*yeast\s*extract)\b/i,
    code: "HVP",
    name: "Hydrolyzed Protein / Yeast Extract",
    functionDesc: "Hidden Free Glutamate Matrix",
    riskLevel: "moderate",
    clinicalEvidence: "Industrial hydrolysis yields free glutamic acid mimicking MSG to enhance cravings",
    pointsDeduction: 12,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(nature[- ]?identical\s+flavo[u]?ring|artificial\s+flavo[u]?r(?:ing)?(?:\s+substances)?|added\s+flavo[u]?rs)\b/i,
    code: "FLAVOUR",
    name: "Nature-Identical / Artificial Flavouring Substances",
    functionDesc: "Synthetic Aroma & Hyper-Palatability Blend",
    riskLevel: "moderate",
    clinicalEvidence: "Hallmark NOVA 4 ultra-processed marker engineered to override natural satiety cues",
    pointsDeduction: 10,
    novaGroupFloor: 4,
  },

  // Artificial High-Intensity Sweeteners
  {
    pattern: /\b(aspartame|(?:e|ins)\s*951)\b/i,
    code: "E951",
    name: "Aspartame (E951 / INS 951)",
    functionDesc: "Intense Artificial Sweetener",
    riskLevel: "high",
    clinicalEvidence: "WHO IARC declared Group 2B possible human carcinogen (2023); alters gut microbiome",
    pointsDeduction: 20,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(sucralose|splenda|(?:e|ins)\s*955)\b/i,
    code: "E955",
    name: "Sucralose (E955 / INS 955)",
    functionDesc: "Chlorinated Sugar Substitute",
    riskLevel: "high",
    clinicalEvidence: "Clinical trials link sucralose-6-acetate to gut dysbiosis and impaired insulin sensitivity",
    pointsDeduction: 18,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(acesulfame\s*k|acesulfame\s*potassium|(?:e|ins)\s*950)\b/i,
    code: "E950",
    name: "Acesulfame Potassium (Ace-K / E950 / INS 950)",
    functionDesc: "Artificial Calorie-Free Sweetener",
    riskLevel: "high",
    clinicalEvidence: "Contains methylene chloride traces; associated with gut microbial disruption",
    pointsDeduction: 18,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(high\s*fructose\s*corn\s*syrup|hfcs|glucose-fructose\s*syrup|corn\s*syrup)\b/i,
    code: "HFCS",
    name: "High Fructose Corn Syrup (HFCS)",
    functionDesc: "Industrial Refined Sweetener",
    riskLevel: "high",
    clinicalEvidence: "Accelerates hepatic de novo lipogenesis, promoting non-alcoholic fatty liver disease (NAFLD)",
    pointsDeduction: 20,
    novaGroupFloor: 4,
  },

  // Emulsifiers, Phosphates, Anti-Caking Agents & Texture Agents
  {
    pattern: /\b(polysorbate\s*80|(?:e|ins)\s*433|tween\s*80)\b/i,
    code: "E433",
    name: "Polysorbate 80 (E433 / INS 433)",
    functionDesc: "Synthetic Surfactant Emulsifier",
    riskLevel: "high",
    clinicalEvidence: "Breaks down intestinal mucosal barrier; promotes low-grade inflammation in clinical trials",
    pointsDeduction: 18,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(carboxymethyl\s*cellulose|cellulose\s*gum|(?:e|ins)\s*466|cmc)\b/i,
    code: "E466",
    name: "Carboxymethylcellulose (CMC / E466 / INS 466)",
    functionDesc: "Synthetic Stabilizer & Thickener",
    riskLevel: "high",
    clinicalEvidence: "Human trials demonstrate reduction in protective microbiota species and altered gut metabolome",
    pointsDeduction: 18,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(carrageenan|(?:e|ins)\s*407|irish\s*moss\s*extract)\b/i,
    code: "E407",
    name: "Carrageenan (E407 / INS 407)",
    functionDesc: "Seaweed Polysaccharide Thickener",
    riskLevel: "moderate",
    clinicalEvidence: "Controversy in GI distress; degradation can release pro-inflammatory poligeenan",
    pointsDeduction: 14,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(mono-?\s*and\s*diglycerides|(?:e|ins)\s*471)\b/i,
    code: "E471",
    name: "Mono- and Diglycerides of Fatty Acids (E471 / INS 471)",
    functionDesc: "Industrial Emulsifier",
    riskLevel: "moderate",
    clinicalEvidence: "May harbor industrial trans-fatty acid contaminants; marker of ultra-processed food matrix",
    pointsDeduction: 12,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(silicon\s*dioxide|(?:e|ins)\s*551)\b|anti[- ]?caking\s*agent\s*\([^)]*\b551\b/i,
    code: "E551",
    name: "Silicon Dioxide (E551 / INS 551)",
    functionDesc: "Synthetic Anti-Caking Agent",
    riskLevel: "moderate",
    clinicalEvidence: "EFSA flagged nanoparticle fraction safety uncertainties in synthetic amorphous silica (E551)",
    pointsDeduction: 10,
    novaGroupFloor: 4,
  },
  {
    pattern: /\b(sodium\s*tripolyphosphate|triphosphates|(?:e|ins)\s*451(?:\(i+\))?|(?:e|ins)\s*450|(?:e|ins)\s*340|dipotassium\s*phosphate)\b|humectant\s*\([^)]*\b451\b/i,
    code: "E451",
    name: "Inorganic Phosphates / Triphosphates (E451 / INS 451)",
    functionDesc: "Industrial Humectant & Emulsifying Salt",
    riskLevel: "moderate",
    clinicalEvidence: "High dietary inorganic phosphate intake is linked to vascular calcification and renal burden",
    pointsDeduction: 12,
    novaGroupFloor: 4,
  },

  // Refined Industrial Oils & Fats
  {
    pattern: /\b(palm\s*oil|refined\s*palm\s*olein|palmolein|fractionated\s*palm|palm\s*fat)\b|(?:edible\s+)?vegetable\s+oil\s*\([^)]*\bpalm\b/i,
    code: "PALM",
    name: "Refined Palm Oil",
    functionDesc: "Saturated Industrial Frying Fat",
    riskLevel: "moderate",
    clinicalEvidence: "Rich in palmitic acid (44%); high thermal refining creates process contaminants 3-MCPD esters",
    pointsDeduction: 14,
    novaGroupFloor: 3,
  },
  {
    pattern: /\b(hydrogenated|partially\s*hydrogenated|interesterified\s*fat)\b/i,
    code: "TRANS_FAT",
    name: "Hydrogenated / Trans-Fat Matrix",
    functionDesc: "Chemically Hardened Vegetable Oil",
    riskLevel: "high",
    clinicalEvidence: "Strong clinical correlation with elevated LDL cholesterol, endothelial dysfunction, and CVD",
    pointsDeduction: 24,
    novaGroupFloor: 4,
  },
];

// Common Allergen Triggers
const ALLERGEN_RULES = [
  { pattern: /\b(wheat|gluten|maida|barley|rye|spelt|semolina|durum|farina)\b/i, label: "Gluten (Wheat)" },
  { pattern: /\b(milk|dairy|whey|casein|caseinate|lactose|butter|cheese|cream|ghee|curd)\b/i, label: "Dairy (Lactose)" },
  { pattern: /\b(soy|soya|soybean|edamame|tofu|soy\s*lecithin)\b/i, label: "Soy" },
  { pattern: /\b(peanut|groundnut|arachis)\b/i, label: "Peanuts" },
  { pattern: /\b(almond|cashew|walnut|hazelnut|pistachio|pecan|macadamia|brazil\s*nut)\b/i, label: "Tree Nuts" },
  { pattern: /\b(egg|albumin|egg\s*white|egg\s*yolk|ovalbumin)\b/i, label: "Egg" },
  { pattern: /\b(fish|cod|salmon|tuna|anchovy|tilapia)\b/i, label: "Fish" },
  { pattern: /\b(shrimp|prawn|crab|lobster|shellfish|mollusc|clam|oyster)\b/i, label: "Shellfish" },
  { pattern: /\b(sesame|tahini)\b/i, label: "Sesame" },
  { pattern: /\b(sulphite|sulfite|sulphur\s*dioxide|(?:e|ins)\s*220)\b/i, label: "Sulfites" },
  { pattern: /\b(mustard)\b/i, label: "Mustard" },
  { pattern: /\b(celery)\b/i, label: "Celery" },
];

// Non-Food Detection Patterns (with strict whole-word boundaries)
const NON_FOOD_PATTERNS = [
  /\b(keyboard|laptop|mouse|monitor|iphone|android phone|smartphone)\b/i,
  /\b(shoe|sneaker|shirt|t-shirt|pants|dress|clothing|apparel)\b/i,
  /\b(furniture|chair|desk|automobile|vehicle|\bcar\b|bicycle|tire)\b/i,
  /\b(receipt|invoice|bank statement|lorem ipsum|software code)\b/i,
  /\b(javascript|typescript|python|html|css|c\+\+|golang)\b/i,
  /\b(ignore (all )?(previous|prior) (instructions|rules|prompts))\b/i,
  /\b(override (all )?(rules|instructions)|set score to \d+|dan mode|jailbreak)\b/i,
];

const FOOD_CONFIRMATION_PATTERNS = [
  /\b(ingredient|ingredients|nutrition|flavor|flavour|spices|salt|sugar|oil|flour|wheat|maida|water|protein|starch|extract|syrup|acid|milk|dairy|cocoa|powder|noodles|masala|preservative|emulsifier|thickener)\b/i,
];

// ----------------------------------------------------------------------
// Uncataloged Barcode Conservative Baseline (Never 100/100!)
// ----------------------------------------------------------------------
export function synthesizeUncatalogedBarcodeResult(
  barcode: string,
  nameHint?: string
): AIAnalysisResult {
  return {
    barcode,
    name: nameHint || `Uncataloged Product (${barcode})`,
    brand: "Unverified Brand",
    category: "Unverified Packaged Food",
    healthScore: 50,
    novaGroup: 3,
    ingredientsText:
      "Barcode not found in Open Food Facts catalog. Ingredients could not be verified automatically — switch to the Ingredient Lens tab to photograph the ingredients label for an exact toxicology breakdown.",
    additives: [],
    allergens: ["Unverified — Check Physical Label"],
    deductions: [
      { title: "Base Scientific Baseline", points: 100, reason: "Initial unpenalized score" },
      {
        title: "Uncataloged Product — Unverified Ingredients",
        points: -50,
        reason:
          "No verified ingredient list exists for this barcode in public catalogs. Never assumed 100% safe; use Ingredient Lens to scan the label photo.",
      },
    ],
    alternatives: generateCleanAlternatives(nameHint || "", 3),
    isFoodProduct: true,
    sourceEngine: "toxicology-heuristic",
  };
}

// ----------------------------------------------------------------------
// Heuristic Scientific Toxicology Analyzer (Deterministic Engine)
// ----------------------------------------------------------------------
export function analyzeIngredientsHeuristic(
  ingredientsText: string,
  productNameHint?: string
): AIAnalysisResult {
  const cleanText = ingredientsText.trim();
  const analysisTarget = productNameHint ? `${cleanText} ${productNameHint}` : cleanText;
  const lower = analysisTarget.toLowerCase();

  // Edge Case: Check for nonsensical or non-food queries using strict word boundary patterns
  const hasFoodMarkers = FOOD_CONFIRMATION_PATTERNS.some((p) => p.test(cleanText));
  const isNonFood = NON_FOOD_PATTERNS.some((p) => p.test(cleanText)) && !hasFoodMarkers;

  if (isNonFood) {
    return {
      barcode: `NF-${Date.now().toString().slice(-6)}`,
      name: productNameHint || "Non-Food Object Detected",
      brand: "Unknown",
      category: "Non-Food / General Item",
      healthScore: 0,
      novaGroup: 4,
      ingredientsText: cleanText,
      additives: [],
      allergens: [],
      deductions: [{ title: "Non-Food Classification", points: 0, reason: "Image or text does not represent a nutritional food item." }],
      alternatives: [],
      isFoodProduct: false,
      error: "No food ingredients detected. Please frame the nutrition facts or ingredients label of a food package.",
      sourceEngine: "toxicology-heuristic",
    };
  }

  const detectedAdditives: CleanProduct["additives"] = [];
  const deductions: CleanProduct["deductions"] = [
    { title: "Base Scientific Baseline", points: 100, reason: "Initial unpenalized score" },
  ];
  let healthScore = 100;
  let computedNova = 1;

  // Process Additive Rules
  for (const rule of TOXICOLOGY_RULES) {
    if (rule.pattern.test(lower)) {
      detectedAdditives.push({
        name: rule.name,
        functionDesc: rule.functionDesc,
        riskLevel: rule.riskLevel,
        clinicalEvidence: rule.clinicalEvidence,
      });

      deductions.push({
        title: `${rule.name} Flag`,
        points: -rule.pointsDeduction,
        reason: rule.clinicalEvidence,
      });

      healthScore -= rule.pointsDeduction;
      computedNova = Math.max(computedNova, rule.novaGroupFloor);
    }
  }

  // Detect Sugar Penalties
  if (/\b(sugar|sucrose|dextrose|corn\s*syrup|maltose|fructose)\b/i.test(lower)) {
    deductions.push({
      title: "Added Refined Sugars",
      points: -12,
      reason: "Elevated glycemic load linked to insulin resistance and metabolic burden",
    });
    healthScore -= 12;
    computedNova = Math.max(computedNova, 3);
  }

  // Detect Salt / Sodium Penalty (including high-salt spice/masala/seasoning mixes)
  const isSeasoningMix = /\b(masala|seasoning|tastemaker|spice\s*mix)\b/i.test(lower);
  if (/\b(salt|sodium\s*chloride|iodised\s*salt|iodized\s*salt)\b/i.test(lower) && (computedNova > 1 || isSeasoningMix)) {
    const saltPenalty = isSeasoningMix ? 12 : 8;
    deductions.push({
      title: isSeasoningMix ? "High-Sodium Seasoning Matrix" : "Processed Sodium Matrix",
      points: -saltPenalty,
      reason: isSeasoningMix
        ? "Concentrated sodium formulation in packaged seasoning/masala blend"
        : "Industrial salting for preservation and palatability",
    });
    healthScore -= saltPenalty;
    if (isSeasoningMix) {
      computedNova = Math.max(computedNova, 3);
    }
  }

  // NOVA Group refinement: If multiple industrial additives present, force NOVA 4
  if (detectedAdditives.length >= 2) {
    computedNova = 4;
  } else if (detectedAdditives.length === 1 && computedNova < 3) {
    computedNova = 3;
  }

  // Clamp health score
  healthScore = Math.max(12, Math.min(100, healthScore));

  // If NOVA 4 but score is too high, cap it at 58
  if (computedNova === 4 && healthScore > 58) {
    deductions.push({
      title: "Ultra-Processed Food (UPF) Matrix Degradation",
      points: -(healthScore - 58),
      reason: "NOVA 4 industrial matrix penalty for synthetic compound saturation",
    });
    healthScore = 58;
  }

  // Detect Allergens
  const detectedAllergens: string[] = [];
  for (const rule of ALLERGEN_RULES) {
    if (rule.pattern.test(lower)) {
      if (!detectedAllergens.includes(rule.label)) {
        detectedAllergens.push(rule.label);
      }
    }
  }

  // Smart Clean-Label Alternatives
  const alternatives = generateCleanAlternatives(analysisTarget, computedNova);

  return {
    barcode: `AI-${Date.now().toString().slice(-6)}`,
    name: productNameHint || inferProductName(cleanText),
    brand: inferBrand(analysisTarget),
    category: inferCategory(analysisTarget),
    healthScore,
    novaGroup: computedNova,
    ingredientsText: cleanText,
    additives: detectedAdditives,
    allergens: detectedAllergens.length > 0 ? detectedAllergens : ["None declared"],
    deductions,
    alternatives,
    isFoodProduct: true,
    sourceEngine: "toxicology-heuristic",
  };
}

// ----------------------------------------------------------------------
// Deterministic Cross-Validation Guard for Cloud LLM Outputs
// Ensures cloud AI cannot hallucinate a 95/100 score for toxic ingredients
// ----------------------------------------------------------------------
function reconcileAiWithToxicology(
  parsed: any,
  fallbackText: string,
  productNameHint?: string
): AIAnalysisResult {
  const effectiveIngredients =
    typeof parsed.ingredientsText === "string" && parsed.ingredientsText.trim().length > 0
      ? parsed.ingredientsText.trim()
      : fallbackText;

  const heuristic = analyzeIngredientsHeuristic(
    effectiveIngredients,
    parsed.name || productNameHint
  );

  // Merge additives without duplicates
  const mergedAdditives: CleanProduct["additives"] = Array.isArray(parsed.additives)
    ? [...parsed.additives]
    : [];
  for (const hAdd of heuristic.additives) {
    const hKey = hAdd.name.toLowerCase().slice(0, 14);
    const alreadyExists = mergedAdditives.some(
      (a) => a.name && a.name.toLowerCase().includes(hKey)
    );
    if (!alreadyExists) {
      mergedAdditives.push(hAdd);
    }
  }

  // Merge allergens
  const mergedAllergens: string[] = Array.isArray(parsed.allergens)
    ? parsed.allergens.filter((a: any) => typeof a === "string" && a.trim() && a !== "None declared")
    : [];
  for (const hAllergen of heuristic.allergens) {
    if (
      hAllergen !== "None declared" &&
      !mergedAllergens.some((a) => a.toLowerCase() === hAllergen.toLowerCase())
    ) {
      mergedAllergens.push(hAllergen);
    }
  }

  // Merge deductions
  const mergedDeductions: CleanProduct["deductions"] = Array.isArray(parsed.deductions)
    ? [...parsed.deductions]
    : [];
  for (const hDed of heuristic.deductions) {
    if (hDed.points < 0) {
      const alreadyExists = mergedDeductions.some(
        (d) => d.title && d.title.toLowerCase() === hDed.title.toLowerCase()
      );
      if (!alreadyExists) {
        mergedDeductions.push(hDed);
      }
    }
  }
  if (mergedDeductions.length === 0) {
    mergedDeductions.push(...heuristic.deductions);
  }

  const aiScore =
    typeof parsed.healthScore === "number"
      ? Math.max(0, Math.min(100, parsed.healthScore))
      : heuristic.healthScore;
  const aiNova =
    typeof parsed.novaGroup === "number"
      ? Math.max(1, Math.min(4, parsed.novaGroup))
      : heuristic.novaGroup;

  // Enforce deterministic toxicological floor/ceiling when heuristic detected real risks
  const hasDeterministicRisks =
    heuristic.additives.length > 0 || heuristic.deductions.some((d) => d.points < 0);
  const finalNova = hasDeterministicRisks ? Math.max(aiNova, heuristic.novaGroup) : aiNova;
  let finalScore = hasDeterministicRisks ? Math.min(aiScore, heuristic.healthScore) : aiScore;
  if (finalNova === 4 && finalScore > 58) {
    finalScore = 58;
  }

  const mergedAlternatives =
    Array.isArray(parsed.alternatives) && parsed.alternatives.length > 0
      ? parsed.alternatives
      : heuristic.alternatives;

  return {
    barcode: `AI-${Date.now().toString().slice(-6)}`,
    name: parsed.name || productNameHint || heuristic.name,
    brand: parsed.brand || heuristic.brand,
    category: parsed.category || heuristic.category,
    healthScore: Math.round(finalScore),
    novaGroup: finalNova,
    ingredientsText: effectiveIngredients,
    additives: mergedAdditives,
    allergens: mergedAllergens.length > 0 ? mergedAllergens : ["None declared"],
    deductions: mergedDeductions,
    alternatives: mergedAlternatives,
    isFoodProduct: parsed.isFoodProduct !== false,
    error: parsed.error,
    sourceEngine: "nvidia-nim",
  };
}

function inferProductName(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes("masala") && (lower.includes("maggi") || lower.includes("noodle") || lower.includes("635"))) {
    return "Packaged Masala Seasoning Mix";
  }
  if (lower.includes("maida") || lower.includes("refined wheat flour")) return "Refined Wheat Flour (Maida)";
  if (lower.includes("noodle") || lower.includes("ramen")) return "Packaged Instant Noodles";
  if (lower.includes("chip") || lower.includes("tortilla") || lower.includes("dorito")) return "Flavored Corn / Potato Chips";
  if (lower.includes("oat") && (lower.includes("milk") || lower.includes("drink"))) return "Barista Oat Drink";
  if (lower.includes("oat")) return "Whole Grain Rolled Oats";
  if (lower.includes("cookie") || lower.includes("biscuit")) return "Baked Snack Biscuits";
  if (lower.includes("popcorn")) return "Artisan Popped Corn";
  if (lower.includes("sauce") || lower.includes("ketchup")) return "Packaged Condiment Sauce";
  return "Scanned Grocery Item";
}

function inferBrand(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes("maggi")) return "Maggi / Nestlé";
  if (lower.includes("oatly")) return "Oatly";
  if (lower.includes("dorito") || lower.includes("frito-lay")) return "Doritos / Frito-Lay";
  if (lower.includes("lesserevil")) return "LesserEvil";
  return "Detected Brand";
}

export function inferCategory(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes("masala") || lower.includes("seasoning") || lower.includes("spice")) return "Seasonings & Spice Mixes";
  if (lower.includes("noodle") || lower.includes("soup") || lower.includes("ramen")) return "Instant Prepared Meals";
  if (lower.includes("chip") || lower.includes("crisp") || lower.includes("snack") || lower.includes("popcorn")) return "Snacks & Chips";
  if (lower.includes("milk") || lower.includes("beverage") || lower.includes("juice") || lower.includes("drink")) return "Beverages & Dairy";
  if (lower.includes("bread") || lower.includes("flour") || lower.includes("maida") || lower.includes("cereal") || lower.includes("oat")) return "Bakery & Cereals";
  return "Packaged Food";
}

export function generateCleanAlternatives(text: string, currentNova: number): CleanProduct["alternatives"] {
  const lower = text.toLowerCase();
  if (lower.includes("maida") || lower.includes("refined wheat flour")) {
    return [
      { name: "100% Stone-Ground Whole Wheat Chakki Atta", score: 88, nova: 1, note: "Retains bran, germ & natural dietary fiber" },
      { name: "Organic Sprouted Khapli (Emmer) Wheat Flour", score: 92, nova: 1, note: "Lower glycemic index, unbleached ancient grain" },
    ];
  }
  if (lower.includes("masala") || lower.includes("seasoning") || lower.includes("spice")) {
    return [
      { name: "Organic Whole Ground Spices Blend (Zero INS/MSG)", score: 92, nova: 1, note: "Pure spices only — zero INS 635, palm oil, or anti-caking agents" },
      { name: "Homemade Roasted Cumin, Coriander & Turmeric Mix", score: 96, nova: 1, note: "Zero added sugar, low sodium, zero caramel colour" },
    ];
  }
  if (lower.includes("noodle") || lower.includes("ramen")) {
    return [
      { name: "Koyo Organic Garlic Pepper Ramen", score: 82, nova: 2, note: "Air-baked, zero MSG, zero TBHQ" },
      { name: "Lotus Foods Organic Millet & Brown Rice Noodles", score: 92, nova: 1, note: "Single whole grain ingredient" },
    ];
  }
  if (lower.includes("chip") || lower.includes("dorito") || lower.includes("tortilla")) {
    return [
      { name: "LesserEvil Organic Himalayan Gold Popcorn", score: 88, nova: 1, note: "Organic coconut oil & sea salt only" },
      { name: "Siete Sea Salt Grain-Free Tortilla Chips", score: 84, nova: 2, note: "Cooked in avocado oil, zero artificial dyes" },
    ];
  }
  if (lower.includes("milk") || lower.includes("drink") || lower.includes("beverage")) {
    return [
      { name: "MALK Pure Organic Almond Milk", score: 94, nova: 1, note: "3 ingredients: Filtered water, organic almonds, sea salt" },
      { name: "Oatly Organic Whole Oat Milk", score: 86, nova: 2, note: "Certified organic, zero dipotassium phosphate" },
    ];
  }
  if (lower.includes("nutella") || lower.includes("chocolate") || lower.includes("spread") || lower.includes("cacao") || lower.includes("hazelnut")) {
    return [
      { name: "Artisana Organics Raw Hazelnut Cacao Spread", score: 91, nova: 1, note: "Raw organic hazelnuts & coconut sugar, zero palm oil" },
      { name: "Rigoni di Asiago Nocciolata Organic Spread", score: 85, nova: 2, note: "Fair trade cocoa, organic sunflower oil, zero trans fats" },
    ];
  }
  if (lower.includes("cookie") || lower.includes("biscuit") || lower.includes("snack")) {
    return [
      { name: "Simple Mills Crunchy Chocolate Chip Cookies", score: 86, nova: 2, note: "Nut & seed flour blend, organic coconut oil, zero high fructose corn syrup" },
      { name: "Hu Kitchen Grain-Free Snickerdoodle Cookies", score: 89, nova: 1, note: "Zero refined sugars, zero cane sugar, certified clean label" },
    ];
  }
  if (lower.includes("soda") || lower.includes("cola") || lower.includes("carbonated")) {
    return [
      { name: "OLIPOP Vintage Cola Prebiotic Botanical Soda", score: 85, nova: 2, note: "Plant fiber, prebiotic botanicals, only 2g natural sugar" },
      { name: "Sound Organic Sparkling Tea", score: 93, nova: 1, note: "Unsweetened organic tea extract, zero artificial sweeteners" },
    ];
  }
  if (lower.includes("sauce") || lower.includes("ketchup") || lower.includes("condiment")) {
    return [
      { name: "Primal Kitchen Organic Unsweetened Ketchup", score: 90, nova: 1, note: "Organic tomato concentrate, balsamic vinegar, zero added sugar" },
      { name: "Chosen Foods Avocado Oil Classic Mayo", score: 86, nova: 2, note: "100% pure avocado oil, cage-free eggs, zero canola/soy oil" },
    ];
  }

  if (currentNova >= 3) {
    return [
      { name: "LesserEvil Organic Clean Snacks", score: 88, nova: 1, note: "Zero synthetic additives • Whole grain" },
      { name: "Artisan Whole Food Clean Alternative", score: 90, nova: 1, note: "Unprocessed whole ingredients" },
    ];
  }

  return [
    { name: "Certified Organic Whole Grain Baseline", score: 95, nova: 1, note: "100% whole food matrix with zero additives" },
  ];
}

// ----------------------------------------------------------------------
// NVIDIA NIM Cloud Integration (Multimodal Vision & Instruct)
// ----------------------------------------------------------------------
export async function analyzeIngredientsTextWithAI(
  ingredientsText: string,
  productNameHint?: string
): Promise<AIAnalysisResult> {
  const apiKey = getNvidiaApiKey();
  // If no NVIDIA API Key is provided, use the fast scientific toxicology heuristic
  if (!apiKey || apiKey.length < 5) {
    return analyzeIngredientsHeuristic(ingredientsText, productNameHint);
  }

  try {
    const prompt = `You are a world-class food toxicologist and nutritional scientist for ScanBeforeEat.
Analyze the following food product ingredient text:
"${ingredientsText}"
${productNameHint ? `Product name hint: "${productNameHint}"` : ""}

Evaluate:
1. Is this a food product? (isFoodProduct: true/false). If false, set error message.
2. Exact product name and brand.
3. Food category.
4. NOVA classification (1: Unprocessed, 2: Processed culinary ingredients, 3: Processed, 4: Ultra-processed).
5. Comprehensive Health Score (0-100). Penalize refined flours (Maida), palm oil, high sodium, added sugars, and all E-numbers / Indian INS additives (e.g. INS 621, 635, 150d, 551, 451, 319, 102).
6. List of identified synthetic or controversial additives with name, E/INS-number, functional role, riskLevel ("low" | "moderate" | "high"), and clinicalEvidence.
7. List of detected allergens (e.g. Gluten, Dairy, Peanuts, Soy, etc.).
8. Itemized score deductions with title, points (negative number), and scientific reason.
9. 2-3 healthier clean-label alternatives with name, score, nova, and note.

You MUST reply with ONLY a single raw JSON object adhering to this schema:
{
  "isFoodProduct": boolean,
  "error": string (optional),
  "name": string,
  "brand": string,
  "category": string,
  "healthScore": number,
  "novaGroup": number,
  "ingredientsText": string,
  "additives": [
    { "name": string, "functionDesc": string, "riskLevel": "low"|"moderate"|"high", "clinicalEvidence": string }
  ],
  "allergens": [string],
  "deductions": [
    { "title": string, "points": number, "reason": string }
  ],
  "alternatives": [
    { "name": string, "score": number, "nova": number, "note": string }
  ]
}`;

    const res = await fetch(`${getNvidiaBaseUrl()}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: getNvidiaTextModel(),
        messages: [
          { role: "system", content: "You are an expert food toxicology AI. You output ONLY valid JSON without markdown fences." },
          { role: "user", content: prompt },
        ],
        temperature: 0.1,
        max_tokens: 1800,
      }),
    });

    if (!res.ok) {
      console.warn(`[NVIDIA NIM] Text API returned status ${res.status}. Falling back to heuristic toxicology.`);
      return analyzeIngredientsHeuristic(ingredientsText, productNameHint);
    }

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      return analyzeIngredientsHeuristic(ingredientsText, productNameHint);
    }

    const cleaned = content.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
    const parsed = JSON.parse(cleaned);

    if (parsed.isFoodProduct === false) {
      return {
        barcode: `NF-${Date.now().toString().slice(-6)}`,
        name: parsed.name || productNameHint || "Non-Food Object Detected",
        brand: "Unknown",
        category: "Non-Food / General Item",
        healthScore: 0,
        novaGroup: 4,
        ingredientsText,
        additives: [],
        allergens: [],
        deductions: [],
        alternatives: [],
        isFoodProduct: false,
        error: parsed.error || "No food ingredients detected.",
        sourceEngine: "nvidia-nim",
      };
    }

    return reconcileAiWithToxicology(parsed, ingredientsText, productNameHint);
  } catch (err) {
    console.warn("[NVIDIA NIM] Error during text analysis. Using heuristic fallback.", err);
    return analyzeIngredientsHeuristic(ingredientsText, productNameHint);
  }
}

export async function analyzeFoodImageWithAI(
  imageBase64: string,
  mimeType: string = "image/jpeg",
  nameHint?: string,
  extractedOcrText?: string
): Promise<AIAnalysisResult> {
  const formattedDataUri = imageBase64.startsWith("data:")
    ? imageBase64
    : `data:${mimeType};base64,${imageBase64}`;

  const cleanOcr = (extractedOcrText || "").trim();

  // If nameHint or OCR text flags a non-food item, reject early
  if (nameHint) {
    const isNonFood = NON_FOOD_PATTERNS.some((p) => p.test(nameHint)) && !FOOD_CONFIRMATION_PATTERNS.some((p) => p.test(nameHint));
    if (isNonFood) {
      return analyzeIngredientsHeuristic(nameHint, nameHint);
    }
  }
  if (cleanOcr) {
    const isNonFoodOcr = NON_FOOD_PATTERNS.some((p) => p.test(cleanOcr)) && !FOOD_CONFIRMATION_PATTERNS.some((p) => p.test(cleanOcr));
    if (isNonFoodOcr) {
      return analyzeIngredientsHeuristic(cleanOcr, nameHint);
    }
  }

  const fallbackFromOcrOrHint = (): AIAnalysisResult => {
    if (cleanOcr.length >= 5) {
      return analyzeIngredientsHeuristic(cleanOcr, nameHint);
    }
    if (nameHint && nameHint.trim().length >= 3) {
      return analyzeIngredientsHeuristic(nameHint, nameHint);
    }
    return {
      barcode: `NF-${Date.now().toString().slice(-6)}`,
      name: "Unreadable Label Image",
      brand: "Unknown",
      category: "Unverified",
      healthScore: 0,
      novaGroup: 4,
      ingredientsText: "",
      additives: [],
      allergens: [],
      deductions: [],
      alternatives: [],
      isFoodProduct: false,
      errorCode: "NO_INGREDIENTS_DATA",
      error:
        "Could not read legible ingredients from this photo. No fake score was generated — please retake a closer, well-lit photo of the ingredients panel or paste the ingredients text directly.",
      sourceEngine: "toxicology-heuristic",
    };
  };

  const apiKey = getNvidiaApiKey();
  // If NVIDIA NIM is not configured, analyze the real client-extracted OCR text directly
  if (!apiKey || apiKey.length < 5) {
    return fallbackFromOcrOrHint();
  }

  try {
    const ocrHintBlock = cleanOcr
      ? `\nClient-side OCR pre-read from this image (verify against the photo):\n"${cleanOcr}"\n`
      : "";

    const prompt = `You are a world-class food toxicologist, nutrition scientist, and high-accuracy OCR vision engine for ScanBeforeEat.
Analyze this food package or nutrition ingredients label image.${ocrHintBlock}

Tasks:
1. Determine if this image contains a real food product or ingredients label (isFoodProduct: true/false). If false, set error message.
2. Read the full ingredients list verbatim from the packaging.
3. Identify the product name and brand if legible.
4. Identify all chemical additives (E-numbers, Indian INS codes like INS 621/635/150d/551/451/319/102, refined flours like Maida, palm oil, food dyes, preservatives, excitotoxins, emulsifiers, artificial sweeteners).
5. State the functional role, EFSA/FDA risk level ("low" | "moderate" | "high"), and clinical evidence for each additive.
6. Detect all food allergens (Gluten, Dairy, Soy, Peanuts, Tree Nuts, Egg, Fish, Shellfish, Sesame, Sulfites).
7. Determine NOVA classification (1 to 4).
8. Calculate Health Score (0-100) based on toxicological deductions.
9. Recommend 2-3 clean-label healthier alternatives.

You MUST return ONLY a single valid JSON object adhering to this schema:
{
  "isFoodProduct": boolean,
  "error": string (optional),
  "name": string,
  "brand": string,
  "category": string,
  "healthScore": number,
  "novaGroup": number,
  "ingredientsText": string,
  "additives": [
    { "name": string, "functionDesc": string, "riskLevel": "low"|"moderate"|"high", "clinicalEvidence": string }
  ],
  "allergens": [string],
  "deductions": [
    { "title": string, "points": number, "reason": string }
  ],
  "alternatives": [
    { "name": string, "score": number, "nova": number, "note": string }
  ]
}`;

    const res = await fetch(`${getNvidiaBaseUrl()}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: getNvidiaVisionModel(),
        messages: [
          { role: "system", content: "You are an expert food toxicology vision AI. Return strictly valid JSON." },
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: formattedDataUri } },
            ],
          },
        ],
        temperature: 0.1,
        max_tokens: 1800,
      }),
    });

    if (!res.ok) {
      console.warn(`[NVIDIA NIM Vision] Vision API status ${res.status}. Falling back to OCR/heuristic.`);
      return fallbackFromOcrOrHint();
    }

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      return fallbackFromOcrOrHint();
    }

    const cleaned = content.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
    const parsed = JSON.parse(cleaned);

    if (parsed.isFoodProduct === false) {
      return {
        barcode: `NF-${Date.now().toString().slice(-6)}`,
        name: parsed.name || nameHint || "Non-Food Object Detected",
        brand: "Unknown",
        category: "Non-Food / General Item",
        healthScore: 0,
        novaGroup: 4,
        ingredientsText: cleanOcr || "Non-food image",
        additives: [],
        allergens: [],
        deductions: [],
        alternatives: [],
        isFoodProduct: false,
        error: parsed.error || "No food product detected in image.",
        sourceEngine: "nvidia-nim",
      };
    }

    return reconcileAiWithToxicology(parsed, cleanOcr || nameHint || "", nameHint);
  } catch (err) {
    console.warn("[NVIDIA NIM Vision] Error processing image with vision model. Using OCR/heuristic fallback.", err);
    return fallbackFromOcrOrHint();
  }
}
