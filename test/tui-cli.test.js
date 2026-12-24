import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectSnapshot } from '../src/collectors/index.js';
import { snapshotToCsv, snapshotToJson } from '../src/export.js';
import { stripAnsi } from '../src/format.js';
import { renderFrame } from '../src/tui.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(__dirname, '..', 'bin', 'tokentop.js');

test('renderFrame renders demo dashboard, detail drawer, budget alert, and help cleanly', async () => {
  const snapshot = await collectSnapshot({ demo: true, demoTick: 3 });

  const frame = renderFrame(
    snapshot,
    {
      demo: true,
      tick: 3,
      selectedIndex: 0,
      showDetails: true,
      showHelp: false,
      sortBy: 'recent',
      toolFilter: 'all',
      period: 'all',
      budgetUsd: 0.5,
      statusMessage: 'Exported report to usage.csv',
    },
    { cols: 108, rows: 34, version: '0.1.0' }
  );

  const plain = stripAnsi(frame);
  assert.ok(plain.includes('tokentop'));
  assert.ok(plain.includes('[DEMO]'));
  assert.ok(plain.includes('BUDGET EXCEEDED'));
  assert.ok(plain.includes('claude-sonnet-4-6'));
  assert.ok(plain.includes('Session Details'));
  assert.ok(plain.includes('Exported report to usage.csv'));

  const helpFrame = stripAnsi(
    renderFrame(
      snapshot,
      { showHelp: true, period: 'all', toolFilter: 'all', sortBy: 'recent' },
      { cols: 100, rows: 30 }
    )
  );
  assert.ok(helpFrame.includes('Keyboard Shortcuts'));
});

test('renderFrame handles empty session list with helpful guidance', () => {
  const emptySnap = {
    generatedAt: Date.now(),
    period: 'today',
    toolFilter: 'all',
    sortBy: 'recent',
    sessions: [],
    summary: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 0,
      requests: 0,
      costUsd: 0,
      cacheSavingsUsd: 0,
      activeSessions: 0,
      totalSessions: 0,
      cacheHitRate: 0,
      todayCostUsd: 0,
      weekCostUsd: 0,
      monthCostUsd: 0,
      burnRatePerHourUsd: 0,
      sparklineValues: new Array(24).fill(0),
    },
  };

  const plain = stripAnsi(
    renderFrame(
      emptySnap,
      { demo: false, period: 'today', toolFilter: 'all', sortBy: 'recent' },
      { cols: 96, rows: 28 }
    )
  );
  assert.ok(plain.includes('No AI agent sessions detected'));
  assert.ok(plain.includes('Demo Mode'));
});

test('snapshotToCsv and snapshotToJson produce valid structured exports', async () => {
  const snapshot = await collectSnapshot({ demo: true });
  const csv = snapshotToCsv(snapshot);
  const csvLines = csv.trim().split('\n');
  assert.equal(csvLines.length, snapshot.sessions.length + 1);
  assert.ok(csvLines[0].startsWith('id,tool,provider,model,'));

  const json = JSON.parse(snapshotToJson(snapshot));
  assert.equal(json.sessions.length, snapshot.sessions.length);
  assert.equal(json.sessions[0].events, undefined);
});

test('CLI smoke tests: --version, --help, models, summary --demo --json, export', () => {
  const ver = execFileSync(process.execPath, [BIN, '--version'], { encoding: 'utf8' });
  assert.match(ver, /tokentop v\d+\.\d+\.\d+/);

  const help = execFileSync(process.execPath, [BIN, '--help'], { encoding: 'utf8' });
  assert.ok(help.includes('USAGE'));
  assert.ok(help.includes('tokentop proxy'));

  const models = execFileSync(process.execPath, [BIN, 'models'], { encoding: 'utf8' });
  assert.ok(models.includes('claude-sonnet-4-6'));
  assert.ok(models.includes('gemini-2.5-pro'));

  const summaryJson = execFileSync(
    process.execPath,
    [BIN, 'summary', '--demo', '--json'],
    { encoding: 'utf8' }
  );
  const parsed = JSON.parse(summaryJson);
  assert.ok(parsed.sessions.length >= 5);
  assert.ok(parsed.summary.totalTokens > 0);

  const csvOut = execFileSync(
    process.execPath,
    [BIN, 'export', '--demo', '--format', 'csv', '--out', '-'],
    { encoding: 'utf8' }
  );
  assert.ok(csvOut.includes('claude-code'));
});
