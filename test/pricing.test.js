import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  calculateCost,
  loadPricingTable,
  normalizeModelName,
  resolveModelPricing,
} from '../src/pricing.js';

test('normalizeModelName strips provider prefixes and annotations', () => {
  assert.equal(normalizeModelName('models/gemini-2.5-pro'), 'gemini-2.5-pro');
  assert.equal(normalizeModelName('anthropic/claude-sonnet-4-6@20260101'), 'claude-sonnet-4-6');
  assert.equal(normalizeModelName('  OpenAI/GPT-5  '), 'gpt-5');
});

test('resolveModelPricing matches exact, dated snapshots, and local models', () => {
  const sonnet = resolveModelPricing('claude-sonnet-4-5-20250929');
  assert.equal(sonnet.provider, 'anthropic');
  assert.equal(sonnet.inputPerMillion, 3.0);
  assert.equal(sonnet.contextWindow, 200_000);

  const gemini = resolveModelPricing('models/gemini-2.5-pro-preview');
  assert.equal(gemini.provider, 'google');
  assert.equal(gemini.contextWindow, 1_000_000);

  const local = resolveModelPricing('qwen2.5-coder:14b');
  assert.equal(local.local, true);
  assert.equal(local.inputPerMillion, 0);
  assert.equal(local.outputPerMillion, 0);
});

test('calculateCost computes input, output, cache read/write, and savings accurately', () => {
  const res = calculateCost('claude-sonnet-4-6', {
    input: 1_000_000,
    output: 100_000,
    cacheRead: 1_000_000,
    cacheWrite: 0,
  });

  assert.ok(Math.abs(res.inputCost - 3.0) < 1e-6);
  assert.ok(Math.abs(res.outputCost - 1.5) < 1e-6);
  assert.ok(Math.abs(res.cacheReadCost - 0.3) < 1e-6);
  assert.ok(Math.abs(res.totalCost - 4.8) < 1e-6);
  assert.ok(Math.abs(res.cacheSavings - 2.7) < 1e-6);
});

test('loadPricingTable merges custom ~/.tokentop/pricing.json overrides', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokentop-pricing-'));
  const customFile = path.join(tmpDir, 'pricing.json');
  fs.writeFileSync(
    customFile,
    JSON.stringify({
      'my-custom-llm': {
        provider: 'custom',
        inputPerMillion: 0.5,
        outputPerMillion: 1.5,
        cacheReadPerMillion: 0.1,
        cacheWritePerMillion: 0.5,
        contextWindow: 64_000,
      },
    })
  );

  const table = loadPricingTable(customFile);
  const resolved = resolveModelPricing('my-custom-llm', table);
  assert.equal(resolved.provider, 'custom');
  assert.equal(resolved.inputPerMillion, 0.5);
  assert.equal(resolved.contextWindow, 64_000);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
