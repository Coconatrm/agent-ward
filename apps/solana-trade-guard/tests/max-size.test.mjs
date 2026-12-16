// apps/solana-trade-guard/tests/max-size.test.mjs: max_safe_size with fake providers only: the search, its agreement
// with check_trade, unknown never giving a number, the rate limit and gate, and a description on every schema field.
//
// Run: node apps/solana-trade-guard/tests/max-size.test.mjs

import { once } from 'node:events'
import { createGuard, SIZE_SEARCH, USDC } from '../lib/guard.mjs'
import { poolRows } from '../../solana-premium-desk/lib/pools.mjs'
import { createRuntime } from '../lib/build.mjs'
import { CHECK_TRADE_TOOL, MAX_SAFE_SIZE_TOOL, TOOL_COST, createMcpHandler, toolCallCost } from '../lib/mcp.mjs'
import { createLedger } from '../lib/ledger.mjs'
import { createGuardServer } from '../server.mjs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const TOKEN = '11111111111111111111111111111111'
const NOW = Date.parse('2026-12-12T12:00:00.000Z')
const AT = '2026-12-12T11:59:50.000Z'
const PRICE = 10

// gapFor(sizeUsd) is how much worse than market the fake Jupiter quote is at that size, in percent.
function setup({ gapFor = () => 0.2, liquidity = 10_000_000, tx = 30, honeypot = 'no', cgStatus = 200, quoteErrorFrom = null, quoteErrorWhen = null, hang = false, env = {}, ledger = null, poolRowsImpl = poolRows } = {}) {
  const calls = { cg: [], quotes: [], mints: 0 }
  const cg = {
    plan: 'test',
    async onchain(path) {
      calls.cg.push(path)
      if (hang) return new Promise(() => {})
      if (cgStatus !== 200) return { ok: false, status: cgStatus, error: `status ${cgStatus}` }
      if (path.endsWith('/info')) return { ok: true, body: { data: { attributes: { gt_score: 80, is_honeypot: honeypot } } }, fetched_at: AT }
      if (path.includes('/pools?page=1')) {
        return {
          ok: true,
          fetched_at: AT,
          body: { data: [{
            attributes: { address: 'Pool1111111111111111111111111111111111111', reserve_in_usd: String(liquidity), transactions: { h24: { buys: tx, sells: 0 } } },
            relationships: { base_token: { data: { id: `solana_${TOKEN}` } }, quote_token: { data: { id: `solana_${USDC}` } }, dex: { data: { id: 'fake-dex' } } }
          }] }
        }
      }
      return { ok: true, body: { data: { attributes: { symbol: 'TEST', name: 'Test Token', decimals: 6, price_usd: PRICE } } }, fetched_at: AT }
    }
  }
  const jupiter = {
    async quote(args) {
      const side = args.inputMint === USDC ? 'buy' : 'sell'
      const inRaw = BigInt(args.amount)
      const sizeUsd = side === 'buy' ? Number(inRaw) / 1e6 : Number(inRaw) / 1e6 * PRICE
      calls.quotes.push(Math.round(sizeUsd))
      if ((quoteErrorFrom != null && sizeUsd >= quoteErrorFrom) || quoteErrorWhen?.(sizeUsd)) return { ok: false, error: 'http_500' }
      const gap = gapFor(sizeUsd)
      const exec = side === 'buy' ? PRICE * (1 + gap / 100) : PRICE / (1 + gap / 100)
      const outRaw = side === 'buy' ? BigInt(Math.floor(sizeUsd / exec * 1e6)) : BigInt(Math.floor(Number(inRaw) / 1e6 * exec * 1e6))
      return { ok: true, source: 'jupiter', in_amount: inRaw.toString(), out_amount: outRaw.toString(), min_out: (outRaw - 1n).toString(), route: [{ label: 'Fake AMM' }], fetched_at: '2026-12-12T11:59:55.000Z', raw: {} }
    },
    async buildSwap() { return { ok: false, error: 'not used' } }
  }
  const solana = {
    async mints() {
      calls.mints++
      return new Map([[TOKEN, { decimals: 6, mint_authority: null, freeze_authority: null, paused: false, permanent_delegate: null }]])
    }
  }
  return { calls, guard: createGuard({ cg, jupiter, solana, ledger, now: () => NOW, env, poolRowsImpl }) }
}

const search = (fixture, side = 'buy') => fixture.guard.maxSafeSize({ token: TOKEN, side })
const sizes = (result) => result.tried.map((item) => item.size_usd)
const withinBudget = (result) => result.tried.length <= SIZE_SEARCH.maxChecks && sizes(result).every((size) => Number.isInteger(size) && size >= 1 && size <= 1_000_000)

console.log('search: a gap that grows with size')
for (const side of ['buy', 'sell']) {
  // 1% at $10,000: no_go above it, block above $30,000.
  const fixture = setup({ gapFor: (size) => size / 10_000 })
  const result = await search(fixture, side)
  check(`${side}: answers found with a number`, result.outcome === 'found' && typeof result.max_go_usd === 'number', JSON.stringify(result.tried))
  check(`${side}: the number is within 5% under the true limit`, result.max_go_usd <= 10_000 && result.max_go_usd >= 10_000 / SIZE_SEARCH.precision, String(result.max_go_usd))
  check(`${side}: first failure is just above it, within the precision`, result.first_fail && result.first_fail.size_usd > result.max_go_usd && result.first_fail.size_usd / result.max_go_usd <= SIZE_SEARCH.precision, JSON.stringify(result.first_fail))
  check(`${side}: limiting check is the price gap, with its no_go verdict`, result.limiting_check === 'price_gap' && result.first_fail.verdict === 'no_go' && result.reasons.some((item) => item.code === 'costly'))
  check(`${side}: at most ${SIZE_SEARCH.maxChecks} whole-dollar sizes from $1 to $1,000,000`, withinBudget(result), JSON.stringify(sizes(result)))
  check(`${side}: monotonic: every go tried is below every failure tried`, Math.max(...result.tried.filter((item) => item.verdict === 'go').map((item) => item.size_usd)) < Math.min(...result.tried.filter((item) => item.verdict !== 'go').map((item) => item.size_usd)))
  check(`${side}: the search starts at the pool cap (2% of $10,000,000)`, result.tried[0].size_usd === 200_000)
  check(`${side}: one Jupiter quote per size tried`, fixture.calls.quotes.length === result.tried.length)
  check(`${side}: CoinGecko and the mint read once for the whole search`, fixture.calls.cg.length === 3 && fixture.calls.mints === 1, JSON.stringify(fixture.calls.cg))
  check(`${side}: answer starts with the number, names the failing size and asks for a recheck`, result.answer.startsWith(`Found: $${result.max_go_usd.toLocaleString('en-US')} is the largest ${side} found to answer go`) && result.answer.includes(`at $${result.first_fail.size_usd.toLocaleString('en-US')} it answers no_go`) && result.answer.endsWith('This is not a go to send: check your exact size with check_trade before sending.'), result.answer)
  check(`${side}: the search answers an outcome, found, and carries no verdict`, result.outcome === 'found' && !Object.hasOwn(result, 'verdict') && MAX_SAFE_SIZE_TOOL.outputSchema.properties.outcome.enum.includes(result.outcome))
  check(`${side}: carries the fields every answer carries`, ['data_time', 'checked_at', 'sources', 'attribution', 'mode'].every((key) => key in result) && result.data_time === AT && result.sources.length >= 4 && result.attribution.coingecko)

  // Agreement: check_trade itself, on fresh providers, at the returned size and at the first failing size.
  const again = setup({ gapFor: (size) => size / 10_000 })
  const atMax = await again.guard.checkTrade({ token: TOKEN, side, size_usd: result.max_go_usd })
  const atFail = await again.guard.checkTrade({ token: TOKEN, side, size_usd: result.first_fail.size_usd })
  check(`${side}: check_trade answers go at max_go_usd`, atMax.verdict === 'go', atMax.answer)
  check(`${side}: check_trade agrees at the first failing size`, atFail.verdict === result.first_fail.verdict && atFail.answer === result.first_fail.answer, atFail.answer)
  const disagreements = []
  for (const item of result.tried) {
    const direct = await setup({ gapFor: (size) => size / 10_000 }).guard.checkTrade({ token: TOKEN, side, size_usd: item.size_usd })
    if (direct.verdict !== item.verdict) disagreements.push(`$${item.size_usd}: ${direct.verdict} vs ${item.verdict}`)
  }
  check(`${side}: check_trade agrees at every size tried`, disagreements.length === 0 && result.tried.length > 2, disagreements.join('; '))
}

console.log('search: edges')
{
  const result = await search(setup({ liquidity: 100_000_000 }))
  check('deep pool, small gap: $1,000,000 goes in one check', result.max_go_usd === 1_000_000 && result.tried.length === 1 && result.limiting_check === 'size_limit' && result.first_fail === null, JSON.stringify(result.tried))
  check('deep pool answer says it is the largest size accepted', /the largest size check_trade accepts/.test(result.answer), result.answer)
}
{
  const fixture = setup({ liquidity: 1_000_000 })
  const result = await search(fixture)
  check('pool cap: 2% of $1,000,000 goes and one dollar more blocks', result.max_go_usd === 20_000 && result.first_fail?.size_usd === 20_001 && result.first_fail.verdict === 'block' && result.limiting_check === 'pool_share', JSON.stringify(result.tried))
  check('pool cap: two checks', result.tried.length === 2)
}
{
  // The search reads a $1,000,000 pool for its cap; every check then reads $10,000,000, so one dollar over the cap goes.
  let reads = 0
  const shifting = (body, token) => poolRows(body, token).map((row) => (reads++ === 0 ? { ...row, liquidity_usd: 1_000_000 } : row))
  const result = await search(setup({ poolRowsImpl: shifting }))
  check('a go one dollar over the cap: stops there and says the cap was reached', result.max_go_usd === 20_001 && result.limiting_check === 'cap' && result.first_fail === null && result.tried.length === 2, JSON.stringify({ tried: result.tried, limiting: result.limiting_check }))
  check('...and does not call it the largest size check_trade accepts', /stopped at its cap/.test(result.answer) && !/largest size check_trade accepts/.test(result.answer), result.answer)
}
{
  // A go is found, then a later size is unknown: still no number.
  // Ladder: $200,000 block, $20,000 no_go, $2,000 go; the first bisection size ($6,324) gets a quote error.
  const result = await search(setup({ gapFor: (size) => size / 10_000, quoteErrorWhen: (size) => size > 5_000 && size < 8_000 }))
  check('a go found, then an unknown during bisection: no number', result.outcome === 'unknown' && result.max_go_usd === null && result.tried.some((item) => item.verdict === 'go'), JSON.stringify(result.tried))
}
{
  const fixture = setup({ gapFor: () => 2 })
  const result = await search(fixture)
  check('no size goes: none, no number, the $1 check answered no_go', result.max_go_usd === null && result.outcome === 'none' && result.first_fail.verdict === 'no_go' && result.limiting_check === 'price_gap', JSON.stringify(result.tried))
  check('no size goes: the ladder reaches $1', result.tried.at(-1).size_usd === 1 && withinBudget(result), JSON.stringify(sizes(result)))
  check('no size goes: answer says so', result.answer.startsWith('None: no safe size; even a $1 buy answers no_go') && result.outcome === 'none' && !Object.hasOwn(result, 'verdict'), result.answer)
}
{
  const fixture = setup({ liquidity: 4_000 })
  const result = await search(fixture)
  check('thin pool: none with no number after one check that blocked', result.max_go_usd === null && result.outcome === 'none' && result.first_fail.verdict === 'block' && result.limiting_check === 'pool_depth' && result.tried.length === 1, JSON.stringify(result.tried))
  check('thin pool: answer says the check does not depend on size', /does not depend on size/.test(result.answer), result.answer)
}
{
  const result = await search(setup({ honeypot: 'yes' }))
  check('honeypot: block, no number, limiting check token', result.max_go_usd === null && result.outcome === 'none' && result.first_fail.verdict === 'block' && result.limiting_check === 'token')
}

console.log('unknown never gives a number')
{
  const fixture = setup({ cgStatus: 500 })
  const result = await search(fixture)
  check('CoinGecko down: unknown, no number, one check', result.outcome === 'unknown' && result.max_go_usd === null && result.tried.length === 1 && result.limiting_check === null, JSON.stringify(result.tried))
  check('CoinGecko down: answer starts with Unknown and gives no size', /^Unknown: no size is given because /.test(result.answer) && !/\$\d/.test(result.answer), result.answer)
}
{
  // The quote fails only at large sizes; the search hits that size first, so it must not fall back to a smaller go.
  const result = await search(setup({ quoteErrorFrom: 50_000 }))
  check('a quote error at one size: unknown, no number, even though smaller sizes would go', result.outcome === 'unknown' && result.max_go_usd === null && result.first_fail?.verdict === 'unknown', JSON.stringify(result.tried))
}
{
  // gap passes at the cap, quote fails during bisection.
  const result = await search(setup({ gapFor: (size) => size / 10_000, quoteErrorFrom: 15_000 }))
  check('a quote error during bisection: unknown, no number', result.outcome === 'unknown' && result.max_go_usd === null, JSON.stringify(result.tried))
}
{
  const result = await search(setup({ hang: true, env: { GUARD_SIZE_TIMEOUT_MS: '20' } }))
  check('a hung provider: unknown at the search deadline, no number', result.outcome === 'unknown' && !Object.hasOwn(result, 'verdict') && result.max_go_usd === null && result.reasons[0]?.code === 'check_timeout', JSON.stringify(result.reasons))
}
{
  const fixture = setup()
  const bad = await fixture.guard.maxSafeSize({ token: 'not-a-mint', side: 'buy' })
  check('bad input: unknown, no provider called', bad.outcome === 'unknown' && bad.max_go_usd === null && fixture.calls.cg.length === 0 && fixture.calls.quotes.length === 0 && bad.reasons[0]?.code === 'bad_input')
  const usdc = await fixture.guard.maxSafeSize({ token: USDC, side: 'buy' })
  check('USDC itself: unknown, no provider called', usdc.outcome === 'unknown' && usdc.max_go_usd === null && fixture.calls.cg.length === 0 && /nothing to swap/.test(usdc.answer), usdc.answer)
}

console.log('ledger: one row per search')
{
  const dir = await mkdtemp(join(tmpdir(), 'ward-size-'))
  try {
    const ledger = createLedger({ dir, now: () => NOW })
    const fixture = setup({ gapFor: (size) => size / 10_000, ledger })
    const result = await fixture.guard.maxSafeSize({ token: TOKEN, side: 'buy' }, { via: 'mcp' })
    await fixture.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100 }, { via: 'mcp' })
    const rows = await ledger.tail(10)
    check('the search writes one row, the check one row', rows.length === 2 && rows[0].tool === 'max_safe_size' && rows[1].tool === 'check_trade', JSON.stringify(rows.map((row) => row.tool)))
    check('the search row carries the number and the count of sizes, no trade size', rows[0].max_go_usd === result.max_go_usd && rows[0].checks === result.tried.length && rows[0].input.size_usd === null)
    check('the search row carries the outcome and no verdict, the check row its verdict', rows[0].outcome === 'found' && rows[0].verdict === null && rows[1].verdict === 'go' && !Object.hasOwn(rows[1], 'outcome'), JSON.stringify([rows[0].outcome, rows[0].verdict, rows[1].verdict]))
    const summary = await ledger.summary()
    check('stats count the search apart from checks', summary.agents.checks === 1 && summary.agents.size_searches === 1 && summary.agents.blocked === 0, JSON.stringify(summary.agents))
  } finally { await rm(dir, { recursive: true, force: true }) }
}

console.log('schemas: a description on every field')
const undescribed = (schema, path, out = []) => {
  if (!schema || typeof schema !== 'object') return out
  for (const [name, property] of Object.entries(schema.properties || {})) {
    if (typeof property.description !== 'string' || property.description.length < 8) out.push(`${path}.${name}`)
    undescribed(property, `${path}.${name}`, out)
  }
  if (schema.items) undescribed(schema.items, `${path}[]`, out)
  return out
}
for (const tool of [CHECK_TRADE_TOOL, MAX_SAFE_SIZE_TOOL]) {
  check(`${tool.name}: every input has a description`, undescribed(tool.inputSchema, 'input').length === 0, undescribed(tool.inputSchema, 'input').join())
  check(`${tool.name}: every output field has a description`, undescribed(tool.outputSchema, 'output').length === 0, undescribed(tool.outputSchema, 'output').join())
  check(`${tool.name}: read-only and not destructive`, tool.annotations.readOnlyHint === true && tool.annotations.destructiveHint === false)
  check(`${tool.name}: description states the limits and a measured latency`, /30 checks a minute/.test(tool.description) && /4 calls at a time/.test(tool.description) && /Typically (about )?\d/.test(tool.description) && !tool.description.includes('{{'), tool.description)
  check(`${tool.name}: description says unknown is never a number or a go`, /unknown/.test(tool.description) && /(never a go|no number)/.test(tool.description))
}
check('check_trade explains no_go, block and unknown and points to max_safe_size', /no_go: /.test(CHECK_TRADE_TOOL.description) && /block: /.test(CHECK_TRADE_TOOL.description) && /unknown: /.test(CHECK_TRADE_TOOL.description) && CHECK_TRADE_TOOL.inputSchema.properties.size_usd.description.includes('max_safe_size'))
check('side is described as what is spent and received', /buy spends .*USDC/.test(CHECK_TRADE_TOOL.inputSchema.properties.side.description) && /sell sells/.test(CHECK_TRADE_TOOL.inputSchema.properties.side.description))
check('max_safe_size takes token and side only', JSON.stringify(MAX_SAFE_SIZE_TOOL.inputSchema.required) === JSON.stringify(['token', 'side']) && MAX_SAFE_SIZE_TOOL.inputSchema.additionalProperties === false)
check('the search schema has an outcome and no verdict', !Object.hasOwn(MAX_SAFE_SIZE_TOOL.outputSchema.properties, 'verdict') && MAX_SAFE_SIZE_TOOL.outputSchema.required.includes('outcome') && /never permission to send/.test(MAX_SAFE_SIZE_TOOL.outputSchema.properties.outcome.description) && /never permission to send/.test(MAX_SAFE_SIZE_TOOL.description))
const callOf = (name, args) => ({ method: 'tools/call', params: { name, arguments: args } })
const SEARCH_ARGS = { token: TOKEN, side: 'buy' }
check('a batch is charged for every tool call in it', toolCallCost([callOf('check_trade', { ...SEARCH_ARGS, size_usd: 10 }), callOf('max_safe_size', SEARCH_ARGS)]) === 1 + TOOL_COST.max_safe_size && toolCallCost([{ method: 'ping' }]) === 1)
check('a call refused for its arguments costs one check, not the search price', toolCallCost(callOf('max_safe_size', { ...SEARCH_ARGS, size_usd: 10 })) === 1 && toolCallCost(callOf('max_safe_size', { token: 'JUP', side: 'buy' })) === 1 && toolCallCost(callOf('max_safe_size')) === 1)
for (const tool of [CHECK_TRADE_TOOL, MAX_SAFE_SIZE_TOOL]) {
  check(`${tool.name}: says token is a mint, not a ticker, and where to find one`, /not a ticker/.test(tool.description) && tool.description.includes('tokens/v2/search') && /not a ticker/.test(tool.inputSchema.properties.token.description) && tool.inputSchema.properties.token.description.includes('tokens/v2/search'))
}
check('max_safe_size costs several checks, check_trade one', TOOL_COST.max_safe_size > 1 && TOOL_COST.check_trade === 1 && toolCallCost(callOf('max_safe_size', SEARCH_ARGS)) === TOOL_COST.max_safe_size && toolCallCost({ method: 'tools/list' }) === 1)

console.log('MCP')
{
  const fixture = setup({ gapFor: (size) => size / 10_000 })
  const handle = createMcpHandler({ guard: fixture.guard })
  const listed = await handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  check('tools/list serves both tools', listed.body.result.tools.map((tool) => tool.name).join() === 'check_trade,max_safe_size')
  const called = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'max_safe_size', arguments: { token: TOKEN, side: 'buy' } } })
  check('tools/call max_safe_size returns the answer and structuredContent', called.body.result.content[0].text.startsWith('Found: $') && called.body.result.structuredContent.outcome === 'found' && called.body.result.structuredContent.max_go_usd > 0 && called.body.result.isError === false)
  const extra = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'max_safe_size', arguments: { token: TOKEN, side: 'buy', size_usd: 10 } } })
  check('max_safe_size with a size_usd argument is invalid params', extra.body.error?.code === -32602)
  check('the refusal names the field and says to drop it', extra.body.error.data?.field === 'size_usd' && /drop size_usd/.test(extra.body.error.message) && /check_trade/.test(extra.body.error.message), extra.body.error.message)
  const withWallet = await handle({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'max_safe_size', arguments: { ...SEARCH_ARGS, wallet: TOKEN } } })
  check('a wallet on max_safe_size is refused by name', withWallet.body.error?.code === -32602 && withWallet.body.error.data?.field === 'wallet' && /drop wallet/.test(withWallet.body.error.message))
  const ticker = await handle({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'max_safe_size', arguments: { token: 'JUP', side: 'buy' } } })
  check('a ticker for token is refused as not a mint', ticker.body.error?.data?.field === 'token' && /mint address/.test(ticker.body.error.message) && /not a ticker/.test(ticker.body.error.message))
  const badSide = await handle({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'check_trade', arguments: { ...SEARCH_ARGS, side: 'long', size_usd: 10 } } })
  const badSize = await handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'check_trade', arguments: { ...SEARCH_ARGS, size_usd: 0 } } })
  const extraCheck = await handle({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'check_trade', arguments: { ...SEARCH_ARGS, size_usd: 10, slippage: 1 } } })
  check('check_trade refusals name side, size_usd and an unknown argument', badSide.body.error.data?.field === 'side' && badSize.body.error.data?.field === 'size_usd' && /1 to 1,000,000/.test(badSize.body.error.message) && extraCheck.body.error.data?.field === 'slippage' && /takes only token, side, size_usd, wallet/.test(extraCheck.body.error.message))
  const noTool = await handle({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'check', arguments: SEARCH_ARGS } })
  check('an unknown tool name is refused with the tool names', noTool.body.error?.code === -32602 && noTool.body.error.data?.field === 'name' && noTool.body.error.message.includes('check_trade and max_safe_size'))
  const only = createMcpHandler({ guard: { async checkTrade() { return { answer: 'Go.' } } } })
  const listedOnly = await only({ jsonrpc: '2.0', id: 4, method: 'tools/list' })
  const refused = await only({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'max_safe_size', arguments: { token: TOKEN, side: 'buy' } } })
  check('a guard without the search lists and serves only check_trade', listedOnly.body.result.tools.length === 1 && refused.body.error?.code === -32602)
}

console.log('HTTP, rate limit and gate')
{
  let held = []
  const answers = { verdict: 'go', max_go_usd: 5, answer: 'Up to $5: fake.' }
  const guard = {
    async checkTrade() { return { verdict: 'go', answer: 'Go.' } },
    maxSafeSize(input) {
      if (input.token === 'hold') {
        let release
        const response = new Promise((resolve) => { release = () => resolve(answers) })
        held.push(release)
        return response
      }
      return Promise.resolve({ ...answers, input })
    }
  }
  const server = createGuardServer({ env: { GUARD_RATE_PER_MIN: '10' }, guard })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  const as = (ip) => ({ headers: { 'x-forwarded-for': ip } })
  try {
    const first = await fetch(base + `/api/max-size?token=${TOKEN}&side=sell`, as('198.51.100.40'))
    const body = await first.json()
    check('GET /api/max-size passes token and side', first.status === 200 && body.input.token === TOKEN && body.input.side === 'sell' && body.max_go_usd === 5)
    const second = await fetch(base + `/api/max-size?token=${TOKEN}&side=buy`, as('198.51.100.40'))
    const third = await fetch(base + `/api/max-size?token=${TOKEN}&side=buy`, as('198.51.100.40'))
    check(`each search costs ${TOOL_COST.max_safe_size} checks: the third in a minute at 10 a minute is rate limited`, second.status === 200 && third.status === 429 && Number(third.headers.get('retry-after')) > 0, `${second.status} ${third.status}`)
    const mcpCall = (id, ip) => fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'max_safe_size', arguments: { token: TOKEN, side: 'buy' } } }) }).then((r) => r.json())
    const m1 = await mcpCall(1, '198.51.100.41')
    const m2 = await mcpCall(2, '198.51.100.41')
    const m3 = await mcpCall(3, '198.51.100.41')
    check('MCP charges the same cost', m1.result?.structuredContent?.max_go_usd === 5 && m2.result && m3.error?.message === 'rate limited', JSON.stringify(m3))
    const refusedCall = (id) => fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.43' }, body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'max_safe_size', arguments: { token: TOKEN, side: 'buy', size_usd: 50 } } }) }).then((r) => r.json())
    const refusals = []
    for (let n = 0; n < 5; n++) refusals.push(await refusedCall(n))
    const afterRefusals = await mcpCall(20, '198.51.100.43')
    const overLimit = await mcpCall(21, '198.51.100.43')
    check('a refused call costs one check: 5 refusals and one search fill 10 a minute', refusals.every((r) => r.error?.code === -32602) && afterRefusals.result?.structuredContent?.max_go_usd === 5 && overLimit.error?.message === 'rate limited', JSON.stringify(afterRefusals.error || overLimit))
    for (let n = 0; n < 5; n++) await fetch(base + '/api/max-size?token=JUP&side=buy', as('198.51.100.44'))
    const httpAfter = await fetch(base + `/api/max-size?token=${TOKEN}&side=buy`, as('198.51.100.44'))
    const httpOver = await fetch(base + `/api/max-size?token=${TOKEN}&side=buy`, as('198.51.100.44'))
    check('GET /api/max-size with a ticker costs one check too', httpAfter.status === 200 && httpOver.status === 429, `${httpAfter.status} ${httpOver.status}`)
    const posted = await fetch(base + '/api/max-size', { method: 'POST' })
    check('POST /api/max-size is not allowed', posted.status === 405)
    const pending = [1, 2, 3, 4].map((n) => fetch(base + `/api/max-size?token=hold&side=buy`, as(`198.51.100.5${n}`)))
    for (let waited = 0; held.length < 4 && waited < 5000; waited += 10) await new Promise((resolve) => setTimeout(resolve, 10))
    const busy = await fetch(base + `/api/max-size?token=${TOKEN}&side=buy`, as('198.51.100.60'))
    check('the gate holds 4 calls at a time: the fifth is busy', held.length === 4 && busy.status === 503 && (await busy.json()).error === 'busy')
    for (const release of held) release()
    await Promise.all(pending)
  } finally { server.close() }
}

console.log('the real clients: createRuntime with only fetch mocked')
{
  // The CoinGecko client (paced public plan), the Jupiter client, the Solana reader and the ledger are the production
  // ones; only the network answers are fixed. The quote gets 1% worse than market at $10,000.
  const dir = await mkdtemp(join(tmpdir(), 'ward-size-runtime-'))
  const seen = { gecko: 0, rpc: 0, quotes: 0, other: [] }
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url))
    if (parsed.hostname === 'api.geckoterminal.com') {
      seen.gecko++
      if (parsed.pathname.endsWith('/info')) return json({ data: { attributes: { gt_score: 90, mint_authority: 'no', freeze_authority: 'no', is_honeypot: 'no' } } })
      if (parsed.pathname.endsWith('/pools')) {
        return json({ data: [{
          attributes: { address: 'Pool1111111111111111111111111111111111111', reserve_in_usd: '10000000', transactions: { h24: { buys: 10, sells: 10 } } },
          relationships: { base_token: { data: { id: `solana_${TOKEN}` } }, quote_token: { data: { id: `solana_${USDC}` } }, dex: { data: { id: 'fake-dex' } } }
        }] })
      }
      return json({ data: { attributes: { symbol: 'TEST', name: 'Test Token', decimals: 6, price_usd: String(PRICE) } } })
    }
    if (parsed.pathname.endsWith('/quote')) {
      seen.quotes++
      const amount = BigInt(parsed.searchParams.get('amount'))
      const sizeUsd = Number(amount) / 1e6
      const exec = PRICE * (1 + sizeUsd / 10_000 / 100)
      const out = BigInt(Math.floor(sizeUsd / exec * 1e6))
      return json({
        inputMint: USDC, outputMint: TOKEN, inAmount: amount.toString(), outAmount: out.toString(), otherAmountThreshold: (out - 1n).toString(),
        priceImpactPct: '0', routePlan: [{ swapInfo: { label: 'Fake AMM', ammKey: TOKEN, inputMint: USDC, outputMint: TOKEN }, percent: 100 }], contextSlot: 1
      })
    }
    if (options.method === 'POST' && JSON.parse(options.body || '{}').method === 'getMultipleAccounts') {
      seen.rpc++
      return json({ jsonrpc: '2.0', id: 1, result: { value: [{ owner: 'TokenProgram111111111111111111111111111111', data: { parsed: { info: { decimals: 6, supply: '1000000000', mintAuthority: null, freezeAuthority: null, extensions: [] } } } }] } })
    }
    seen.other.push(parsed.hostname + parsed.pathname)
    return new Response('not found', { status: 404 })
  }
  try {
    const runtime = createRuntime({ env: { GUARD_DATA_DIR: dir }, mode: 'live', fetchImpl, sleepImpl: async () => {} })
    const result = await runtime.guard.maxSafeSize({ token: TOKEN, side: 'buy' }, { via: 'mcp' })
    check('real clients: a number within 5% under the limit', result.outcome === 'found' && result.max_go_usd <= 10_000 && result.max_go_usd >= 10_000 / SIZE_SEARCH.precision, `${result.answer} ${JSON.stringify(result.tried)}`)
    check('real clients: CoinGecko three calls and one mint read for the whole search, one quote per size', seen.gecko === 3 && seen.rpc === 1 && seen.quotes === result.tried.length && seen.other.length === 0, JSON.stringify(seen))
    const direct = await runtime.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: result.max_go_usd })
    const over = await runtime.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: result.first_fail.size_usd })
    check('real clients: check_trade agrees at max_go_usd and at the first failure', direct.verdict === 'go' && over.verdict === result.first_fail.verdict, `${direct.verdict} ${over.verdict}`)
    const rows = await runtime.ledger.tail(10)
    check('real clients: the real ledger holds one search row and the two check rows', rows.filter((row) => row.tool === 'max_safe_size').length === 1 && rows.filter((row) => row.tool === 'check_trade').length === 2, JSON.stringify(rows.map((row) => row.tool)))
  } finally { await rm(dir, { recursive: true, force: true }) }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const line of failures) console.log(line); process.exit(1) }
