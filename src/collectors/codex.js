import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { calculateCost } from '../pricing.js';
import { buildSessionRecord, parseTimestamp, walkFiles } from './utils.js';

/**
 * Collects session token usage from OpenAI Codex CLI local JSONL logs
 * under ~/.codex/sessions/**\/*.jsonl (read-only).
 *
 * @param {{ baseDir?: string, pricingTable: Record<string, any>, nowMs?: number }} opts
 */
export function collectCodexSessions(opts) {
  const baseDir = opts.baseDir || path.join(os.homedir(), '.codex', 'sessions');
  const nowMs = opts.nowMs ?? Date.now();
  const files = walkFiles(baseDir, (_p, name) => name.endsWith('.jsonl'), { maxFiles: 200 });

  const sessions = [];

  for (const filePath of files) {
    let stat;
    let content;
    try {
      stat = fs.statSync(filePath);
      if (stat.size === 0 || stat.size > 25 * 1024 * 1024) continue;
      content = fs.readFileSync(filePath, 'utf8');
    } catch {
      continue;
    }

    const lines = content.split('\n');
    let sessionId = path.basename(filePath, '.jsonl');
    let model = 'gpt-5';
    let project = '—';
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let contextUsed = 0;
    let requests = 0;
    let startedAt = stat.birthtimeMs || stat.mtimeMs;
    let updatedAt = stat.mtimeMs;
    const events = [];

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed[0] !== '{') continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }

      const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : entry;

      if (entry.type === 'session_meta' || payload.id) {
        if (payload.id) sessionId = String(payload.id);
        if (payload.cwd) project = String(payload.cwd);
        if (payload.model) model = String(payload.model);
      }
      if (payload.model && typeof payload.model === 'string') {
        model = payload.model;
      }
      if (entry.cwd && project === '—') {
        project = String(entry.cwd);
      }

      // Codex CLI emits event_msg with payload.type === 'token_count' or direct usage objects
      let usage = null;
      if (payload.type === 'token_count' && payload.info) {
        usage = payload.info.last_token_usage || payload.info.total_token_usage || null;
      } else if (payload.usage && typeof payload.usage === 'object') {
        usage = payload.usage;
      } else if (entry.usage && typeof entry.usage === 'object') {
        usage = entry.usage;
      }

      if (!usage) continue;

      const totalInp = Number(usage.input_tokens || usage.prompt_tokens || 0);
      const cached = Number(usage.cached_input_tokens || usage.cached_tokens || 0);
      const uncachedInp = Math.max(0, totalInp - cached);
      const out = Number(usage.output_tokens || usage.completion_tokens || 0) +
        Number(usage.reasoning_output_tokens || 0);

      if (uncachedInp + cached + out <= 0) continue;

      const ts = parseTimestamp(entry.timestamp, stat.mtimeMs);
      if (requests === 0 || ts < startedAt) startedAt = ts;
      if (ts > updatedAt) updatedAt = ts;

      // If only cumulative total_token_usage is present without last_token_usage, track max
      if (payload.type === 'token_count' && !payload.info?.last_token_usage && payload.info?.total_token_usage) {
        inputTokens = Math.max(inputTokens, uncachedInp);
        cacheReadTokens = Math.max(cacheReadTokens, cached);
        outputTokens = Math.max(outputTokens, out);
      } else {
        inputTokens += uncachedInp;
        cacheReadTokens += cached;
        outputTokens += out;
      }

      contextUsed = totalInp + out;
      requests += 1;

      const turnCost = calculateCost(
        model,
        { input: uncachedInp, output: out, cacheRead: cached },
        opts.pricingTable
      ).totalCost;

      events.push({
        timestamp: ts,
        tokens: totalInp + out,
        costUsd: turnCost,
      });
    }

    if (requests === 0) continue;

    sessions.push(
      buildSessionRecord(
        {
          id: `codex:${sessionId}`,
          tool: 'codex',
          toolLabel: 'codex-cli',
          provider: 'openai',
          model,
          project,
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheWriteTokens: 0,
          contextUsed,
          requests,
          startedAt,
          updatedAt,
          events,
        },
        opts.pricingTable,
        nowMs
      )
    );
  }

  return sessions;
}
