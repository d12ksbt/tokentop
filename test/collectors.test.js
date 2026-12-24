import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_PRICING } from '../src/pricing.js';
import {
  collectClaudeSessions,
  collectCodexSessions,
  collectGeminiSessions,
  collectOllamaSessions,
  collectSnapshot,
} from '../src/collectors/index.js';
import { appendProxyUsage } from '../src/collectors/proxy-store.js';

test('collectClaudeSessions parses JSONL logs and deduplicates requestIds', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokentop-claude-'));
  const projDir = path.join(tmpDir, 'my-api');
  fs.mkdirSync(projDir, { recursive: true });

  const now = Date.now();
  const lines = [
    JSON.stringify({
      sessionId: 'sess-1',
      cwd: '/work/my-api',
      requestId: 'req-1',
      timestamp: new Date(now - 60_000).toISOString(),
      message: {
        model: 'claude-sonnet-4-6',
        usage: {
          input_tokens: 10_000,
          output_tokens: 2_000,
          cache_read_input_tokens: 40_000,
          cache_creation_input_tokens: 5_000,
        },
      },
    }),
    // Duplicate streamed chunk with identical requestId should be skipped
    JSON.stringify({
      sessionId: 'sess-1',
      cwd: '/work/my-api',
      requestId: 'req-1',
      timestamp: new Date(now - 59_000).toISOString(),
      message: {
        model: 'claude-sonnet-4-6',
        usage: { input_tokens: 10_000, output_tokens: 2_000 },
      },
    }),
  ];

  fs.writeFileSync(path.join(projDir, 'sess-1.jsonl'), lines.join('\n') + '\n');

  const sessions = collectClaudeSessions({ baseDir: tmpDir, pricingTable: DEFAULT_PRICING, nowMs: now });
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].tool, 'claude');
  assert.equal(sessions[0].requests, 1);
  assert.equal(sessions[0].inputTokens, 10_000);
  assert.equal(sessions[0].outputTokens, 2_000);
  assert.equal(sessions[0].cacheReadTokens, 40_000);
  assert.equal(sessions[0].active, true);
  assert.ok(sessions[0].costUsd > 0);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('collectCodexSessions parses token_count events cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokentop-codex-'));
  const now = Date.now();
  const lines = [
    JSON.stringify({
      type: 'session_meta',
      timestamp: new Date(now - 120_000).toISOString(),
      payload: { id: 'codex-abc', cwd: '/work/storefront', model: 'gpt-5' },
    }),
    JSON.stringify({
      type: 'event_msg',
      timestamp: new Date(now - 30_000).toISOString(),
      payload: {
        type: 'token_count',
        info: {
          last_token_usage: {
            input_tokens: 20_000,
            cached_input_tokens: 12_000,
            output_tokens: 3_000,
            reasoning_output_tokens: 1_000,
          },
        },
      },
    }),
  ];
  fs.writeFileSync(path.join(tmpDir, 'rollout-1.jsonl'), lines.join('\n') + '\n');

  const sessions = collectCodexSessions({ baseDir: tmpDir, pricingTable: DEFAULT_PRICING, nowMs: now });
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].model, 'gpt-5');
  assert.equal(sessions[0].inputTokens, 8_000); // 20k - 12k cached
  assert.equal(sessions[0].cacheReadTokens, 12_000);
  assert.equal(sessions[0].outputTokens, 4_000); // 3k + 1k reasoning

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('collectGeminiSessions parses session JSON chats', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokentop-gemini-'));
  const chatDir = path.join(tmpDir, 'tmp', 'proj123', 'chats');
  fs.mkdirSync(chatDir, { recursive: true });
  const now = Date.now();

  fs.writeFileSync(
    path.join(chatDir, 'session-2026-12-24.json'),
    JSON.stringify({
      sessionId: 'gem-1',
      projectPath: '/work/docs',
      model: 'gemini-2.5-pro',
      startTime: new Date(now - 90_000).toISOString(),
      lastUpdated: new Date(now - 10_000).toISOString(),
      messages: [
        {
          timestamp: new Date(now - 10_000).toISOString(),
          model: 'gemini-2.5-pro',
          tokens: { input: 50_000, cached: 30_000, output: 4_000, thoughts: 500 },
        },
      ],
    })
  );

  const sessions = collectGeminiSessions({ baseDir: tmpDir, pricingTable: DEFAULT_PRICING, nowMs: now });
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].tool, 'gemini');
  assert.equal(sessions[0].inputTokens, 20_000);
  assert.equal(sessions[0].cacheReadTokens, 30_000);
  assert.equal(sessions[0].outputTokens, 4_500);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('collectOllamaSessions parses /api/ps running models with $0 cost', async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      models: [
        { name: 'qwen2.5-coder:14b', size_vram: 9_800_000_000, context_length: 32768 },
      ],
    }),
  });

  const sessions = await collectOllamaSessions({
    pricingTable: DEFAULT_PRICING,
    fetchImpl: /** @type {any} */ (mockFetch),
  });
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].tool, 'ollama');
  assert.equal(sessions[0].costUsd, 0);
  assert.equal(sessions[0].vramBytes, 9_800_000_000);
});

test('collectSnapshot aggregates proxy store + filters + demo mode', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokentop-snap-'));
  const proxyLog = path.join(tmpDir, 'proxy-usage.jsonl');
  const now = Date.now();

  appendProxyUsage(
    {
      timestamp: now - 5_000,
      provider: 'openai',
      client: 'ci-bot',
      model: 'gpt-4.1-mini',
      inputTokens: 100_000,
      outputTokens: 20_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      latencyMs: 420,
    },
    proxyLog
  );

  const snap = await collectSnapshot({
    nowMs: now,
    paths: {
      claudeDir: path.join(tmpDir, 'empty1'),
      codexDir: path.join(tmpDir, 'empty2'),
      geminiDir: path.join(tmpDir, 'empty3'),
      proxyLogPath: proxyLog,
      disableOllama: true,
    },
  });

  assert.equal(snap.sessions.length, 1);
  assert.equal(snap.sessions[0].tool, 'proxy');
  assert.equal(snap.sessions[0].avgLatencyMs, 420);
  assert.ok(snap.summary.todayCostUsd > 0);

  const demoSnap = await collectSnapshot({ demo: true, demoTick: 2, sortBy: 'cost' });
  assert.ok(demoSnap.sessions.length >= 5);
  assert.ok(demoSnap.sessions[0].costUsd >= demoSnap.sessions[1].costUsd);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
