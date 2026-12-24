import os from 'node:os';
import { collectSnapshot } from './collectors/index.js';
import { writeSnapshotExport } from './export.js';
import {
  fit,
  formatBytes,
  formatCost,
  formatRelativeTime,
  formatTokens,
  padAnsi,
  renderBar,
  renderSparkline,
  shortPath,
} from './format.js';

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  brightCyan: '\x1b[96m',
  green: '\x1b[32m',
  brightGreen: '\x1b[92m',
  yellow: '\x1b[33m',
  brightYellow: '\x1b[93m',
  red: '\x1b[31m',
  brightRed: '\x1b[91m',
  magenta: '\x1b[35m',
  blue: '\x1b[34m',
  white: '\x1b[97m',
  gray: '\x1b[90m',
  bgSelect: '\x1b[48;5;236m',
  bgHeader: '\x1b[48;5;234m',
};

const TOOL_FILTERS = ['all', 'claude', 'codex', 'gemini', 'ollama', 'proxy'];
const SORT_MODES = ['recent', 'cost', 'tokens', 'context'];
const PERIOD_MODES = ['today', '7d', '30d', 'all'];
const PULSE_FRAMES = ['●', '◉', '○', '◉'];

/**
 * Returns ANSI color code based on context window utilization percentage.
 * @param {number} pct
 */
function contextColor(pct) {
  if (pct >= 80) return C.brightRed;
  if (pct >= 55) return C.brightYellow;
  return C.brightGreen;
}

/**
 * Returns ANSI badge color per tool.
 * @param {string} tool
 */
function toolColor(tool) {
  switch (tool) {
    case 'claude':
      return C.brightYellow;
    case 'codex':
      return C.brightGreen;
    case 'gemini':
      return C.brightCyan;
    case 'ollama':
      return C.magenta;
    case 'proxy':
      return C.blue;
    default:
      return C.white;
  }
}

/**
 * Draws a single bordered box line of exact total width.
 * @param {string} contentAnsi
 * @param {number} width
 */
function boxLine(contentAnsi, width) {
  const inner = Math.max(0, width - 4);
  return `${C.gray}│${C.reset} ${padAnsi(contentAnsi, inner)} ${C.gray}│${C.reset}`;
}

/**
 * Draws a titled top border line of exact width.
 * @param {string} title
 * @param {string} rightHint
 * @param {number} width
 */
function boxTop(title, rightHint, width) {
  const left = `┌─ ${title} `;
  const right = rightHint ? ` ${rightHint} ─┐` : '┐';
  const fillLen = Math.max(0, width - left.length - right.length);
  return (
    `${C.gray}┌─${C.reset} ${C.bold}${C.brightCyan}${title}${C.reset} ` +
    `${C.gray}${'─'.repeat(fillLen)}${C.reset}` +
    (rightHint ? ` ${C.dim}${rightHint}${C.reset} ${C.gray}─┐${C.reset}` : `${C.gray}┐${C.reset}`)
  );
}

/**
 * Draws a horizontal bottom border line.
 * @param {number} width
 */
function boxBottom(width) {
  return `${C.gray}└${'─'.repeat(Math.max(0, width - 2))}┘${C.reset}`;
}

/**
 * Pure frame renderer for the tokentop interactive TUI.
 *
 * @param {any} snapshot
 * @param {Object} state
 * @param {{ cols: number, rows: number, version?: string }} dims
 * @returns {string}
 */
export function renderFrame(snapshot, state, dims) {
  const cols = Math.max(76, Math.min(160, dims.cols || 100));
  const rows = Math.max(20, dims.rows || 30);
  const version = dims.version || '0.1.0';
  const homeDir = os.homedir();
  const pulse = PULSE_FRAMES[(state.tick || 0) % PULSE_FRAMES.length];
  const { summary, sessions } = snapshot;

  /** @type {string[]} */
  const lines = [];

  // 1. Top title bar
  const modeBadge = state.demo
    ? ` ${C.bold}${C.magenta}[DEMO]${C.reset}`
    : '';
  const leftTitle =
    `${C.bold}${C.brightCyan}⚡ tokentop${C.reset} ${C.dim}v${version}${C.reset}` +
    modeBadge +
    `  ${C.brightGreen}${pulse}${C.reset} ${C.dim}${summary.activeSessions} live${C.reset}`;

  let rightTitle =
    `${C.dim}Today:${C.reset} ${C.bold}${C.white}${formatCost(summary.todayCostUsd)}${C.reset}` +
    ` ${C.gray}│${C.reset} ` +
    `${C.dim}30d:${C.reset} ${C.bold}${C.white}${formatCost(summary.monthCostUsd)}${C.reset}`;

  if (state.budgetUsd > 0) {
    const ratio = summary.todayCostUsd / state.budgetUsd;
    const bColor = ratio >= 1 ? C.brightRed : ratio >= 0.8 ? C.brightYellow : C.brightGreen;
    const pct = Math.round(ratio * 100);
    rightTitle +=
      ` ${C.gray}│${C.reset} ${C.dim}Budget:${C.reset} ${bColor}${renderBar(ratio, 6)} ${pct}%${C.reset}`;
  }

  const titleGap = Math.max(
    1,
    cols - 2 - (leftTitle.replace(/\x1b\[[0-9;]*m/g, '').length + rightTitle.replace(/\x1b\[[0-9;]*m/g, '').length)
  );
  lines.push(` ${leftTitle}${' '.repeat(titleGap)}${rightTitle}`);

  // 2. Overview metrics box
  const spark = renderSparkline(summary.sparklineValues || []);
  lines.push(
    boxTop(
      'Overview',
      `period:${state.period}  filter:${state.toolFilter}  sort:${state.sortBy}`,
      cols
    )
  );

  const metricRow1 =
    `${C.dim}Tokens:${C.reset} ${C.bold}${C.white}${formatTokens(summary.totalTokens)}${C.reset} ` +
    `${C.dim}(in ${formatTokens(summary.inputTokens)} · out ${formatTokens(summary.outputTokens)} · cache ${formatTokens(summary.cacheReadTokens)})${C.reset}` +
    `   ${C.dim}Cache Hit:${C.reset} ${C.brightGreen}${summary.cacheHitRate.toFixed(0)}%${C.reset}` +
    (summary.cacheSavingsUsd > 0.005
      ? ` ${C.dim}(saved ${formatCost(summary.cacheSavingsUsd)})${C.reset}`
      : '');

  const burnText = `${formatCost(summary.burnRatePerHourUsd)}/hr`;
  const metricRow2 =
    `${C.dim}Sessions:${C.reset} ${C.bold}${summary.totalSessions}${C.reset} ` +
    `${C.dim}(${summary.requests} reqs)${C.reset}` +
    `   ${C.dim}Burn:${C.reset} ${C.brightYellow}${burnText}${C.reset}` +
    `   ${C.dim}Activity:${C.reset} ${C.brightCyan}${spark}${C.reset}`;

  lines.push(boxLine(metricRow1, cols));
  lines.push(boxLine(metricRow2, cols));
  lines.push(boxBottom(cols));

  // 3. Budget alert banner if exceeded or approaching
  if (state.budgetUsd > 0 && summary.todayCostUsd >= state.budgetUsd * 0.8) {
    const over = summary.todayCostUsd >= state.budgetUsd;
    const alertColor = over ? C.brightRed : C.brightYellow;
    const label = over ? 'BUDGET EXCEEDED' : 'BUDGET WARNING';
    lines.push(
      ` ${alertColor}${C.bold}▲ ${label}:${C.reset} ${alertColor}Today's spend ${formatCost(summary.todayCostUsd)} vs daily limit ${formatCost(state.budgetUsd)}${C.reset}`
    );
  }

  // 4. Help overlay OR Sessions table
  if (state.showHelp) {
    lines.push(boxTop('Keyboard Shortcuts', 'press ? or Esc to close', cols));
    const helpRows = [
      ['↑ / ↓  or  j / k', 'Move selection up / down'],
      ['Enter', 'Expand or collapse selected session details'],
      ['s', `Cycle sort order (${SORT_MODES.join(' → ')})`],
      ['f', `Cycle tool filter (${TOOL_FILTERS.join(' → ')})`],
      ['t', `Cycle time range (${PERIOD_MODES.join(' → ')})`],
      ['d', 'Toggle live Demo Mode (simulated AI agent traffic)'],
      ['e', 'Export current view to CSV report in current directory'],
      ['r', 'Force immediate refresh of all collectors'],
      ['q  or  Ctrl+C', 'Quit tokentop cleanly'],
    ];
    for (const [key, desc] of helpRows) {
      lines.push(boxLine(`${C.bold}${C.brightCyan}${fit(key, 20)}${C.reset} ${desc}`, cols));
    }
    lines.push(boxBottom(cols));
  } else {
    // Compute column widths dynamically
    const innerWidth = cols - 4;
    const colSel = 2;
    const colTool = 13;
    const colStatus = 7;
    const colCtx = 16;
    const colTok = 15;
    const colCost = 9;
    const colTime = 9;
    const fixedSum = colSel + colTool + colStatus + colCtx + colTok + colCost + colTime + 6;
    const colModel = Math.max(14, innerWidth - fixedSum);

    lines.push(boxTop('AI Agents & Local Models', `${sessions.length} sessions`, cols));

    const headerLine =
      `${C.dim}${fit('', colSel)}` +
      `${fit('TOOL', colTool)} ` +
      `${fit('MODEL', colModel)} ` +
      `${fit('STATE', colStatus)} ` +
      `${fit('CONTEXT', colCtx)} ` +
      `${fit('IN / OUT', colTok, 'right')} ` +
      `${fit('COST', colCost, 'right')} ` +
      `${fit('UPDATED', colTime, 'right')}${C.reset}`;
    lines.push(boxLine(headerLine, cols));

    const detailRowsNeeded = state.showDetails && sessions.length > 0 ? 6 : 0;
    const reservedRows = lines.length + detailRowsNeeded + 4;
    const maxVisibleRows = Math.max(3, rows - reservedRows);

    if (sessions.length === 0) {
      lines.push(boxLine('', cols));
      lines.push(
        boxLine(
          `${C.brightYellow}No AI agent sessions detected for this filter (${state.period} / ${state.toolFilter}).${C.reset}`,
          cols
        )
      );
      lines.push(
        boxLine(
          `${C.dim}• Press ${C.reset}${C.bold}${C.brightCyan}d${C.reset}${C.dim} to preview with live Demo Mode, or ${C.reset}${C.bold}t${C.reset}${C.dim} to widen the time window.${C.reset}`,
          cols
        )
      );
      lines.push(
        boxLine(
          `${C.dim}• Supported auto-discovery: Claude Code (~/.claude), Codex (~/.codex), Gemini (~/.gemini), Ollama (:11434).${C.reset}`,
          cols
        )
      );
      lines.push(
        boxLine(
          `${C.dim}• For custom API scripts, run ${C.reset}${C.brightCyan}tokentop proxy${C.reset}${C.dim} in another terminal.${C.reset}`,
          cols
        )
      );
      lines.push(boxLine('', cols));
    } else {
      const selectedIdx = Math.max(0, Math.min(state.selectedIndex || 0, sessions.length - 1));
      const startIdx = Math.max(
        0,
        Math.min(selectedIdx - Math.floor(maxVisibleRows / 2), Math.max(0, sessions.length - maxVisibleRows))
      );
      const visible = sessions.slice(startIdx, startIdx + maxVisibleRows);

      for (let i = 0; i < visible.length; i++) {
        const s = visible[i];
        const actualIdx = startIdx + i;
        const isSelected = actualIdx === selectedIdx;
        const prefix = isSelected ? `${C.brightCyan}▸ ${C.reset}` : '  ';
        const stateBadge = s.active
          ? `${C.brightGreen}● LIVE${C.reset}`
          : `${C.gray}○ idle${C.reset}`;
        const ctxBarColor = contextColor(s.contextPercent);
        const ctxText =
          s.tool === 'ollama' && s.contextUsed === 0 && s.vramBytes > 0
            ? `${C.magenta}${fit(formatBytes(s.vramBytes) + ' VRAM', colCtx)}${C.reset}`
            : `${ctxBarColor}${renderBar(s.contextPercent / 100, 8)} ${fit(`${Math.round(s.contextPercent)}%`, 4, 'right')}${C.reset}`;

        const ioText = `${formatTokens(s.inputTokens)}/${formatTokens(s.outputTokens)}`;
        const costColor = s.costUsd === 0 ? C.dim : s.costUsd >= 2 ? C.brightYellow : C.white;

        const rowStr =
          prefix +
          `${toolColor(s.tool)}${fit(s.toolLabel, colTool)}${C.reset} ` +
          `${C.white}${fit(s.model, colModel)}${C.reset} ` +
          `${padAnsi(stateBadge, colStatus)} ` +
          `${padAnsi(ctxText, colCtx)} ` +
          `${C.dim}${fit(ioText, colTok, 'right')}${C.reset} ` +
          `${costColor}${C.bold}${fit(formatCost(s.costUsd), colCost, 'right')}${C.reset} ` +
          `${C.gray}${fit(formatRelativeTime(s.updatedAt, snapshot.generatedAt), colTime, 'right')}${C.reset}`;

        if (isSelected) {
          lines.push(`${C.gray}│${C.reset}${C.bgSelect} ${padAnsi(rowStr, innerWidth)} ${C.reset}${C.gray}│${C.reset}`);
        } else {
          lines.push(boxLine(rowStr, cols));
        }
      }

      if (sessions.length > maxVisibleRows) {
        lines.push(
          boxLine(
            `${C.dim}Showing ${startIdx + 1}-${startIdx + visible.length} of ${sessions.length} sessions (use ↑/↓ to scroll)${C.reset}`,
            cols
          )
        );
      }
    }

    lines.push(boxBottom(cols));

    // 5. Optional detail drawer
    if (state.showDetails && sessions.length > 0) {
      const sel = sessions[Math.max(0, Math.min(state.selectedIndex || 0, sessions.length - 1))];
      lines.push(boxTop(`Session Details · ${sel.toolLabel}`, sel.id, cols));
      lines.push(
        boxLine(
          `${C.dim}Project:${C.reset} ${C.white}${shortPath(sel.project, homeDir)}${C.reset}` +
            `   ${C.dim}Provider:${C.reset} ${sel.provider}` +
            `   ${C.dim}Requests:${C.reset} ${sel.requests}` +
            (sel.avgLatencyMs ? `   ${C.dim}Avg Latency:${C.reset} ${sel.avgLatencyMs}ms` : ''),
          cols
        )
      );
      lines.push(
        boxLine(
          `${C.dim}Context:${C.reset} ${formatTokens(sel.contextUsed)} / ${formatTokens(sel.contextWindow)} (${sel.contextPercent.toFixed(1)}%)` +
            `   ${C.dim}Cache Read:${C.reset} ${formatTokens(sel.cacheReadTokens)}` +
            `   ${C.dim}Cache Write:${C.reset} ${formatTokens(sel.cacheWriteTokens)}`,
          cols
        )
      );
      lines.push(
        boxLine(
          `${C.dim}Cost Split:${C.reset} in ${formatCost(sel.inputCostUsd)} · out ${formatCost(sel.outputCostUsd)} · cache ${formatCost(sel.cacheCostUsd)}` +
            (sel.cacheSavingsUsd > 0.001
              ? `   ${C.brightGreen}Cache Saved: ${formatCost(sel.cacheSavingsUsd)}${C.reset}`
              : ''),
          cols
        )
      );
      lines.push(boxBottom(cols));
    }
  }

  // 6. Status message + footer keybind bar
  if (state.statusMessage) {
    lines.push(` ${C.brightGreen}✓ ${state.statusMessage}${C.reset}`);
  }

  const footer =
    ` ${C.bold}${C.brightCyan}[↑↓]${C.reset}${C.dim}Nav${C.reset}` +
    ` ${C.bold}${C.brightCyan}[↵]${C.reset}${C.dim}Detail${C.reset}` +
    ` ${C.bold}${C.brightCyan}[s]${C.reset}${C.dim}Sort${C.reset}` +
    ` ${C.bold}${C.brightCyan}[f]${C.reset}${C.dim}Filter${C.reset}` +
    ` ${C.bold}${C.brightCyan}[t]${C.reset}${C.dim}Period${C.reset}` +
    ` ${C.bold}${C.brightCyan}[d]${C.reset}${C.dim}Demo${C.reset}` +
    ` ${C.bold}${C.brightCyan}[e]${C.reset}${C.dim}Export${C.reset}` +
    ` ${C.bold}${C.brightCyan}[?]${C.reset}${C.dim}Help${C.reset}` +
    ` ${C.bold}${C.brightCyan}[q]${C.reset}${C.dim}Quit${C.reset}`;
  lines.push(footer);

  return lines.join('\n');
}

/**
 * Starts the interactive full-screen terminal UI loop.
 *
 * @param {Object} options
 * @param {boolean} [options.demo]
 * @param {number} [options.intervalMs]
 * @param {number} [options.budgetUsd]
 * @param {'today' | '7d' | '30d' | 'all'} [options.period]
 * @param {string} [options.version]
 */
export async function runTui(options = {}) {
  const intervalMs = Math.max(500, Number(options.intervalMs || 2000));
  const state = {
    demo: Boolean(options.demo),
    tick: 0,
    selectedIndex: 0,
    showDetails: false,
    showHelp: false,
    sortBy: 'recent',
    toolFilter: 'all',
    period: options.period || 'all',
    budgetUsd: Number(options.budgetUsd || process.env.TOKENTOP_DAILY_BUDGET || 0),
    statusMessage: '',
    statusTimer: null,
  };

  let lastSnapshot = null;
  let cleanedUp = false;
  let refreshTimer = null;

  const setStatus = (msg) => {
    state.statusMessage = msg;
    if (state.statusTimer) clearTimeout(state.statusTimer);
    state.statusTimer = setTimeout(() => {
      state.statusMessage = '';
      paint();
    }, 3500);
  };

  const paint = () => {
    if (!lastSnapshot || cleanedUp) return;
    const cols = process.stdout.columns || 100;
    const rows = process.stdout.rows || 30;
    const frame = renderFrame(lastSnapshot, state, {
      cols,
      rows,
      version: options.version || '0.1.0',
    });
    // Move cursor home, clear to end of screen, draw frame
    process.stdout.write(`\x1b[H\x1b[J${frame}`);
  };

  const refresh = async () => {
    if (cleanedUp) return;
    lastSnapshot = await collectSnapshot({
      demo: state.demo,
      demoTick: state.tick,
      period: state.period,
      toolFilter: state.toolFilter,
      sortBy: state.sortBy,
    });
    if (state.selectedIndex >= lastSnapshot.sessions.length) {
      state.selectedIndex = Math.max(0, lastSnapshot.sessions.length - 1);
    }
    paint();
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (refreshTimer) clearInterval(refreshTimer);
    if (state.statusTimer) clearTimeout(state.statusTimer);
    if (process.stdin.isTTY) {
      try {
        process.stdin.setRawMode(false);
      } catch {
        // Ignore
      }
      process.stdin.pause();
    }
    // Show cursor and exit alternate screen buffer
    process.stdout.write('\x1b[?25h\x1b[?1049l');
  };

  // Enter alternate screen buffer and hide cursor
  process.stdout.write('\x1b[?1049h\x1b[?25l');

  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });
  process.stdout.on('resize', paint);

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');

    process.stdin.on('data', async (chunk) => {
      const key = String(chunk);

      // Ctrl+C or q
      if (key === '\u0003' || key === 'q' || key === 'Q') {
        cleanup();
        process.exit(0);
      }

      if (key === '?' || key === 'h') {
        state.showHelp = !state.showHelp;
        paint();
        return;
      }

      if (key === '\x1b' && state.showHelp) {
        state.showHelp = false;
        paint();
        return;
      }

      if (state.showHelp) return;

      const count = lastSnapshot?.sessions?.length || 0;

      // Arrow Up / k
      if (key === '\x1b[A' || key === 'k') {
        if (count > 0) {
          state.selectedIndex = (state.selectedIndex - 1 + count) % count;
          paint();
        }
        return;
      }

      // Arrow Down / j
      if (key === '\x1b[B' || key === 'j') {
        if (count > 0) {
          state.selectedIndex = (state.selectedIndex + 1) % count;
          paint();
        }
        return;
      }

      // Enter -> toggle details
      if (key === '\r' || key === '\n') {
        if (count > 0) {
          state.showDetails = !state.showDetails;
          paint();
        }
        return;
      }

      // s -> cycle sort
      if (key === 's') {
        const nextIdx = (SORT_MODES.indexOf(state.sortBy) + 1) % SORT_MODES.length;
        state.sortBy = SORT_MODES[nextIdx];
        await refresh();
        return;
      }

      // f -> cycle tool filter
      if (key === 'f') {
        const nextIdx = (TOOL_FILTERS.indexOf(state.toolFilter) + 1) % TOOL_FILTERS.length;
        state.toolFilter = TOOL_FILTERS[nextIdx];
        state.selectedIndex = 0;
        await refresh();
        return;
      }

      // t -> cycle period
      if (key === 't') {
        const nextIdx = (PERIOD_MODES.indexOf(state.period) + 1) % PERIOD_MODES.length;
        state.period = PERIOD_MODES[nextIdx];
        state.selectedIndex = 0;
        await refresh();
        return;
      }

      // d -> toggle demo mode
      if (key === 'd') {
        state.demo = !state.demo;
        state.selectedIndex = 0;
        setStatus(state.demo ? 'Demo Mode enabled (simulated live agents)' : 'Demo Mode disabled (reading local logs)');
        await refresh();
        return;
      }

      // e -> export CSV
      if (key === 'e' && lastSnapshot) {
        try {
          const outFile = writeSnapshotExport(lastSnapshot, { format: 'csv' });
          setStatus(`Exported report to ${outFile}`);
          paint();
        } catch (err) {
          setStatus(`Export failed: ${err.message}`);
          paint();
        }
        return;
      }

      // r -> manual refresh
      if (key === 'r') {
        setStatus('Refreshed all collectors');
        await refresh();
      }
    });
  }

  await refresh();

  refreshTimer = setInterval(async () => {
    state.tick += 1;
    await refresh();
  }, intervalMs);

  // Keep running until user exits
  await new Promise(() => {});
}
