import type { DietaryFilter, DishIntent, ParsedBudgetIntent } from "../types.js";

const ALIAS_MAP: Array<{ match: RegExp; label: string; keywords: string[]; role: DishIntent["role"] }> = [
  {
    match: /\b(veg\s+)?pizzas?\b|\bmargherita\b|\bfarmhouse\b/i,
    label: "pizza",
    keywords: ["pizza", "veg pizza", "margherita", "cheese pizza", "corn pizza", "farmhouse"],
    role: "main"
  },
  {
    match: /\b(french\s+|peri[\s-]?peri\s+|masala\s+|salted\s+)?fries\b/i,
    label: "fries",
    keywords: ["fries", "french fries", "peri peri fries", "peri-peri fries", "masala fries"],
    role: "side"
  },
  {
    match: /\bchicken\s+biryani\b/i,
    label: "chicken biryani",
    keywords: ["chicken biryani", "biryani", "dum biryani", "hyderabadi chicken biryani"],
    role: "main"
  },
  {
    match: /\bbiryani\b/i,
    label: "biryani",
    keywords: ["biryani", "veg biryani", "chicken biryani"],
    role: "main"
  },
  {
    match: /\b(coke|coca[\s-]?cola|cola|pepsi|thums\s*up|cold\s*drink)\b/i,
    label: "coke",
    keywords: ["coke", "coca cola", "cola", "cold drink", "pepsi", "thums up"],
    role: "beverage"
  },
  {
    match: /\bpaneer\s+(tikka\s+)?(roll|wrap|kathi|frankie)s?\b/i,
    label: "paneer roll",
    keywords: [
      "paneer roll",
      "paneer kathi roll",
      "paneer wrap",
      "paneer frankie",
      "paneer tikka roll",
      "paneer tikka wrap"
    ],
    role: "main"
  },
  {
    match: /\b(veg\s+)?(roll|wrap|kathi|frankie)s?\b/i,
    label: "roll",
    keywords: ["roll", "veg roll", "paneer roll", "wrap", "tikka roll", "kathi roll", "frankie"],
    role: "main"
  },
  {
    match: /\b(cold\s*coffee|iced\s*(coffee|mocha|latte)|frappe|coffee)\b/i,
    label: "cold coffee",
    keywords: ["cold coffee", "iced mocha", "cold brew", "frappe", "iced coffee", "iced latte"],
    role: "beverage"
  },
  {
    match: /\b(veg\s+|chicken\s+|paneer\s+)?burgers?\b/i,
    label: "burger",
    keywords: ["burger", "veg burger", "burgers"],
    role: "main"
  },
  {
    match: /\bchole\s+bh?ature\b|\bchana\s+bh?atura\b/i,
    label: "chole bhature",
    keywords: ["chole bhature", "chole bathure", "chana bhatura", "chole bhatura", "pindi chole bhature"],
    role: "main"
  },
  {
    match: /\bsushi\b/i,
    label: "sushi",
    keywords: ["sushi", "maki", "nigiri", "california roll"],
    role: "main"
  },
  {
    match: /\bmatcha\b/i,
    label: "matcha",
    keywords: ["matcha", "matcha latte", "iced matcha"],
    role: "beverage"
  },
  {
    match: /\bgarlic\s+bread\b/i,
    label: "garlic bread",
    keywords: ["garlic bread", "sides"],
    role: "side"
  }
];

const NON_VEG_PATTERN = /\b(non[\s-]?veg|chicken|egg|mutton|fish|prawn|gosht|keema)\b/i;
const VEG_PATTERN = /\b(veg|vegetarian|paneer|pure\s*veg)\b/i;

export function isKnownDishAlias(phrase: string): boolean {
  return ALIAS_MAP.some((entry) => entry.match.test(phrase));
}

export function parseBudgetIntentDeterministically(rawQuery: string): ParsedBudgetIntent {
  const cleaned = rawQuery.trim();

  // 1. Extract budget cap
  const budgetMatch =
    cleaned.match(/(?:under|below|within|max|budget|<=|less\s+than|upto|up\s+to)\s*(?:₹|rs\.?|inr)?\s*(\d{2,4})\b/i) ??
    cleaned.match(/(?:₹|rs\.?|inr)\s*(\d{2,4})\b/i);

  const budgetCapInr = budgetMatch ? Number(budgetMatch[1]) : 200;
  const hasExplicitBudget = Boolean(budgetMatch);

  // 2. Remove budget clause and filler phrases before splitting dish phrases
  let dishText = cleaned
    .replace(/(?:under|below|within|max|budget|<=|less\s+than|upto|up\s+to)\s*(?:₹|rs\.?|inr)?\s*\d{2,4}\b/gi, " ")
    .replace(/(?:₹|rs\.?|inr)\s*\d{2,4}\b/gi, " ")
    .replace(/\b(find\s+me|get\s+me|i\s+want|order|please|show\s+me|for|only|all[\s-]?in)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  // 3. Dietary detection
  let dietary: DietaryFilter = "ANY";
  if (NON_VEG_PATTERN.test(cleaned)) {
    dietary = "NON_VEG";
  } else if (VEG_PATTERN.test(cleaned)) {
    dietary = "VEG";
  }

  // 4. Split dish phrases
  const rawSegments = dishText
    .split(/\s*(?:\band\b|\bwith\b|\bplus\b|\+|&|,)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const items: DishIntent[] = [];
  const segments = rawSegments.length > 0 ? rawSegments : [cleaned];

  segments.forEach((segment, index) => {
    const qtyMatch = segment.match(/^(\d+)\s+(.+)$/);
    const quantity = qtyMatch ? Math.min(10, Math.max(1, Number(qtyMatch[1]))) : 1;
    let phrase = (qtyMatch ? qtyMatch[2] : segment).trim();

    const requiresNonVeg = NON_VEG_PATTERN.test(phrase);
    const alias = ALIAS_MAP.find((entry) => entry.match.test(phrase));

    // Strip leading "veg " if alias matches generic dish like "veg burger" -> "burger"
    const normalizedLabel = alias
      ? alias.label
      : phrase.replace(/^(veg|non[\s-]?veg)\s+/i, "").toLowerCase();

    const keywords = alias
      ? alias.keywords
      : Array.from(
          new Set([
            normalizedLabel,
            phrase.toLowerCase(),
            ...normalizedLabel.split(/\s+/).filter((t) => t.length >= 3)
          ])
        );

    items.push({
      id: `intent_${index + 1}`,
      label: normalizedLabel,
      keywords,
      quantity,
      role: alias?.role ?? (index === 0 ? "main" : "side"),
      requiresNonVeg
    });
  });

  // Fulfillment preference hints
  let fulfillmentPreference: ParsedBudgetIntent["fulfillmentPreference"] = "BOTH";
  if (/\b(delivery\s+only|home\s+delivery)\b/i.test(cleaned)) {
    fulfillmentPreference = "DELIVERY";
  } else if (/\b(dine[\s-]?out\s+only|walk[\s-]?in\s+only)\b/i.test(cleaned)) {
    fulfillmentPreference = "DINEOUT";
  }

  return {
    rawQuery: cleaned,
    items: items.slice(0, 6),
    budgetCapInr,
    dietary,
    fulfillmentPreference,
    parserUsed: "DETERMINISTIC_RULES",
    confidence: hasExplicitBudget ? 0.94 : 0.7
  };
}
