import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';
import { calculateCost, loadPricingTable } from './pricing.js';
import { appendProxyUsage, getProxyLogPath } from './collectors/proxy-store.js';
import { formatCost, formatTokens } from './format.js';

export const PROVIDER_UPSTREAMS = {
  openai: 'https://api.openai.com',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
};

/**
 * Extracts normalized token usage from a non-streaming JSON response body
 * across OpenAI (/chat/completions, /responses), Anthropic (/messages), and Gemini.
 *
 * @param {any} json
 * @param {string} [fallbackModel]
 */
export function extractUsageFromJson(json, fallbackModel = 'unknown') {
  if (!json || typeof json !== 'object') return null;

  const model =
    json.model ||
    json.modelVersion ||
    json.response?.model ||
    fallbackModel ||
    'unknown';

  // OpenAI Chat Completions / Responses API
  const u = json.usage || json.response?.usage;
  if (u && typeof u === 'object') {
    const promptTokens = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
    const cachedTokens = Number(
      u.prompt_tokens_details?.cached_tokens ??
        u.input_tokens_details?.cached_tokens ??
        u.cache_read_input_tokens ??
        0
    );
    const cacheWriteTokens = Number(u.cache_creation_input_tokens ?? 0);
    const outputTokens = Number(u.completion_tokens ?? u.output_tokens ?? 0);

    // Anthropic reports input_tokens as uncached only; OpenAI includes cached in prompt_tokens
    const isAnthropicShape =
      'cache_read_input_tokens' in u || 'cache_creation_input_tokens' in u;
    const inputTokens = isAnthropicShape
      ? promptTokens
      : Math.max(0, promptTokens - cachedTokens);

    if (inputTokens + outputTokens + cachedTokens + cacheWriteTokens > 0) {
      return {
        model: String(model),
        inputTokens,
        outputTokens,
        cacheReadTokens: cachedTokens,
        cacheWriteTokens,
      };
    }
  }

  // Google Gemini API usageMetadata
  const g = json.usageMetadata;
  if (g && typeof g === 'object') {
    const prompt = Number(g.promptTokenCount || 0);
    const cached = Number(g.cachedContentTokenCount || 0);
    const output =
      Number(g.candidatesTokenCount || 0) + Number(g.thoughtsTokenCount || 0);
    if (prompt + output > 0) {
      return {
        model: String(model),
        inputTokens: Math.max(0, prompt - cached),
        outputTokens: output,
        cacheReadTokens: cached,
        cacheWriteTokens: 0,
      };
    }
  }

  return null;
}

/**
 * Extracts aggregated token usage from collected Server-Sent Events (SSE) text.
 * Supports OpenAI stream_options usage, Anthropic message_start + message_delta,
 * and Gemini SSE chunks.
 *
 * @param {string} sseText
 * @param {string} [fallbackModel]
 */
export function extractUsageFromSse(sseText, fallbackModel = 'unknown') {
  let model = fallbackModel || 'unknown';
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let found = false;

  for (const line of sseText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;

    let chunk;
    try {
      chunk = JSON.parse(payload);
    } catch {
      continue;
    }

    if (chunk.model) model = String(chunk.model);
    if (chunk.message?.model) model = String(chunk.message.model);

    // Anthropic message_start carries input/cache counts
    if (chunk.type === 'message_start' && chunk.message?.usage) {
      const u = chunk.message.usage;
      inputTokens = Number(u.input_tokens || 0);
      cacheReadTokens = Number(u.cache_read_input_tokens || 0);
      cacheWriteTokens = Number(u.cache_creation_input_tokens || 0);
      if (u.output_tokens) outputTokens = Number(u.output_tokens);
      found = true;
      continue;
    }

    // Anthropic message_delta carries final output_tokens
    if (chunk.type === 'message_delta' && chunk.usage) {
      if (chunk.usage.output_tokens != null) {
        outputTokens = Number(chunk.usage.output_tokens);
        found = true;
      }
      continue;
    }

    const parsed = extractUsageFromJson(chunk, model);
    if (parsed) {
      model = parsed.model;
      inputTokens = parsed.inputTokens;
      outputTokens = parsed.outputTokens;
      cacheReadTokens = parsed.cacheReadTokens;
      cacheWriteTokens = parsed.cacheWriteTokens;
      found = true;
    }
  }

  if (!found) return null;
  return { model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens };
}

/**
 * Infers provider & upstream URL from request path or explicit configuration.
 * Supports path prefixes: /openai/..., /anthropic/..., /gemini/...
 *
 * @param {string} reqUrl
 * @param {{ defaultProvider?: string, upstream?: string }} opts
 */
export function resolveUpstreamTarget(reqUrl, opts = {}) {
  let cleanPath = reqUrl || '/';
  let provider = opts.defaultProvider || 'openai';
  let baseUrl = opts.upstream || PROVIDER_UPSTREAMS[provider] || PROVIDER_UPSTREAMS.openai;

  if (!opts.upstream) {
    if (cleanPath.startsWith('/openai/')) {
      provider = 'openai';
      baseUrl = PROVIDER_UPSTREAMS.openai;
      cleanPath = cleanPath.slice('/openai'.length);
    } else if (cleanPath.startsWith('/anthropic/')) {
      provider = 'anthropic';
      baseUrl = PROVIDER_UPSTREAMS.anthropic;
      cleanPath = cleanPath.slice('/anthropic'.length);
    } else if (cleanPath.startsWith('/gemini/')) {
      provider = 'gemini';
      baseUrl = PROVIDER_UPSTREAMS.gemini;
      cleanPath = cleanPath.slice('/gemini'.length);
    } else if (cleanPath.startsWith('/v1/messages')) {
      provider = 'anthropic';
      baseUrl = PROVIDER_UPSTREAMS.anthropic;
    } else if (cleanPath.includes('generateContent')) {
      provider = 'gemini';
      baseUrl = PROVIDER_UPSTREAMS.gemini;
    }
  }

  return { provider, targetUrl: new URL(cleanPath, baseUrl) };
}

/**
 * Creates and starts the local tokentop tracking reverse proxy.
 * Only logs token metadata (model, counts, latency) — never prompts, responses, or API keys.
 *
 * @param {Object} [options]
 * @param {number} [options.port]
 * @param {string} [options.host]
 * @param {string} [options.provider]
 * @param {string} [options.upstream]
 * @param {string} [options.logPath]
 * @param {boolean} [options.quiet]
 * @param {(event: any) => void} [options.onUsage]
 */
export function createProxyServer(options = {}) {
  const host = options.host || '127.0.0.1';
  const port = options.port ?? 4141;
  const logPath = options.logPath || getProxyLogPath();
  const pricingTable = loadPricingTable();

  const server = http.createServer((req, res) => {
    const startedAt = Date.now();
    const { provider, targetUrl } = resolveUpstreamTarget(req.url || '/', {
      defaultProvider: options.provider,
      upstream: options.upstream,
    });

    // Health check endpoint
    if (req.url === '/_tokentop/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'tokentop-proxy' }));
      return;
    }

    const reqChunks = [];
    req.on('data', (chunk) => reqChunks.push(chunk));
    req.on('end', () => {
      const reqBody = Buffer.concat(reqChunks);
      let requestModel = 'unknown';
      const clientTag = String(req.headers['x-tokentop-client'] || 'local-app');

      // Extract model name from request JSON (never persisted with prompt content)
      if (reqBody.length > 0 && reqBody.length < 4 * 1024 * 1024) {
        try {
          const parsedReq = JSON.parse(reqBody.toString('utf8'));
          if (parsedReq?.model) requestModel = String(parsedReq.model);
        } catch {
          // Ignore non-JSON bodies
        }
      }

      // Extract model from Gemini URL pattern /models/<model>:generateContent
      if (requestModel === 'unknown') {
        const match = targetUrl.pathname.match(/\/models\/([^/:]+)/);
        if (match) requestModel = match[1];
      }

      const forwardHeaders = { ...req.headers };
      delete forwardHeaders.host;
      delete forwardHeaders['content-length'];
      delete forwardHeaders['x-tokentop-client'];
      // Request uncompressed response so we can inspect usage metadata cleanly
      forwardHeaders['accept-encoding'] = 'identity';
      if (reqBody.length > 0) {
        forwardHeaders['content-length'] = String(reqBody.length);
      }

      const transport = targetUrl.protocol === 'https:' ? https : http;
      const upstreamReq = transport.request(
        {
          protocol: targetUrl.protocol,
          hostname: targetUrl.hostname,
          port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
          path: targetUrl.pathname + targetUrl.search,
          method: req.method,
          headers: forwardHeaders,
        },
        (upstreamRes) => {
          const statusCode = upstreamRes.statusCode || 502;
          const resHeaders = { ...upstreamRes.headers };
          res.writeHead(statusCode, resHeaders);

          const contentType = String(resHeaders['content-type'] || '').toLowerCase();
          const isSse = contentType.includes('text/event-stream');
          const resChunks = [];
          let capturedBytes = 0;
          const MAX_CAPTURE_BYTES = 4 * 1024 * 1024;

          upstreamRes.on('data', (chunk) => {
            res.write(chunk);
            if (capturedBytes < MAX_CAPTURE_BYTES) {
              resChunks.push(chunk);
              capturedBytes += chunk.length;
            }
          });

          upstreamRes.on('end', () => {
            res.end();
            const latencyMs = Date.now() - startedAt;
            const rawText = Buffer.concat(resChunks).toString('utf8');

            let usage = null;
            if (isSse) {
              usage = extractUsageFromSse(rawText, requestModel);
            } else {
              try {
                usage = extractUsageFromJson(JSON.parse(rawText), requestModel);
              } catch {
                usage = null;
              }
            }

            if (usage) {
              const event = {
                timestamp: Date.now(),
                provider,
                client: clientTag,
                model: usage.model,
                inputTokens: usage.inputTokens,
                outputTokens: usage.outputTokens,
                cacheReadTokens: usage.cacheReadTokens,
                cacheWriteTokens: usage.cacheWriteTokens,
                latencyMs,
                statusCode,
              };

              try {
                appendProxyUsage(event, logPath);
              } catch {
                // Never fail request forwarding if disk write fails
              }

              if (typeof options.onUsage === 'function') {
                options.onUsage(event);
              }

              if (!options.quiet) {
                const cost = calculateCost(
                  event.model,
                  {
                    input: event.inputTokens,
                    output: event.outputTokens,
                    cacheRead: event.cacheReadTokens,
                    cacheWrite: event.cacheWriteTokens,
                  },
                  pricingTable
                );
                const ts = new Date().toTimeString().slice(0, 8);
                process.stdout.write(
                  `\x1b[90m${ts}\x1b[0m \x1b[36m${provider.padEnd(9)}\x1b[0m ` +
                    `${event.model.padEnd(22)} ` +
                    `in:\x1b[33m${formatTokens(event.inputTokens).padStart(6)}\x1b[0m ` +
                    `out:\x1b[32m${formatTokens(event.outputTokens).padStart(6)}\x1b[0m ` +
                    `\x1b[1m${formatCost(cost.totalCost).padStart(8)}\x1b[0m ` +
                    `\x1b[90m${latencyMs}ms\x1b[0m\n`
                );
              }
            }
          });
        }
      );

      upstreamReq.on('error', (err) => {
        if (!res.headersSent) {
          res.writeHead(502, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                message: `tokentop proxy upstream error: ${err.message}`,
                type: 'proxy_error',
              },
            })
          );
        } else {
          res.end();
        }
      });

      if (reqBody.length > 0) upstreamReq.write(reqBody);
      upstreamReq.end();
    });
  });

  return {
    server,
    start: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          const addr = server.address();
          const boundPort = typeof addr === 'object' && addr ? addr.port : port;
          resolve({ host, port: boundPort, url: `http://${host}:${boundPort}` });
        });
      }),
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}
