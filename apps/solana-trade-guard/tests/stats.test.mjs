// apps/solana-trade-guard/tests/stats.test.mjs: the live counter (/api/stats) and who-asked in the ledger.
//
// Run: node apps/solana-trade-guard/tests/stats.test.mjs

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLedger, savedFromRow } from '../lib/ledger.mjs'
import { createGuardServer } from '../server.mjs'
import '../public/saved.js'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const HERE = fileURLToPath(new URL('.', import.meta.url))
const NOW = Date.parse('2026-12-15T10:00:00.000Z')
const T = '11111111111111111111111111111111'
const row = (o) => ({ at: '2026-12-15T09:00:00.000Z', input: { token: T, side: 'buy', size_usd: 1000, wallet_given: false }, verdict: 'go', reason_codes: [], gap_pct: 0, market_price_usd: 1, exec_price_usd: 1, data_time: null, data_age_s: null, sources: [], ...o })

const dir = await mkdtemp(join(HERE, 'tmp-stats-'))
try {
  console.log('saved dollars match the page formula')
  const cases = [
    row({ verdict: 'block', exec_price_usd: 1.5, market_price_usd: 1, input: { token: T, side: 'buy', size_usd: 1_000_000 } }),
    row({ verdict: 'block', exec_price_usd: 0.9, market_price_usd: 1, input: { token: T, side: 'sell', size_usd: 10_000 } }),
    row({ verdict: 'no_go', exec_price_usd: 1.02, market_price_usd: 1 }),
    row({ verdict: 'block', exec_price_usd: null })
  ]
  for (const c of cases) {
    const page = globalThis.AgentWardSaved.savedUsd({ verdict: c.verdict, side: c.input.side, size_usd: c.input.size_usd, market: { price_usd: c.market_price_usd }, quote: { exec_price_usd: c.exec_price_usd } }) ?? 0
    check(`${c.verdict} ${c.input.side} ${c.input.size_usd}: ledger ${savedFromRow(c)} = page ${page}`, savedFromRow(c) === page)
  }

  console.log('summary splits agents from the page')
  const rows = [
    row({ via: 'mcp', verdict: 'block', exec_price_usd: 1.25, input: { token: T, side: 'buy', size_usd: 1000 } }),
    row({ via: 'http', verdict: 'go' }),
    row({ via: 'page', verdict: 'block', exec_price_usd: 2, input: { token: T, side: 'buy', size_usd: 1_000_000 } }),
    row({ at: '2026-12-14T08:00:00.000Z', verdict: 'block', exec_price_usd: undefined })
  ]
  await writeFile(join(dir, 'ledger-2026-12-14.jsonl'), JSON.stringify(rows[3]) + '\n')
  await writeFile(join(dir, 'ledger-2026-12-15.jsonl'), rows.slice(0, 3).map((r) => JSON.stringify(r)).join('\n') + '\nnot json\n')
  const ledger = createLedger({ dir, now: () => NOW })
  const s = await ledger.summary()
  check('agents: 2 checks, 1 blocked, $200 spared', s.agents.checks === 2 && s.agents.blocked === 1 && s.agents.saved_usd === 200, JSON.stringify(s.agents))
  check('page demo counted apart and never added to agents', s.page.checks === 1 && s.page.saved_usd === 500000)
  check('old rows without a channel are unattributed', s.unattributed.checks === 1 && s.unattributed.saved_usd === 0)
  check('since is the first row that says who asked', s.since === '2026-12-15T09:00:00.000Z')

  console.log('the ledger keeps via and the Jupiter price')
  const dir2 = await mkdtemp(join(HERE, 'tmp-stats-'))
  const l2 = createLedger({ dir: dir2, now: () => NOW })
  await l2.append({ input: { token: T, side: 'buy', size_usd: 5 }, verdict: 'go', exec_price_usd: 1.1, via: 'mcp' })
  await l2.append({ input: { token: T, side: 'buy', size_usd: 5 }, verdict: 'go', via: 'someone-else' })
  const [a, b] = await l2.tail(2)
  check('via and exec price stored', a.via === 'mcp' && a.exec_price_usd === 1.1)
  check('an unknown via is stored as null', b.via === null)
  await rm(dir2, { recursive: true, force: true })

  console.log('/api/stats and the page marker')
  const seen = []
  const server = createGuardServer({ env: { GUARD_DATA_DIR: dir }, now: () => NOW, guard: { async checkTrade(input, meta) { seen.push(meta?.via); return { verdict: 'go', answer: 'Go.' } } } })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  const st = await (await fetch(base + '/api/stats')).json()
  check('/api/stats answers from the ledger', st.available === true && st.agents.checks === 2)
  await fetch(base + `/api/check?token=${T}&side=buy&size_usd=10`, { headers: { 'x-agent-ward-client': 'page' } })
  await fetch(base + `/api/check?token=${T}&side=buy&size_usd=10`)
  await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_trade', arguments: { token: T, side: 'buy', size_usd: 10 } } }) })
  await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-agent-ward-client': 'page' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'check_trade', arguments: { token: T, side: 'buy', size_usd: 10 } } }) })
  check('page, http and mcp are told apart; a page-marked MCP call counts as the page', seen.join(',') === 'page,http,mcp,page', seen.join(','))
  server.close()
} finally {
  await rm(dir, { recursive: true, force: true })
}
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
