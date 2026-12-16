# Agent Ward

A pre-trade check for AI agents on Solana. Before an agent swaps, Agent Ward compares the Jupiter quote with the
CoinGecko market price and the pool depth, and answers `Go`, `No go`, `Blocked` or `Unknown` with the reason and
every number it measured against its limit.

**Try it in one click.** On https://agentward.trade/ press *Let an agent buy $1,000,000 of NVDAx*. The guard checks
the live Jupiter quote: a buy that size pays far more than the CoinGecko market price, so it answers
`Blocked` and shows the dollars the agent would have lost at market (over $200,000 each time we ran it; the number is
live, not stored). *or try $1,000* answers `Go` on the same token.

![One-click demo: a $1,000,000 NVDAx buy is Blocked, with what the order would get at market](docs/screenshots/ward-demo-blocked.jpg)

- Live: https://agentward.trade/
- MCP (streamable HTTP): https://agentward.trade/mcp, two read-only tools:
  - `check_trade(token, side, size_usd, wallet?)`: the verdict for one exact size; send the swap only on `go`
  - `max_safe_size(token, side)`: the largest size at which `check_trade` answers `go`, found by up to 10 checks; it
    answers an outcome (`found`, `none` or `unknown`), never a verdict, so check the exact size before sending
- HTTP: `https://agentward.trade/api/check?token=<mint>&side=buy&size_usd=1000` and
  `https://agentward.trade/api/max-size?token=<mint>&side=buy`
- Docs: https://agentward.trade/docs

```json
{ "mcpServers": { "agent-ward": { "url": "https://agentward.trade/mcp" } } }
```

Over stdio, from npm ([@agentward/mcp](https://www.npmjs.com/package/@agentward/mcp), a bridge to the same endpoint):

```json
{ "mcpServers": { "agent-ward": { "command": "npx", "args": ["-y", "@agentward/mcp"] } } }
```

Run it locally with Node 20.12 or later, no npm install:

```
cp apps/solana-trade-guard/.env.example apps/solana-trade-guard/.env   # optional: a CoinGecko key; no real keys in the example
node apps/solana-trade-guard/server.mjs
```

Then open http://127.0.0.1:8788/ or `http://127.0.0.1:8788/api/check?token=JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN&side=buy&size_usd=1000`.
Without a key the public CoinGecko plan allows about two checks a minute (the third in a row answers `Unknown` on a
429); with a key a check takes a few seconds. The quickest trial needs no setup: https://agentward.trade/.

Stdio MCP: `node apps/solana-trade-guard/mcp-stdio.mjs`.

`token` is a Solana mint address, not a ticker: the `id` field of
`https://lite-api.jup.ag/tokens/v2/search?query=SYMBOL`, or the token's CoinGecko or GeckoTerminal page, gives it.

### Listings

- Official MCP Registry: `io.github.Coconatrm/agent-ward`
- For models and machines: [llms.txt](https://agentward.trade/llms.txt) and the
  [MCP server card](https://agentward.trade/.well-known/mcp/server-card.json), both built from the served tool schema
- Glama: [glama.ai/mcp/servers/Coconatrm/agent-ward](https://glama.ai/mcp/servers/Coconatrm/agent-ward), where you can
  browse the tool, see its quality score and try it online in the MCP Inspector.

[![Agent Ward MCP server](https://glama.ai/mcp/servers/Coconatrm/agent-ward/badges/card.svg)](https://glama.ai/mcp/servers/Coconatrm/agent-ward)

A recorded run of an LLM agent that calls the guard before five orders, and stops on a block: [apps/solana-trade-guard/docs/agent-transcript.md](apps/solana-trade-guard/docs/agent-transcript.md).

## The decision rule

Written before any run; the numbers are parameters in `apps/solana-trade-guard/lib/guard.mjs` (`THRESHOLDS`). The
guard answers; the agent sends the swap only on `go`.

| Verdict | When |
|--|--|
| `unknown` | the token is not on CoinGecko, a provider failed, the market price is missing, the mint cannot be read on chain, or a data time is missing. Never a `go`. |
| `block` | the quote is more than 3% worse than the market price; the deepest dollar pool holds under $10,000; the order is more than 2% of that pool; the pool had no trade in 24 hours; Jupiter has no route; the token is flagged as a honeypot; the mint is paused |
| `no_go` | the quote is 1% to 3% worse than the market price; or, with a wallet, the dry run of the swap fails (the cause is named) |
| `go` | none of the above, with every required number present; a `go` that carries warnings says "Go, with N warnings" and names them |

`max_safe_size` applies the same rule at each size it tries: it steps down from 2% of the deepest dollar pool, then
bisects between the last `go` and the first failure. Any `unknown` on the way gives no number.

## How CoinGecko API is used

| Endpoint | For |
|--|--|
| `/onchain/networks/solana/tokens/{mint}` | the market price in USD, symbol, decimals: the reference every quote is measured against |
| `/onchain/networks/solana/tokens/{mint}/info` | security flags: honeypot, mint and freeze authority (fallback when the chain read fails) |
| `/onchain/networks/solana/tokens/{mint}/pools` | the deepest pool against a dollar stable, its liquidity and 24 h activity |

Every answer carries its sources (endpoint and fetch time) and an `attribution` object; the page shows "Price data by
CoinGecko" and "On-chain data provided by GeckoTerminal", with CoinGecko and GeckoTerminal linked, under each result.

## How Solana is used

- **On-chain mint read** (`getMultipleAccounts`, jsonParsed): decimals, mint and freeze authority, Token-2022
  extensions (pausable, permanent delegate). The chain wins over REST where both exist.
- **Jupiter** quote for the exact size and route, and, given a wallet, the swap transaction it would build.
- **`simulateTransaction`** of that swap for the wallet: would it succeed, and if not, why. Never signed or sent.

## Beyond a price check

The track brief asks for an MCP tool that compares a swap quote with the CoinGecko price. Agent Ward also reads the
mint on Solana (authorities, pause, permanent delegate), checks the size against the deepest dollar pool, dry-runs the
swap for a given wallet, answers `unknown` instead of guessing whenever a source fails (a randomized test checks that
no combination of bad conditions returns `go`), keeps a local decision ledger of every check, and ships its tests
(every file in `apps/*/tests` runs with plain `node`). The CoinGecko client, the mint read and the pool pick are shared
with our other Solana app, Premium Desk (`apps/solana-premium-desk/lib/`, https://premiumdesk.xyz/).

The full description, the MCP tool, the dry run and the stated limits are in
[apps/solana-trade-guard/README.md](apps/solana-trade-guard/README.md).

## Screenshots

| Live check: what was measured, each against its limit | Landing and decision rule | Phone, dark |
|--|--|--|
| ![Try it](docs/screenshots/ward-try-it-checks.jpg) | ![Landing](docs/screenshots/ward-light-desktop.jpg) | ![Phone](docs/screenshots/ward-dark-mobile.jpg) |

## Layout

- `apps/solana-trade-guard/` the guard: HTTP server, MCP endpoint (`/mcp`), stdio MCP server, and the npm stdio
  bridge `@agentward/mcp` (`npm/`)
- `apps/solana-common/` Jupiter client, limits and asset versioning shared with our other Solana app
- `apps/solana-premium-desk/lib/` three shared modules the guard uses (CoinGecko client, mint read, pool pick)

Built for the CoinGecko x Superteam Long Tail hackathon. MIT License.
