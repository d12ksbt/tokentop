import fs from 'node:fs';
import path from 'node:path';
import { calculateCost } from '../pricing.js';

export const ACTIVE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Recursively finds files matching a predicate with safe error handling and limits.
 * @param {string} rootDir
 * @param {(filePath: string, name: string) => boolean} matchFn
 * @param {{ maxFiles?: number, maxDepth?: number }} [opts]
 * @returns {string[]}
 */
export function walkFiles(rootDir, matchFn, opts = {}) {
  const maxFiles = opts.maxFiles ?? 250;
  const maxDepth = opts.maxDepth ?? 6;
  /** @type {string[]} */
  const results = [];

  if (!rootDir || !fs.existsSync(rootDir)) return results;

  /**
   * @param {string} dir
   * @param {number} depth
   */
  function visit(dir, depth) {
    if (depth > maxDepth || results.length >= maxFiles) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        visit(fullPath, depth + 1);
      } else if (entry.isFile() && matchFn(fullPath, entry.name)) {
        results.push(fullPath);
      }
    }
  }

  visit(rootDir, 0);
  return results;
}

/**
 * Parses a timestamp (ISO string or epoch ms/sec) safely into epoch milliseconds.
 * @param {unknown} value
 * @param {number} fallbackMs
 * @returns {number}
 */
export function parseTimestamp(value, fallbackMs) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallbackMs;
}

/**
 * Finalizes a raw session accumulator into a normalized SessionRecord with cost math.
 * @param {Object} raw
 * @param {Record<string, import('../pricing.js').ModelPricing>} pricingTable
 * @param {number} [nowMs]
 */
export function buildSessionRecord(raw, pricingTable, nowMs = Date.now()) {
  const cost = calculateCost(
    raw.model,
    {
      input: raw.inputTokens,
      output: raw.outputTokens,
      cacheRead: raw.cacheReadTokens,
      cacheWrite: raw.cacheWriteTokens,
    },
    pricingTable
  );

  const contextWindow = raw.contextWindow || cost.contextWindow || 128_000;
  const contextUsed = Math.max(0, Number(raw.contextUsed || 0));
  const contextPercent = contextWindow > 0 ? Math.min(100, (contextUsed / contextWindow) * 100) : 0;

  return {
    id: raw.id,
    tool: raw.tool,
    toolLabel: raw.toolLabel || raw.tool,
    provider: raw.provider || cost.provider,
    model: raw.model || 'unknown',
    active:
      typeof raw.active === 'boolean'
        ? raw.active
        : nowMs - (raw.updatedAt || 0) <= ACTIVE_WINDOW_MS,
    project: raw.project || '—',
    inputTokens: Math.max(0, Math.round(raw.inputTokens || 0)),
    outputTokens: Math.max(0, Math.round(raw.outputTokens || 0)),
    cacheReadTokens: Math.max(0, Math.round(raw.cacheReadTokens || 0)),
    cacheWriteTokens: Math.max(0, Math.round(raw.cacheWriteTokens || 0)),
    contextUsed: Math.round(contextUsed),
    contextWindow,
    contextPercent,
    requests: Math.max(0, Math.round(raw.requests || 0)),
    costUsd: cost.totalCost,
    inputCostUsd: cost.inputCost,
    outputCostUsd: cost.outputCost,
    cacheCostUsd: cost.cacheReadCost + cost.cacheWriteCost,
    cacheSavingsUsd: cost.cacheSavings,
    updatedAt: raw.updatedAt || nowMs,
    startedAt: raw.startedAt || raw.updatedAt || nowMs,
    avgLatencyMs: raw.avgLatencyMs || 0,
    vramBytes: raw.vramBytes || 0,
    events: raw.events || [],
  };
}
