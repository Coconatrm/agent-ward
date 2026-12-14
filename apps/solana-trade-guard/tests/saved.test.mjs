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

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const failure of failures) console.log(failure); process.exit(1) }
