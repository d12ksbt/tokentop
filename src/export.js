import fs from 'node:fs';

/**
 * Escapes a single CSV field safely per RFC 4180.
 * @param {unknown} value
 * @returns {string}
 */
function csvCell(value) {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Serializes a snapshot to CSV format.
 * @param {any} snapshot
 * @returns {string}
 */
export function snapshotToCsv(snapshot) {
  const headers = [
    'id',
    'tool',
    'provider',
    'model',
    'status',
    'project',
    'requests',
    'input_tokens',
    'output_tokens',
    'cache_read_tokens',
    'cache_write_tokens',
    'context_used',
    'context_window',
    'context_percent',
    'cost_usd',
    'cache_savings_usd',
    'updated_at',
  ];

  const rows = snapshot.sessions.map((s) =>
    [
      s.id,
      s.toolLabel,
      s.provider,
      s.model,
      s.active ? 'active' : 'idle',
      s.project,
      s.requests,
      s.inputTokens,
      s.outputTokens,
      s.cacheReadTokens,
      s.cacheWriteTokens,
      s.contextUsed,
      s.contextWindow,
      s.contextPercent.toFixed(1),
      s.costUsd.toFixed(6),
      s.cacheSavingsUsd.toFixed(6),
      new Date(s.updatedAt).toISOString(),
    ]
      .map(csvCell)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\n') + '\n';
}

/**
 * Serializes a snapshot to pretty JSON (omitting verbose per-turn raw events by default).
 * @param {any} snapshot
 * @returns {string}
 */
export function snapshotToJson(snapshot) {
  const clean = {
    generatedAt: new Date(snapshot.generatedAt).toISOString(),
    period: snapshot.period,
    toolFilter: snapshot.toolFilter,
    summary: snapshot.summary,
    sessions: snapshot.sessions.map(({ events: _events, ...rest }) => rest),
  };
  return `${JSON.stringify(clean, null, 2)}\n`;
}

/**
 * Writes a snapshot to a file in CSV or JSON format.
 * @param {any} snapshot
 * @param {{ format?: 'csv' | 'json', outPath?: string }} [opts]
 * @returns {string} Path written
 */
export function writeSnapshotExport(snapshot, opts = {}) {
  const format = opts.format === 'json' ? 'json' : 'csv';
  const dateTag = new Date(snapshot.generatedAt).toISOString().slice(0, 10);
  const outPath = opts.outPath || `tokentop-report-${dateTag}.${format}`;
  const content = format === 'json' ? snapshotToJson(snapshot) : snapshotToCsv(snapshot);
  fs.writeFileSync(outPath, content, 'utf8');
  return outPath;
}
