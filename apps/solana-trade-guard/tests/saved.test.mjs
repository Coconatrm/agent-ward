// The demo's saved amount: computed only from fields /api/check returns, and never a number when one is missing.
// Synthetic inputs only. No network.
//
// Run: node apps/solana-trade-guard/tests/saved.test.mjs

import fs from 'node:fs'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const source = fs.readFileSync(fileURLToPath(new URL('../public/saved.js', import.meta.url)), 'utf8')
const sandbox = {}
vm.runInNewContext(source, sandbox)
const { savedUsd, savedReason, dollars } = sandbox.AgentWardSaved

const blockedBuy = () => ({
  verdict: 'block', side: 'buy', size_usd: 1000,
  token: { symbol: 'TEST' },
  market: { price_usd: 100 },
  quote: { exec_price_usd: 125, gap_pct: 25 },
  answer: 'Blocked: synthetic.'
})

// utcTime and checksList
const S = sandbox.AgentWardSaved
check('utcTime: one format', S.utcTime('2026-12-14T14:16:25.030Z') === '2026-12-14 14:16:25 UTC')
check('utcTime: junk gives null', S.utcTime('yesterday') === null && S.utcTime(undefined) === null)
const thresholds = { noGoGapPct: 1, blockGapPct: 3, minPoolUsd: 10000, maxSizeShareOfPool: 0.02, maxDataAgeS: 300 }
const go = { size_usd: 1000, quote: { gap_pct: 0.344 }, pool: { dex: 'orca', liquidity_usd: 180904.53, tx_h24: 6416 }, security: { mint_authority: 'no', freeze_authority: 'no', permanent_delegate: null, paused: false }, mode: 'live', data_time: '2026-12-14T14:00:00.000Z', data_age_s: 0, thresholds }
const lines = S.checksList(go)
check('checksList: five measured lines for a full Go', lines.length === 5, JSON.stringify(lines))
check('checksList: every line within its limit is ok', lines.every((l) => l.ok))
check('checksList: price names the gap and both limits', /0\.344% worse/.test(lines[0].text) && /no go above 1%/.test(lines[0].text) && /blocked above 3%/.test(lines[0].text), lines[0].text)
check('checksList: pool names depth and trades', /\$180,905/.test(lines[1].text) && /6,416 trades/.test(lines[1].text), lines[1].text)
check('checksList: size share of pool', /0\.55% of that pool/.test(lines[2].text), lines[2].text)
check('checksList: mint facts', /mint authority none, freeze authority none/.test(lines[3].text))
check('checksList: a live check says its data was fetched live, with no age claim', /fetched live/.test(lines[4].text) && !/ s old/.test(lines[4].text))
{
  const replayLines = S.checksList({ ...go, mode: 'replay', data_age_s: 12 })
  check('checksList: a replay measures the recorded age against the limit', /12 s old/.test(replayLines[4].text) && /300 s/.test(replayLines[4].text))
}
const bad = S.checksList({ ...go, size_usd: 1000000, quote: { gap_pct: 27.7 }, security: { ...go.security, permanent_delegate: 'X' } })
check('checksList: past a limit is marked not ok', !bad[0].ok && !bad[2].ok && bad[1].ok, JSON.stringify(bad.map((l) => l.ok)))
check('checksList: a permanent delegate is disclosed, not a block', bad[3].ok && bad[3].warn && /not a block/.test(bad[3].text), JSON.stringify(bad[3]))
check('checksList: a paused mint is not ok', !S.checksList({ ...go, security: { ...go.security, paused: true } })[3].ok)
check('checksList: a clean mint has no warning', !lines[3].warn)
check('checksList: a better quote says better', /better/.test(S.checksList({ ...go, quote: { gap_pct: -0.2 } })[0].text))
check('checksList: missing numbers are left out, not guessed', S.checksList({ thresholds }).length === 0 && S.checksList(null).length === 0)
check('checksList: unknown mint facts are left out', S.checksList({ ...go, security: { mint_authority: 'unknown', freeze_authority: 'no' } }).length === 4)
{
  const idle = S.checksList({ ...go, pool: { dex: 'daos-fun', liquidity_usd: 1894988, tx_h24: 0 } })[1]
  check('checksList: a deep pool with no trade names the trade rule, not the depth', !idle.ok && /no trade in 24 h: blocked/.test(idle.text) && !/under \$10,000/.test(idle.text), idle.text)
  const thin = S.checksList({ ...go, pool: { dex: 'orca', liquidity_usd: 4000, tx_h24: 12 } })[1]
  check('checksList: a thin pool names the depth rule', !thin.ok && /under \$10,000: blocked/.test(thin.text), thin.text)
}

console.log('the amount')
check('a blocked buy loses size × (1 − market / exec)', savedUsd(blockedBuy()) === 200, String(savedUsd(blockedBuy())))
check('a blocked sell loses size × (1 − exec / market)', savedUsd({ ...blockedBuy(), side: 'sell', quote: { exec_price_usd: 80, gap_pct: 25 } }) === 200)
check('the amount is rounded down to whole dollars', savedUsd({ ...blockedBuy(), quote: { exec_price_usd: 300 } }) === 666)
check('a $1,000,000 buy at a 30% worse price saves $230,769', savedUsd({ ...blockedBuy(), size_usd: 1_000_000, quote: { exec_price_usd: 130 } }) === 230_769)

console.log('no number without the data')
const without = (mutate) => { const data = blockedBuy(); mutate(data); return savedUsd(data) }
check('verdict go gives no number', without((d) => { d.verdict = 'go' }) === null)
check('verdict no_go gives no number', without((d) => { d.verdict = 'no_go' }) === null)
check('verdict unknown gives no number', without((d) => { d.verdict = 'unknown' }) === null)
check('a missing verdict gives no number', without((d) => { delete d.verdict }) === null)
check('a missing market gives no number', without((d) => { delete d.market }) === null)
check('a null market price gives no number', without((d) => { d.market.price_usd = null }) === null)
check('a missing quote gives no number', without((d) => { delete d.quote }) === null)
check('a null exec price gives no number', without((d) => { d.quote.exec_price_usd = null }) === null)
check('a string price gives no number', without((d) => { d.quote.exec_price_usd = '125' }) === null)
check('a zero market price gives no number', without((d) => { d.market.price_usd = 0 }) === null)
check('a negative size gives no number', without((d) => { d.size_usd = -1000 }) === null)
check('a missing size gives no number', without((d) => { delete d.size_usd }) === null)
check('an infinite price gives no number', without((d) => { d.quote.exec_price_usd = Infinity }) === null)
check('an unknown side gives no number', without((d) => { d.side = 'swap' }) === null)
check('a block with a better-than-market quote gives no number', without((d) => { d.quote.exec_price_usd = 90 }) === null)
check('a block with the quote at market gives no number', without((d) => { d.quote.exec_price_usd = 100 }) === null)
check('a block with under a dollar of loss gives no number', without((d) => { d.quote.exec_price_usd = 100.05 }) === null)
check('null and non-object input give no number', savedUsd(null) === null && savedUsd(undefined) === null && savedUsd('block') === null)

console.log('the words')
check('dollars uses thousands separators', dollars(230769) === '$230,769')
check('the buy reason states paid and worth at market', savedReason(blockedBuy(), 200) === 'It would have paid $1,000 for TEST worth $800 at market. The Jupiter price is 25% worse than the CoinGecko market price.', savedReason(blockedBuy(), 200))
check('the reason drops the percent when gap_pct is missing', !savedReason({ ...blockedBuy(), quote: { exec_price_usd: 125 } }, 200).includes('%'))
check('the sell reason states worth and received', savedReason({ ...blockedBuy(), side: 'sell' }, 200).startsWith('It would have sold TEST worth $1,000 at market for $800.'))

{ // What a quote-only agent would have done, and which check caught it.
  const nc = sandbox.AgentWardSaved.naiveContrast
  const r = (code, severity) => ({ code, severity, text: 't' })
  const big = nc({ verdict: 'block', reasons: [r('quote_far_from_market', 'block'), r('mint_authority_live', 'warn')] })
  check('a block names the price check, not the warning', big?.caught === 'Caught by the Jupiter price against the CoinGecko market price.', big?.caught)
  check('a block says a quote-only agent would have sent it', big?.naive.includes('would have sent this swap'))
  const two = nc({ verdict: 'block', reasons: [r('quote_far_from_market', 'block'), r('pool_inactive', 'block')] })
  check('two checks are joined', two?.caught.includes('market price and the pool depth'), two?.caught)
  const unk = nc({ verdict: 'unknown', reasons: [r('token_not_found', 'unknown')] })
  check('unknown: missing data does not stop a quote', unk?.naive.includes('missing data') && unk.caught.includes('could not answer'))
  check('a clean go adds nothing', nc({ verdict: 'go', reasons: [] }) === null)
  const warned = nc({ verdict: 'go', reasons: [r('freeze_authority_live', 'warn'), r('permanent_delegate', 'warn')] })
  check('a go with warnings discloses the mint check once', warned?.caught === 'Agent Ward says go, and discloses what the mint read on Solana found.', warned?.caught)
  check('no verdict, no contrast', nc({}) === null && nc(null) === null)
  check('an unmapped code still gives a sentence', nc({ verdict: 'no_go', reasons: [r('something_new', 'no_go')] })?.caught === 'Caught by the guard\'s limits.')
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const failure of failures) console.log(failure); process.exit(1) }
