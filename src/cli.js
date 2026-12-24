import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { collectSnapshot } from './collectors/index.js';
import { snapshotToCsv, snapshotToJson, writeSnapshotExport } from './export.js';
import { fit, formatCost, formatRelativeTime, formatTokens, renderBar } from './format.js';
import { loadPricingTable } from './pricing.js';
import { createProxyServer } from './proxy.js';
import { runTui } from './tui.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')
);

export const VERSION = pkg.version;

const HELP_TEXT = `
⚡ tokentop v${VERSION} — htop for AI coding agents & local LLMs

USAGE
  tokentop [options]                  Launch interactive live TUI dashboard
  tokentop summary [options]          Print non-interactive usage & cost summary
  tokentop proxy [options]            Start local token-tracking API proxy
  tokentop export [options]           Export usage report as CSV or JSON
  tokentop models                     Show built-in model pricing & context windows

OPTIONS
  --demo                              Use simulated live AI agent traffic
  --period <today|7d|30d|all>         Time range filter (default: all)
  --tool <all|claude|codex|gemini|ollama|proxy>
                                      Filter by AI tool
  --sort <recent|cost|tokens|context> Sort order (default: recent)
  --budget <usd>                      Daily USD budget threshold for alerts
  --interval <ms>                     TUI refresh interval in ms (default: 2000)
  --json                              Output machine-readable JSON (summary)
  --format <csv|json>                 Export format (default: csv)
  --out <path>                        Output file path (export)
  --port <number>                     Proxy listen port (default: 4141)
  --provider <openai|anthropic|gemini> Default proxy upstream provider
  --upstream <url>                    Custom OpenAI-compatible upstream URL
  -v, --version                       Show version
  -h, --help                          Show this help message

EXAMPLES
  npx tokentop-cli --demo             Try live dashboard instantly
  tokentop --budget 15                Monitor with a $15/day spend alert
  tokentop summary --period today --json
  tokentop proxy --port 4141          Track OpenAI / Anthropic / Gemini API calls
  tokentop export --format csv --out usage.csv
`.trim();

/**
 * Formats a clean non-interactive summary table for scripts / CI / status checks.
 * @param {any} snapshot
 * @returns {string}
 */
export function formatSummaryTable(snapshot) {
  const { summary, sessions } = snapshot;
  const lines = [
    `tokentop summary (${snapshot.period})`,
    `Today: ${formatCost(summary.todayCostUsd)} | 7d: ${formatCost(summary.weekCostUsd)} | 30d: ${formatCost(summary.monthCostUsd)} | Total Tokens: ${formatTokens(summary.totalTokens)} | Cache Hit: ${summary.cacheHitRate.toFixed(0)}%`,
    '',
  ];

  if (sessions.length === 0) {
    lines.push('No sessions found. Run `tokentop --demo` to preview or `tokentop proxy` to track API calls.');
    return lines.join('\n');
  }

  lines.push(
    `${fit('TOOL', 13)} ${fit('MODEL', 22)} ${fit('CONTEXT', 14)} ${fit('IN / OUT', 14, 'right')} ${fit('COST', 9, 'right')} ${fit('UPDATED', 9, 'right')}`
  );
  lines.push('─'.repeat(86));

  for (const s of sessions) {
    const ctx = `${renderBar(s.contextPercent / 100, 6)} ${fit(`${Math.round(s.contextPercent)}%`, 4, 'right')}`;
    const io = `${formatTokens(s.inputTokens)}/${formatTokens(s.outputTokens)}`;
    lines.push(
      `${fit(s.toolLabel, 13)} ${fit(s.model, 22)} ${fit(ctx, 14)} ${fit(io, 14, 'right')} ${fit(formatCost(s.costUsd), 9, 'right')} ${fit(formatRelativeTime(s.updatedAt, snapshot.generatedAt), 9, 'right')}`
    );
  }

  return lines.join('\n');
}

/**
 * Main CLI dispatcher.
 * @param {string[]} argv
 */
export async function main(argv = process.argv.slice(2)) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        demo: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
        period: { type: 'string', default: 'all' },
        tool: { type: 'string', default: 'all' },
        sort: { type: 'string', default: 'recent' },
        budget: { type: 'string' },
        interval: { type: 'string', default: '2000' },
        format: { type: 'string', default: 'csv' },
        out: { type: 'string' },
        port: { type: 'string', default: '4141' },
        provider: { type: 'string', default: 'openai' },
        upstream: { type: 'string' },
      },
    });
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\nRun \`tokentop --help\` for usage.\n`);
    process.exitCode = 1;
    return;
  }

  const { values, positionals } = parsed;
  const cmd = positionals[0] || 'tui';

  if (values.version) {
    process.stdout.write(`tokentop v${VERSION}\n`);
    return;
  }

  if (values.help || cmd === 'help') {
    process.stdout.write(`${HELP_TEXT}\n`);
    return;
  }

  const validPeriods = new Set(['today', '7d', '30d', 'all']);
  const period = validPeriods.has(values.period) ? /** @type {'today'|'7d'|'30d'|'all'} */ (values.period) : 'all';

  if (cmd === 'models') {
    const pricing = loadPricingTable();
    const lines = [
      `${fit('MODEL', 24)} ${fit('PROVIDER', 11)} ${fit('INPUT/1M', 10, 'right')} ${fit('OUTPUT/1M', 10, 'right')} ${fit('CACHE/1M', 10, 'right')} ${fit('CONTEXT', 10, 'right')}`,
      '─'.repeat(80),
    ];
    for (const [model, p] of Object.entries(pricing)) {
      lines.push(
        `${fit(model, 24)} ${fit(p.provider, 11)} ${fit(formatCost(p.inputPerMillion), 10, 'right')} ${fit(formatCost(p.outputPerMillion), 10, 'right')} ${fit(formatCost(p.cacheReadPerMillion), 10, 'right')} ${fit(formatTokens(p.contextWindow), 10, 'right')}`
      );
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return;
  }

  if (cmd === 'summary') {
    const snapshot = await collectSnapshot({
      demo: values.demo,
      period,
      toolFilter: values.tool,
      sortBy: /** @type {any} */ (values.sort),
    });
    if (values.json) {
      process.stdout.write(snapshotToJson(snapshot));
    } else {
      process.stdout.write(`${formatSummaryTable(snapshot)}\n`);
    }
    return;
  }

  if (cmd === 'export') {
    const snapshot = await collectSnapshot({
      demo: values.demo,
      period,
      toolFilter: values.tool,
      sortBy: /** @type {any} */ (values.sort),
    });
    const format = values.format === 'json' ? 'json' : 'csv';
    if (values.out === '-') {
      process.stdout.write(format === 'json' ? snapshotToJson(snapshot) : snapshotToCsv(snapshot));
      return;
    }
    const outPath = writeSnapshotExport(snapshot, { format, outPath: values.out });
    process.stdout.write(`Exported ${snapshot.sessions.length} sessions to ${outPath}\n`);
    return;
  }

  if (cmd === 'proxy') {
    const port = Number(values.port || 4141);
    const proxy = createProxyServer({
      port,
      provider: values.provider,
      upstream: values.upstream,
    });
    const info = await proxy.start();
    process.stdout.write(
      `\n⚡ tokentop proxy listening on ${info.url}\n` +
        `   Privacy mode: only token counts & latency are logged (never prompts or API keys)\n\n` +
        `   OpenAI:    OPENAI_BASE_URL=${info.url}/openai/v1\n` +
        `   Anthropic: ANTHROPIC_BASE_URL=${info.url}/anthropic\n` +
        `   Gemini:    GOOGLE_GEMINI_BASE_URL=${info.url}/gemini\n\n` +
        `   Waiting for requests... (Press Ctrl+C to stop)\n\n`
    );

    const stop = async () => {
      await proxy.stop();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    return;
  }

  if (cmd !== 'tui') {
    process.stderr.write(`Unknown command: ${cmd}\nRun \`tokentop --help\` for available commands.\n`);
    process.exitCode = 1;
    return;
  }

  // Fallback to summary output if stdout is not an interactive TTY (e.g. piped output)
  if (!process.stdout.isTTY) {
    const snapshot = await collectSnapshot({
      demo: values.demo,
      period,
      toolFilter: values.tool,
      sortBy: /** @type {any} */ (values.sort),
    });
    process.stdout.write(`${formatSummaryTable(snapshot)}\n`);
    return;
  }

  await runTui({
    demo: values.demo,
    period,
    budgetUsd: values.budget ? Number(values.budget) : undefined,
    intervalMs: Number(values.interval || 2000),
    version: VERSION,
  });
}
