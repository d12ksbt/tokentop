import { loadPricingTable } from '../pricing.js';
import { collectClaudeSessions } from './claude.js';
import { collectCodexSessions } from './codex.js';
import { collectGeminiSessions } from './gemini.js';
import { collectOllamaSessions } from './ollama.js';
import { collectProxySessions } from './proxy-store.js';
import { collectDemoSessions } from './demo.js';

export const PERIOD_WINDOWS_MS = {
  today: 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
  all: Infinity,
};

/**
 * Computes start-of-day cutoff for 'today', or rolling cutoff for '7d'/'30d'/'all'.
 * @param {'today' | '7d' | '30d' | 'all'} period
 * @param {number} nowMs
 * @returns {number}
 */
export function getPeriodCutoff(period, nowMs = Date.now()) {
  if (period === 'all') return 0;
  if (period === 'today') {
    const d = new Date(nowMs);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  return nowMs - (PERIOD_WINDOWS_MS[period] || PERIOD_WINDOWS_MS['30d']);
}

/**
 * Collects all sessions from all enabled local collectors (or demo generator)
 * and builds an aggregated snapshot for the TUI and CLI.
 *
 * @param {Object} [options]
 * @param {boolean} [options.demo]
 * @param {number} [options.demoTick]
 * @param {'today' | '7d' | '30d' | 'all'} [options.period]
 * @param {string} [options.toolFilter]
 * @param {'cost' | 'tokens' | 'recent' | 'context'} [options.sortBy]
 * @param {Record<string, any>} [options.pricingTable]
 * @param {number} [options.nowMs]
 * @param {{ claudeDir?: string, codexDir?: string, geminiDir?: string, proxyLogPath?: string, ollamaHost?: string, disableOllama?: boolean }} [options.paths]
 */
export async function collectSnapshot(options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const pricingTable = options.pricingTable || loadPricingTable();
  const period = options.period || 'all';
  const toolFilter = options.toolFilter || 'all';
  const sortBy = options.sortBy || 'recent';
  const paths = options.paths || {};

  let allSessions;
  if (options.demo) {
    allSessions = collectDemoSessions(options.demoTick || 0, pricingTable, nowMs);
  } else {
    const [claude, codex, gemini, proxy, ollama] = await Promise.all([
      Promise.resolve(collectClaudeSessions({ baseDir: paths.claudeDir, pricingTable, nowMs })),
      Promise.resolve(collectCodexSessions({ baseDir: paths.codexDir, pricingTable, nowMs })),
      Promise.resolve(collectGeminiSessions({ baseDir: paths.geminiDir, pricingTable, nowMs })),
      Promise.resolve(collectProxySessions({ logPath: paths.proxyLogPath, pricingTable, nowMs })),
      paths.disableOllama
        ? Promise.resolve([])
        : collectOllamaSessions({ host: paths.ollamaHost, pricingTable, nowMs }),
    ]);
    allSessions = [...claude, ...codex, ...gemini, ...ollama, ...proxy];
  }

  // Global spend summaries across all sessions regardless of current view filter
  const todayCutoff = getPeriodCutoff('today', nowMs);
  const weekCutoff = getPeriodCutoff('7d', nowMs);
  const monthCutoff = getPeriodCutoff('30d', nowMs);
  const hourCutoff = nowMs - 60 * 60 * 1000;

  let todayCostUsd = 0;
  let weekCostUsd = 0;
  let monthCostUsd = 0;
  let lastHourCostUsd = 0;

  // Build 24 buckets for sparkline (last 24 x 5-min = 2 hours, or 24 x 1-hour for wider periods)
  const bucketCount = 24;
  const bucketSpanMs = period === 'today' ? 15 * 60 * 1000 : 60 * 60 * 1000;
  const sparkBuckets = new Array(bucketCount).fill(0);

  for (const s of allSessions) {
    if (s.events && s.events.length > 0) {
      for (const ev of s.events) {
        if (ev.timestamp >= todayCutoff) todayCostUsd += ev.costUsd;
        if (ev.timestamp >= weekCutoff) weekCostUsd += ev.costUsd;
        if (ev.timestamp >= monthCutoff) monthCostUsd += ev.costUsd;
        if (ev.timestamp >= hourCutoff) lastHourCostUsd += ev.costUsd;

        const ageMs = nowMs - ev.timestamp;
        if (ageMs >= 0 && ageMs < bucketCount * bucketSpanMs) {
          const idx = bucketCount - 1 - Math.floor(ageMs / bucketSpanMs);
          if (idx >= 0 && idx < bucketCount) {
            sparkBuckets[idx] += ev.tokens;
          }
        }
      }
    } else {
      if (s.updatedAt >= todayCutoff) todayCostUsd += s.costUsd;
      if (s.updatedAt >= weekCutoff) weekCostUsd += s.costUsd;
      if (s.updatedAt >= monthCutoff) monthCostUsd += s.costUsd;
      if (s.updatedAt >= hourCutoff) lastHourCostUsd += s.costUsd;
    }
  }

  // Apply period & tool filter
  const cutoff = getPeriodCutoff(period, nowMs);
  let filtered = allSessions.filter((s) => {
    if (period !== 'all' && s.updatedAt < cutoff && !s.active) return false;
    if (toolFilter !== 'all' && s.tool !== toolFilter) return false;
    return true;
  });

  // Sort sessions
  filtered.sort((a, b) => {
    if (sortBy === 'cost') return b.costUsd - a.costUsd || b.updatedAt - a.updatedAt;
    if (sortBy === 'tokens') {
      const aTot = a.inputTokens + a.outputTokens + a.cacheReadTokens;
      const bTot = b.inputTokens + b.outputTokens + b.cacheReadTokens;
      return bTot - aTot;
    }
    if (sortBy === 'context') return b.contextPercent - a.contextPercent;
    // Default 'recent': active first, then newest updatedAt
    if (a.active !== b.active) return a.active ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });

  const totals = filtered.reduce(
    (acc, s) => {
      acc.inputTokens += s.inputTokens;
      acc.outputTokens += s.outputTokens;
      acc.cacheReadTokens += s.cacheReadTokens;
      acc.cacheWriteTokens += s.cacheWriteTokens;
      acc.requests += s.requests;
      acc.costUsd += s.costUsd;
      acc.cacheSavingsUsd += s.cacheSavingsUsd;
      if (s.active) acc.activeSessions += 1;
      return acc;
    },
    {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      requests: 0,
      costUsd: 0,
      cacheSavingsUsd: 0,
      activeSessions: 0,
    }
  );

  const totalInputAll = totals.inputTokens + totals.cacheReadTokens;
  const cacheHitRate = totalInputAll > 0 ? (totals.cacheReadTokens / totalInputAll) * 100 : 0;

  return {
    generatedAt: nowMs,
    period,
    toolFilter,
    sortBy,
    sessions: filtered,
    summary: {
      ...totals,
      totalTokens:
        totals.inputTokens +
        totals.outputTokens +
        totals.cacheReadTokens +
        totals.cacheWriteTokens,
      totalSessions: filtered.length,
      cacheHitRate,
      todayCostUsd,
      weekCostUsd,
      monthCostUsd,
      burnRatePerHourUsd: lastHourCostUsd,
      sparklineValues: sparkBuckets,
    },
  };
}

export {
  collectClaudeSessions,
  collectCodexSessions,
  collectGeminiSessions,
  collectOllamaSessions,
  collectProxySessions,
  collectDemoSessions,
};
