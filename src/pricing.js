import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Model pricing (USD per 1,000,000 tokens) and context window metadata.
 * Rates can be extended or overridden via ~/.tokentop/pricing.json.
 *
 * @typedef {Object} ModelPricing
 * @property {string} provider
 * @property {number} inputPerMillion
 * @property {number} outputPerMillion
 * @property {number} cacheReadPerMillion
 * @property {number} cacheWritePerMillion
 * @property {number} contextWindow
 * @property {boolean} [local]
 */

/** @type {Record<string, ModelPricing>} */
export const DEFAULT_PRICING = {
  // Anthropic Claude
  'claude-opus-4-6': {
    provider: 'anthropic',
    inputPerMillion: 15.0,
    outputPerMillion: 75.0,
    cacheReadPerMillion: 1.5,
    cacheWritePerMillion: 18.75,
    contextWindow: 200_000,
  },
  'claude-opus-4-1': {
    provider: 'anthropic',
    inputPerMillion: 15.0,
    outputPerMillion: 75.0,
    cacheReadPerMillion: 1.5,
    cacheWritePerMillion: 18.75,
    contextWindow: 200_000,
  },
  'claude-opus-4': {
    provider: 'anthropic',
    inputPerMillion: 15.0,
    outputPerMillion: 75.0,
    cacheReadPerMillion: 1.5,
    cacheWritePerMillion: 18.75,
    contextWindow: 200_000,
  },
  'claude-sonnet-4-6': {
    provider: 'anthropic',
    inputPerMillion: 3.0,
    outputPerMillion: 15.0,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
    contextWindow: 200_000,
  },
  'claude-sonnet-4-5': {
    provider: 'anthropic',
    inputPerMillion: 3.0,
    outputPerMillion: 15.0,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
    contextWindow: 200_000,
  },
  'claude-sonnet-4': {
    provider: 'anthropic',
    inputPerMillion: 3.0,
    outputPerMillion: 15.0,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
    contextWindow: 200_000,
  },
  'claude-haiku-4-5': {
    provider: 'anthropic',
    inputPerMillion: 1.0,
    outputPerMillion: 5.0,
    cacheReadPerMillion: 0.1,
    cacheWritePerMillion: 1.25,
    contextWindow: 200_000,
  },
  'claude-3-7-sonnet': {
    provider: 'anthropic',
    inputPerMillion: 3.0,
    outputPerMillion: 15.0,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
    contextWindow: 200_000,
  },
  'claude-3-5-sonnet': {
    provider: 'anthropic',
    inputPerMillion: 3.0,
    outputPerMillion: 15.0,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
    contextWindow: 200_000,
  },
  'claude-3-5-haiku': {
    provider: 'anthropic',
    inputPerMillion: 0.8,
    outputPerMillion: 4.0,
    cacheReadPerMillion: 0.08,
    cacheWritePerMillion: 1.0,
    contextWindow: 200_000,
  },

  // OpenAI / Codex
  'gpt-5': {
    provider: 'openai',
    inputPerMillion: 1.25,
    outputPerMillion: 10.0,
    cacheReadPerMillion: 0.125,
    cacheWritePerMillion: 1.25,
    contextWindow: 400_000,
  },
  'gpt-5-mini': {
    provider: 'openai',
    inputPerMillion: 0.25,
    outputPerMillion: 2.0,
    cacheReadPerMillion: 0.025,
    cacheWritePerMillion: 0.25,
    contextWindow: 400_000,
  },
  'gpt-5-nano': {
    provider: 'openai',
    inputPerMillion: 0.05,
    outputPerMillion: 0.4,
    cacheReadPerMillion: 0.005,
    cacheWritePerMillion: 0.05,
    contextWindow: 400_000,
  },
  'gpt-4.1': {
    provider: 'openai',
    inputPerMillion: 2.0,
    outputPerMillion: 8.0,
    cacheReadPerMillion: 0.5,
    cacheWritePerMillion: 2.0,
    contextWindow: 1_000_000,
  },
  'gpt-4.1-mini': {
    provider: 'openai',
    inputPerMillion: 0.4,
    outputPerMillion: 1.6,
    cacheReadPerMillion: 0.1,
    cacheWritePerMillion: 0.4,
    contextWindow: 1_000_000,
  },
  'gpt-4o': {
    provider: 'openai',
    inputPerMillion: 2.5,
    outputPerMillion: 10.0,
    cacheReadPerMillion: 1.25,
    cacheWritePerMillion: 2.5,
    contextWindow: 128_000,
  },
  'gpt-4o-mini': {
    provider: 'openai',
    inputPerMillion: 0.15,
    outputPerMillion: 0.6,
    cacheReadPerMillion: 0.075,
    cacheWritePerMillion: 0.15,
    contextWindow: 128_000,
  },
  'o3': {
    provider: 'openai',
    inputPerMillion: 2.0,
    outputPerMillion: 8.0,
    cacheReadPerMillion: 0.5,
    cacheWritePerMillion: 2.0,
    contextWindow: 200_000,
  },
  'o4-mini': {
    provider: 'openai',
    inputPerMillion: 1.1,
    outputPerMillion: 4.4,
    cacheReadPerMillion: 0.275,
    cacheWritePerMillion: 1.1,
    contextWindow: 200_000,
  },
  'codex-mini': {
    provider: 'openai',
    inputPerMillion: 1.5,
    outputPerMillion: 6.0,
    cacheReadPerMillion: 0.375,
    cacheWritePerMillion: 1.5,
    contextWindow: 200_000,
  },

  // Google Gemini
  'gemini-3-pro': {
    provider: 'google',
    inputPerMillion: 2.0,
    outputPerMillion: 12.0,
    cacheReadPerMillion: 0.2,
    cacheWritePerMillion: 2.0,
    contextWindow: 1_000_000,
  },
  'gemini-3-flash': {
    provider: 'google',
    inputPerMillion: 0.5,
    outputPerMillion: 3.0,
    cacheReadPerMillion: 0.05,
    cacheWritePerMillion: 0.5,
    contextWindow: 1_000_000,
  },
  'gemini-2.5-pro': {
    provider: 'google',
    inputPerMillion: 1.25,
    outputPerMillion: 10.0,
    cacheReadPerMillion: 0.31,
    cacheWritePerMillion: 1.25,
    contextWindow: 1_000_000,
  },
  'gemini-2.5-flash': {
    provider: 'google',
    inputPerMillion: 0.3,
    outputPerMillion: 2.5,
    cacheReadPerMillion: 0.075,
    cacheWritePerMillion: 0.3,
    contextWindow: 1_000_000,
  },
  'gemini-2.5-flash-lite': {
    provider: 'google',
    inputPerMillion: 0.1,
    outputPerMillion: 0.4,
    cacheReadPerMillion: 0.025,
    cacheWritePerMillion: 0.1,
    contextWindow: 1_000_000,
  },
  'gemini-2.0-flash': {
    provider: 'google',
    inputPerMillion: 0.1,
    outputPerMillion: 0.4,
    cacheReadPerMillion: 0.025,
    cacheWritePerMillion: 0.1,
    contextWindow: 1_000_000,
  },

  // DeepSeek
  'deepseek-chat': {
    provider: 'deepseek',
    inputPerMillion: 0.27,
    outputPerMillion: 1.1,
    cacheReadPerMillion: 0.07,
    cacheWritePerMillion: 0.27,
    contextWindow: 128_000,
  },
  'deepseek-reasoner': {
    provider: 'deepseek',
    inputPerMillion: 0.55,
    outputPerMillion: 2.19,
    cacheReadPerMillion: 0.14,
    cacheWritePerMillion: 0.55,
    contextWindow: 128_000,
  },
};

const LOCAL_MODEL_PATTERN = /^(llama|qwen|mistral|mixtral|phi|gemma|deepseek-r1|codellama|starcoder|nomic|granite|yi|vicuna|falcon|olmo|smollm|command-r|ollama\/)/i;

/**
 * Loads user-defined pricing overrides from ~/.tokentop/pricing.json if present.
 * @param {string} [customPath]
 * @returns {Record<string, ModelPricing>}
 */
export function loadPricingTable(customPath) {
  const filePath = customPath || path.join(os.homedir(), '.tokentop', 'pricing.json');
  const merged = { ...DEFAULT_PRICING };

  try {
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (raw && typeof raw === 'object') {
        for (const [key, val] of Object.entries(raw)) {
          if (val && typeof val === 'object') {
            merged[key.toLowerCase()] = {
              provider: val.provider || 'custom',
              inputPerMillion: Number(val.inputPerMillion || 0),
              outputPerMillion: Number(val.outputPerMillion || 0),
              cacheReadPerMillion: Number(val.cacheReadPerMillion || 0),
              cacheWritePerMillion: Number(val.cacheWritePerMillion || 0),
              contextWindow: Number(val.contextWindow || 128_000),
              local: Boolean(val.local),
            };
          }
        }
      }
    }
  } catch {
    // Ignore malformed user pricing file so the TUI always launches cleanly.
  }

  return merged;
}

/**
 * Normalizes a raw model identifier for lookup.
 * Strips provider prefixes like "models/", "anthropic/", and trailing date stamps.
 * @param {string} model
 * @returns {string}
 */
export function normalizeModelName(model) {
  if (!model || typeof model !== 'string') return 'unknown';
  return model
    .trim()
    .toLowerCase()
    .replace(/^(models\/|anthropic\/|openai\/|google\/)/, '')
    .replace(/@.+$/, '');
}

/**
 * Resolves pricing & context window for a model name using exact match,
 * prefix match (longest key wins), or local model heuristics.
 *
 * @param {string} model
 * @param {Record<string, ModelPricing>} [pricingTable]
 * @returns {ModelPricing & { matchedKey: string }}
 */
export function resolveModelPricing(model, pricingTable = DEFAULT_PRICING) {
  const normalized = normalizeModelName(model);

  if (pricingTable[normalized]) {
    return { ...pricingTable[normalized], matchedKey: normalized };
  }

  // Strip common snapshot suffixes like -20250929 or -latest or -preview
  const stripped = normalized
    .replace(/-\d{8}$/, '')
    .replace(/-\d{4}-\d{2}-\d{2}$/, '')
    .replace(/-(latest|preview|exp)$/, '');

  if (pricingTable[stripped]) {
    return { ...pricingTable[stripped], matchedKey: stripped };
  }

  // Longest prefix match (e.g. "claude-sonnet-4-5-20250929" -> "claude-sonnet-4-5")
  let bestKey = '';
  for (const key of Object.keys(pricingTable)) {
    if (
      (normalized.startsWith(key) || stripped.startsWith(key)) &&
      key.length > bestKey.length
    ) {
      bestKey = key;
    }
  }

  if (bestKey) {
    return { ...pricingTable[bestKey], matchedKey: bestKey };
  }

  // Local models (Ollama / vLLM / LM Studio) carry $0 API cost
  if (LOCAL_MODEL_PATTERN.test(normalized) || normalized.includes(':')) {
    return {
      provider: 'local',
      inputPerMillion: 0,
      outputPerMillion: 0,
      cacheReadPerMillion: 0,
      cacheWritePerMillion: 0,
      contextWindow: 32_768,
      local: true,
      matchedKey: 'local',
    };
  }

  // Fallback for unknown cloud model
  return {
    provider: 'unknown',
    inputPerMillion: 0,
    outputPerMillion: 0,
    cacheReadPerMillion: 0,
    cacheWritePerMillion: 0,
    contextWindow: 128_000,
    matchedKey: 'unknown',
  };
}

/**
 * Calculates USD cost breakdown from token counts.
 *
 * @param {string} model
 * @param {{ input?: number, output?: number, cacheRead?: number, cacheWrite?: number }} tokens
 * @param {Record<string, ModelPricing>} [pricingTable]
 */
export function calculateCost(model, tokens, pricingTable = DEFAULT_PRICING) {
  const rate = resolveModelPricing(model, pricingTable);
  const input = Math.max(0, Number(tokens.input || 0));
  const output = Math.max(0, Number(tokens.output || 0));
  const cacheRead = Math.max(0, Number(tokens.cacheRead || 0));
  const cacheWrite = Math.max(0, Number(tokens.cacheWrite || 0));

  const inputCost = (input / 1_000_000) * rate.inputPerMillion;
  const outputCost = (output / 1_000_000) * rate.outputPerMillion;
  const cacheReadCost = (cacheRead / 1_000_000) * rate.cacheReadPerMillion;
  const cacheWriteCost = (cacheWrite / 1_000_000) * rate.cacheWritePerMillion;
  const totalCost = inputCost + outputCost + cacheReadCost + cacheWriteCost;

  // Savings compared to paying full input price for cached reads
  const cacheSavings =
    cacheRead > 0
      ? (cacheRead / 1_000_000) * Math.max(0, rate.inputPerMillion - rate.cacheReadPerMillion)
      : 0;

  return {
    inputCost,
    outputCost,
    cacheReadCost,
    cacheWriteCost,
    totalCost,
    cacheSavings,
    contextWindow: rate.contextWindow,
    provider: rate.provider,
    local: Boolean(rate.local),
  };
}
