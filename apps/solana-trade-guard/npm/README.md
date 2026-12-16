# @agentward/mcp

Agent Ward over MCP stdio. One tool, `check_trade(token, side, size_usd, wallet?)`: call it before a swap on Solana.
It compares the Jupiter quote for the exact size with the CoinGecko market price, the deepest dollar pool and the mint
on chain, and answers `go`, `no_go`, `block` or `unknown` with the reasons. Read-only: it never signs or sends.

```json
{ "mcpServers": { "agent-ward": { "command": "npx", "args": ["-y", "@agentward/mcp"] } } }
```

The package is a thin stdio bridge to the hosted guard at https://agentward.trade/mcp: no key, no install step, no
dependencies, and the same tool and verdicts as the hosted server. If the guard cannot be reached, a `check_trade` call
answers `Unknown` and says not to send the swap.

To use an Agent Ward server you run yourself (see the repository), set `AGENT_WARD_URL`, for example
`AGENT_WARD_URL=http://127.0.0.1:8788/mcp`. Only `https` URLs, or `http` on localhost, are accepted.

Limits of the hosted guard: 30 checks a minute per client, 4 at a time. Docs: https://agentward.trade/docs.
Source: https://github.com/Coconatrm/agent-ward. Requires Node 20 or later.
