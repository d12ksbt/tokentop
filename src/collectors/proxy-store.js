import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { calculateCost } from '../pricing.js';
import { buildSessionRecord, parseTimestamp } from './utils.js';

export function getProxyLogPath() {
  return path.join(os.homedir(), '.tokentop', 'proxy-usage.jsonl');
}

/**
 * Appends a single usage metadata event from `tokentop proxy` to ~/.tokentop/proxy-usage.jsonl.
 * Never writes prompt text, response text, or authorization headers.
 *
 * @param {Object} record
 * @param {string} [logPath]
 */
export function appendProxyUsage(record, logPath = getProxyLogPath()) {
  const dir = path.dirname(logPath);
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(logPath, `${JSON.stringify(record)}\n`, 'utf8');
}

/**
 * Collects usage events recorded by `tokentop proxy`, grouped by provider + model + client tag.
 *
 * @param {{ logPath?: string, pricingTable: Record<string, any>, nowMs?: number }} opts
 */
export function collectProxySessions(opts) {
  const logPath = opts.logPath || getProxyLogPath();
  const nowMs = opts.nowMs ?? Date.now();

  if (!fs.existsSync(logPath)) return [];

  let content;
  try {
    content = fs.readFileSync(logPath, 'utf8');
  } catch {
    return [];
  }

  /** @type {Map<string, any>} */
  const groups = new Map();

  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed[0] !== '{') continue;
    let item;
    try {
      item = JSON.parse(trimmed);
    } catch {
      continue;
    }

    const provider = String(item.provider || 'proxy');
    const model = String(item.model || 'unknown');
    const client = String(item.client || 'local-app');
    const key = `${provider}:${model}:${client}`;
    const ts = parseTimestamp(item.timestamp, nowMs);

    const inp = Number(item.inputTokens || 0);
    const out = Number(item.outputTokens || 0);
    const cRead = Number(item.cacheReadTokens || 0);
    const cWrite = Number(item.cacheWriteTokens || 0);
    const latencyMs = Number(item.latencyMs || 0);

    if (!groups.has(key)) {
      groups.set(key, {
        id: `proxy:${key}`,
        tool: 'proxy',
        toolLabel: `proxy:${provider}`,
        provider,
        model,
        project: client,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        contextUsed: 0,
        requests: 0,
        totalLatencyMs: 0,
        startedAt: ts,
        updatedAt: ts,
        events: [],
      });
    }

    const g = groups.get(key);
    g.inputTokens += inp;
    g.outputTokens += out;
    g.cacheReadTokens += cRead;
    g.cacheWriteTokens += cWrite;
    g.contextUsed = inp + cRead + cWrite + out;
    g.requests += 1;
    g.totalLatencyMs += latencyMs;
    if (ts < g.startedAt) g.startedAt = ts;
    if (ts > g.updatedAt) g.updatedAt = ts;

    const turnCost = calculateCost(
      model,
      { input: inp, output: out, cacheRead: cRead, cacheWrite: cWrite },
      opts.pricingTable
    ).totalCost;

    g.events.push({
      timestamp: ts,
      tokens: inp + out + cRead + cWrite,
      costUsd: turnCost,
    });
  }

  return Array.from(groups.values()).map((g) =>
    buildSessionRecord(
      {
        ...g,
        avgLatencyMs: g.requests > 0 ? Math.round(g.totalLatencyMs / g.requests) : 0,
      },
      opts.pricingTable,
      nowMs
    )
  );
}
