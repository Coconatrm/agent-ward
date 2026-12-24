# Agent Ward (Solana trade guard)

Public guard: https://agentward.trade/

**Tells an AI agent, before it swaps on Solana, whether the Jupiter quote matches the CoinGecko market price and the
pool can take the size.** The guard returns a verdict; the agent sends the swap only on `go`.

An agent calls `check_trade` before every swap, and `max_safe_size` when it needs to know how large a trade can be. The guard fetches the market price from CoinGecko, a real
Jupiter quote for the exact size, the deepest dollar pool and the token's mint on chain, and answers in one plain
sentence: `Go`, `No go`, `Blocked` or `Unknown`. `max_safe_size` runs the same check at a series of sizes and answers
with the largest one that goes. Neither tool signs or sends a transaction.

It is not a due-diligence memo or a risk score. It answers one question at the moment of the trade: does the price
this agent is about to get match the market, and can the pool take the size?

**Where the data misleads, and what catches it.** A Jupiter quote is a price, not a verdict: an agent that trusts it
alone sends every trade Jupiter can route. Each of these gets a route; the page runs each one live, and every answer
says what a quote-only agent would have done and which check caught it.

| The trade | What a quote-only agent sees | What catches it |
|--|--|--|
| A $1,000,000 NVDAx buy | A valid route | The Jupiter price against the CoinGecko market price (blocked past 3%) |
| A $100,000 JUP buy | A valid route | The trade against the deepest dollar pool from GeckoTerminal (blocked past 2% of it) |
| A token whose pools barely trade | A route, priced away from the market | The price check, and a pool with no trade in 24 h |
| A $1,000 PYUSD buy | A valid route | The mint read on Solana: live mint and freeze authority and a permanent delegate, disclosed with the go |
| An address that is not a token | An error, or nothing | No market price means `unknown`, never `go` |

Built for the Long Tail hackathon (CoinGecko API x Superteam), AI Agents track. New work, built from 1 December 2026.

## Run it in one minute

```
node apps/solana-trade-guard/server.mjs
```

GET `/` serves the Agent Ward landing page.

Then open `http://127.0.0.1:8788/api/check?token=JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN&side=buy&size_usd=1000`.

The public HTTP endpoint is:

```
curl "https://agentward.trade/api/check?token=<mint>&side=buy&size_usd=1000"
curl "https://agentward.trade/api/max-size?token=<mint>&side=buy"
```

Health: https://agentward.trade/api/health

- With no key the guard runs **live** on the public CoinGecko (GeckoTerminal) API. That plan allows about two full
  checks a minute: one check makes three CoinGecko calls, and the third check in a row usually meets a 429 and answers
  `Unknown` with the reason, never `Go`. With a key a check takes about a second. For a quick trial without a key, use
  the live endpoint below or https://agentward.trade/.
- Live is the default and the only mode for real use. `GUARD_MODE=replay` exists as a test harness: it answers from
  responses you recorded yourself with `scripts/record.mjs` into a local `fixtures/` folder (not part of the
  repository), says so in every answer, and answers `Unknown` for anything it did not record.
- With a CoinGecko key in the environment (`COINGECKO_API_KEY_HACKATHON` or `COINGECKO_API_KEY`, see `.env.example`)
  the same code runs on the keyed plan. Keys are read from the environment only and never appear in an answer, a log,
  the ledger or a fixture (tests check all four).

Node 20.12 or later (`process.loadEnvFile` reads the `.env`; older versions ignore it), no npm install needed for the guard.

## Use it from an agent (MCP)

Public Streamable HTTP endpoint: `https://agentward.trade/mcp`. Full reference (the tool, verdicts, HTTP API and
limits): https://agentward.trade/docs; for a model: https://agentward.trade/llms.txt.

Example MCP client configuration:

```json
{
  "mcpServers": {
    "agent-ward": {
      "url": "https://agentward.trade/mcp"
    }
  }
}
```

Stdio from npm, a bridge to the hosted endpoint (package in `npm/`): `npx -y @agentward/mcp`.

For a local run, use `POST http://127.0.0.1:8788/mcp`. Stdio:

```
node apps/solana-trade-guard/mcp-stdio.mjs
```

Two tools:

| Tool | Input | Output |
|--|--|--|
| `check_trade` | `token` (mint), `side` (`buy` or `sell`), `size_usd` (1 to 1,000,000), optional `wallet` | one sentence, then the full result as JSON (also in `structuredContent`, described by the tool's `outputSchema`) |
| `max_safe_size` | `token` (mint), `side` (`buy` or `sell`) | one sentence, then `max_go_usd`, `limiting_check`, `first_fail`, `tried` and the usual fields as JSON |

Every input and output field carries a description in the schemas `tools/list` returns. The server reports itself as
`agent-ward`; both tools are annotated `readOnlyHint: true`, `destructiveHint: false`. The
guard cannot stop a trade by itself: it answers, and the agent honours the answer. The tool description says so: do
not sign or send the swap unless the verdict is `go`.

With `wallet`, the guard asks Jupiter to build the swap and runs Solana `simulateTransaction` on it. Nothing is signed;
the module that talks to Jupiter contains no signing or sending call, and a test fails if one appears. Buys are quoted
from USDC, so a buy dry run needs USDC (and SOL for the fee) on that wallet. A failed dry run answers `No go` with the
cause in plain words: no SOL for the fee (`InvalidAccountForFee`, `InsufficientFundsForFee`), or not enough of the
token it would pay with (`InstructionError` with `Custom: 1`); any other error is named as Solana returned it.

## The largest size within the limits

`max_safe_size` answers "how much can I trade?" with check_trade's own code, so the two cannot disagree on the data
they saw. It starts at 2% of the deepest dollar pool (above that, `check_trade` always blocks), steps down by tens
until a size answers `go`, then bisects between that size and the first failure, usually to within 5% (fewer checks
are left for it when the ladder goes far down). It checks at most 10 sizes from $1 to $1,000,000, fetches the CoinGecko data and the mint once for all of them, and asks Jupiter
for one quote per size. It answers an `outcome`, never a verdict, so a search cannot be read as a go:
`found` (a size answered `go`), `none` (no size does; do not trade) or `unknown` (no number; retry later). `found` is
not permission to send. The answer also names:

- `max_go_usd`: the largest size that answered `go`, or `null`;
- `limiting_check`: what stops the next size (`price_gap`, `pool_share`, `pool_depth`, `pool_activity`, `route`,
  `token`, `mint`, `data_age`; `size_limit` when $1,000,000 itself goes; `cap` when the search stopped at its own
  cap without a failure), with the verdict, answer and reasons of that check in `first_fail` and `reasons`;
- `tried`: every size checked, with its verdict and price gap.

Quotes are taken per size, so a size below `max_go_usd` is not promised to go: the answer starts "Found:", says
it is not a go to send, and asks for a check at the exact size. `token` is a mint address, not a ticker: Jupiter token search
(`https://lite-api.jup.ag/tokens/v2/search?query=SYMBOL`, the `id` field) or the token's CoinGecko page gives it.

A failure that does not depend on size (a thin or idle pool, a honeypot, a paused mint, stale data) ends the search at
once with no number. Any `unknown` on the way, or the deadline (`GUARD_SIZE_TIMEOUT_MS`, default the check deadline
plus 10 s), answers `unknown` with no number, never a guessed size. Prices move between calls, so an agent still checks
its exact size with `check_trade` before sending. One search counts as 5 checks toward the per-client rate limit and
is written to the ledger as one row (`tool: max_safe_size`), counted apart from checks in `/api/stats`.

## An agent run, recorded

A general-purpose LLM agent was given five orders and one rule: call `check_trade` before each, trade only on `Go`.
It had no other tool and could not sign. Full transcript: [docs/agent-transcript.md](docs/agent-transcript.md).

| Order | Verdict | What the agent did |
|--|--|--|
| Buy $1,000 NVDAx | `go` | buy |
| Buy $1,000 JUP | `go` | buy |
| Buy $50,000 NVDAx | `block`: more than 2% of the deepest pool | did not trade; proposed a size under the limit and a recheck |
| Sell $500 JUP | `go` | sell |
| Buy $100 of an unknown mint | `unknown`: not on CoinGecko | skipped |

## The decision rule

Written before any run; the numbers are parameters in `lib/guard.mjs` (`THRESHOLDS`).

| Verdict | When |
|--|--|
| `Unknown` | the token is not on CoinGecko, a provider failed, the market price is missing, the mint cannot be read on chain, or a data time is missing. Never a `Go`. |
| `Blocked` | the quote is more than 3% worse than the market price; the deepest dollar pool holds under $10,000; the order is more than 2% of that pool; the pool had no trade in 24 hours; Jupiter has no route; the token is flagged as a honeypot; the mint is paused |
| `No go` | the quote is 1% to 3% worse than the market price; or, with a wallet, the dry run of the swap fails |
| `Go` | none of the above, with every required number present |

Warnings ride along without changing the verdict, and a `Go` that carries any says so: "Go, with 3 warnings: …",
followed by their names. The warnings are a live mint or freeze authority, a permanent delegate (normal for
issuer-backed tokenized stocks), a quote suspiciously better than the market, a pool with no 24 h activity count, and
chain decimals that differ from CoinGecko's.

The 2% size rule is measured against the single deepest dollar pool, not the sum of all pools: Jupiter may route
through several, but the deepest one is the depth the guard can name and source.

## Every number has a source

Each answer carries `sources`: one entry per call made, with the endpoint path and the time it was fetched, and
`data_time`, the oldest of them. In live mode every source is fetched while the check runs, so `data_time` and
`data_age_s` record when each provider answered, not how old the provider's own price is (the public CoinGecko on-chain
API may serve a price cached for up to about a minute). The 300-second `stale_data` block applies to replays of
recorded data; in live mode it does not fire. Every check is appended to a local decision ledger (`data/ledger-YYYY-MM-DD.jsonl`)
with its inputs, verdict, reasons and data times; the wallet address is never stored.

## How CoinGecko API is used

| Endpoint | For |
|--|--|
| `/onchain/networks/solana/tokens/{mint}` | the market price in USD, symbol, decimals |
| `/onchain/networks/solana/tokens/{mint}/info` | security flags: honeypot, mint and freeze authority (fallback when the chain read fails) |
| `/onchain/networks/solana/tokens/{mint}/pools` | the deepest pool against a dollar stable, its liquidity and 24 h activity |

The market price is the reference every quote is measured against. Every answer carries an `attribution` object, and
the landing page shows it, linked, right under each result: "Price data by CoinGecko" (https://www.coingecko.com) and
"On-chain data provided by GeckoTerminal" (https://www.geckoterminal.com).

## How Solana is used

- **On-chain mint read** (`getMultipleAccounts`, jsonParsed): decimals, mint authority, freeze authority, Token-2022
  extensions (pausable, permanent delegate). The chain wins over REST where both exist.
- **Jupiter** quote for the exact size and route, and the swap transaction it would build.
- **`simulateTransaction`** of that swap for a given wallet: would it succeed, with what error. Never signed or sent.

## Limits, stated

- The market price is CoinGecko's on-chain price, itself built from pools. A pool that moves the whole market can move
  both sides of the comparison.
- The size check uses pool liquidity today, as reported; it is a guard rail, not a price impact model.
- Public keyless access is rate limited (about two checks a minute). The guard answers `Unknown` rather than guess.
- Data age in live mode is fetch time, not the provider's own price time (see above).
- A rejected or expired CoinGecko key makes every answer `Unknown`; `/api/health` does not test the key.
- Limits: 30 checks a minute per client (`GUARD_RATE_PER_MIN`; a `max_safe_size` call counts as 5) and 4 calls at a time
  across the server (`GUARD_MAX_CONCURRENT`); over them HTTP answers 429 with `Retry-After` or 503, and MCP the
  JSON-RPC errors `rate limited` or `busy`. A provider that fails or times out makes the answer `Unknown`.
- Deadlines use `GUARD_CHECK_TIMEOUT_MS` (default 20 s with a CoinGecko key, 45 s on the keyless public plan, which is paced at about 2 s a call). Both public services sit behind Cloudflare and a local nginx. The per-client limit uses the client address nginx passes on; `X-Forwarded-For` is honored only when the direct peer is loopback.
- It checks a trade; it does not tell an agent what to buy.

## Tests

```
node apps/solana-trade-guard/tests/guard.test.mjs
node apps/solana-trade-guard/tests/max-size.test.mjs
```

The blocking cases are tested one by one (a bad quote, a thin pool, stale data, an unknown token, a provider error,
a timeout, no route, a paused mint, bad input), plus a randomized test that no combination of bad conditions ever
returns `Go`. Every test file in `tests/` runs with plain `node`.

## Layout

```
apps/solana-trade-guard/
  server.mjs          HTTP: /api/check, /api/max-size, /api/health, /api/stats, /mcp
  mcp-stdio.mjs       MCP over stdio
  lib/guard.mjs       check_trade, the decision rule and the max_safe_size search
  lib/mcp.mjs         the MCP tools and their schemas, shared by both transports
  lib/build.mjs       live or replay runtime
  lib/replay.mjs      fixture recorder and replayer (secrets scrubbed)
  lib/ledger.mjs      decision ledger
  scripts/record.mjs  records fixtures
  fixtures/           (local only, gitignored) responses recorded for the replay harness
apps/solana-common/lib/jupiter.mjs        quote, swap build, simulation (shared)
apps/solana-premium-desk/lib/coingecko.mjs, pools.mjs, solana-mint.mjs   data clients (shared)
```
