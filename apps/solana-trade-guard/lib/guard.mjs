import { ATTRIBUTION, planFromEnv, tokenData, tokenInfo, tokenPools } from '../../solana-premium-desk/lib/coingecko.mjs'
import { poolRows } from '../../solana-premium-desk/lib/pools.mjs'
import { executionPriceUsd, maskSecrets, simulate, toRawAmount } from '../../solana-common/lib/jupiter.mjs'

export const THRESHOLDS = Object.freeze({
  noGoGapPct: 1,
  blockGapPct: 3,
  minPoolUsd: 10_000,
  maxSizeShareOfPool: 0.02,
  maxDataAgeS: 300
})

// How max_safe_size searches: sizes from minUsd to maxUsd (check_trade's own input range), at most maxChecks sizes,
// a ladder down by ladderFactor (at most 7 steps from 1,000,000 to 1), then bisection until the first failure is within
// precision of the last go or the checks run out.
export const SIZE_SEARCH = Object.freeze({
  minUsd: 1,
  maxUsd: 1_000_000,
  maxChecks: 10,
  ladderFactor: 10,
  precision: 1.05
})

// Which check stops the search, named by the reason code of the first failing size.
export const LIMITING_CHECKS = Object.freeze({
  costly: 'price_gap',
  quote_far_from_market: 'price_gap',
  size_too_large_for_pool: 'pool_share',
  thin_pool: 'pool_depth',
  pool_inactive: 'pool_activity',
  no_route: 'route',
  honeypot: 'token',
  mint_paused: 'mint',
  stale_data: 'data_age'
})

// Failures that do not depend on the size: when only these fail, no smaller size is tried.
const SIZE_INDEPENDENT = new Set(['thin_pool', 'pool_inactive', 'honeypot', 'mint_paused', 'stale_data'])

// Every answer carries the shared CoinGecko attribution (apps/solana-premium-desk/lib/coingecko.mjs), worded and
// linked as the CoinGecko attribution guide asks, so a client can show it next to the numbers.
export { ATTRIBUTION }

export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

const BASE58_ADDRESS = /^[123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz]{32,44}$/
const SEVERITY_ORDER = Object.freeze({ unknown: 0, block: 1, no_go: 2, warn: 3, info: 4 })

const emptyToken = (mint) => ({ mint, symbol: null, name: null, decimals: null })
const emptyMarket = () => ({ price_usd: null, source: 'CoinGecko onchain token price', data_time: null })
const emptyQuote = () => ({ exec_price_usd: null, gap_pct: null, in_amount: null, out_amount: null, min_out: null, route: null, fetched_at: null, source: 'Jupiter' })
const emptyPool = () => ({ address: null, dex: null, liquidity_usd: null, tx_h24: null })
const emptySecurity = () => ({
  gt_score: null,
  mint_authority: null,
  freeze_authority: null,
  mint_authority_address: null,
  freeze_authority_address: null,
  is_honeypot: null,
  paused: null,
  permanent_delegate: null,
  source: null
})

const numberOrNull = (value) => {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

const integerOrNull = (value) => {
  const number = numberOrNull(value)
  return Number.isInteger(number) && number >= 0 ? number : null
}

const attributes = (result) => result?.body?.data?.attributes || {}
const round3 = (number) => Math.round((number + Number.EPSILON) * 1000) / 1000
const displayNumber = (number, maximumFractionDigits = 3) => Number(number).toLocaleString('en-US', { maximumFractionDigits })
const dollars = (number) => '$' + displayNumber(number, 2)
const answerDollars = (number) => '$' + Math.round(Number(number)).toLocaleString('en-US', { maximumFractionDigits: 0 })
const percent = (number) => displayNumber(number, 3) + '%'
// Lower the first letter of a reason so it reads inside a sentence, but never a name: CoinGecko, Jupiter, Solana.
const lowerFirst = (text) => !text || /^(?:CoinGecko|GeckoTerminal|Jupiter|Solana|USDC)\b/.test(text) || /^[A-Z]{2}/.test(text) ? text : text[0].toLowerCase() + text.slice(1)

// Short names for the warnings a Go carries, so a Go with warnings never reads as a clean Go.
const WARNING_LABELS = Object.freeze({
  mint_authority_live: 'a live mint authority',
  freeze_authority_live: 'a live freeze authority',
  permanent_delegate: 'a permanent delegate',
  decimals_mismatch: 'chain and CoinGecko decimals differ',
  quote_better_than_market: 'the quote is suspiciously better than market',
  pool_activity_unknown: 'no 24 h activity count for the pool'
})

// The common reasons a simulated swap fails, in plain words. Buys are quoted USDC to token, so a buy needs USDC.
export function dryRunCause(err) {
  if (err == null) return null
  if (err === 'InvalidAccountForFee' || err === 'AccountNotFound') return 'the wallet cannot pay the network fee: it holds no SOL or does not exist on chain'
  if (err === 'InsufficientFundsForFee') return 'the wallet does not hold enough SOL for the network fee'
  const instruction = err && typeof err === 'object' && Array.isArray(err.InstructionError) ? err.InstructionError[1] : null
  if (instruction && typeof instruction === 'object' && instruction.Custom === 1) return 'the wallet does not hold enough of the token it would pay with (USDC for a buy)'
  if (typeof err === 'string') return `Solana returned ${err.replace(/[^A-Za-z0-9_]/g, '').slice(0, 60)}`
  if (instruction != null) return `Solana returned an instruction error (${typeof instruction === 'string' ? instruction.replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) : JSON.stringify(instruction).replace(/[^A-Za-z0-9_:{}]/g, '').slice(0, 60)})`
  return 'Solana returned an error for the simulated swap'
}
const safeTokenText = (value) => typeof value === 'string'
  ? value.replace(/[\x00-\x1f\x7f-\x9f]/g, '').slice(0, 40)
  : null

function decimalFraction(value) {
  const match = /^([+]?)((?:\d+\.?\d*)|(?:\.\d+))(?:e([+-]?\d+))?$/i.exec(String(value))
  if (!match) return null
  const [whole = '0', fraction = ''] = match[2].split('.')
  const exponent = Number(match[3] || 0)
  if (!Number.isInteger(exponent)) return null
  const digits = (whole + fraction).replace(/^0+(?=\d)/, '') || '0'
  const scalePower = fraction.length - exponent
  if (scalePower >= 0) return { numerator: BigInt(digits), denominator: 10n ** BigInt(scalePower) }
  return { numerator: BigInt(digits) * 10n ** BigInt(-scalePower), denominator: 1n }
}

function sellRawAmount(sizeUsd, priceUsdRaw, decimals) {
  const size = decimalFraction(sizeUsd)
  const price = decimalFraction(priceUsdRaw)
  if (!size || !price || price.numerator === 0n) return null
  return (size.numerator * price.denominator * 10n ** BigInt(decimals) /
    (size.denominator * price.numerator)).toString()
}

function resultTime(result) {
  if (typeof result?.fetched_at !== 'string') return null
  const time = Date.parse(result.fetched_at)
  return Number.isFinite(time) ? time : null
}

function oldestDataTime(results) {
  const timed = results.map((result) => ({ value: result?.fetched_at, time: resultTime(result) }))
  if (timed.some((item) => item.time == null)) return null
  return timed.sort((a, b) => a.time - b.time)[0].value
}

// The first invalid field, named in words an agent or a person can act on; null when the input is valid.
function invalidInput({ token, side, size_usd: sizeUsd, wallet }) {
  if (typeof token !== 'string' || !BASE58_ADDRESS.test(token)) return 'the token is not a Solana mint address'
  if (side !== 'buy' && side !== 'sell') return 'the side must be buy or sell'
  if (typeof sizeUsd !== 'number' || !Number.isFinite(sizeUsd) || sizeUsd < 1 || sizeUsd > 1_000_000) return 'the size must be a number of dollars from 1 to 1,000,000'
  if (wallet != null && (typeof wallet !== 'string' || !BASE58_ADDRESS.test(wallet))) return 'the wallet is not a Solana address'
  return null
}

function reason(code, severity, text) {
  return { code, severity, text }
}

function routeLabels(route) {
  if (!Array.isArray(route)) return []
  return route.map((step) => step?.label).filter((label) => typeof label === 'string')
}

function verdictFor(reasons, requirementsMet) {
  if (reasons.some((item) => item.severity === 'block')) return 'block'
  if (reasons.some((item) => item.severity === 'unknown' && item.code !== 'internal_error' && item.code !== 'check_timeout')) return 'unknown'
  if (reasons.some((item) => item.severity === 'no_go')) return 'no_go'
  if (reasons.some((item) => item.severity === 'unknown')) return 'unknown'
  return requirementsMet ? 'go' : 'unknown'
}

export function mainReason(reasons, verdict) {
  const severity = verdict === 'block' ? 'block' : verdict === 'no_go' ? 'no_go' : verdict === 'unknown' ? 'unknown' : null
  const candidates = severity ? reasons.filter((item) => item.severity === severity) : reasons
  const available = candidates.length ? candidates : reasons
  return [...available].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])[0] || null
}

function answerFor({ verdict, main, side, sizeUsd, gapPct, thresholds, liquidity, reasons = [], dryRun = null }) {
  if (verdict === 'go') {
    const warnings = reasons.filter((item) => item.severity === 'warn')
    const head = warnings.length ? `Go, with ${warnings.length} warning${warnings.length === 1 ? '' : 's'}` : 'Go'
    const tail = warnings.length ? ` Warning${warnings.length === 1 ? '' : 's'}: ${warnings.map((item) => WARNING_LABELS[item.code] || lowerFirst(item.text.replace(/\.$/, ''))).join('; ')}.` : ''
    if (gapPct < 0) return `${head}: the Jupiter price for this ${answerDollars(sizeUsd)} ${side} is ${percent(Math.abs(gapPct))} better than the CoinGecko market price.${tail}`
    if (side === 'sell') return `${head}: a ${answerDollars(sizeUsd)} sell gets ${percent(gapPct)} less than the CoinGecko market price, inside the ${percent(thresholds.noGoGapPct)} limit.${tail}`
    return `${head}: a ${answerDollars(sizeUsd)} ${side} costs ${percent(gapPct)} over the CoinGecko market price, inside the ${percent(thresholds.noGoGapPct)} limit.${tail}`
  }
  if (!main) return 'Unknown: one required market check could not be completed.'
  if (main.code === 'quote_far_from_market') return `Blocked: the Jupiter price for this ${answerDollars(sizeUsd)} ${side} is ${percent(gapPct)} worse than the CoinGecko market price (limit ${percent(thresholds.blockGapPct)}).`
  if (main.code === 'costly') return `No go: the Jupiter price for this ${answerDollars(sizeUsd)} ${side} is ${percent(gapPct)} worse than the CoinGecko market price (limit ${percent(thresholds.noGoGapPct)}).`
  if (main.code === 'size_too_large_for_pool') return `Blocked: this ${answerDollars(sizeUsd)} ${side} is more than ${percent(thresholds.maxSizeShareOfPool * 100)} of the deepest dollar pool (${answerDollars(liquidity)} of liquidity), so the price would move against you.`
  if (main.code === 'token_not_found') return 'Unknown: the CoinGecko service returned 404 because it has no record of this token, so the quote cannot be checked.'
  if (main.code === 'quote_currency') return 'Unknown: this is USDC, the currency the guard prices every trade in, so there is nothing to swap. Check the token you want to buy or sell.'
  if (main.code === 'bad_input') return `Unknown: ${main.text.replace(/^Bad input: /, '').replace(/\.$/, '')}, so nothing was checked.`
  if (main.code === 'no_market_price') return 'Unknown: the CoinGecko response has no usable market price for this token.'
  if (main.code === 'pool_inactive') return 'Blocked: the deepest dollar pool recorded 0 transactions in the last 24 hours.'
  if (main.code === 'no_route') return 'Blocked: the Jupiter router found 0 routes for this trade.'
  if (main.code === 'honeypot') return 'Blocked: CoinGecko flags this token as a honeypot.'
  if (main.code === 'mint_paused') return 'Blocked: the mint is paused on Solana, so the token cannot move.'
  if (main.code === 'dry_run_failed') {
    const cause = dryRunCause(dryRun?.err)
    return cause ? `No go: the dry run of this swap failed because ${cause}.` : 'No go: the dry run reported that this swap would fail.'
  }
  if (main.code === 'check_timeout') return 'Unknown: the trade check exceeded its deadline.'
  if (main.code === 'internal_error') return 'Unknown: the guard hit an internal error, so this trade was not checked.'
  const prefix = verdict === 'block' ? 'Blocked' : verdict === 'no_go' ? 'No go' : 'Unknown'
  const text = main.text.endsWith('.') ? main.text.slice(0, -1) : main.text
  return `${prefix}: ${lowerFirst(text)}.`
}

export function createGuard({ cg, jupiter, solana, ledger, now = Date.now, thresholds = {}, rpcUrl, fetchImpl, mode = 'live', recordedAt = null, env = process.env, poolRowsImpl = poolRows, executionPriceUsdImpl = executionPriceUsd, simulateImpl = simulate } = {}) {
  const limits = Object.freeze({ ...THRESHOLDS, ...thresholds })
  for (const [name, value] of Object.entries(limits)) {
    const valid = typeof value === 'number' && Number.isFinite(value) && value > 0 && (name !== 'maxSizeShareOfPool' || value <= 1)
    if (!valid) throw new TypeError(`${name} must be a positive finite number${name === 'maxSizeShareOfPool' ? ' no greater than 1' : ''}`)
  }
  const secrets = [env?.JUPITER_API_KEY, planFromEnv(env).key].filter(Boolean)
  const replay = mode === 'replay'
  const replayAt = replay && typeof recordedAt === 'string' ? recordedAt : null
  // The keyless public plan is paced at about 2 s a call, so a full check needs a longer default deadline.
  const configuredTimeout = Number(env?.GUARD_CHECK_TIMEOUT_MS)
  const checkTimeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : (!replay && planFromEnv(env).name === 'public' ? 45_000 : 20_000)
  // max_safe_size fetches the CoinGecko data once and then one Jupiter quote per size, so it gets one check's deadline
  // plus time for the extra quotes.
  const configuredSizeTimeout = Number(env?.GUARD_SIZE_TIMEOUT_MS)
  const sizeTimeoutMs = Number.isFinite(configuredSizeTimeout) && configuredSizeTimeout > 0 ? configuredSizeTimeout : checkTimeoutMs + 10_000

  // providers: the CoinGecko client, the Solana reader and the ledger this check uses. max_safe_size passes a set that
  // shares one fetch of the size-independent data across all its sizes and writes no ledger row per size.
  async function runCheckTrade({ token = null, side = null, size_usd: sizeUsd = null, wallet = null } = {}, expired = () => false, capture = () => {}, signal, via = null, providers = { cg, solana, ledger }) {
    const { cg: cgClient, solana: solanaReader, ledger: checkLedger } = providers
    const checkedAtMs = now()
    const checkedAt = new Date(checkedAtMs).toISOString()
    const output = {
      answer: null,
      mode: replay ? 'replay' : 'live',
      verdict: 'unknown',
      reasons: [],
      token: emptyToken(token),
      side,
      size_usd: sizeUsd,
      market: emptyMarket(),
      quote: emptyQuote(),
      pool: emptyPool(),
      security: emptySecurity(),
      dry_run: null,
      thresholds: limits,
      data_time: null,
      data_age_s: null,
      checked_at: checkedAt,
      sources: [],
      attribution: ATTRIBUTION
    }
    capture(output)

    const addSource = (name, endpoint, callResult) => {
      output.sources.push({
        name,
        endpoint,
        fetched_at: typeof callResult?.fetched_at === 'string' ? callResult.fetched_at : checkedAt,
        ok: callResult?.ok === true
      })
    }
    const finish = async () => {
      if (replayAt && typeof output.answer === 'string' && !output.answer.includes('(replay of data recorded ')) {
        output.answer = output.answer.replace(/\.$/, '') + ` (replay of data recorded ${replayAt})`
      }
      if (expired()) return output
      if (checkLedger?.append) {
        try {
          const ledgerResult = await checkLedger.append({
            at: output.checked_at,
            input: { token, side, size_usd: sizeUsd, wallet_given: wallet != null },
            verdict: output.verdict,
            reason_codes: output.reasons.map((item) => item.code),
            gap_pct: output.quote.gap_pct,
            market_price_usd: output.market.price_usd,
            exec_price_usd: output.quote.exec_price_usd ?? null,
            via,
            data_time: output.data_time,
            data_age_s: output.data_age_s,
            sources: output.sources
          })
          if (ledgerResult?.ledger_error) output.ledger_error = ledgerResult.ledger_error
        } catch {
          output.ledger_error = 'ledger_write_failed'
        }
      }
      return output
    }

    const invalid = invalidInput({ token, side, size_usd: sizeUsd, wallet })
    if (invalid) {
      output.reasons.push(reason('bad_input', 'unknown', `Bad input: ${invalid}.`))
      output.answer = answerFor({ verdict: output.verdict, main: output.reasons[0], side, sizeUsd, gapPct: null, thresholds: limits, liquidity: null })
      return finish()
    }

    // Every trade is priced against USDC, so USDC itself has nothing to swap: say so before any provider is called,
    // instead of passing Jupiter's "inputMint and outputMint must differ" through as the answer.
    if (token === USDC) {
      output.reasons.push(reason('quote_currency', 'unknown', 'This is USDC, the currency every check prices the trade in.'))
      output.answer = answerFor({ verdict: output.verdict, main: output.reasons[0], side, sizeUsd, gapPct: null, thresholds: limits, liquidity: null })
      return finish()
    }

    const mintCallMade = typeof solanaReader?.mints === 'function'
    const mintPromise = mintCallMade
      ? Promise.resolve().then(() => solanaReader.mints([token], { signal })).then((value) => ({ ok: true, value })).catch(() => ({ ok: false, value: null }))
      : Promise.resolve({ ok: false, value: null })
    const failedCall = (error) => ({ ok: false, error: String(error?.message || error) })
    const [dataResult, infoResult, poolsResult, mintCall] = await Promise.all([
      Promise.resolve().then(() => tokenData(cgClient, token, { signal })).catch(failedCall),
      Promise.resolve().then(() => tokenInfo(cgClient, token, { signal })).catch(failedCall),
      Promise.resolve().then(() => tokenPools(cgClient, token, 1, { signal })).catch(failedCall),
      mintPromise
    ])
    const tokenEndpoint = `/networks/solana/tokens/${encodeURIComponent(token)}`
    addSource('coingecko token', tokenEndpoint, dataResult)
    addSource('coingecko token info', tokenEndpoint + '/info', infoResult)
    addSource('coingecko token pools', tokenEndpoint + '/pools?page=1', poolsResult)
    if (mintCallMade) addSource('solana rpc getMultipleAccounts', '/', mintCall)

    const tokenNotFound = !dataResult?.ok && dataResult?.status === 404
    if (tokenNotFound) {
      output.reasons.push(reason('token_not_found', 'unknown', 'CoinGecko returned status 404 for this token.'))
    }
    for (const result of [dataResult, infoResult, poolsResult]) {
      if (!result?.ok && !(tokenNotFound && result?.status === 404)) {
        const status = numberOrNull(result?.status)
        const text = status == null
          ? 'The CoinGecko request failed before returning an HTTP status.'
          : status === 429
            ? 'The provider rate-limited the request (status 429), so retry later.'
            : `CoinGecko returned status ${displayNumber(status, 0)}.`
        output.reasons.push(reason('coingecko_error', 'unknown', text))
      }
    }

    const data = attributes(dataResult)
    const info = attributes(infoResult)
    const coingeckoDecimals = integerOrNull(data.decimals)
    const marketPrice = numberOrNull(data.price_usd)
    const mintResult = mintCall.value
    const facts = mintResult instanceof Map ? mintResult.get(token) : null
    const chainDecimals = facts ? integerOrNull(facts.decimals) : null
    const decimals = chainDecimals ?? coingeckoDecimals
    output.token = {
      mint: token,
      symbol: safeTokenText(data.symbol),
      name: safeTokenText(data.name),
      decimals
    }
    output.market.price_usd = marketPrice != null && marketPrice > 0 ? marketPrice : null
    output.security.gt_score = numberOrNull(info.gt_score)
    output.security.is_honeypot = typeof info.is_honeypot === 'string' ? info.is_honeypot : null

    if (facts) {
      output.security.mint_authority_address = facts.mint_authority ?? null
      output.security.freeze_authority_address = facts.freeze_authority ?? null
      output.security.mint_authority = facts.mint_authority == null ? 'no' : 'yes'
      output.security.freeze_authority = facts.freeze_authority == null ? 'no' : 'yes'
      output.security.source = 'chain'
      output.security.paused = facts.paused === true
      output.security.permanent_delegate = facts.permanent_delegate ?? null
    } else if (!tokenNotFound) {
      output.reasons.push(reason('mint_facts_unavailable', 'unknown', 'On-chain mint facts were unavailable after 1 request.'))
      if (!mintCall.ok) {
        output.security.mint_authority = typeof info.mint_authority === 'string' ? info.mint_authority : null
        output.security.freeze_authority = typeof info.freeze_authority === 'string' ? info.freeze_authority : null
        output.security.source = 'coingecko'
      }
    }

    if (chainDecimals != null && coingeckoDecimals != null && chainDecimals !== coingeckoDecimals) {
      output.reasons.push(reason('decimals_mismatch', 'warn', `On-chain decimals are ${displayNumber(chainDecimals, 0)}, while CoinGecko reports ${displayNumber(coingeckoDecimals, 0)}; chain decimals are used.`))
    }
    if (decimals == null && !tokenNotFound) output.reasons.push(reason('no_decimals', 'unknown', 'Neither chain nor CoinGecko returned token decimals.'))

    if (dataResult?.ok && output.market.price_usd == null) {
      output.reasons.push(reason('no_market_price', 'unknown', 'CoinGecko returned 0 usable market prices.'))
    }

    let deepest = null
    if (poolsResult?.ok) {
      try {
        deepest = poolRowsImpl(poolsResult.body, token).filter((row) => row.dollar_pool)[0] || null
      } catch {
        output.reasons.push(reason('internal_error', 'unknown', 'The guard hit an internal error.'))
        output.verdict = verdictFor(output.reasons, false)
        output.answer = answerFor({ verdict: output.verdict, main: mainReason(output.reasons, output.verdict), side, sizeUsd, gapPct: null, thresholds: limits, liquidity: null })
        return finish()
      }
      if (deepest) {
        output.pool = { address: deepest.pool, dex: deepest.dex, liquidity_usd: deepest.liquidity_usd, tx_h24: deepest.tx_h24 }
      }
    }

    let quoteResult = null
    if (dataResult?.ok && output.market.price_usd != null && decimals != null) {
      let amount = null
      try {
        amount = side === 'buy'
          ? toRawAmount(String(sizeUsd), 6)
          : sellRawAmount(sizeUsd, data.price_usd, decimals)
      } catch {}
      if (amount && amount !== '0') {
        try {
          quoteResult = await jupiter.quote({
            inputMint: side === 'buy' ? USDC : token,
            outputMint: side === 'buy' ? token : USDC,
            amount,
            signal
          })
        } catch (error) {
          quoteResult = { ok: false, error: 'exception', detail: maskSecrets(error?.message || error, secrets) }
        }
        addSource('jupiter quote', '/quote', quoteResult)
      } else {
        quoteResult = { ok: false, error: 'bad_response' }
      }
    }

    if (quoteResult?.ok) {
      let execPrice
      try {
        execPrice = executionPriceUsdImpl({
          quote: quoteResult,
          side,
          inDecimals: side === 'buy' ? 6 : decimals,
          outDecimals: side === 'buy' ? decimals : 6
        })
      } catch {
        output.reasons.push(reason('internal_error', 'unknown', 'The guard hit an internal error.'))
        output.verdict = verdictFor(output.reasons, false)
        output.answer = answerFor({ verdict: output.verdict, main: mainReason(output.reasons, output.verdict), side, sizeUsd, gapPct: null, thresholds: limits, liquidity: output.pool.liquidity_usd })
        return finish()
      }
      const rawGap = execPrice == null ? null : (side === 'buy'
        ? execPrice / output.market.price_usd - 1
        : output.market.price_usd / execPrice - 1) * 100
      const gap = Number.isFinite(rawGap) ? round3(rawGap) : null
      output.quote = {
        exec_price_usd: execPrice,
        gap_pct: gap,
        in_amount: quoteResult.in_amount,
        out_amount: quoteResult.out_amount,
        min_out: quoteResult.min_out ?? null,
        route: routeLabels(quoteResult.route),
        fetched_at: quoteResult.fetched_at ?? null,
        source: 'Jupiter'
      }
      if (execPrice == null) {
        output.reasons.push(reason('jupiter_error', 'unknown', 'Jupiter returned 1 bad_response error.'))
      } else if (!Number.isFinite(rawGap)) {
        output.reasons.push(reason('bad_gap', 'unknown', 'The quote gap was not a finite number.'))
      }
    } else if (quoteResult) {
      if (quoteResult.error === 'no_route') {
        output.reasons.push(reason('no_route', 'block', 'Jupiter found 0 routes for this trade.'))
      } else {
        const error = typeof quoteResult.detail === 'string'
          ? maskSecrets(quoteResult.detail, secrets)
          : typeof quoteResult.error === 'string' ? quoteResult.error : 'bad_response'
        output.reasons.push(reason('jupiter_error', 'unknown', `Jupiter returned 1 error: ${error}.`))
      }
    }

    const displayedGap = output.quote.gap_pct
    const rawGap = output.quote.exec_price_usd == null ? null : (side === 'buy'
      ? output.quote.exec_price_usd / output.market.price_usd - 1
      : output.market.price_usd / output.quote.exec_price_usd - 1) * 100
    if (Number.isFinite(rawGap)) {
      if (rawGap > limits.blockGapPct) output.reasons.push(reason('quote_far_from_market', 'block', `The quote is ${percent(displayedGap)} worse than market, above the ${percent(limits.blockGapPct)} limit.`))
      else if (rawGap > limits.noGoGapPct) output.reasons.push(reason('costly', 'no_go', `The quote is ${percent(displayedGap)} worse than market, above the ${percent(limits.noGoGapPct)} limit.`))
      if (rawGap < -limits.blockGapPct) output.reasons.push(reason('quote_better_than_market', 'warn', `The quote is ${percent(Math.abs(displayedGap))} better than market, beyond the ${percent(limits.blockGapPct)} check.`))
    }

    if (poolsResult?.ok) {
      const liquidity = deepest?.liquidity_usd
      if (!deepest || liquidity == null || liquidity < limits.minPoolUsd) {
        output.reasons.push(reason('thin_pool', 'block', `The deepest dollar pool has ${dollars(liquidity ?? 0)} of liquidity, below ${dollars(limits.minPoolUsd)}.`))
      }
      if (deepest && liquidity != null && sizeUsd > limits.maxSizeShareOfPool * liquidity) {
        output.reasons.push(reason('size_too_large_for_pool', 'block', `The ${dollars(sizeUsd)} trade exceeds ${percent(limits.maxSizeShareOfPool * 100)} of ${dollars(liquidity)}.`))
      }
      if (deepest?.tx_h24 === 0) output.reasons.push(reason('pool_inactive', 'block', 'The deepest dollar pool recorded 0 transactions in 24 hours.'))
      else if (deepest && deepest.tx_h24 == null) output.reasons.push(reason('pool_activity_unknown', 'warn', 'The deepest dollar pool has no 24 hour activity count.'))
    }

    const timedResults = [dataResult, infoResult, poolsResult]
    if (quoteResult?.ok) timedResults.push(quoteResult)
    output.data_time = oldestDataTime(timedResults)
    output.market.data_time = output.data_time
    output.data_age_s = output.data_time == null ? null : round3(Math.max(0, (checkedAtMs - Date.parse(output.data_time)) / 1000))
    if (output.data_time == null && !tokenNotFound) output.reasons.push(reason('no_data_time', 'unknown', 'At least 1 provider returned no usable data timestamp.'))
    if (output.data_age_s != null && output.data_age_s > limits.maxDataAgeS) {
      output.reasons.push(reason('stale_data', 'block', `The oldest market data is ${displayNumber(output.data_age_s)} seconds old, above ${displayNumber(limits.maxDataAgeS)} seconds.`))
    }
    if (output.security.is_honeypot === 'yes') output.reasons.push(reason('honeypot', 'block', 'CoinGecko flags this token as a honeypot.'))
    if (output.security.paused === true) output.reasons.push(reason('mint_paused', 'block', 'The mint is paused (read on Solana).'))
    if (output.security.mint_authority === 'yes') {
      const source = output.security.source === 'chain' ? 'read on Solana' : 'from CoinGecko fallback data'
      output.reasons.push(reason('mint_authority_live', 'warn', `The mint authority is live: more tokens can be minted (${source}).`))
    }
    if (output.security.freeze_authority === 'yes') {
      const source = output.security.source === 'chain' ? 'read on Solana' : 'from CoinGecko fallback data'
      output.reasons.push(reason('freeze_authority_live', 'warn', `The freeze authority is live: accounts holding it can be frozen (${source}).`))
    }
    if (output.security.permanent_delegate) output.reasons.push(reason('permanent_delegate', 'warn', 'The issuer holds a permanent delegate: it can move this token out of any account (read on Solana).'))

    if (wallet && quoteResult?.ok) {
      let built
      try {
        built = await jupiter.buildSwap({ quote: quoteResult, userPublicKey: wallet, signal })
      } catch (error) {
        built = { ok: false, error: 'exception', detail: maskSecrets(error?.message || error, secrets) }
        output.reasons.push(reason('jupiter_error', 'unknown', `Jupiter returned 1 error: ${built.detail}.`))
      }
      addSource('jupiter swap build', '/swap', built)
      if (!built?.ok) {
        output.dry_run = { built: false, would_succeed: null, err: built?.error ?? 'build_failed', units_consumed: null }
        output.reasons.push(reason('dry_run_unavailable', 'info', 'The dry run was unavailable after 1 swap build failure.'))
      } else {
        let simulation
        try {
          simulation = await simulateImpl({ txBase64: built.tx_base64, rpcUrl, fetchImpl, secrets, signal })
        } catch {
          output.reasons.push(reason('internal_error', 'unknown', 'The guard hit an internal error.'))
          output.verdict = verdictFor(output.reasons, false)
          output.answer = answerFor({ verdict: output.verdict, main: mainReason(output.reasons, output.verdict), side, sizeUsd, gapPct: output.quote.gap_pct, thresholds: limits, liquidity: output.pool.liquidity_usd })
          return finish()
        }
        addSource('solana rpc simulateTransaction', '/', simulation)
        output.dry_run = {
          built: true,
          would_succeed: simulation?.ok ? simulation.would_succeed : null,
          err: simulation?.ok ? simulation.err : simulation?.error ?? 'simulation_failed',
          units_consumed: simulation?.ok ? simulation.units_consumed ?? null : null
        }
        if (!simulation?.ok) {
          const unavailableIsUnknown = ['rpc_error', 'timeout', 'bad_response'].includes(simulation?.error)
          output.reasons.push(reason('dry_run_unavailable', unavailableIsUnknown ? 'unknown' : 'info', 'The dry run was unavailable after 1 simulation failure.'))
        }
        else if (simulation.would_succeed === false) {
          const cause = dryRunCause(simulation.err)
          output.dry_run.cause = cause
          output.reasons.push(reason('dry_run_failed', 'no_go', cause ? `The dry run failed: ${cause}.` : 'The dry run reported 1 failed simulation.'))
        }
      }
    }

    const requirementsMet = output.market.price_usd != null && quoteResult?.ok === true && deepest != null && output.data_time != null
    output.verdict = verdictFor(output.reasons, requirementsMet)
    if (output.verdict === 'unknown' && !output.reasons.some((item) => item.severity === 'unknown')) {
      const missing = output.market.price_usd == null
        ? 'market.price_usd'
        : quoteResult?.ok !== true
          ? 'quote'
          : deepest == null
            ? 'pool'
            : 'data_time'
      output.reasons.push(reason('incomplete_data', 'unknown', `The required ${missing} field is missing.`))
    }
    output.answer = answerFor({ verdict: output.verdict, main: mainReason(output.reasons, output.verdict), side, sizeUsd, gapPct: output.quote.gap_pct, thresholds: limits, liquidity: output.pool.liquidity_usd, reasons: output.reasons, dryRun: output.dry_run })
    return finish()
  }

  // meta.via says who asked (mcp, http or page); it goes only into the ledger, never into the answer.
  function checkTrade(input = {}, { via = null } = {}) {
    let expired = false
    let timer
    let partial = null
    const controller = new AbortController()
    const execution = runCheckTrade(input, () => expired, (output) => { partial = output }, controller.signal, via)
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        expired = true
        controller.abort()
        const token = input?.token ?? null
        const side = input?.side ?? null
        const sizeUsd = input?.size_usd ?? null
        const checkedAt = new Date(now()).toISOString()
        const earlierReasons = Array.isArray(partial?.reasons) ? partial.reasons.map((item) => ({ ...item })) : []
        const reasons = [...earlierReasons, reason('check_timeout', 'unknown', 'The trade check exceeded its deadline.')]
        const sources = Array.isArray(partial?.sources) ? partial.sources.map((item) => ({ ...item })) : []
        const verdict = verdictFor(reasons, false)
        const output = {
          answer: null,
          mode: replay ? 'replay' : 'live',
          verdict,
          reasons,
          token: emptyToken(token), side, size_usd: sizeUsd, market: emptyMarket(), quote: emptyQuote(), pool: emptyPool(), security: emptySecurity(), dry_run: null,
          thresholds: limits, data_time: null, data_age_s: null, checked_at: checkedAt, sources, attribution: ATTRIBUTION
        }
        output.answer = answerFor({ verdict, main: mainReason(reasons, verdict), side, sizeUsd, gapPct: partial?.quote?.gap_pct ?? null, thresholds: limits, liquidity: partial?.pool?.liquidity_usd ?? null })
        resolve(output)
        if (ledger?.append) {
          Promise.resolve().then(() => ledger.append({ at: checkedAt, input: { token, side, size_usd: sizeUsd, wallet_given: input?.wallet != null }, verdict, reason_codes: reasons.map((item) => item.code), gap_pct: partial?.quote?.gap_pct ?? null, market_price_usd: partial?.market?.price_usd ?? null, exec_price_usd: partial?.quote?.exec_price_usd ?? null, via, data_time: partial?.data_time ?? null, data_age_s: partial?.data_age_s ?? null, sources: sources.map((item) => ({ ...item })) }))
            .then((ledgerResult) => { if (ledgerResult?.ledger_error) console.error('trade guard ledger write failed: ledger_write_failed') })
            .catch(() => { console.error('trade guard ledger write failed: ledger_write_failed') })
        }
      }, checkTimeoutMs)
    })
    const response = Promise.race([execution, timeout]).finally(() => { clearTimeout(timer) })
    response.settled = execution.then(() => undefined, () => undefined)
    return response
  }

  // A search over the size-independent data (CoinGecko token, info and pools, the mint on chain) fetches each once;
  // only the Jupiter quote differs between sizes. A failed fetch is shared too, so every size sees the same failure.
  function sharedProviders() {
    const cache = new Map()
    const once = (key, fetchOnce) => {
      if (!cache.has(key)) cache.set(key, Promise.resolve().then(fetchOnce))
      return cache.get(key)
    }
    return {
      cg: {
        plan: cg?.plan,
        onchain: (p, options) => once('onchain ' + p, () => cg.onchain(p, options)),
        coins: (p, options) => once('coins ' + p, () => cg.coins(p, options))
      },
      solana: typeof solana?.mints === 'function'
        ? { mints: (list, options) => once('mints ' + list.join(','), () => solana.mints(list, options)) }
        : solana,
      ledger: null
    }
  }

  // The largest size_usd at which check_trade answers go for this token and side, found with check_trade's own code
  // (runCheckTrade) at every size tried: a ladder down from the pool cap, then bisection between the last go and the
  // first failure. Any unknown on the way, or the deadline, ends the search with no number.
  function maxSafeSize(input = {}, { via = null } = {}) {
    const token = input?.token ?? null
    const side = input?.side ?? null
    const checkedAt = new Date(now()).toISOString()
    const controller = new AbortController()
    let expired = false
    let timer
    const tried = []
    const results = []
    const providers = sharedProviders()

    const base = () => ({
      answer: null,
      mode: replay ? 'replay' : 'live',
      outcome: 'unknown',
      max_go_usd: null,
      limiting_check: null,
      first_fail: null,
      reasons: [],
      token: emptyToken(token),
      side,
      market: emptyMarket(),
      pool: emptyPool(),
      tried,
      thresholds: limits,
      search: SIZE_SEARCH,
      data_time: null,
      data_age_s: null,
      checked_at: checkedAt,
      sources: [],
      attribution: ATTRIBUTION
    })

    const summarize = (output) => {
      const timed = results.map((item) => ({ value: item.data_time, time: typeof item.data_time === 'string' ? Date.parse(item.data_time) : NaN }))
      if (timed.length && timed.every((item) => Number.isFinite(item.time))) {
        output.data_time = timed.sort((a, b) => a.time - b.time)[0].value
        output.data_age_s = round3(Math.max(0, (now() - Date.parse(output.data_time)) / 1000))
      }
      const seen = new Set()
      for (const item of results) {
        for (const source of item.sources || []) {
          const key = `${source.name}|${source.endpoint}|${source.fetched_at}|${source.ok}`
          if (seen.has(key)) continue
          seen.add(key)
          output.sources.push({ ...source })
        }
      }
      const described = results.find((item) => item.token?.symbol || item.token?.decimals != null)
      if (described) output.token = { ...described.token }
      const priced = results.find((item) => item.market?.price_usd != null)
      if (priced) output.market = { ...priced.market, data_time: output.data_time }
      const pooled = results.find((item) => item.pool?.address)
      if (pooled) output.pool = { ...pooled.pool }
      return output
    }

    const unknownAnswer = (output, stoppedAt) => {
      output.outcome = 'unknown'
      output.max_go_usd = null
      output.reasons = stoppedAt.reasons.map((item) => ({ ...item }))
      output.first_fail = { size_usd: stoppedAt.size_usd, verdict: 'unknown', answer: stoppedAt.answer }
      const why = String(stoppedAt.answer || '').replace(/^Unknown: /, '').replace(/\.$/, '')
      output.answer = `Unknown: no size is given because ${lowerFirst(why) || 'a required check could not be completed'}.`
      return output
    }

    const run = async (size) => {
      const result = await runCheckTrade({ token, side, size_usd: size }, () => expired, () => {}, controller.signal, via, providers)
      if (expired) return null
      results.push(result)
      tried.push({ size_usd: size, verdict: result.verdict, gap_pct: result.quote?.gap_pct ?? null, code: mainReason(result.reasons, result.verdict)?.code ?? null })
      return result
    }

    async function search() {
      const output = base()
      const { minUsd, maxUsd, maxChecks, ladderFactor, precision } = SIZE_SEARCH
      const invalid = invalidInput({ token, side, size_usd: minUsd })
      // Bad input and USDC itself: one check at the minimum says why, with no provider call.
      if (invalid || token === USDC) {
        const result = await run(minUsd)
        return result ? unknownAnswer(summarize(output), result) : null
      }

      // Start at the pool cap: above maxSizeShareOfPool of the deepest dollar pool check_trade always blocks.
      let cap = maxUsd
      try {
        const pools = await tokenPools(providers.cg, token, 1, { signal: controller.signal })
        if (pools?.ok) {
          const deepest = poolRowsImpl(pools.body, token).filter((row) => row.dollar_pool)[0] || null
          const liquidity = numberOrNull(deepest?.liquidity_usd)
          cap = liquidity != null && liquidity > 0 ? Math.min(maxUsd, Math.floor(limits.maxSizeShareOfPool * liquidity)) : minUsd
        }
      } catch {}
      if (expired) return null
      cap = Math.max(minUsd, cap)

      let lo = null
      let hi = null
      let capReached = false
      for (let size = cap; ; size = Math.max(minUsd, Math.floor(size / ladderFactor))) {
        const result = await run(size)
        if (!result) return null
        if (result.verdict === 'unknown') return unknownAnswer(summarize(output), result)
        if (result.verdict === 'go') { lo = result; break }
        hi = result
        // A pool too thin or idle, a honeypot, a paused mint or stale data fails every size alike: no smaller size can go.
        const failing = result.reasons.filter((item) => item.severity === 'block' || item.severity === 'no_go')
        if (failing.length && failing.every((item) => SIZE_INDEPENDENT.has(item.code))) break
        if (size === minUsd) break
      }
      // A go at the pool cap: one size above it shows which check stops the next dollar.
      if (lo && !hi && lo.size_usd < maxUsd && tried.length < maxChecks) {
        const result = await run(lo.size_usd + 1)
        if (!result) return null
        if (result.verdict === 'unknown') return unknownAnswer(summarize(output), result)
        // The check picks its pool the same way, so this go should not happen; if the pool data differs it can. Then
        // the search stops at the cap it set itself and says so, instead of calling the cap the largest size.
        if (result.verdict === 'go') { lo = result; capReached = true } else hi = result
      }
      while (lo && hi && tried.length < maxChecks && hi.size_usd / lo.size_usd > precision && hi.size_usd - lo.size_usd > 1) {
        const mid = Math.floor(Math.sqrt(lo.size_usd * hi.size_usd))
        if (mid <= lo.size_usd || mid >= hi.size_usd) break
        const result = await run(mid)
        if (!result) return null
        if (result.verdict === 'unknown') return unknownAnswer(summarize(output), result)
        if (result.verdict === 'go') lo = result
        else hi = result
      }

      summarize(output)
      const failMain = hi ? mainReason(hi.reasons, hi.verdict) : null
      output.limiting_check = hi ? (Object.hasOwn(LIMITING_CHECKS, failMain?.code ?? '') ? LIMITING_CHECKS[failMain.code] : 'other') : capReached ? 'cap' : 'size_limit'
      output.first_fail = hi ? { size_usd: hi.size_usd, verdict: hi.verdict, answer: hi.answer } : null
      output.reasons = hi ? hi.reasons.map((item) => ({ ...item })) : lo.reasons.map((item) => ({ ...item }))
      const because = failMain ? lowerFirst(failMain.text.replace(/\.$/, '')) : ''
      if (!lo) {
        output.outcome = 'none'
        output.answer = hi.size_usd === SIZE_SEARCH.minUsd
          ? `None: no safe size; even a ${answerDollars(hi.size_usd)} ${side} answers ${hi.verdict} because ${because}.`
          : `None: no safe size; a ${answerDollars(hi.size_usd)} ${side} answers ${hi.verdict} because ${because}, and that check does not depend on size.`
        return output
      }
      output.outcome = 'found'
      output.max_go_usd = lo.size_usd
      const warnings = lo.reasons.filter((item) => item.severity === 'warn')
      const warned = warnings.length ? ` (with ${warnings.length} warning${warnings.length === 1 ? '' : 's'}: ${warnings.map((item) => WARNING_LABELS[item.code] || lowerFirst(item.text.replace(/\.$/, ''))).join('; ')})` : ''
      const recheck = ' This is not a go to send: check your exact size with check_trade before sending.'
      const found = `Found: ${answerDollars(lo.size_usd)} is the largest ${side} found to answer go${warned}`
      output.answer = hi
        ? `${found}; at ${answerDollars(hi.size_usd)} it answers ${hi.verdict} because ${because}.${recheck}`
        : capReached
          ? `${found}; the search stopped at its cap of 2% of the deepest dollar pool it read, so larger sizes were not tried.${recheck}`
          : `${found}, and it is the largest size check_trade accepts.${recheck}`
      return output
    }

    const deadline = new Promise((resolve) => {
      timer = setTimeout(() => {
        expired = true
        controller.abort()
        const output = summarize(base())
        output.reasons = [reason('check_timeout', 'unknown', 'The size search exceeded its deadline.')]
        output.answer = 'Unknown: no size is given because the size search exceeded its deadline.'
        resolve(output)
      }, sizeTimeoutMs)
    })
    const execution = search().catch(() => {
      console.error('trade guard size search failed')
      const output = summarize(base())
      output.reasons = [reason('internal_error', 'unknown', 'The guard hit an internal error.')]
      output.answer = 'Unknown: no size is given because the guard hit an internal error.'
      return output
    })
    const response = Promise.race([execution.then((output) => output || new Promise(() => {})), deadline])
      .then(async (output) => {
        clearTimeout(timer)
        if (replayAt && typeof output.answer === 'string') output.answer = output.answer.replace(/\.$/, '') + ` (replay of data recorded ${replayAt})`
        if (ledger?.append) {
          try {
            const ledgerResult = await ledger.append({
              at: output.checked_at,
              tool: 'max_safe_size',
              input: { token, side, size_usd: null, wallet_given: false },
              outcome: output.outcome,
              max_go_usd: output.max_go_usd,
              checks: tried.length,
              reason_codes: output.reasons.map((item) => item.code),
              gap_pct: null,
              market_price_usd: output.market.price_usd,
              exec_price_usd: null,
              via,
              data_time: output.data_time,
              data_age_s: output.data_age_s,
              sources: output.sources
            })
            if (ledgerResult?.ledger_error) output.ledger_error = ledgerResult.ledger_error
          } catch {
            output.ledger_error = 'ledger_write_failed'
          }
        }
        return output
      })
    response.settled = execution.then(() => undefined, () => undefined)
    return response
  }

  return { checkTrade, maxSafeSize }
}
