// apps/solana-trade-guard/tests/ledger.test.mjs: append-only decision ledger tests.
//
// Run: node apps/solana-trade-guard/tests/ledger.test.mjs

import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGuard } from '../lib/guard.mjs'
import { createLedger } from '../lib/ledger.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const NOW = Date.parse('2026-12-12T12:00:00.000Z')
const TOKEN = '11111111111111111111111111111111'
const WALLET = 'SysvarRent111111111111111111111111111111111'
const HERE = fileURLToPath(new URL('.', import.meta.url))
const dir = await mkdtemp(join(HERE, 'tmp-ledger-'))

try {
  console.log('append and tail')
  const ledger = createLedger({ dir, now: () => NOW })
  await ledger.append({
    input: { token: TOKEN, side: 'buy', size_usd: 25, wallet_given: true, wallet: WALLET },
    verdict: 'go',
    reason_codes: ['checked'],
    gap_pct: 0.1,
    market_price_usd: 10,
    data_time: '2026-12-12T11:59:59.000Z',
    data_age_s: 1,
    sources: [{ name: 'jupiter quote', endpoint: '/quote', fetched_at: '2026-12-12T11:59:59.000Z', ok: true }],
    headers: { authorization: 'not-for-disk' },
    raw: { body: 'not-for-disk' }
  })
  const rows = await ledger.tail(1)
  check('tail returns the appended row', rows.length === 1 && rows[0].verdict === 'go')
  check('wallet is reduced to a boolean', rows[0].input.wallet_given === true && !Object.hasOwn(rows[0].input, 'wallet'))
  check('source endpoint is omitted from the ledger', JSON.stringify(rows[0].sources) === JSON.stringify([{ name: 'jupiter quote', fetched_at: '2026-12-12T11:59:59.000Z', ok: true }]))
  const diskText = await readFile(join(dir, 'ledger-2026-12-12.jsonl'), 'utf8')
  check('ledger omits wallet address, headers, and raw bodies', !diskText.includes(WALLET) && !diskText.includes('authorization') && !diskText.includes('not-for-disk'))

  console.log('multi-day tail and invalid lines')
  await writeFile(join(dir, 'ledger-2026-12-11.jsonl'), JSON.stringify({ at: 'older', verdict: 'block' }) + '\nnot json\n', 'utf8')
  await appendFile(join(dir, 'ledger-2026-12-12.jsonl'), 'also not json\n', 'utf8')
  const multiDay = await ledger.tail(3)
  check('tail returns valid rows in chronological order across day files', JSON.stringify(multiDay.map((row) => row.at)) === JSON.stringify(['older', '2026-12-12T12:00:00.000Z']))
  check('tail skips invalid JSON lines', multiDay.length === 2 && multiDay.every((row) => row && typeof row === 'object'))

  console.log('guard integration')
  const guard = createGuard({ ledger, now: () => NOW })
  const bad = await guard.checkTrade({ token: 'bad', side: 'buy', size_usd: 25, wallet: WALLET })
  const afterBad = await ledger.tail(1)
  check('bad input is appended', bad.verdict === 'unknown' && afterBad[0].reason_codes.includes('bad_input'))
  check('bad input records zero provider sources', afterBad[0].sources.length === 0)

  const brokenLedger = { async append() { throw new Error('fake write failure') } }
  const guarded = createGuard({ ledger: brokenLedger, now: () => NOW })
  const result = await guarded.checkTrade({ token: 'bad', side: 'buy', size_usd: 25 })
  check('ledger write failure does not break checkTrade', result.verdict === 'unknown' && result.answer.startsWith('Unknown:'))
  check('ledger write failure is reported safely', result.ledger_error === 'ledger_write_failed')

  console.log('daily size cap')
  const cappedDir = join(dir, 'capped')
  await mkdir(cappedDir)
  const cappedFile = join(cappedDir, 'ledger-2026-12-12.jsonl')
  await writeFile(cappedFile, 'x'.repeat(1024), 'utf8')
  const capped = createLedger({ dir: cappedDir, now: () => NOW, env: { GUARD_LEDGER_MAX_MB: '0.0005' } })
  const full = await capped.append({ verdict: 'go' })
  check('ledger stops appending when the daily file is full', full.ledger_error === 'ledger_full' && (await readFile(cappedFile, 'utf8')).length === 1024)
  const fullGuard = createGuard({ ledger: capped, now: () => NOW })
  const fullResult = await fullGuard.checkTrade({ token: 'bad', side: 'buy', size_usd: 25 })
  check('a full ledger does not prevent a guard answer', fullResult.verdict === 'unknown' && fullResult.answer.startsWith('Unknown:'))
  check('a full ledger is reported as ledger_full', fullResult.ledger_error === 'ledger_full')
} finally {
  await rm(dir, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const line of failures) console.log(line); process.exit(1) }
