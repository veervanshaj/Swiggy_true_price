import { GoogleGenAI } from "@google/genai";
import {
  isKnownDishAlias,
  ParsedBudgetIntentSchema,
  parseBudgetIntentDeterministically,
  type ParsedBudgetIntent
} from "@swiggy-trueprice/shared";
import { config } from "../config.js";

const FUZZY_HINT_REGEX =
  /\b(high\s*protein|spicy|comfort|healthy|crispy|filling|light|midnight|cheat|guilt\s*free|something)\b/i;

const INTENT_CACHE_TTL_MS = 30 * 60 * 1000;
const geminiIntentCache = new Map<string, { value: ParsedBudgetIntent; expiresAt: number }>();

export async function parseIntentWithFallback(rawQuery: string): Promise<ParsedBudgetIntent> {
  const deterministic = parseBudgetIntentDeterministically(rawQuery);
  const wordCount = rawQuery.trim().split(/\s+/).filter(Boolean).length;
  const hasUnknownDish = deterministic.items.some((item) => !isKnownDishAlias(item.label));

  const shouldUseGemini =
    Boolean(config.geminiApiKey) &&
    (FUZZY_HINT_REGEX.test(rawQuery) ||
      deterministic.confidence < 0.85 ||
      wordCount > 9 ||
      hasUnknownDish);

  if (!shouldUseGemini) {
    return deterministic;
  }

  const cacheKey = rawQuery.trim().toLowerCase();
  const cached = geminiIntentCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  try {
    const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
    const prompt = `Extract structured Indian food-order intent from this user query: "${rawQuery}".
For each dish, include common Indian restaurant / Swiggy menu synonyms in "keywords" (e.g., "paneer roll" -> ["paneer roll", "kathi roll", "paneer wrap", "frankie"]; "cold coffee" -> ["cold coffee", "frappe", "iced coffee", "iced latte"]).
Return ONLY valid JSON matching this schema:
{
  "rawQuery": string,
  "items": [{ "id": "intent_1", "label": string, "keywords": string[], "quantity": number, "role": "main"|"side"|"beverage"|"dessert"|"any", "requiresNonVeg": boolean }],
  "budgetCapInr": number,
  "dietary": "VEG"|"NON_VEG"|"ANY",
  "fulfillmentPreference": "BOTH"|"DELIVERY"|"DINEOUT",
  "parserUsed": "GEMINI_LLM",
  "confidence": number
}`;

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Gemini intent timeout (2500ms)")), 2500)
    );

    const response = await Promise.race([
      ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          temperature: 0.1
        }
      }),
      timeoutPromise
    ]);

    const text = response.text?.trim();
    if (!text) return deterministic;

    const parsedJson = JSON.parse(text);
    const validated = ParsedBudgetIntentSchema.safeParse({
      ...parsedJson,
      rawQuery,
      parserUsed: "GEMINI_LLM"
    });

    if (validated.success) {
      // Preserve any deterministic keywords alongside Gemini's expanded synonyms
      const mergedItems = validated.data.items.map((gItem, idx) => {
        const detItem = deterministic.items[idx];
        const combinedKeywords = Array.from(
          new Set([...gItem.keywords, ...(detItem?.keywords ?? [])].map((k) => k.toLowerCase()))
        );
        return { ...gItem, keywords: combinedKeywords };
      });
      const merged: ParsedBudgetIntent = { ...validated.data, items: mergedItems };
      geminiIntentCache.set(cacheKey, {
        value: merged,
        expiresAt: Date.now() + INTENT_CACHE_TTL_MS
      });
      return merged;
    }
    return deterministic;
  } catch {
    return deterministic;
  }
}
