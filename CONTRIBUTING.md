# Contributing to `tokentop`

Thanks for your interest in contributing to **`tokentop`**!

## Design Principles

1. **Zero external runtime dependencies** — Stick to Node.js (`>=20`) built-in modules (`node:fs`, `node:http`, `node:util`, `node:test`, etc.) so `tokentop` stays instant, tiny, and dependency-free.
2. **Privacy-first** — Never log prompts, completions, source code, or API keys. Collectors must be strictly read-only.
3. **Fail gracefully** — Missing directories, corrupt log lines, or stopped local daemons should never crash the dashboard.

## Running Locally

```bash
git clone https://github.com/d12ksbt/tokentop.git
cd tokentop
npm test
npm run demo
```

## Adding a New AI Tool Collector

1. Create a new file under `src/collectors/<tool>.js` returning an array of normalized session records built via `buildSessionRecord()` in `src/collectors/utils.js`.
2. Wire it into `collectSnapshot()` in `src/collectors/index.js`.
3. Add the tool name to `TOOL_FILTERS` and `toolColor()` in `src/tui.js`.
4. Add fixture-based unit tests in `test/collectors.test.js`.
5. Update the Supported Tools table in `README.md`.

## Updating Model Pricing

Edit `DEFAULT_PRICING` in `src/pricing.js` (USD per 1,000,000 tokens + context window) and run `npm test`.
