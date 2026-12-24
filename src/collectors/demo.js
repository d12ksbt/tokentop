import { buildSessionRecord } from './utils.js';

/**
 * Generates realistic, gently animated demo sessions for `tokentop --demo`
 * so anyone can preview the full TUI immediately on a fresh machine.
 *
 * @param {number} tick
 * @param {Record<string, any>} pricingTable
 * @param {number} [nowMs]
 */
export function collectDemoSessions(tick, pricingTable, nowMs = Date.now()) {
  const t = Math.max(0, Number(tick || 0));
  const hour = 60 * 60 * 1000;

  const makeEvents = (baseTokens, baseCost, offsetsMin) =>
    offsetsMin.map((minAgo, idx) => ({
      timestamp: nowMs - minAgo * 60 * 1000,
      tokens: Math.round(baseTokens * (0.65 + ((idx + t) % 5) * 0.16)),
      costUsd: baseCost * (0.65 + ((idx + t) % 5) * 0.16),
    }));

  const rawSessions = [
    {
      id: 'claude:demo-refactor-auth',
      tool: 'claude',
      toolLabel: 'claude-code',
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      active: true,
      project: '~/projects/api-gateway',
      inputTokens: 48_200 + t * 1_450,
      outputTokens: 11_800 + t * 380,
      cacheReadTokens: 184_000 + t * 4_200,
      cacheWriteTokens: 22_500,
      contextUsed: Math.min(188_000, 128_400 + t * 1_850),
      requests: 18 + Math.floor(t / 2),
      avgLatencyMs: 1_840,
      startedAt: nowMs - 48 * 60 * 1000,
      updatedAt: nowMs - 4 * 1000,
      events: makeEvents(14_000, 0.11, [2, 18, 45, 95, 160, 230, 310, 420]),
    },
    {
      id: 'codex:demo-checkout-tests',
      tool: 'codex',
      toolLabel: 'codex-cli',
      provider: 'openai',
      model: 'gpt-5',
      active: true,
      project: '~/projects/web-storefront',
      inputTokens: 96_500 + t * 1_100,
      outputTokens: 18_400 + t * 290,
      cacheReadTokens: 142_000 + t * 2_600,
      cacheWriteTokens: 0,
      contextUsed: Math.min(360_000, 148_000 + t * 1_200),
      requests: 14 + Math.floor(t / 3),
      avgLatencyMs: 2_310,
      startedAt: nowMs - 75 * 60 * 1000,
      updatedAt: nowMs - 18 * 1000,
      events: makeEvents(18_500, 0.08, [4, 65, 130, 200, 360, 520, 680]),
    },
    {
      id: 'gemini:demo-docs-migration',
      tool: 'gemini',
      toolLabel: 'gemini-cli',
      provider: 'google',
      model: 'gemini-2.5-pro',
      active: true,
      project: '~/projects/design-system',
      inputTokens: 162_000 + t * 900,
      outputTokens: 24_200 + t * 220,
      cacheReadTokens: 210_000,
      cacheWriteTokens: 0,
      contextUsed: Math.min(820_000, 294_000 + t * 950),
      requests: 11 + Math.floor(t / 4),
      avgLatencyMs: 1_620,
      startedAt: nowMs - 2 * hour,
      updatedAt: nowMs - 32 * 1000,
      events: makeEvents(26_000, 0.09, [6, 80, 190, 290, 480, 610, 790]),
    },
    {
      id: 'claude:demo-sql-optimizer',
      tool: 'claude',
      toolLabel: 'claude-code',
      provider: 'anthropic',
      model: 'claude-opus-4-6',
      active: false,
      project: '~/projects/analytics-engine',
      inputTokens: 34_800,
      outputTokens: 9_600,
      cacheReadTokens: 96_000,
      cacheWriteTokens: 14_000,
      contextUsed: 154_400,
      requests: 9,
      avgLatencyMs: 3_420,
      startedAt: nowMs - 5 * hour,
      updatedAt: nowMs - 42 * 60 * 1000,
      events: makeEvents(16_000, 0.19, [45, 150, 260, 440, 640, 860, 1040]),
    },
    {
      id: 'ollama:qwen2.5-coder:14b',
      tool: 'ollama',
      toolLabel: 'ollama',
      provider: 'local',
      model: 'qwen2.5-coder:14b',
      active: true,
      project: 'local-daemon',
      inputTokens: 64_200 + t * 650,
      outputTokens: 14_900 + t * 180,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      contextUsed: Math.min(29_000, 11_400 + t * 420),
      contextWindow: 32_768,
      requests: 27 + Math.floor(t / 2),
      avgLatencyMs: 410,
      vramBytes: Math.round(9.4 * 1024 ** 3),
      startedAt: nowMs - 3 * hour,
      updatedAt: nowMs - 8 * 1000,
      events: makeEvents(8_500, 0, [1, 55, 120, 320, 560, 740, 960, 1180]),
    },
    {
      id: 'proxy:openai:gpt-4.1-mini:eval-runner',
      tool: 'proxy',
      toolLabel: 'proxy:openai',
      provider: 'openai',
      model: 'gpt-4.1-mini',
      active: false,
      project: 'eval-runner',
      inputTokens: 215_000,
      outputTokens: 38_400,
      cacheReadTokens: 88_000,
      cacheWriteTokens: 0,
      contextUsed: 64_000,
      requests: 64,
      avgLatencyMs: 680,
      startedAt: nowMs - 26 * hour,
      updatedAt: nowMs - 14 * hour,
      events: makeEvents(19_000, 0.03, [840, 920, 1080, 1260, 1340, 1410]),
    },
  ];

  return rawSessions.map((s) => buildSessionRecord(s, pricingTable, nowMs));
}
