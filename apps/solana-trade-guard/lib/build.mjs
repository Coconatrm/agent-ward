import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJupiter } from '../../solana-common/lib/jupiter.mjs'
import { createClient, planFromEnv } from '../../solana-premium-desk/lib/coingecko.mjs'
import { createSolana, PUBLIC_RPC } from '../../solana-premium-desk/lib/solana-mint.mjs'
import { createGuard } from './guard.mjs'
import { createLedger } from './ledger.mjs'
import { createReplayer } from './replay.mjs'

const DEFAULT_HERE = fileURLToPath(new URL('..', import.meta.url))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
export const PUBLIC_COINGECKO_PACE_MS = 2_100
export const PROVIDER_KEY_VARS = Object.freeze([
  'COINGECKO_API_KEY_HACKATHON',
  'COINGECKO_API_KEY',
  'COINGECKO_PLAN',
  'JUPITER_API_KEY',
  'SOLANA_RPC_URL'
])

export function keylessProviderEnv(env = {}) {
  const clean = { ...env }
  for (const name of PROVIDER_KEY_VARS) delete clean[name]
  return clean
}

export function guardModeFromEnv(env = {}) {
  const value = env.GUARD_MODE
  if (value == null) return 'live'
  if (value === 'live' || value === 'replay') return value
  throw new TypeError('Invalid GUARD_MODE: expected live or replay')
}

export function createRuntime({
  env = process.env,
  mode = guardModeFromEnv(env),
  here = DEFAULT_HERE,
  fixturesDir = path.join(here, 'fixtures'),
  fetchImpl = fetch,
  now = Date.now,
  sleepImpl = sleep,
  ledger = null
} = {}) {
  if (mode !== 'live' && mode !== 'replay') throw new TypeError('Invalid mode: expected live or replay')
  const providerEnv = mode === 'replay' ? keylessProviderEnv(env) : env
  const providerFetch = mode === 'replay' ? createReplayer({ dir: fixturesDir, now }) : fetchImpl
  const clock = mode === 'replay' ? providerFetch.now : now
  const recordedAt = mode === 'replay' ? providerFetch.recorded_at : null
  const rpcUrl = mode === 'replay' ? PUBLIC_RPC : (providerEnv.SOLANA_RPC_URL || PUBLIC_RPC)
  const replaySleep = async () => {}
  const livePublic = mode === 'live' && planFromEnv(providerEnv).name === 'public'
  const cg = createClient({
    env: providerEnv,
    fetchImpl: providerFetch,
    sleepImpl: mode === 'replay' ? replaySleep : sleepImpl,
    now: clock,
    ...(mode === 'replay' ? { paceMs: 0 } : livePublic ? { paceMs: PUBLIC_COINGECKO_PACE_MS } : {})
  })
  const jupiter = createJupiter({ env: providerEnv, fetchImpl: providerFetch, now: clock, sleepImpl: mode === 'replay' ? replaySleep : sleepImpl })
  const solana = createSolana({ env: providerEnv, fetchImpl: providerFetch })
  const runtimeLedger = ledger || createLedger({ dir: env.GUARD_DATA_DIR || path.join(here, 'data'), now: clock, env })
  const guard = createGuard({
    cg,
    jupiter,
    solana,
    ledger: runtimeLedger,
    now: clock,
    mode,
    recordedAt,
    rpcUrl,
    fetchImpl: providerFetch,
    env: providerEnv
  })

  return { mode, recordedAt, now: clock, fetchImpl: providerFetch, providerEnv, rpcUrl, cg, jupiter, solana, ledger: runtimeLedger, guard }
}
