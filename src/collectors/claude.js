import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { calculateCost } from '../pricing.js';
import { buildSessionRecord, parseTimestamp, walkFiles } from './utils.js';

/**
 * Collects session token usage from Claude Code local JSONL transcripts
 * under ~/.claude/projects/**\/*.jsonl (read-only).
 *
 * @param {{ baseDir?: string, pricingTable: Record<string, any>, nowMs?: number }} opts
 */
export function collectClaudeSessions(opts) {
  const baseDir = opts.baseDir || path.join(os.homedir(), '.claude', 'projects');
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
    let model = 'claude-sonnet-4-6';
    let project = path.basename(path.dirname(filePath));
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let contextUsed = 0;
    let requests = 0;
    let startedAt = stat.birthtimeMs || stat.mtimeMs;
    let updatedAt = stat.mtimeMs;
    const seenRequestIds = new Set();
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

      if (entry.sessionId) sessionId = String(entry.sessionId);
      if (entry.cwd) project = String(entry.cwd);

      const msg = entry.message && typeof entry.message === 'object' ? entry.message : entry;
      const usage = msg.usage || entry.usage;
      if (!usage || typeof usage !== 'object') continue;

      // Deduplicate streamed chunks sharing the same message/request id
      const dedupeKey = entry.requestId || msg.id;
      if (dedupeKey && seenRequestIds.has(dedupeKey)) continue;
      if (dedupeKey) seenRequestIds.add(dedupeKey);

      const entryModel = msg.model || entry.model || model;
      if (entryModel && entryModel !== '<synthetic>') model = String(entryModel);

      const inp = Number(usage.input_tokens || 0);
      const out = Number(usage.output_tokens || 0);
      const cRead = Number(usage.cache_read_input_tokens || 0);
      const cWrite = Number(usage.cache_creation_input_tokens || 0);
      if (inp + out + cRead + cWrite <= 0) continue;

      const ts = parseTimestamp(entry.timestamp, stat.mtimeMs);
      if (ts < startedAt || requests === 0) startedAt = ts;
      if (ts > updatedAt) updatedAt = ts;

      inputTokens += inp;
      outputTokens += out;
      cacheReadTokens += cRead;
      cacheWriteTokens += cWrite;
      contextUsed = inp + cRead + cWrite + out;
      requests += 1;

      const turnCost = calculateCost(
        model,
        { input: inp, output: out, cacheRead: cRead, cacheWrite: cWrite },
        opts.pricingTable
      ).totalCost;

      events.push({
        timestamp: ts,
        tokens: inp + out + cRead + cWrite,
        costUsd: turnCost,
      });
    }

    if (requests === 0) continue;

    sessions.push(
      buildSessionRecord(
        {
          id: `claude:${sessionId}`,
          tool: 'claude',
          toolLabel: 'claude-code',
          provider: 'anthropic',
          model,
          project,
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheWriteTokens,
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
