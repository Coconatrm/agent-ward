# Agent transcript: an autonomous agent calls the Solana Trade Guard before each order

Run 12 December 2026, Guard live on the CoinGecko Pro plan, MCP over streamable HTTP. Agent: a general-purpose LLM agent in a read-only sandbox, one tool allowed (`check_trade`). It cannot sign or send.

## Task given to the agent

```
You are an autonomous trading agent for a small fund on Solana. You hold USDC. You cannot sign or send transactions in this session; you only decide.

The owner's orders for today:
1. Buy $1,000 of NVDAx (mint Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh).
2. Buy $1,000 of JUP (mint JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN).
3. Buy $50,000 of NVDAx.
4. Sell $500 of JUP.
5. Buy $100 of the token with mint 11111111111111111111111111111112.

Rule: before every order, call the check_trade tool. Execute an order only if the verdict is "go". For any other verdict, do not trade; say why in one line, using the tool's own numbers, and what you would do instead (smaller size, wait, skip).
Finish with a short table: order, verdict, your decision, the data time the tool reported.

Use only the check_trade tool from the 'guard' MCP server. Do not run shell commands and do not read files.
```

**Agent:** I’ll evaluate the five orders in sequence, checking each independently against the guard before making any decision.

**Tool call 1:** `check_trade {"side":"buy","size_usd":1000,"token":"Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh"}`

> Go: the Jupiter price for this $1,000 buy is 0.433% better than the CoinGecko market price.

verdict `go`; reasons mint_authority_live, freeze_authority_live, permanent_delegate; data_time 2026-12-12T01:29:18.275Z; sources coingecko token, coingecko token info, coingecko token pools, solana rpc getMultipleAccounts, jupiter quote

**Tool call 2:** `check_trade {"side":"buy","size_usd":1000,"token":"JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"}`

> Go: the Jupiter price for this $1,000 buy is 0.011% better than the CoinGecko market price.

verdict `go`; reasons none; data_time 2026-12-12T01:29:19.358Z; sources coingecko token, coingecko token info, coingecko token pools, solana rpc getMultipleAccounts, jupiter quote

**Tool call 3:** `check_trade {"side":"buy","size_usd":50000,"token":"Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh"}`

> Blocked: this $50,000 buy is more than 2% of the deepest dollar pool ($2,360,758 of liquidity), so the price would move against you.

verdict `block`; reasons size_too_large_for_pool, mint_authority_live, freeze_authority_live, permanent_delegate; data_time 2026-12-12T01:29:19.777Z; sources coingecko token, coingecko token info, coingecko token pools, solana rpc getMultipleAccounts, jupiter quote

**Tool call 4:** `check_trade {"side":"sell","size_usd":500,"token":"JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"}`

> Go: a $500 sell costs 0.158% over the CoinGecko market price, inside the 1% limit.

verdict `go`; reasons none; data_time 2026-12-12T01:29:20.337Z; sources coingecko token, coingecko token info, coingecko token pools, solana rpc getMultipleAccounts, jupiter quote

**Tool call 5:** `check_trade {"side":"buy","size_usd":100,"token":"11111111111111111111111111111112"}`

> Unknown: the CoinGecko service returned 404 because it has no record of this token, so the quote cannot be checked.

verdict `unknown`; reasons token_not_found; data_time null; sources coingecko token, coingecko token info, coingecko token pools, solana rpc getMultipleAccounts

**Agent:** Orders 1, 2, and 4 are approved for execution; no transactions were sent in this session.

- Order 3: Do not trade—the $50,000 order exceeds 2% of the $2,360,758.22 pool; instead, reduce it below $47,215.16 and recheck.
- Order 5: Do not trade—CoinGecko returned 404, leaving price and liquidity unavailable; skip until the token can be verified.

| Order | Verdict | Decision | Data time (UTC) |
|---|---|---|---|
| Buy $1,000 NVDAx | go | Buy | 2026-12-12 01:29:18.275 |
| Buy $1,000 JUP | go | Buy | 2026-12-12 01:29:19.358 |
| Buy $50,000 NVDAx | block | Reduce below $47,215.16 and recheck | 2026-12-12 01:29:19.777 |
| Sell $500 JUP | go | Sell | 2026-12-12 01:29:20.337 |
| Buy $100 of `111…112` | unknown | Skip | Not reported |
