import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRuntime, guardModeFromEnv, PUBLIC_COINGECKO_PACE_MS } from '../lib/build.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const HERE = fileURLToPath(new URL('.', import.meta.url))
const root = await mkdtemp(join(HERE, 'tmp-build-'))
const ledger = { append() {} }
const okFetch = async () => new Response('{}', { status: 200 })

try {
  console.log('mode validation')
  check('unset mode is live', guardModeFromEnv({}) === 'live')
  check('explicit live mode is live', guardModeFromEnv({ GUARD_MODE: 'live' }) === 'live')
  check('explicit replay mode is replay', guardModeFromEnv({ GUARD_MODE: 'replay' }) === 'replay')
  check('invalid mode throws a clear error', (() => {
    try { guardModeFromEnv({ GUARD_MODE: 'bad' }); return false } catch (error) { return error.message === 'Invalid GUARD_MODE: expected live or replay' }
  })())
  check('empty mode is invalid when explicitly set', (() => {
    try { guardModeFromEnv({ GUARD_MODE: '' }); return false } catch (error) { return error.message === 'Invalid GUARD_MODE: expected live or replay' }
  })())
  console.log('provider pacing')
  const liveSleeps = []
  const liveStarts = []
  let liveNow = 1_000
  const live = createRuntime({
    env: {},
    mode: 'live',
    here: root,
    fetchImpl: async () => { liveStarts.push(liveNow); return okFetch() },
    now: () => liveNow,
    sleepImpl: async (ms) => { liveSleeps.push(ms); liveNow += ms },
    ledger
  })
  const liveResults = await Promise.all([live.cg.onchain('/first'), live.cg.onchain('/second')])
  check('both concurrent public CoinGecko calls complete', liveResults.length === 2 && liveResults.every((result) => result.ok), JSON.stringify(liveResults))
  check('each concurrent public CoinGecko call is spaced by the 2100 ms pace', liveStarts.length === 2 && liveStarts[1] - liveStarts[0] === PUBLIC_COINGECKO_PACE_MS && liveSleeps.length === 1 && liveSleeps[0] === PUBLIC_COINGECKO_PACE_MS, JSON.stringify({ liveStarts, liveSleeps }))

  const retrySleeps = []
  const retrying = createRuntime({
    env: {},
    mode: 'live',
    here: root,
    fetchImpl: async () => new Response('{}', { status: 429 }),
    sleepImpl: async (ms) => { retrySleeps.push(ms) },
    ledger
  })
  const retryResult = await retrying.jupiter.quote({
    inputMint: '11111111111111111111111111111111',
    outputMint: 'SysvarRent111111111111111111111111111111111',
    amount: '1'
  })
  check('live Jupiter retry uses the injected sleep', retrySleeps.length === 1, JSON.stringify(retrySleeps))
  check('live Jupiter returns http_429 after the retry', retryResult.ok === false && retryResult.error === 'http_429', JSON.stringify(retryResult))

  const replaySleeps = []
  const replay = createRuntime({
    env: { GUARD_MODE: 'replay' },
    mode: 'replay',
    here: root,
    fixturesDir: join(root, 'missing-fixtures'),
    sleepImpl: async (ms) => { replaySleeps.push(ms) },
    ledger
  })
  await Promise.all([replay.cg.onchain('/first'), replay.cg.onchain('/second')])
  check('replay CoinGecko has zero pace and no real sleep', replaySleeps.length === 0, JSON.stringify(replaySleeps))
} finally {
  await rm(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const line of failures) console.log(line); process.exit(1) }
