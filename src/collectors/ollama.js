import { buildSessionRecord } from './utils.js';

/**
 * Queries the local Ollama daemon (/api/ps) to detect currently loaded local models.
 * Fails silently with a fast timeout when Ollama is not running.
 *
 * @param {{ host?: string, timeoutMs?: number, pricingTable: Record<string, any>, nowMs?: number, fetchImpl?: typeof fetch }} opts
 */
export async function collectOllamaSessions(opts) {
  const host = (opts.host || process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? 350;
  const nowMs = opts.nowMs ?? Date.now();
  const fetchFn = opts.fetchImpl || globalThis.fetch;

  if (typeof fetchFn !== 'function') return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(`${host}/api/ps`, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) return [];
    const data = await res.json();
    const models = Array.isArray(data?.models) ? data.models : [];

    return models.map((m) => {
      const name = String(m.name || m.model || 'local-model');
      const vram = Number(m.size_vram || m.size || 0);
      const ctxWindow = Number(m.context_length || 32_768);
      return buildSessionRecord(
        {
          id: `ollama:${name}`,
          tool: 'ollama',
          toolLabel: 'ollama',
          provider: 'local',
          model: name,
          active: true,
          project: 'local-daemon',
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          contextUsed: 0,
          contextWindow: ctxWindow,
          requests: 1,
          startedAt: nowMs,
          updatedAt: nowMs,
          vramBytes: vram,
          events: [],
        },
        opts.pricingTable,
        nowMs
      );
    });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
