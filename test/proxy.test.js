import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createProxyServer,
  extractUsageFromJson,
  extractUsageFromSse,
  resolveUpstreamTarget,
} from '../src/proxy.js';

test('extractUsageFromJson supports OpenAI, Anthropic, and Gemini payloads', () => {
  const openai = extractUsageFromJson({
    model: 'gpt-5',
    usage: {
      prompt_tokens: 1000,
      completion_tokens: 250,
      prompt_tokens_details: { cached_tokens: 400 },
    },
  });
  assert.deepEqual(openai, {
    model: 'gpt-5',
    inputTokens: 600,
    outputTokens: 250,
    cacheReadTokens: 400,
    cacheWriteTokens: 0,
  });

  const anthropic = extractUsageFromJson({
    model: 'claude-sonnet-4-6',
    usage: {
      input_tokens: 500,
      output_tokens: 120,
      cache_read_input_tokens: 2000,
      cache_creation_input_tokens: 300,
    },
  });
  assert.deepEqual(anthropic, {
    model: 'claude-sonnet-4-6',
    inputTokens: 500,
    outputTokens: 120,
    cacheReadTokens: 2000,
    cacheWriteTokens: 300,
  });

  const gemini = extractUsageFromJson(
    {
      usageMetadata: {
        promptTokenCount: 1200,
        cachedContentTokenCount: 200,
        candidatesTokenCount: 300,
        thoughtsTokenCount: 50,
      },
    },
    'gemini-2.5-pro'
  );
  assert.deepEqual(gemini, {
    model: 'gemini-2.5-pro',
    inputTokens: 1000,
    outputTokens: 350,
    cacheReadTokens: 200,
    cacheWriteTokens: 0,
  });
});

test('extractUsageFromSse parses Anthropic message_start + message_delta streams', () => {
  const sse = [
    'event: message_start',
    'data: {"type":"message_start","message":{"model":"claude-sonnet-4-6","usage":{"input_tokens":800,"cache_read_input_tokens":1200,"cache_creation_input_tokens":0,"output_tokens":1}}}',
    '',
    'event: content_block_delta',
    'data: {"type":"content_block_delta","delta":{"text":"Hello"}}',
    '',
    'event: message_delta',
    'data: {"type":"message_delta","usage":{"output_tokens":145}}',
    '',
  ].join('\n');

  const usage = extractUsageFromSse(sse);
  assert.deepEqual(usage, {
    model: 'claude-sonnet-4-6',
    inputTokens: 800,
    outputTokens: 145,
    cacheReadTokens: 1200,
    cacheWriteTokens: 0,
  });
});

test('resolveUpstreamTarget routes provider path prefixes', () => {
  const a = resolveUpstreamTarget('/anthropic/v1/messages');
  assert.equal(a.provider, 'anthropic');
  assert.equal(a.targetUrl.href, 'https://api.anthropic.com/v1/messages');

  const o = resolveUpstreamTarget('/openai/v1/chat/completions');
  assert.equal(o.provider, 'openai');
  assert.equal(o.targetUrl.href, 'https://api.openai.com/v1/chat/completions');
});

test('createProxyServer forwards JSON and SSE streaming requests and logs metadata without prompts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokentop-proxy-'));
  const logPath = path.join(tmpDir, 'usage.jsonl');

  // Local mock upstream server
  const upstream = http.createServer((req, res) => {
    if (req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-1',
          model: 'gpt-4.1-mini',
          choices: [{ message: { content: 'SECRET_RESPONSE_BODY' } }],
          usage: { prompt_tokens: 450, completion_tokens: 90 },
        })
      );
      return;
    }

    if (req.url === '/v1/messages') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(
        'data: {"type":"message_start","message":{"model":"claude-sonnet-4-6","usage":{"input_tokens":320,"cache_read_input_tokens":100}}}\n\n'
      );
      res.write('data: {"type":"message_delta","usage":{"output_tokens":88}}\n\n');
      res.end();
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upAddr = /** @type {any} */ (upstream.address());
  const recorded = [];

  const proxy = createProxyServer({
    port: 0,
    upstream: `http://127.0.0.1:${upAddr.port}`,
    provider: 'openai',
    logPath,
    quiet: true,
    onUsage: (ev) => recorded.push(ev),
  });

  const info = await proxy.start();

  try {
    // 1. Health check
    const healthRes = await fetch(`${info.url}/_tokentop/health`);
    assert.equal(healthRes.status, 200);

    // 2. JSON completion request
    const r1 = await fetch(`${info.url}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer SUPER_SECRET_API_KEY',
        'x-tokentop-client': 'test-suite',
      },
      body: JSON.stringify({
        model: 'gpt-4.1-mini',
        messages: [{ role: 'user', content: 'MY_PRIVATE_PROMPT' }],
      }),
    });
    assert.equal(r1.status, 200);
    const j1 = await r1.json();
    assert.equal(j1.choices[0].message.content, 'SECRET_RESPONSE_BODY');

    // 3. SSE streaming request
    const r2 = await fetch(`${info.url}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-sonnet-4-6', stream: true }),
    });
    assert.equal(r2.status, 200);
    const sseBody = await r2.text();
    assert.ok(sseBody.includes('message_delta'));

    assert.equal(recorded.length, 2);
    assert.equal(recorded[0].inputTokens, 450);
    assert.equal(recorded[0].outputTokens, 90);
    assert.equal(recorded[0].client, 'test-suite');
    assert.equal(recorded[1].inputTokens, 320);
    assert.equal(recorded[1].outputTokens, 88);

    // Privacy check: log file must NOT contain prompt text, response text, or API key
    const logContent = fs.readFileSync(logPath, 'utf8');
    assert.ok(!logContent.includes('MY_PRIVATE_PROMPT'));
    assert.ok(!logContent.includes('SECRET_RESPONSE_BODY'));
    assert.ok(!logContent.includes('SUPER_SECRET_API_KEY'));
  } finally {
    await proxy.stop();
    await new Promise((resolve) => upstream.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
