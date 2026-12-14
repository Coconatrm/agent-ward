// apps/solana-trade-guard/tests/guard.test.mjs: pre-trade guard tests with fake providers only.
//
// Run: node apps/solana-trade-guard/tests/guard.test.mjs

import { ATTRIBUTION, createGuard, dryRunCause, THRESHOLDS, USDC } from '../lib/guard.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const TOKEN = '11111111111111111111111111111111'
const WALLET = 'SysvarRent111111111111111111111111111111111'
const NOW = Date.parse('2026-12-12T12:00:00.000Z')
const TIMES = {
  data: '2026-12-12T11:59:50.000Z',
  info: '2026-12-12T11:59:40.000Z',
  pools: '2026-12-12T11:59:30.000Z'
}

function poolObject({ liquidity = 1_000_000, tx = 30, dollar = true } = {}) {
  const transactions = tx == null ? {} : { h24: { buys: tx, sells: 0 } }
  return {
    attributes: {
      address: 'Pool1111111111111111111111111111111111111',
      reserve_in_usd: String(liquidity),
      transactions
    },
    relationships: {
      base_token: { data: { id: `solana_${TOKEN}` } },
      quote_token: { data: { id: `solana_${dollar ? USDC : 'SoDifferent1111111111111111111111111111111'}` } },
      dex: { data: { id: 'fake-dex' } }
    }
  }
}

function setup({
  gap = 0.25,
  liquidity = 1_000_000,
  tx = 30,
  dollarPool = true,
  dataAgeS = null,
  dataStatus = 200,
  infoStatus = 200,
  poolsStatus = 200,
  price = 10,
  omitPrice = false,
  coingeckoDecimals = 6,
  chainDecimals = 6,
  mintAuthority = null,
  freezeAuthority = null,
  coingeckoMintAuthority = 'no',
  coingeckoFreezeAuthority = 'no',
  mintFailure = false,
  mintMissing = false,
  noSolana = false,
  quoteError = null,
  quoteThrow = null,
  nonFiniteGap = false,
  quoteFetchedAt = '2026-12-12T11:59:55.000Z',
  invalidDataTime = false,
  honeypot = 'no',
  paused = false,
  buildOk = true,
  buildThrow = null,
  simulationSuccess = true,
  simulationOk = true,
  simulationThrow = 'fake simulation failure',
  env = {}
} = {}) {
  const calls = { cg: 0, quote: 0, mints: 0, build: 0, simulate: 0, quoteArgs: null, rpcMethods: [] }
  const fetchedAt = dataAgeS == null ? TIMES.data : new Date(NOW - dataAgeS * 1000).toISOString()
  const result = (status, body, time) => status === 200
    ? { ok: true, body, fetched_at: time }
    : { ok: false, status, error: `status ${status}`, fetched_at: time }
  const cg = {
    async onchain(path) {
      calls.cg++
      if (path.endsWith('/info')) return result(infoStatus, { data: { attributes: { gt_score: 80, mint_authority: coingeckoMintAuthority, freeze_authority: coingeckoFreezeAuthority, is_honeypot: honeypot } } }, dataAgeS == null ? TIMES.info : fetchedAt)
      if (path.includes('/pools?page=1')) return result(poolsStatus, { data: dollarPool == null ? [] : [poolObject({ liquidity, tx, dollar: dollarPool })] }, dataAgeS == null ? TIMES.pools : fetchedAt)
      const attributes = { symbol: 'TEST', name: 'Test Token', decimals: coingeckoDecimals }
      if (!omitPrice) attributes.price_usd = price
      return result(dataStatus, { data: { attributes } }, invalidDataTime ? 'not-a-time' : fetchedAt)
    }
  }
  const jupiter = {
    async quote(args) {
      calls.quote++
      calls.quoteArgs = args
      if (quoteThrow) throw new Error(quoteThrow)
      if (quoteError) return { ok: false, error: quoteError }
      const side = args.inputMint === USDC ? 'buy' : 'sell'
      if (nonFiniteGap) {
        return {
          ok: true,
          source: 'jupiter',
          in_amount: '1' + '0'.repeat(400),
          out_amount: '1',
          min_out: '1',
          route: [{ label: 'Fake AMM' }],
          fetched_at: quoteFetchedAt,
          raw: { fake: true }
        }
      }
      const market = Number(price)
      const exec = side === 'buy' ? market * (1 + gap / 100) : market / (1 + gap / 100)
      const inRaw = BigInt(args.amount)
      const outRaw = side === 'buy'
        ? BigInt(Math.floor((Number(inRaw) / 1e6) / exec * 10 ** chainDecimals))
        : BigInt(Math.floor((Number(inRaw) / 10 ** chainDecimals) * exec * 1e6))
      return {
        ok: true,
        source: 'jupiter',
        in_amount: inRaw.toString(),
        out_amount: outRaw.toString(),
        min_out: (outRaw - 1n).toString(),
        route: [{ label: 'Fake AMM' }],
        fetched_at: quoteFetchedAt,
        raw: { fake: true }
      }
    },
    async buildSwap() {
      calls.build++
      if (buildThrow) throw new Error(buildThrow)
      return buildOk ? { ok: true, tx_base64: 'ZmFrZQ==' } : { ok: false, error: 'http_500' }
    }
  }
  const solana = {
    async mints() {
      calls.mints++
      if (mintFailure) throw new Error('fake chain failure')
      if (mintMissing) return new Map()
      return new Map([[TOKEN, { decimals: chainDecimals, mint_authority: mintAuthority, freeze_authority: freezeAuthority, paused, permanent_delegate: null }]])
    }
  }
  const fetchImpl = async (_url, options) => {
    calls.simulate++
    calls.rpcMethods.push(JSON.parse(options.body).method)
    if (!simulationOk) throw new Error(simulationThrow)
    const body = { result: { value: { err: simulationSuccess ? null : { InstructionError: [0, 'Custom'] }, unitsConsumed: 42_000, logs: [] } } }
    return {
      ok: true,
      status: 200,
      async text() { return JSON.stringify(body) }
    }
  }
  return {
    calls,
    guard: createGuard({ cg, jupiter, solana: noSolana ? null : solana, now: () => NOW, rpcUrl: 'https://fake.invalid', fetchImpl, env })
  }
}

const cases = []
async function runCase(label, options, trade, verdict, code) {
  const fixture = setup(options)
  const result = await fixture.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100, ...trade })
  cases.push({ label, result })
  check(label + ': exact verdict', result.verdict === verdict, result.verdict)
  if (code) check(label + ': reason code', result.reasons.some((item) => item.code === code), JSON.stringify(result.reasons))
  check(label + ': never incorrectly go', verdict === 'go' || result.verdict !== 'go')
  return { ...fixture, result }
}

console.log('blocking and unknown decisions')
{
  const fixture = setup({})
  const usdc = await fixture.guard.checkTrade({ token: USDC, side: 'buy', size_usd: 100 })
  check('USDC itself: unknown with a plain answer', usdc.verdict === 'unknown' && usdc.reasons.some((item) => item.code === 'quote_currency') && /nothing to swap/.test(usdc.answer), usdc.answer)
  check('USDC itself: no provider is called', fixture.calls.cg === 0 && fixture.calls.quote === 0 && fixture.calls.mints === 0, JSON.stringify(fixture.calls))
}
await runCase('buy quote 5 percent worse', { gap: 5 }, {}, 'block', 'quote_far_from_market')
await runCase('sell quote 5 percent worse', { gap: 5 }, { side: 'sell' }, 'block', 'quote_far_from_market')
await runCase('quote 2 percent worse', { gap: 2 }, {}, 'no_go', 'costly')
await runCase('thin 4000 dollar pool', { liquidity: 4_000 }, {}, 'block', 'thin_pool')
await runCase('no dollar pool', { dollarPool: false }, {}, 'block', 'thin_pool')
await runCase('large order share', { liquidity: 20_000 }, { size_usd: 1_000 }, 'block', 'size_too_large_for_pool')
{
  const large = await runCase('large order answer detail', { liquidity: 2_360_092 }, { size_usd: 50_000 }, 'block', 'size_too_large_for_pool')
  check('large order answer names the pool and rounded dollars', large.result.answer === 'Blocked: this $50,000 buy is more than 2% of the deepest dollar pool ($2,360,092 of liquidity), so the price would move against you.', large.result.answer)
}
await runCase('stale data', { dataAgeS: 600 }, {}, 'block', 'stale_data')
await runCase('inactive pool', { tx: 0 }, {}, 'block', 'pool_inactive')
await runCase('missing pool activity', { tx: null }, {}, 'go', 'pool_activity_unknown')
await runCase('quote older than market data', { quoteFetchedAt: '2026-12-12T11:50:00.000Z' }, {}, 'block', 'stale_data')
await runCase('missing quote timestamp', { quoteFetchedAt: null }, {}, 'unknown', 'no_data_time')
await runCase('unparseable CoinGecko timestamp', { invalidDataTime: true }, {}, 'unknown', 'no_data_time')
await runCase('gap just over block threshold', { gap: 3.0004 }, {}, 'block', 'quote_far_from_market')
await runCase('token not found', { dataStatus: 404 }, {}, 'unknown', 'token_not_found')
await runCase('pool endpoint 500', { poolsStatus: 500 }, {}, 'unknown', 'coingecko_error')
await runCase('info endpoint 500', { infoStatus: 500 }, {}, 'unknown', 'coingecko_error')
{
  const limited = await runCase('CoinGecko rate limit', { dataStatus: 429 }, {}, 'unknown', 'coingecko_error')
  check('rate limit reason tells the agent to retry later', limited.result.reasons.some((item) => item.code === 'coingecko_error' && item.text === 'The provider rate-limited the request (status 429), so retry later.'))
}
await runCase('missing market price', { price: null }, {}, 'unknown', 'no_market_price')
for (const [label, options] of [
  ['missing price field', { omitPrice: true }],
  ['null market price', { price: null }],
  ['string zero market price', { price: '0' }],
  ['numeric zero market price', { price: 0 }],
  ['negative market price', { price: -1 }],
  ['non-numeric market price', { price: 'not-a-number' }]
]) {
  const checked = await runCase(label, options, {}, 'unknown', 'no_market_price')
  check(label + ': own answer sentence', checked.result.answer === 'Unknown: the CoinGecko response has no usable market price for this token.')
}
await runCase('non-finite quote gap', { nonFiniteGap: true }, {}, 'unknown', 'bad_gap')
await runCase('Jupiter timeout', { quoteError: 'timeout' }, {}, 'unknown', 'jupiter_error')
await runCase('Jupiter http 500', { quoteError: 'http_500' }, {}, 'unknown', 'jupiter_error')
await runCase('Jupiter no route', { quoteError: 'no_route' }, {}, 'block', 'no_route')
await runCase('honeypot', { honeypot: 'yes' }, {}, 'block', 'honeypot')
await runCase('paused mint', { paused: true }, {}, 'block', 'mint_paused')
await runCase('no Solana client', { noSolana: true }, {}, 'unknown', 'mint_facts_unavailable')
await runCase('Solana mint request rejects', { mintFailure: true }, {}, 'unknown', 'mint_facts_unavailable')
await runCase('Solana mint response omits token', { mintMissing: true }, {}, 'unknown', 'mint_facts_unavailable')
{
  const thrown = await runCase('Jupiter quote throws', { quoteThrow: 'quote exploded' }, {}, 'unknown', 'jupiter_error')
  check('quote exception message is preserved', thrown.result.reasons.some((item) => item.code === 'jupiter_error' && item.text.includes('quote exploded')))
}
{
  const jupiterKey = 'jupiter-test-secret'
  const coingeckoKey = 'coingecko-test-secret'
  const fixture = setup({
    quoteThrow: `failed with ${jupiterKey} and ${coingeckoKey}`,
    env: { JUPITER_API_KEY: jupiterKey, COINGECKO_API_KEY: coingeckoKey }
  })
  const result = await fixture.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100 })
  const json = JSON.stringify(result)
  check('quote exception masks every configured key', !json.includes(jupiterKey) && !json.includes(coingeckoKey) && json.includes('[redacted]'))
}
{
  const fixture = setup({ dataStatus: 404, infoStatus: 404, poolsStatus: 404, coingeckoDecimals: null, chainDecimals: null })
  const result = await fixture.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100 })
  check('token 404 has one unknown reason', JSON.stringify(result.reasons.filter((item) => item.severity === 'unknown').map((item) => item.code)) === JSON.stringify(['token_not_found']), JSON.stringify(result.reasons))
  check('token 404 suppresses related missing data reasons', !result.reasons.some((item) => ['coingecko_error', 'no_decimals', 'no_data_time'].includes(item.code)))
  check('token 404 keeps every attempted source', JSON.stringify(result.sources.map((item) => item.name)) === JSON.stringify([
    'coingecko token',
    'coingecko token info',
    'coingecko token pools',
    'solana rpc getMultipleAccounts'
  ]))
}

console.log('input validation')
for (const [label, trade] of [
  ['bad side', { token: TOKEN, side: 'hold', size_usd: 100 }],
  ['zero size', { token: TOKEN, side: 'buy', size_usd: 0 }],
  ['oversize', { token: TOKEN, side: 'buy', size_usd: 2e6 }],
  ['bad mint', { token: 'not-a-mint', side: 'buy', size_usd: 100 }]
]) {
  const fixture = setup()
  const result = await fixture.guard.checkTrade(trade)
  cases.push({ label, result })
  check(label + ': exact verdict', result.verdict === 'unknown')
  check(label + ': bad_input reason', result.reasons.some((item) => item.code === 'bad_input'))
  check(label + ': zero provider calls', fixture.calls.cg === 0 && fixture.calls.quote === 0 && fixture.calls.mints === 0)
  check(label + ': zero source entries', result.sources.length === 0)
}

{
  const named = {
    'bad mint': [{ token: 'not-a-mint', side: 'buy', size_usd: 100 }, 'Unknown: the token is not a Solana mint address, so nothing was checked.'],
    'bad side': [{ token: TOKEN, side: 'hold', size_usd: 100 }, 'Unknown: the side must be buy or sell, so nothing was checked.'],
    'bad size': [{ token: TOKEN, side: 'buy', size_usd: 0 }, 'Unknown: the size must be a number of dollars from 1 to 1,000,000, so nothing was checked.']
  }
  for (const [label, [trade, answer]] of Object.entries(named)) {
    const result = await setup().guard.checkTrade(trade)
    check(label + ': the answer names the field', result.answer === answer, result.answer)
  }
}
{
  const result = await setup({ gap: 0.5 }).guard.checkTrade({ token: TOKEN, side: 'sell', size_usd: 100 })
  check('a go on a sell says it gets less than the market, not that it costs over it', result.verdict === 'go' && /^Go(, with [^:]+)?: a \$100 sell gets 0\.5% less than the CoinGecko market price, inside the 1% limit\./.test(result.answer), result.answer)
}

console.log('clean result shape')
const clean = await runCase('clean trade', {}, {}, 'go')
check('clean answer starts Go', clean.result.answer.startsWith('Go:'))
check('data_time is oldest CoinGecko timestamp', clean.result.data_time === TIMES.pools, clean.result.data_time)
const topKeys = ['answer', 'mode', 'verdict', 'reasons', 'token', 'side', 'size_usd', 'market', 'quote', 'pool', 'security', 'dry_run', 'thresholds', 'data_time', 'data_age_s', 'checked_at', 'sources', 'attribution']
check('every top-level key is present', topKeys.every((key) => Object.hasOwn(clean.result, key)))
check('default result mode is live', clean.result.mode === 'live')
check('default thresholds are returned', Object.keys(THRESHOLDS).every((key) => clean.result.thresholds[key] === THRESHOLDS[key]))
check('buy amount uses raw USDC', clean.calls.quoteArgs.amount === '100000000')

console.log('on-chain truth and sources')
{
  const fixture = setup({ coingeckoFreezeAuthority: 'yes', freezeAuthority: null })
  const result = await fixture.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100 })
  check('chain revoked freeze authority suppresses CoinGecko warning', !result.reasons.some((item) => item.code === 'freeze_authority_live'))
  check('chain authority decision names its source', result.security.source === 'chain')
  check('chain revoked freeze authority has no address', result.security.freeze_authority_address === null)
}
{
  const fixture = setup({ mintFailure: true, coingeckoMintAuthority: 'yes' })
  const result = await fixture.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100 })
  const authorityReason = result.reasons.find((item) => item.code === 'mint_authority_live')
  check('chain failure uses CoinGecko authority fallback', authorityReason?.text.includes('CoinGecko fallback'))
  check('fallback authority decision names its source', result.security.source === 'coingecko')
}
{
  const fixture = setup({ coingeckoDecimals: 6, chainDecimals: 9 })
  const result = await fixture.guard.checkTrade({ token: TOKEN, side: 'sell', size_usd: 100 })
  check('decimals mismatch is a warning', result.reasons.some((item) => item.code === 'decimals_mismatch' && item.severity === 'warn'))
  check('token reports chain decimals', result.token.decimals === 9)
  check('sell amount math uses chain decimals', fixture.calls.quoteArgs.amount === '10000000000', fixture.calls.quoteArgs.amount)
}
{
  const fixture = setup({ coingeckoDecimals: null, chainDecimals: null })
  const result = await fixture.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100 })
  check('missing decimals produces unknown', result.verdict === 'unknown')
  check('missing decimals has the specific reason', result.reasons.some((item) => item.code === 'no_decimals' && item.severity === 'unknown'))
  check('missing decimals does not invent status 0', !result.reasons.some((item) => item.text.includes('status 0')))
  check('missing decimals does not call Jupiter', fixture.calls.quote === 0 && !result.sources.some((source) => source.name === 'jupiter quote'))
}
{
  const fixture = setup({ invalidDataTime: true })
  const result = await fixture.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100 })
  check('bad data time does not invent status 0', !result.reasons.some((item) => item.text.includes('status 0')))
}
{
  const fixture = setup()
  const result = await fixture.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100 })
  check('sources list exactly the provider calls made', JSON.stringify(result.sources.map((source) => source.name)) === JSON.stringify([
    'coingecko token',
    'coingecko token info',
    'coingecko token pools',
    'solana rpc getMultipleAccounts',
    'jupiter quote'
  ]), JSON.stringify(result.sources))
  check('every source has safe trace fields', result.sources.every((source) => typeof source.endpoint === 'string' && source.endpoint.startsWith('/') && typeof source.fetched_at === 'string' && typeof source.ok === 'boolean'))
}

console.log('answer format')
for (const { label, result } of cases) {
  const expected = result.verdict === 'block' ? 'Blocked:' : result.verdict === 'no_go' ? 'No go:' : result.verdict === 'go' ? (result.reasons.some((item) => item.severity === 'warn') ? 'Go, with ' : 'Go:') : 'Unknown:'
  check(label + ': answer starts with verdict word', result.answer.startsWith(expected), result.answer)
  // lower case after the colon, except a provider name, which keeps its capital (CoinGecko, Jupiter)
  check(label + ': answer starts its sentence lower case', /^[^:]+: (?:[a-z0-9]|CoinGecko |Jupiter |Solana )/.test(result.answer), result.answer)
  check(label + ': answer never lowers a provider name', !/\b(?:coinGecko|jupiter returned|solana returned)/.test(result.answer), result.answer)
  check(label + ': answer dollar amounts are whole dollars', !/\$[\d,]+\.\d/.test(result.answer), result.answer)
  check(label + ': answer is one line with one terminal period', !result.answer.includes('\n') && /[^.]\.$/.test(result.answer), result.answer)
}

console.log('optional dry run')
{
  const withWallet = setup()
  const result = await withWallet.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100, wallet: WALLET })
  check('wallet builds a swap', withWallet.calls.build === 1)
  check('wallet simulates without sending', withWallet.calls.simulate === 1)
  check('dry run calls simulateTransaction exactly once', JSON.stringify(withWallet.calls.rpcMethods) === JSON.stringify(['simulateTransaction']))
  check('dry run calls no send RPC method', withWallet.calls.rpcMethods.every((method) => !method.toLowerCase().includes('send')))
  check('successful dry run is filled', result.dry_run?.built === true && result.dry_run?.would_succeed === true && result.dry_run?.units_consumed === 42_000)
  check('dry run sources list every call once', JSON.stringify(result.sources.map((source) => source.name)) === JSON.stringify([
    'coingecko token',
    'coingecko token info',
    'coingecko token pools',
    'solana rpc getMultipleAccounts',
    'jupiter quote',
    'jupiter swap build',
    'solana rpc simulateTransaction'
  ]))
  const withoutWallet = setup()
  const noDryRun = await withoutWallet.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100 })
  check('no wallet leaves dry_run null', noDryRun.dry_run === null)
  check('no wallet does not build a swap', withoutWallet.calls.build === 0)
  const failed = setup({ simulationSuccess: false })
  const failedResult = await failed.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100, wallet: WALLET })
  check('failed simulation is no_go', failedResult.verdict === 'no_go' && failedResult.reasons.some((item) => item.code === 'dry_run_failed' && item.severity === 'no_go'))
  check('failed simulation answer names the dry run and its cause', failedResult.answer === 'No go: the dry run of this swap failed because Solana returned an instruction error (Custom).', failedResult.answer)
  check('failed simulation carries its cause on dry_run', failedResult.dry_run.cause === 'Solana returned an instruction error (Custom).'.slice(0, -1))
  const buildThrows = setup({ buildThrow: 'build exploded' })
  const buildResult = await buildThrows.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100, wallet: WALLET })
  check('build exception is unknown', buildResult.verdict === 'unknown' && buildResult.reasons.some((item) => item.code === 'jupiter_error' && item.severity === 'unknown'))
  check('build exception message is preserved', buildResult.reasons.some((item) => item.code === 'jupiter_error' && item.text.includes('build exploded')))
  const jupiterKey = 'build-jupiter-secret'
  const coingeckoKey = 'build-coingecko-secret'
  const secretBuild = setup({ buildThrow: `${jupiterKey} ${coingeckoKey}`, env: { JUPITER_API_KEY: jupiterKey, COINGECKO_API_KEY: coingeckoKey } })
  const secretBuildResult = await secretBuild.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100, wallet: WALLET })
  check('build exception masks every configured key', !JSON.stringify(secretBuildResult).includes(jupiterKey) && !JSON.stringify(secretBuildResult).includes(coingeckoKey))
  const simulationKey = 'simulation-jupiter-secret'
  const cgSimulationKey = 'simulation-coingecko-secret'
  const secretSimulation = setup({ simulationOk: false, simulationThrow: `${simulationKey} ${cgSimulationKey}`, env: { JUPITER_API_KEY: simulationKey, COINGECKO_API_KEY: cgSimulationKey } })
  const secretSimulationResult = await secretSimulation.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100, wallet: WALLET })
  check('simulation exception masks every configured key', !JSON.stringify(secretSimulationResult).includes(simulationKey) && !JSON.stringify(secretSimulationResult).includes(cgSimulationKey))
}

console.log('property: every unknown has an unknown reason')
{
  let seed = 0x9e3779b9
  const random = () => { seed = (1103515245 * seed + 12345) >>> 0; return seed / 2 ** 32 }
  let explained = true
  for (let index = 0; index < 200; index++) {
    const options = {
      dataStatus: random() < 0.2 ? 404 : 200,
      infoStatus: random() < 0.2 ? 500 : 200,
      poolsStatus: random() < 0.2 ? 500 : 200,
      price: random() < 0.2 ? null : 10,
      coingeckoDecimals: random() < 0.2 ? null : 6,
      chainDecimals: random() < 0.2 ? null : 6,
      mintMissing: random() < 0.2,
      quoteError: random() < 0.2 ? 'timeout' : null,
      quoteFetchedAt: random() < 0.2 ? null : '2026-12-12T11:59:55.000Z',
      dollarPool: random() < 0.2 ? null : true
    }
    const fixture = setup(options)
    const result = await fixture.guard.checkTrade({ token: TOKEN, side: random() < 0.5 ? 'buy' : 'sell', size_usd: 100 })
    if (result.verdict === 'unknown' && !result.reasons.some((item) => item.severity === 'unknown')) {
      explained = false
      break
    }
  }
  check('200 random partial inputs explain every unknown verdict', explained)
}

console.log('property: bad conditions never go')
{
  let seed = 0x12345678
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32 }
  const bads = [
    () => ({ options: { gap: 3.01 }, trade: {} }),
    () => ({ options: { liquidity: 9_999 }, trade: {} }),
    () => ({ options: { tx: 0 }, trade: {} }),
    () => ({ options: { dataAgeS: 301 }, trade: {} }),
    () => ({ options: { honeypot: 'yes' }, trade: {} }),
    () => ({ options: { paused: true }, trade: {} }),
    () => ({ options: { quoteError: 'timeout' }, trade: {} }),
    () => ({ options: { dataStatus: 404 }, trade: {} }),
    () => ({ options: { infoStatus: 500 }, trade: {} }),
    () => ({ options: { dollarPool: false }, trade: {} })
  ]
  let allBlocked = true
  for (let index = 0; index < 200; index++) {
    const first = bads[Math.floor(random() * bads.length)]()
    const second = bads[Math.floor(random() * bads.length)]()
    const options = { ...first.options, ...(random() > 0.5 ? second.options : {}) }
    const fixture = setup(options)
    const result = await fixture.guard.checkTrade({ token: TOKEN, side: random() > 0.5 ? 'buy' : 'sell', size_usd: 100, ...first.trade })
    if (result.verdict === 'go') { allBlocked = false; break }
  }
  check('200 random bad combinations never produce go', allBlocked)
}

console.log('audit 14.12: dry run causes, warnings on go, attribution')
check('InvalidAccountForFee reads as a fee problem', /network fee/.test(dryRunCause('InvalidAccountForFee')))
check('InsufficientFundsForFee reads as not enough SOL', /enough SOL/.test(dryRunCause('InsufficientFundsForFee')))
check('Custom 1 reads as not enough of the paying token', /USDC for a buy/.test(dryRunCause({ InstructionError: [3, { Custom: 1 }] })))
check('another string error is named, sanitized', dryRunCause('Weird<b>Err') === 'Solana returned WeirdbErr')
check('no error gives no cause', dryRunCause(null) === null)
{
  const fixture = setup({ tx: null })
  const result = await fixture.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100 })
  check('a go with a warning says so and names it', result.verdict === 'go' && result.answer.startsWith('Go, with 1 warning:') && result.answer.endsWith('Warning: no 24 h activity count for the pool.'), result.answer)
}
check('price attribution links coingecko.com', ATTRIBUTION.coingecko.text === 'Price data by CoinGecko' && ATTRIBUTION.coingecko.link_text === 'CoinGecko' && ATTRIBUTION.coingecko.href === 'https://www.coingecko.com')
check('on-chain attribution links GeckoTerminal', ATTRIBUTION.geckoterminal.text.includes(ATTRIBUTION.geckoterminal.link_text) && ATTRIBUTION.geckoterminal.href === 'https://www.geckoterminal.com')
{
  const fixture = setup()
  const result = await fixture.guard.checkTrade({ token: TOKEN, side: 'buy', size_usd: 100 })
  check('every answer carries the shared attribution', result.attribution === ATTRIBUTION)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const line of failures) console.log(line); process.exit(1) }
