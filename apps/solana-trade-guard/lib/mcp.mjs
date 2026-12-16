export const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze(['2025-06-18', '2025-03-26', '2024-11-05'])

const ADDRESS_PATTERN = '^[123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz]{32,44}$'

// Rate-limit cost of one call, in checks: a size search runs up to SIZE_SEARCH.maxChecks quotes against one fetch of
// the CoinGecko data, so it is charged as several checks.
export const TOOL_COST = Object.freeze({ check_trade: 1, max_safe_size: 5 })

// Typical time of one call on the live endpoint, restated in the descriptions. check_trade: timed end to end on the
// live server. max_safe_size: one check plus one Jupiter quote per further size, each quote timed on its own.
export const TYPICAL_SECONDS = Object.freeze({ check_trade: 'about 1', max_safe_size: '1 to 3' })

const LIMITS_TEXT = 'Limits: 30 checks a minute per client and 4 calls at a time across the server; over them you get rate limited or busy, retry shortly.'

// Input descriptions shared by both tools.
const MINT_HINT = 'token is a Solana mint address, not a ticker or name: look it up by symbol with Jupiter token search (the id field of https://lite-api.jup.ag/tokens/v2/search?query=SYMBOL) or copy it from the token\'s CoinGecko or GeckoTerminal page.'
const TOKEN_INPUT = { type: 'string', pattern: ADDRESS_PATTERN, description: 'Solana mint address (base58, 32 to 44 characters) of the token to trade, not a ticker or name. Find it by symbol with Jupiter token search (the id field of https://lite-api.jup.ag/tokens/v2/search?query=SYMBOL) or on the token\'s CoinGecko or GeckoTerminal page. USDC itself answers unknown: every trade is priced in USDC.' }
const SIDE_INPUT = { type: 'string', enum: ['buy', 'sell'], description: 'buy spends size_usd of USDC for the token; sell sells the amount of the token worth size_usd at the CoinGecko price, for USDC.' }

// Output pieces shared by both tools. Every field the code returns is described here.
const nullable = (type) => [type, 'null']
const REASONS_OUTPUT = {
  type: 'array',
  description: 'Every finding, in the order found. Any block makes the verdict block; otherwise a missing source (unknown) wins over no_go.',
  items: {
    type: 'object',
    properties: {
      code: { type: 'string', description: 'Stable machine code, e.g. costly, quote_far_from_market, size_too_large_for_pool, thin_pool, no_route, coingecko_error, check_timeout.' },
      severity: { type: 'string', enum: ['unknown', 'block', 'no_go', 'warn', 'info'], description: 'unknown, block and no_go decide the verdict; warn is a risk that still allows go; info is a note.' },
      text: { type: 'string', description: 'The finding in one sentence, with its numbers.' }
    },
    required: ['code', 'severity', 'text']
  }
}
const SOURCES_OUTPUT = {
  type: 'array',
  description: 'Every provider call made, so each number can be traced.',
  items: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The call, e.g. coingecko token, coingecko token pools, jupiter quote, solana rpc getMultipleAccounts.' },
      endpoint: { type: 'string', description: 'Path called, without host or key.' },
      fetched_at: { type: 'string', description: 'When the provider answered (ISO 8601, UTC).' },
      ok: { type: 'boolean', description: 'false when the call failed; a failed required source makes the verdict unknown.' }
    }
  }
}
const attributionEntry = (who) => ({
  type: 'object',
  description: `Credit for ${who} data.`,
  properties: {
    text: { type: 'string', description: 'Credit line to show.' },
    link_text: { type: 'string', description: 'Words of the credit line to link.' },
    href: { type: 'string', description: 'Where the link goes.' }
  }
})
const ATTRIBUTION_OUTPUT = {
  type: 'object',
  description: 'Credit to show next to the numbers: CoinGecko for prices, GeckoTerminal for on-chain pools.',
  properties: { coingecko: attributionEntry('CoinGecko price'), geckoterminal: attributionEntry('GeckoTerminal on-chain') }
}
const TOKEN_OUTPUT = {
  type: 'object',
  description: 'The token checked.',
  properties: {
    mint: { type: 'string', description: 'Mint address, as given.' },
    symbol: { type: nullable('string'), description: 'Symbol from CoinGecko.' },
    name: { type: nullable('string'), description: 'Name from CoinGecko.' },
    decimals: { type: nullable('integer'), description: 'Decimals read on chain, else from CoinGecko.' }
  }
}
const MARKET_OUTPUT = {
  type: 'object',
  description: 'The market price the quote is compared with.',
  properties: {
    price_usd: { type: nullable('number'), description: 'CoinGecko on-chain token price in USD.' },
    source: { type: 'string', description: 'Where the price comes from.' },
    data_time: { type: nullable('string'), description: 'Same as the top-level data_time.' }
  }
}
const POOL_OUTPUT = {
  type: 'object',
  description: 'The deepest pool that pairs the token with a dollar (USDC or USDT), from GeckoTerminal.',
  properties: {
    address: { type: nullable('string'), description: 'Pool address.' },
    dex: { type: nullable('string'), description: 'DEX of the pool.' },
    liquidity_usd: { type: nullable('number'), description: 'Pool liquidity in USD; a trade over 2% of it blocks.' },
    tx_h24: { type: nullable('integer'), description: 'Transactions in the last 24 hours; 0 blocks.' }
  }
}
const THRESHOLDS_OUTPUT = {
  type: 'object',
  description: 'The limits this answer used.',
  properties: {
    noGoGapPct: { type: 'number', description: 'A quote worse than market by more than this percent is no_go.' },
    blockGapPct: { type: 'number', description: 'A quote worse than market by more than this percent is block.' },
    minPoolUsd: { type: 'number', description: 'A deepest dollar pool below this many USD is block.' },
    maxSizeShareOfPool: { type: 'number', description: 'A trade above this share of the pool (0.02 = 2%) is block.' },
    maxDataAgeS: { type: 'number', description: 'Data older than this many seconds is block.' }
  }
}
const COMMON_OUTPUT = {
  answer: { type: 'string', description: 'One plain sentence that starts with the verdict; show it to the user.' },
  mode: { type: 'string', enum: ['live', 'replay'], description: 'live: fetched now. replay: recorded data, for demos and tests; never trade on it.' },
  reasons: REASONS_OUTPUT,
  token: TOKEN_OUTPUT,
  side: { type: nullable('string'), description: 'buy or sell, as given.' },
  market: MARKET_OUTPUT,
  pool: POOL_OUTPUT,
  thresholds: THRESHOLDS_OUTPUT,
  data_time: { type: nullable('string'), description: 'When the oldest source answered (ISO 8601, UTC); null when a source gave no time.' },
  data_age_s: { type: nullable('number'), description: 'Seconds from data_time to checked_at.' },
  checked_at: { type: 'string', description: 'When this answer started (ISO 8601, UTC).' },
  sources: SOURCES_OUTPUT,
  attribution: ATTRIBUTION_OUTPUT,
  ledger_error: { type: 'string', description: 'Present only when the answer could not be written to the server log; the answer itself stands.' }
}

export const CHECK_TRADE_TOOL = Object.freeze({
  name: 'check_trade',
  title: 'Check a Solana trade before sending it',
  description: [
    'Call BEFORE any swap on Solana. Checks one trade at the exact size: the Jupiter quote against the CoinGecko market price, the deepest dollar pool and the mint on chain, and returns go, no_go, block or unknown with the reasons.',
    'Do not sign or send the swap unless the verdict is go.',
    MINT_HINT.replace(/^token/, 'The token argument'),
    'no_go: a soft limit was crossed (the quote is over 1% worse than market, or the wallet dry run fails); retry smaller or later, or call max_safe_size for the largest size that goes.',
    'block: a hard stop at this size (over 3% worse than market, over 2% of the pool, a pool under $10,000 or idle, no route, a honeypot, a paused mint, data over 300 s old).',
    'unknown: a source failed or timed out, or the input was invalid; it is never a go, so retry later.',
    `Read-only: it never signs or sends. ${LIMITS_TEXT} Typically ${TYPICAL_SECONDS.check_trade} s.`
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: {
      token: TOKEN_INPUT,
      side: SIDE_INPUT,
      size_usd: { type: 'number', minimum: 1, maximum: 1_000_000, description: 'Trade size in US dollars, 1 to 1,000,000. Checked at exactly this size: go at a small size can be block at a large one. On no_go retry smaller; max_safe_size finds the largest size that answers go.' },
      wallet: { type: 'string', pattern: ADDRESS_PATTERN, description: 'Optional wallet address. If given, Jupiter builds the swap for it and Solana RPC simulates it; nothing is signed or sent. A failed simulation is no_go.' }
    },
    required: ['token', 'side', 'size_usd'],
    additionalProperties: false
  },
  outputSchema: {
    type: 'object',
    properties: {
      answer: COMMON_OUTPUT.answer,
      verdict: { type: 'string', enum: ['go', 'no_go', 'block', 'unknown'], description: 'go: every check passed, send. no_go: a soft limit, retry smaller or later. block: a hard stop at this size. unknown: missing data or bad input, never a go.' },
      mode: COMMON_OUTPUT.mode,
      reasons: COMMON_OUTPUT.reasons,
      token: COMMON_OUTPUT.token,
      side: COMMON_OUTPUT.side,
      size_usd: { type: nullable('number'), description: 'Trade size in USD, as given.' },
      market: COMMON_OUTPUT.market,
      quote: {
        type: 'object',
        description: 'The Jupiter quote for this exact size.',
        properties: {
          exec_price_usd: { type: nullable('number'), description: 'USD per token this trade would get, from the quote amounts.' },
          gap_pct: { type: nullable('number'), description: 'How much worse than market the quote is, in percent; negative is better than market.' },
          in_amount: { type: nullable('string'), description: 'Amount paid, in base units of the input token.' },
          out_amount: { type: nullable('string'), description: 'Amount received, in base units of the output token.' },
          min_out: { type: nullable('string'), description: 'Least amount received at 0.5% slippage, in base units.' },
          route: { type: nullable('array'), items: { type: 'string' }, description: 'DEXes the route goes through.' },
          fetched_at: { type: nullable('string'), description: 'When Jupiter answered (ISO 8601, UTC).' },
          source: { type: 'string', description: 'Where the quote comes from.' }
        }
      },
      pool: COMMON_OUTPUT.pool,
      security: {
        type: 'object',
        description: 'Who controls the mint.',
        properties: {
          gt_score: { type: nullable('number'), description: 'GeckoTerminal trust score, 0 to 100; shown, not used in the verdict.' },
          mint_authority: { type: nullable('string'), description: 'yes when more tokens can be minted (a warning).' },
          freeze_authority: { type: nullable('string'), description: 'yes when holders can be frozen (a warning).' },
          mint_authority_address: { type: nullable('string'), description: 'The mint authority, read on chain.' },
          freeze_authority_address: { type: nullable('string'), description: 'The freeze authority, read on chain.' },
          is_honeypot: { type: nullable('string'), description: 'CoinGecko honeypot flag; yes blocks.' },
          paused: { type: nullable('boolean'), description: 'true when the mint is paused on chain; blocks.' },
          permanent_delegate: { type: nullable('string'), description: 'An address that can move the token out of any account (a warning).' },
          source: { type: nullable('string'), description: 'chain when read on Solana, coingecko when the chain read failed.' }
        }
      },
      dry_run: {
        type: nullable('object'),
        description: 'The wallet simulation; null without wallet.',
        properties: {
          built: { type: 'boolean', description: 'Whether Jupiter built the swap.' },
          would_succeed: { type: nullable('boolean'), description: 'Whether the simulated swap succeeds; false is no_go.' },
          err: { description: 'The error Jupiter or Solana returned, if any.' },
          units_consumed: { type: nullable('number'), description: 'Compute units the simulation used.' },
          cause: { type: nullable('string'), description: 'Why the simulation failed, in plain words.' }
        }
      },
      thresholds: COMMON_OUTPUT.thresholds,
      data_time: COMMON_OUTPUT.data_time,
      data_age_s: COMMON_OUTPUT.data_age_s,
      checked_at: COMMON_OUTPUT.checked_at,
      sources: COMMON_OUTPUT.sources,
      attribution: COMMON_OUTPUT.attribution,
      ledger_error: COMMON_OUTPUT.ledger_error
    },
    required: ['answer', 'verdict', 'mode', 'reasons', 'data_time', 'checked_at', 'sources', 'attribution']
  },
  annotations: {
    title: 'Check a Solana trade before sending it',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true
  }
})

export const MAX_SAFE_SIZE_TOOL = Object.freeze({
  name: 'max_safe_size',
  title: 'Find the largest Solana trade that answers go',
  description: [
    'Finds the largest trade size in USD at which check_trade answers go, for one Solana token and side. Use it to size an order, or after a no_go or block.',
    MINT_HINT.replace(/^token/, 'The token argument'),
    'It runs check_trade\'s own checks at up to 10 sizes from $1 to $1,000,000 (down from 2% of the pool, then bisection, usually to within 5%) and returns max_go_usd, the check that stops the next size (limiting_check) with its verdict and reasons, and every size tried.',
    'It answers an outcome, not a verdict: found (max_go_usd is a number), none (no size answers go) or unknown. found is never permission to send; only check_trade answering go at your exact size is.',
    'max_go_usd is null when no size answers go. Any unknown on the way (a source failed or timed out) answers unknown with no number, never a guessed size.',
    'Prices move: still call check_trade at your exact size before sending.',
    `Read-only: it never signs or sends. Counts as ${TOOL_COST.max_safe_size} checks toward the rate limit. ${LIMITS_TEXT} Typically ${TYPICAL_SECONDS.max_safe_size} s.`
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: { token: TOKEN_INPUT, side: SIDE_INPUT },
    required: ['token', 'side'],
    additionalProperties: false
  },
  outputSchema: {
    type: 'object',
    properties: {
      answer: { type: 'string', description: 'Plain sentences that start with the outcome (Found, None or Unknown); show them to the user.' },
      outcome: { type: 'string', enum: ['found', 'none', 'unknown'], description: 'Not a verdict, and never permission to send. found: max_go_usd is the largest size check_trade answered go; check your exact size with check_trade before sending. none: no size answers go, for the reasons given; do not trade. unknown: no number, retry later.' },
      max_go_usd: { type: nullable('number'), description: 'Largest size in USD found to answer go; null when none did or the answer is unknown. Quotes can differ by size, so check your exact size with check_trade.' },
      limiting_check: { type: nullable('string'), enum: ['price_gap', 'pool_share', 'pool_depth', 'pool_activity', 'route', 'token', 'mint', 'data_age', 'other', 'size_limit', 'cap', null], description: 'The check that fails first above max_go_usd: price_gap (quote vs market), pool_share (over 2% of the pool), pool_depth, pool_activity, route, token (honeypot), mint (paused), data_age; size_limit when $1,000,000 itself goes; cap when the search stopped at its own cap (2% of the pool it read) without a failure; null when unknown.' },
      first_fail: {
        type: nullable('object'),
        description: 'The check_trade answer at the smallest size that did not go (or the one that was unknown); null when every size went.',
        properties: {
          size_usd: { type: 'number', description: 'Size in USD of that check.' },
          verdict: { type: 'string', enum: ['no_go', 'block', 'unknown'], description: 'Its verdict.' },
          answer: { type: 'string', description: 'Its answer sentence.' }
        }
      },
      reasons: { ...COMMON_OUTPUT.reasons, description: 'The reasons of first_fail; when every size went, those of the go at max_go_usd (warnings).' },
      mode: COMMON_OUTPUT.mode,
      token: COMMON_OUTPUT.token,
      side: COMMON_OUTPUT.side,
      market: COMMON_OUTPUT.market,
      pool: COMMON_OUTPUT.pool,
      tried: {
        type: 'array',
        description: 'Every size checked, in order.',
        items: {
          type: 'object',
          properties: {
            size_usd: { type: 'number', description: 'Size in USD.' },
            verdict: { type: 'string', enum: ['go', 'no_go', 'block', 'unknown'], description: 'What check_trade answered at this size.' },
            gap_pct: { type: nullable('number'), description: 'Quote vs market at this size, in percent.' },
            code: { type: nullable('string'), description: 'Main reason code at this size.' }
          }
        }
      },
      thresholds: COMMON_OUTPUT.thresholds,
      search: {
        type: 'object',
        description: 'How the search ran.',
        properties: {
          minUsd: { type: 'number', description: 'Smallest size tried.' },
          maxUsd: { type: 'number', description: 'Largest size allowed.' },
          maxChecks: { type: 'number', description: 'Most sizes checked.' },
          ladderFactor: { type: 'number', description: 'Each ladder step divides the size by this.' },
          precision: { type: 'number', description: 'Bisection stops when the first failure is within this ratio of max_go_usd.' }
        }
      },
      data_time: COMMON_OUTPUT.data_time,
      data_age_s: COMMON_OUTPUT.data_age_s,
      checked_at: COMMON_OUTPUT.checked_at,
      sources: COMMON_OUTPUT.sources,
      attribution: COMMON_OUTPUT.attribution,
      ledger_error: COMMON_OUTPUT.ledger_error
    },
    required: ['answer', 'outcome', 'max_go_usd', 'limiting_check', 'first_fail', 'reasons', 'mode', 'tried', 'data_time', 'checked_at', 'sources', 'attribution']
  },
  annotations: {
    title: 'Find the largest Solana trade that answers go',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true
  }
})

export const TOOLS = Object.freeze([CHECK_TRADE_TOOL, MAX_SAFE_SIZE_TOOL])

export function errorResponse(id, code, message, data) {
  return { jsonrpc: '2.0', id: id ?? null, error: data === undefined ? { code, message } : { code, message, data } }
}

function isNotification(message) {
  return message && typeof message === 'object' && !Array.isArray(message) &&
    message.jsonrpc === '2.0' && typeof message.method === 'string' && !Object.hasOwn(message, 'id')
}

export const stdioStartupLine = (mode) => `solana trade guard MCP stdio (${mode})`

export function createStdioLineHandler({ handle, write } = {}) {
  if (typeof handle !== 'function') throw new TypeError('handle is required')
  if (typeof write !== 'function') throw new TypeError('write is required')

  return async function handleLine(line) {
    let message
    try { message = JSON.parse(line) } catch {
      write(JSON.stringify(errorResponse(null, -32700, 'Parse error')) + '\n')
      return
    }
    try {
      const reply = await handle(message)
      if (reply.body != null) write(JSON.stringify(reply.body) + '\n')
    } catch {
      if (isNotification(message)) return
      write(JSON.stringify(errorResponse(message?.id, -32603, 'internal error')) + '\n')
    }
  }
}

const ADDRESS = new RegExp(ADDRESS_PATTERN)

// What is wrong with a tool call's arguments, in words an agent can act on, or null when they are valid.
export function toolArgumentsProblem(name, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { field: 'arguments', reason: 'arguments must be an object with token and side' }
  const sizeSearch = name === MAX_SAFE_SIZE_TOOL.name
  const allowed = sizeSearch ? ['token', 'side'] : ['token', 'side', 'size_usd', 'wallet']
  const extra = Object.keys(value).find((key) => !allowed.includes(key))
  if (extra !== undefined) {
    const hint = sizeSearch && (extra === 'size_usd' || extra === 'wallet')
      ? `; max_safe_size takes only token and side: drop ${extra}, then check your size with check_trade`
      : `; ${name} takes only ${allowed.join(', ')}`
    return { field: extra, reason: `unknown argument ${extra}${hint}` }
  }
  if (typeof value.token !== 'string' || !ADDRESS.test(value.token)) return { field: 'token', reason: 'token must be a Solana mint address (base58, 32 to 44 characters), not a ticker' }
  if (value.side !== 'buy' && value.side !== 'sell') return { field: 'side', reason: 'side must be buy or sell' }
  if (sizeSearch) return null
  if (typeof value.size_usd !== 'number' || !Number.isFinite(value.size_usd) || value.size_usd < 1 || value.size_usd > 1_000_000) return { field: 'size_usd', reason: 'size_usd must be a number from 1 to 1,000,000' }
  if (value.wallet != null && (typeof value.wallet !== 'string' || !ADDRESS.test(value.wallet))) return { field: 'wallet', reason: 'wallet must be a Solana address (base58, 32 to 44 characters) or omitted' }
  return null
}

// What one JSON-RPC request costs against the rate limit: the cost of its tools/call, if any.
export function toolCallCost(message) {
  if (Array.isArray(message)) return Math.max(1, message.reduce((sum, item) => sum + (item?.method === 'tools/call' ? toolCallCost(item) : 0), 0))
  const name = message && typeof message === 'object' && message.method === 'tools/call' ? message.params?.name : null
  // A call refused for its arguments runs no check, so it costs what any request does, not the tool's price.
  if (!Object.hasOwn(TOOL_COST, name ?? '') || toolArgumentsProblem(name, message.params?.arguments)) return 1
  return TOOL_COST[name]
}

export function createMcpHandler({ guard } = {}) {
  if (typeof guard?.checkTrade !== 'function') throw new TypeError('guard is required')
  // max_safe_size is listed only when the guard can run it.
  const tools = typeof guard.maxSafeSize === 'function' ? TOOLS : [CHECK_TRADE_TOOL]

  return function handle(message) {
    const id = message?.id ?? null
    if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return { status: 200, body: errorResponse(id, -32600, 'Invalid Request') }
    }
    if (isNotification(message)) return { status: 202, body: null }

    if (message.method === 'notifications/initialized') return { status: 200, body: errorResponse(id, -32600, 'Invalid Request') }

    if (message.method === 'initialize') {
      const protocolVersion = message.params?.protocolVersion
      const selectedVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(protocolVersion) ? protocolVersion : SUPPORTED_PROTOCOL_VERSIONS[0]
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: selectedVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'agent-ward', title: 'Agent Ward', version: '1.3.0' }
          }
        }
      }
    }

    if (message.method === 'ping') return { status: 200, body: { jsonrpc: '2.0', id, result: {} } }
    if (message.method === 'tools/list') {
      if (message.params != null && (typeof message.params !== 'object' || Array.isArray(message.params))) {
        return { status: 200, body: errorResponse(id, -32602, 'Invalid params') }
      }
      return { status: 200, body: { jsonrpc: '2.0', id, result: { tools } } }
    }
    if (message.method === 'tools/call') {
      const name = message.params?.name
      if (!tools.some((tool) => tool.name === name)) {
        return { status: 200, body: errorResponse(id, -32602, `Invalid params: unknown tool; this server has ${tools.map((tool) => tool.name).join(' and ')}`, { field: 'name' }) }
      }
      const problem = toolArgumentsProblem(name, message.params?.arguments)
      if (problem) return { status: 200, body: errorResponse(id, -32602, `Invalid params: ${problem.reason}`, { field: problem.field }) }
      const trade = name === MAX_SAFE_SIZE_TOOL.name ? guard.maxSafeSize(message.params.arguments) : guard.checkTrade(message.params.arguments)
      const response = Promise.resolve(trade).then((result) => ({
        status: 200,
        body: {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: result.answer + '\n\n' + JSON.stringify(result) }],
            structuredContent: result,
            isError: false
          }
        }
      }))
      if (trade?.settled) response.settled = trade.settled
      return response
    }
    return { status: 200, body: errorResponse(id, -32601, 'Method not found') }
  }
}
