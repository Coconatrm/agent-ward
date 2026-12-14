# Agent Ward

A pre-trade check for AI agents on Solana. Before an agent swaps, Agent Ward compares the Jupiter quote with the
CoinGecko market price and the pool depth, and answers `Go`, `No go` or `Blocked` with the reason.

- Live: https://agentward.trade/
- MCP (streamable HTTP): https://agentward.trade/mcp, one tool: `check_trade(token, side, size_usd, wallet?)`
- HTTP: `https://agentward.trade/api/check?token=<mint>&side=buy&size_usd=1000`

```json
{ "mcpServers": { "agent-ward": { "url": "https://agentward.trade/mcp" } } }
```

Run it locally with Node 20 or later, no npm install:

```
node apps/solana-trade-guard/server.mjs
```

A recorded run of an LLM agent that calls the guard before five orders, and stops on a block: [apps/solana-trade-guard/docs/agent-transcript.md](apps/solana-trade-guard/docs/agent-transcript.md).

The full description, the decision rule, how the CoinGecko API and Solana are used, and the stated limits are in
[apps/solana-trade-guard/README.md](apps/solana-trade-guard/README.md).

## Screenshots

| Landing and decision rule | Live check: Go with its sources | Phone, dark |
|--|--|--|
| ![Landing](docs/screenshots/ward-light-desktop.jpg) | ![Try it](docs/screenshots/ward-try-it-go.jpg) | ![Phone](docs/screenshots/ward-dark-mobile.jpg) |

## Layout

- `apps/solana-trade-guard/` the guard: HTTP server, MCP endpoint (`/mcp`) and stdio MCP server
- `apps/solana-common/` Jupiter client, limits and asset versioning shared with our other Solana app
- `apps/solana-premium-desk/lib/` three shared modules the guard uses (CoinGecko client, mint read, pool pick)

Built for the CoinGecko x Superteam Long Tail hackathon. MIT License.
