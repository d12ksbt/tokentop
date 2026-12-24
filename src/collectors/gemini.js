import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { calculateCost } from '../pricing.js';
import { buildSessionRecord, parseTimestamp, walkFiles } from './utils.js';

/**
 * Collects session token usage from Gemini CLI local chat session JSON files
 * under ~/.gemini/tmp/**\/chats/session-*.json (read-only).
 *
 * @param {{ baseDir?: string, pricingTable: Record<string, any>, nowMs?: number }} opts
 */
export function collectGeminiSessions(opts) {
  const baseDir = opts.baseDir || path.join(os.homedir(), '.gemini');
  const nowMs = opts.nowMs ?? Date.now();
  const files = walkFiles(
    baseDir,
    (fullPath, name) =>
      name.endsWith('.json') &&
      (name.startsWith('session-') || fullPath.includes(`${path.sep}chats${path.sep}`)),
    { maxFiles: 200 }
  );

  const sessions = [];

  for (const filePath of files) {
    let stat;
    let data;
    try {
      stat = fs.statSync(filePath);
      if (stat.size === 0 || stat.size > 15 * 1024 * 1024) continue;
      data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      continue;
    }

    if (!data || !Array.isArray(data.messages)) continue;

    const sessionId = String(data.sessionId || path.basename(filePath, '.json'));
    const project = String(data.projectPath || data.cwd || data.projectHash || '—');
    let model = String(data.model || 'gemini-2.5-pro');
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let contextUsed = 0;
    let requests = 0;
    let startedAt = parseTimestamp(data.startTime, stat.birthtimeMs || stat.mtimeMs);
    let updatedAt = parseTimestamp(data.lastUpdated, stat.mtimeMs);
    const events = [];

    for (const msg of data.messages) {
      if (!msg || typeof msg !== 'object') continue;
      if (msg.model) model = String(msg.model);
      const t = msg.tokens;
      if (!t || typeof t !== 'object') continue;

      const inp = Number(t.input || t.promptTokenCount || 0);
      const cached = Number(t.cached || t.cachedContentTokenCount || 0);
      const uncachedInp = Math.max(0, inp - cached);
      const out = Number(t.output || t.candidatesTokenCount || 0) + Number(t.thoughts || 0);

      if (uncachedInp + cached + out <= 0) continue;

      const ts = parseTimestamp(msg.timestamp, updatedAt);
      if (ts < startedAt) startedAt = ts;
      if (ts > updatedAt) updatedAt = ts;

      inputTokens += uncachedInp;
      cacheReadTokens += cached;
      outputTokens += out;
      contextUsed = inp + out;
      requests += 1;

      const turnCost = calculateCost(
        model,
        { input: uncachedInp, output: out, cacheRead: cached },
        opts.pricingTable
      ).totalCost;

      events.push({
        timestamp: ts,
        tokens: inp + out,
        costUsd: turnCost,
      });
    }

    if (requests === 0) continue;

    sessions.push(
      buildSessionRecord(
        {
          id: `gemini:${sessionId}`,
          tool: 'gemini',
          toolLabel: 'gemini-cli',
          provider: 'google',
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
