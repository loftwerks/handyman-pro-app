/**
 * Phase 9 — AI-assisted estimating.
 *
 * TWO paths, kept strictly separate and labelled honestly:
 *
 * 1. DETERMINISTIC (works today, no key): a pure function that
 *    tokenises the job/estimate text and matches keywords against the
 *    business's ACTIVE price book items (name + description) and the
 *    service category. Suggested items are priced from the CURRENT
 *    price book. Deterministic output is NEVER labelled AI output: the
 *    suggestion row stores provider 'deterministic' and the API returns
 *    generatedBy 'deterministic-rules'.
 *
 * 2. LLM adapter (behind env config, Phase 7 pattern): when
 *    AI_API_KEY is present, generate() attempts a real fetch-based call
 *    (global fetch, NOT the Node https client — Phase 2 proxy lesson)
 *    to AI_BASE_URL (default OpenAI chat-completions) with AI_MODEL
 *    (default gpt-4o-mini). Any failure — network, non-2xx, unparsable
 *    response — falls back to the deterministic generator and the
 *    response says so (llmFallback: true). No key exists in this
 *    environment, so the LLM path is unit-tested with a mocked fetch
 *    only and is never claimed live.
 */
import type { PriceBookItem } from "../drizzle/schema";

export interface SuggestedLineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  priceBookItemId?: number | null;
}

const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "this", "that", "need", "needs",
  "want", "please", "our", "your", "have", "has", "will", "would",
  "into", "about", "after", "before", "when", "week", "also", "per",
  "fix", "repair", // too generic to match on alone
  // Generic trade words that appear in half the price book and match
  // on wording alone (e.g. "replacement" matching a breaker panel on
  // a faucet job): they only count when paired with a real noun.
  "replacement", "install", "installation", "labor", "labour",
  "billable", "service", "standard", "each", "year", "warranty",
]);

/** Small synonym map so everyday words match price-book terms. */
const SYNONYMS: Record<string, string> = {
  tap: "faucet",
  leak: "faucet",
  leaking: "faucet",
  drip: "faucet",
  dripping: "faucet",
  clog: "drain",
  clogged: "drain",
  paint: "painting",
  mow: "lawn",
  mower: "lawn",
  grass: "lawn",
  light: "ceiling",
  socket: "outlet",
  plug: "outlet",
};

export function tokenise(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
    .map((w) => SYNONYMS[w] ?? w);
}

export interface DeterministicMatch {
  item: PriceBookItem;
  score: number;
  matchedTokens: string[];
}

/**
 * Score each active price book item against the text tokens. A token
 * matches when it appears in the item's name/description tokens, or
 * when the item's category matches the service category name. Items
 * with score > 0 are returned best-first (max 5). Labour items score
 * lower than materials for the same token (a faucet mention suggests
 * the cartridge first, the labour second) — implemented as a 0.5
 * penalty on service-type items so materials surface first.
 */
export function matchPriceBookItems(
  text: string,
  priceBookItems: PriceBookItem[],
  serviceCategoryName?: string | null,
): DeterministicMatch[] {
  const tokens = new Set(tokenise(text));
  if (tokens.size === 0) return [];
  const categoryTokens = serviceCategoryName ? new Set(tokenise(serviceCategoryName)) : new Set<string>();
  const scored: DeterministicMatch[] = [];
  for (const item of priceBookItems) {
    if (!item.active) continue;
    const itemTokens = new Set(tokenise(`${item.name} ${item.description ?? ""}`));
    const matched = [...tokens].filter((t) => itemTokens.has(t));
    // No token match, no suggestion: a bare category overlap (e.g. a
    // faucet job suggesting a water heater because both are Plumbing)
    // is noise, not a suggestion. The category only boosts an item
    // that already matched on wording.
    if (matched.length === 0) continue;
    let score = matched.length;
    if (item.category && categoryTokens.size > 0) {
      const itemCategoryTokens = new Set(tokenise(item.category));
      const categoryOverlap = [...categoryTokens].filter((t) => itemCategoryTokens.has(t)).length;
      score += categoryOverlap;
    }
    if (item.type === "service") score -= 0.5;
    scored.push({ item, score, matchedTokens: matched });
  }
  scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  return scored.slice(0, 5);
}

/** Deterministic suggestions for a block of job/estimate text. */
export function generateDeterministicSuggestions(
  text: string,
  priceBookItems: PriceBookItem[],
  serviceCategoryName?: string | null,
): SuggestedLineItem[] {
  return matchPriceBookItems(text, priceBookItems, serviceCategoryName).map((m) => ({
    description: m.item.name,
    quantity: 1,
    unitPrice: Number(m.item.unitPrice),
    priceBookItemId: m.item.id,
  }));
}

// ---------------------------------------------------------------------------
// LLM provider adapter (env-gated, fetch-based, mocked-fetch tested)
// ---------------------------------------------------------------------------

export interface AiAssistStatus {
  /** "llm" only when a key is present; otherwise the deterministic generator is the provider. */
  provider: "deterministic" | "llm";
  configured: boolean;
  /** Never true without a successful live probe — no probe exists yet. */
  liveVerified: false;
  missingVars: string[];
  model: string | null;
}

export function getAiAssistStatus(env: Record<string, string | undefined> = process.env): AiAssistStatus {
  const missingVars: string[] = [];
  if (!env.AI_API_KEY || String(env.AI_API_KEY).trim() === "") missingVars.push("AI_API_KEY");
  const configured = missingVars.length === 0;
  return {
    provider: configured ? "llm" : "deterministic",
    configured,
    liveVerified: false,
    missingVars,
    model: configured ? (env.AI_MODEL ?? "gpt-4o-mini") : null,
  };
}

export interface LlmGenerateOptions {
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
  /** Timeout for the provider call (ms). Default 15000. */
  timeoutMs?: number;
}

/**
 * Attempt a real LLM suggestion call. Throws on ANY failure (network,
 * non-2xx, unparsable content, no usable items) — the caller falls
 * back to deterministic and says so. The response contract is a JSON
 * array of {description, quantity, unitPrice, priceBookItemId?} in the
 * assistant message content (possibly wrapped in a code fence).
 */
export async function generateLlmSuggestions(
  text: string,
  priceBookItems: PriceBookItem[],
  opts: LlmGenerateOptions = {},
): Promise<SuggestedLineItem[]> {
  const env = opts.env ?? process.env;
  const apiKey = env.AI_API_KEY;
  if (!apiKey || String(apiKey).trim() === "") {
    throw new Error("AI_API_KEY is not configured");
  }
  const model = env.AI_MODEL ?? "gpt-4o-mini";
  const baseUrl = env.AI_BASE_URL ?? "https://api.openai.com/v1/chat/completions";
  const fetchImpl = opts.fetchImpl ?? fetch;
  const catalogue = priceBookItems
    .filter((i) => i.active)
    .map((i) => `- [${i.id}] ${i.name} — $${Number(i.unitPrice).toFixed(2)} (${i.category ?? "uncategorised"})`)
    .join("\n");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);
  try {
    const res = await fetchImpl(baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          {
            role: "system",
            content:
              "You are an estimating assistant for a home-services company. Given a job description and a price-book catalogue, return ONLY a JSON array of suggested line items. Prefer catalogue items by id (priceBookItemId) with their listed price; only invent a description when nothing in the catalogue fits, and then price it at 0. Each item: {\"description\": string, \"quantity\": number, \"unitPrice\": number, \"priceBookItemId\": number|null}. At most 5 items.",
          },
          {
            role: "user",
            content: `Job:\n${text}\n\nPrice-book catalogue:\n${catalogue || "(empty)"}`,
          },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`AI provider call failed (${res.status}): ${body.slice(0, 200)}`);
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = json.choices?.[0]?.message?.content ?? "";
    const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/);
    const raw = (fenced ? fenced[1] : content).trim();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("AI provider returned a non-array response");
    const items: SuggestedLineItem[] = [];
    for (const entry of parsed.slice(0, 5)) {
      const e = entry as Record<string, unknown>;
      if (typeof e.description !== "string" || e.description.trim() === "") continue;
      const quantity = typeof e.quantity === "number" && e.quantity > 0 ? e.quantity : 1;
      const unitPrice = typeof e.unitPrice === "number" && e.unitPrice >= 0 ? e.unitPrice : 0;
      const priceBookItemId =
        typeof e.priceBookItemId === "number" ? e.priceBookItemId : null;
      items.push({ description: e.description.trim(), quantity, unitPrice, priceBookItemId });
    }
    if (items.length === 0) throw new Error("AI provider returned no usable line items");
    return items;
  } finally {
    clearTimeout(timer);
  }
}
