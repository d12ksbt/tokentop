/**
 * Formatting helpers for terminal numbers, durations, costs, sparklines, and bars.
 */

const SPARK_CHARS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

/**
 * Formats a token count compactly (e.g. 12450 -> "12.5k", 1420000 -> "1.42M").
 * @param {number} n
 * @returns {string}
 */
export function formatTokens(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2)}B`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(2)}k`;
  return String(Math.round(num));
}

/**
 * Formats USD cost cleanly with appropriate precision.
 * @param {number} usd
 * @returns {string}
 */
export function formatCost(usd) {
  const val = Number(usd || 0);
  if (val === 0) return '$0.00';
  if (val < 0.005) return `$${val.toFixed(4)}`;
  if (val < 100) return `$${val.toFixed(2)}`;
  return `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Formats relative time from a timestamp in milliseconds.
 * @param {number} timestampMs
 * @param {number} [nowMs]
 * @returns {string}
 */
export function formatRelativeTime(timestampMs, nowMs = Date.now()) {
  if (!timestampMs) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

/**
 * Formats byte size into human-readable GB/MB.
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(1)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(0)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
}

/**
 * Renders a fixed-width progress bar using Unicode blocks.
 * @param {number} ratio - value between 0 and 1
 * @param {number} [width]
 * @returns {string}
 */
export function renderBar(ratio, width = 8) {
  const clamped = Math.max(0, Math.min(1, Number(ratio || 0)));
  const filled = Math.round(clamped * width);
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
}

/**
 * Renders an ASCII/Unicode sparkline for an array of numeric values.
 * @param {number[]} values
 * @returns {string}
 */
export function renderSparkline(values) {
  if (!values || values.length === 0) return '';
  const max = Math.max(...values, 0);
  if (max <= 0) return SPARK_CHARS[0].repeat(values.length);
  return values
    .map((v) => {
      const idx = Math.min(
        SPARK_CHARS.length - 1,
        Math.max(0, Math.floor((Math.max(0, v) / max) * (SPARK_CHARS.length - 1)))
      );
      return SPARK_CHARS[idx];
    })
    .join('');
}

/**
 * Strips ANSI escape sequences from a string to compute visible display width.
 * @param {string} str
 * @returns {string}
 */
export function stripAnsi(str) {
  // eslint-disable-next-line no-control-regex
  return String(str).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
}

/**
 * Pads or truncates a plain string to an exact display length.
 * @param {string} str
 * @param {number} width
 * @param {'left' | 'right'} [align]
 * @returns {string}
 */
export function fit(str, width, align = 'left') {
  const text = String(str ?? '');
  if (width <= 0) return '';
  if (text.length > width) {
    return width <= 1 ? text.slice(0, width) : `${text.slice(0, width - 1)}…`;
  }
  const pad = ' '.repeat(width - text.length);
  return align === 'right' ? pad + text : text + pad;
}

/**
 * Pads a string containing ANSI codes so its visible width equals targetWidth.
 * @param {string} str
 * @param {number} targetWidth
 * @returns {string}
 */
export function padAnsi(str, targetWidth) {
  const visible = stripAnsi(str).length;
  if (visible >= targetWidth) return str;
  return str + ' '.repeat(targetWidth - visible);
}

/**
 * Shortens a filesystem path for compact display (replaces home with ~).
 * @param {string} fullPath
 * @param {string} [homeDir]
 * @returns {string}
 */
export function shortPath(fullPath, homeDir = '') {
  if (!fullPath) return '—';
  let p = fullPath;
  if (homeDir && p.startsWith(homeDir)) {
    p = `~${p.slice(homeDir.length)}`;
  }
  const parts = p.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 3) return p;
  return `${parts[0]}/…/${parts.slice(-2).join('/')}`;
}
