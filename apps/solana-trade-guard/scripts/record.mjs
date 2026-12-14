import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '../lib/build.mjs'
import { scanFixtures } from '../lib/fixture-scan.mjs'
import { createRecorder } from '../lib/replay.mjs'
import { removeJsonFixtures } from '../lib/fixture-cleanup.mjs'

const HERE = fileURLToPath(new URL('..', import.meta.url))
const fixturesDir = path.join(HERE, 'fixtures')

await mkdir(fixturesDir, { recursive: true })
await removeJsonFixtures(fixturesDir)

const env = { ...process.env }
delete env.JUPITER_API_KEY
delete env.SOLANA_RPC_URL
const fetchImpl = createRecorder({ fetchImpl: fetch, dir: fixturesDir })
const ledger = { async append() {} }
const { guard } = createRuntime({ env, mode: 'live', here: HERE, fetchImpl, ledger })
const messages = []

for (const text of process.argv.slice(2)) {
  const [token, side, sizeText, wallet] = text.split(':')
  try {
    const result = await guard.checkTrade({ token, side, size_usd: Number(sizeText), wallet: wallet || null })
    const codes = Array.isArray(result.reasons) ? result.reasons.map((reason) => reason.code).filter(Boolean) : []
    messages.push(`${result.verdict}: ${codes.join(',') || 'none'}`)
  } catch {
    messages.push('unknown: record_failed')
  }
}

const keys = [process.env.COINGECKO_API_KEY_HACKATHON, process.env.COINGECKO_API_KEY]
const scan = await scanFixtures(fixturesDir, { secrets: keys })
if (scan.keyFound) {
  await removeJsonFixtures(fixturesDir)
  console.error('key found in fixtures')
  process.exit(1)
}
if (scan.fileCount > 60 || scan.tooLarge.length > 0 || scan.unsafe.length > 0) {
  await removeJsonFixtures(fixturesDir)
  console.error('fixture scan failed')
  process.exit(1)
}
for (const message of messages) console.log(message)
