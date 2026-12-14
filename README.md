# Agent Ward

A pre-trade check for AI agents on Solana. Before an agent swaps, Agent Ward compares the Jupiter quote with the
CoinGecko market price and the pool depth, and answers `Go`, `No go`, `Blocked` or `Unknown` with the reason and
every number it measured against its limit.

**Try it in one click.** On https://agentward.trade/ press *Let an agent buy $1,000,000 of NVDAx*. The guard checks
the live Jupiter quote: a buy that size pays roughly a quarter more than the CoinGecko market price, so it answers
`Blocked` and shows the dollars the agent would have lost at market (over $200,000 each time we ran it; the number is
live, not stored). *or try $1,000* answers `Go` on the same token.

![One-click demo: Blocked, and the dollars saved](docs/screenshots/ward-demo-blocked.jpg)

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

| Live check: what was measured, each against its limit | Landing and decision rule | Phone, dark |
|--|--|--|
| ![Try it](docs/screenshots/ward-try-it-checks.jpg) | ![Landing](docs/screenshots/ward-light-desktop.jpg) | ![Phone](docs/screenshots/ward-dark-mobile.jpg) |

## Layout

- `apps/solana-trade-guard/` the guard: HTTP server, MCP endpoint (`/mcp`) and stdio MCP server
- `apps/solana-common/` Jupiter client, limits and asset versioning shared with our other Solana app
- `apps/solana-premium-desk/lib/` three shared modules the guard uses (CoinGecko client, mint read, pool pick)

Built for the CoinGecko x Superteam Long Tail hackathon. MIT License.
