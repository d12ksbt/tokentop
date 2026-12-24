<div align="center">

# ⚡ tokentop

**`htop` for AI coding agents & local LLMs — monitor token usage, context windows, and API spend in real time from your terminal.**

[![CI](https://github.com/d12ksbt/tokentop/actions/workflows/ci.yml/badge.svg)](https://github.com/d12ksbt/tokentop/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/tokentop-cli?color=cb3837&logo=npm)](https://www.npmjs.com/package/tokentop-cli)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen?logo=node.js&logoColor=white)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-blue)](./package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](./LICENSE)

<br />

<img src="./assets/demo.svg" alt="tokentop terminal UI demo" width="880" />

</div>

---

## Why `tokentop`?

Running multiple AI coding agents and local models makes it surprisingly easy to hit context limits or rack up unexpected API bills without noticing. **`tokentop`** gives you a single, fast, zero-dependency terminal dashboard for everything running on your machine:

- **Zero-config auto-discovery** — Automatically reads local read-only logs from **Claude Code**, **OpenAI Codex CLI**, **Gemini CLI**, and live models loaded in **Ollama**.
- **Real-time context window gauges** — Color-coded progress bars warn you before a session approaches its context ceiling (`<55%` green, `55–79%` yellow, `≥80%` red).
- **Live cost & cache savings math** — Tracks input, output, cache-read, and cache-write spend plus how much prompt caching saved you.
- **Daily budget alerts** — Pass `--budget 10` (or set `TOKENTOP_DAILY_BUDGET=10`) to get an immediate visual alert when spending approaches or crosses your daily limit.
- **Built-in privacy-first API proxy** — Run `tokentop proxy` to track custom scripts and apps calling OpenAI, Anthropic, or Gemini (both standard JSON and SSE streaming) without ever logging prompts or API keys.
- **Zero external dependencies** — Pure Node.js ESM (`>=20`). Launches instantly with no `node_modules` bloat.

---

## Quick Start

### Run instantly without installing

```bash
# Monitor your local AI tools right away
npx tokentop-cli

# Or preview immediately with simulated live agent traffic
npx tokentop-cli --demo
```

### Install globally

```bash
npm install -g tokentop-cli
tokentop
```

### Run from source

```bash
git clone https://github.com/d12ksbt/tokentop.git
cd tokentop
node ./bin/tokentop.js --demo
```

---

## Supported Tools & Auto-Discovery

| Tool | Source (Read-Only) | Metrics Collected |
| :--- | :--- | :--- |
| **Claude Code** | `~/.claude/projects/**/*.jsonl` | Model, input/output/cache tokens, context usage, cost, cache savings |
| **OpenAI Codex CLI** | `~/.codex/sessions/**/*.jsonl` | Model, prompt/cached/reasoning/output tokens, context usage, cost |
| **Gemini CLI** | `~/.gemini/**/chats/session-*.json` | Model, prompt/cached/thoughts/output tokens, context usage, cost |
| **Ollama** | `http://127.0.0.1:11434/api/ps` | Loaded local models, VRAM usage, context length (`$0.00` cost) |
| **Custom API Apps** | `tokentop proxy` (`~/.tokentop/proxy-usage.jsonl`) | OpenAI, Anthropic, Gemini JSON + SSE streaming tokens, latency, cost |

---

## Built-in Local Proxy (Track Any App or Script)

Need to monitor API calls from your own Python/Node/Go scripts or MCP servers? Start the built-in local proxy in one terminal:

```bash
tokentop proxy --port 4141
```

Then point your SDK's base URL to `tokentop`:

```bash
# OpenAI SDK
export OPENAI_BASE_URL=http://127.0.0.1:4141/openai/v1

# Anthropic SDK
export ANTHROPIC_BASE_URL=http://127.0.0.1:4141/anthropic

# Google Gemini SDK
export GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:4141/gemini
```

You can optionally tag requests by project with the `x-tokentop-client: my-service` header. Open `tokentop` in another terminal to watch every call stream in live.

> **Privacy Guarantee:** `tokentop` runs **100% locally**. It never sends telemetry, never inspects external hosts except forwarding your own proxy requests to your chosen provider, and **never writes prompt text, response bodies, or API keys** to disk.

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `↑` / `↓` or `j` / `k` | Select session |
| `Enter` | Expand / collapse detailed cost & cache breakdown |
| `s` | Cycle sort order (`recent` → `cost` → `tokens` → `context`) |
| `f` | Cycle tool filter (`all` → `claude` → `codex` → `gemini` → `ollama` → `proxy`) |
| `t` | Cycle time period (`today` → `7d` → `30d` → `all`) |
| `d` | Toggle live Demo Mode |
| `e` | Export current snapshot to CSV (`tokentop-report-YYYY-MM-DD.csv`) |
| `r` | Force refresh all collectors |
| `?` | Toggle keyboard help overlay |
| `q` or `Ctrl+C` | Exit cleanly |

---

## CLI Commands & Scripting

`tokentop` also works cleanly in non-interactive shells, CI jobs, and tmux status bars:

```bash
# Launch TUI with a $15/day spend limit alert
tokentop --budget 15

# Print a clean one-shot summary table
tokentop summary --period today

# Machine-readable JSON output (great for jq / statuslines)
tokentop summary --period 7d --json

# Export usage report to CSV or JSON
tokentop export --format csv --out monthly-ai-spend.csv
tokentop export --format json --period 30d --out usage.json

# View built-in model pricing & context window registry
tokentop models
```

---

## Custom Model Pricing Overrides

Want to add an internal model, adjust enterprise rates, or track a new provider? Create `~/.tokentop/pricing.json`:

```json
{
  "my-enterprise-model": {
    "provider": "custom",
    "inputPerMillion": 1.2,
    "outputPerMillion": 4.8,
    "cacheReadPerMillion": 0.15,
    "cacheWritePerMillion": 1.2,
    "contextWindow": 200000
  }
}
```

---

## Architecture

```text
tokentop/
├── bin/tokentop.js          # Executable CLI entrypoint
├── src/
│   ├── cli.js               # Subcommands (tui, summary, proxy, export, models)
│   ├── tui.js               # Zero-dependency responsive ANSI TUI renderer
│   ├── proxy.js             # Transparent JSON & SSE streaming reverse proxy
│   ├── pricing.js           # Pricing & context window registry + fuzzy matching
│   ├── export.js            # RFC-4180 CSV & JSON exporters
│   ├── format.js            # Sparklines, progress bars, ANSI width helpers
│   └── collectors/
│       ├── claude.js        # Claude Code JSONL collector
│       ├── codex.js         # OpenAI Codex CLI collector
│       ├── gemini.js        # Gemini CLI chat collector
│       ├── ollama.js        # Local Ollama /api/ps collector
│       ├── proxy-store.js   # Proxy metadata reader/writer
│       └── demo.js          # Live simulated traffic for --demo mode
└── test/                    # Built-in node:test unit & integration suite
```

---

## Development & Testing

```bash
# Run the full unit & integration test suite (Node >= 20)
npm test

# Launch interactive demo mode locally
npm run demo
```

---

## Roadmap

- [ ] Collectors for Cursor, Aider, Cline, and OpenCode local logs
- [ ] Optional webhook / desktop notification when daily budget is exceeded
- [ ] `tmux` & Starship prompt compact statusline formatter (`tokentop statusline`)
- [x] Publish to npm (`tokentop-cli`)
- [ ] Homebrew formula

---

## Contributing

Contributions are welcome! Adding a new AI tool collector or updating model pricing takes just one file — see [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines.

If you find **`tokentop`** useful, consider giving the repo a ⭐!

## License

MIT © 2026 [d12ksbt](https://github.com/d12ksbt)
