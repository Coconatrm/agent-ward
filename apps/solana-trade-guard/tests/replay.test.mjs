import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '../../solana-premium-desk/lib/coingecko.mjs'
import { createSolana } from '../../solana-premium-desk/lib/solana-mint.mjs'
import { createGuard } from '../lib/guard.mjs'
import { createRecorder, createReplayer } from '../lib/replay.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const HERE = fileURLToPath(new URL('.', import.meta.url))
const dir = await mkdtemp(join(HERE, 'tmp-replay-'))
const SECRET = 'secret-value-that-must-not-reach-disk'
const AUTH_SECRET = 'bearer-value-that-must-not-reach-disk'
const TOKEN_SECRET = 'token-value-that-must-not-reach-disk'
const KEY_SECRET = 'key-value-that-must-not-reach-disk'
const COOKIE_SECRET = 'cookie-value-that-must-not-reach-disk'
const SET_COOKIE_SECRET = 'set-cookie-value-that-must-not-reach-disk'
const BASIC_SECRET = 'basic-value-that-must-not-reach-disk'
const SESSION_SECRET = 'session-value-that-must-not-reach-disk'
const SIGNATURE_SECRET = 'signature-value-that-must-not-reach-disk'
const EIGHT_CHARACTER_TOKEN = 'token123'
const SHORT_SECRET = '12'
const SHORT_CREDENTIAL = 'z7Q'

try {
  console.log('recorder secret handling')
  const fakeFetch = async () => new Response(JSON.stringify({ ok: true, amount: 1200000, amount_text: '1200000', echoed: [SECRET, AUTH_SECRET, BASIC_SECRET, SHORT_CREDENTIAL, TOKEN_SECRET, KEY_SECRET, COOKIE_SECRET, SET_COOKIE_SECRET, EIGHT_CHARACTER_TOKEN, SESSION_SECRET, SIGNATURE_SECRET] }), {
    status: 200,
    headers: { 'set-cookie': SET_COOKIE_SECRET, 'x-response-marker': 'not-recorded' }
  })
  const recorder = createRecorder({ fetchImpl: fakeFetch, dir, now: () => Date.parse('2026-12-12T12:00:00.000Z') })
  const response = await recorder('https://provider.invalid/v1/token?api_key=' + SECRET + '&session_id=' + SESSION_SECRET + '&signature=' + SIGNATURE_SECRET + '&safe=yes', {
    headers: {
      authorization: `Bearer ${AUTH_SECRET}`,
      'x-auth-basic': `Basic ${BASIC_SECRET}`,
      'x-auth-short': `Bearer ${SHORT_CREDENTIAL}`,
      'x-session-token': TOKEN_SECRET,
      'service-key-id': KEY_SECRET,
      cookie: COOKIE_SECRET,
      'set-cookie': SET_COOKIE_SECRET,
      'x-eight-token': EIGHT_CHARACTER_TOKEN,
      'x-short-key': SHORT_SECRET,
      'x-number-token': 1200000,
      accept: 'application/json'
    }
  })
  check('recorder returns the provider status', response.status === 200)
  const returned = JSON.stringify(await response.json())
  check('recorder scrubs long secret header values from returned response bodies', ![AUTH_SECRET, BASIC_SECRET, TOKEN_SECRET, KEY_SECRET, COOKIE_SECRET, SET_COOKIE_SECRET].some((secret) => returned.includes(secret)), returned)
  check('recorder scrubs an 8-character token from JSON string values', !returned.includes(EIGHT_CHARACTER_TOKEN) && returned.includes('"[redacted]"'), returned)
  check('a 2-character header value leaves JSON strings and numbers intact', returned.includes('"amount":1200000') && returned.includes('"amount_text":"1200000"'), returned)
  check('a non-string secret entry is ignored without throwing', response.status === 200 && returned.includes('1200000'), returned)
  const files = await readdir(dir)
  const disk = (await Promise.all(files.map((file) => readFile(join(dir, file), 'utf8')))).join('\n')
  check('no admitted query or header secret reaches any fixture file', ![SECRET, AUTH_SECRET, BASIC_SECRET, SHORT_CREDENTIAL, TOKEN_SECRET, KEY_SECRET, COOKIE_SECRET, SET_COOKIE_SECRET, EIGHT_CHARACTER_TOKEN, SESSION_SECRET, SIGNATURE_SECRET].some((secret) => disk.includes(secret)), disk)
  check('response headers are never stored', !disk.includes('x-response-marker') && !disk.includes('set-cookie'), disk)
  check('all sensitive-name query parameters are omitted', !disk.includes('api_key') && !disk.includes('session_id') && !disk.includes('signature=') && disk.includes('safe=yes'))
  check('bare Bearer and Basic credentials are scrubbed regardless of length', !returned.includes(AUTH_SECRET) && !returned.includes(BASIC_SECRET) && !returned.includes(SHORT_CREDENTIAL))
  check('recording time is written to the index', disk.includes('2026-12-12T12:00:00.000Z'))

  console.log('text body secret handling')
  const textDir = await mkdtemp(join(HERE, 'tmp-replay-text-'))
  try {
    const textRecorder = createRecorder({
      fetchImpl: async () => new Response(`${EIGHT_CHARACTER_TOKEN}|1200000`, { status: 200 }),
      dir: textDir
    })
    const textResponse = await textRecorder('https://provider.invalid/v1/text', {
      headers: {
        'x-eight-token': EIGHT_CHARACTER_TOKEN,
        'x-short-key': SHORT_SECRET,
        'x-number-token': 1200000
      }
    })
    const text = await textResponse.text()
    check('recorder scrubs an 8-character token from a text body', text === '[redacted]|1200000', text)
    check('a 2-character header value leaves a text body amount intact', text.includes('1200000'), text)
    const textFiles = await readdir(textDir)
    const textDisk = (await Promise.all(textFiles.map((file) => readFile(join(textDir, file), 'utf8')))).join('\n')
    check('scrubbed text fixtures omit the admitted token', !textDisk.includes(EIGHT_CHARACTER_TOKEN) && textDisk.includes('1200000'), textDisk)
  } finally {
    await rm(textDir, { recursive: true, force: true })
  }

  console.log('ASCII fixture encoding')
  const asciiDir = await mkdtemp(join(HERE, 'tmp-replay-ascii-'))
  try {
    const specialBody = {
      cyrillic: String.fromCodePoint(0x041f, 0x0440, 0x0438, 0x0432, 0x0435, 0x0442),
      dash: String.fromCodePoint(0x2014),
      emoji: String.fromCodePoint(0x1f680)
    }
    const providerBody = JSON.stringify(specialBody)
    const asciiRecorder = createRecorder({
      fetchImpl: async () => new Response(providerBody, { status: 200 }),
      dir: asciiDir
    })
    const recordedResponse = await asciiRecorder('https://provider.invalid/v1/special')
    const asciiReplayer = createReplayer({ dir: asciiDir })
    const replayedResponse = await asciiReplayer('https://provider.invalid/v1/special')
    check('record and replay preserve the provider body byte for byte as data', await recordedResponse.text() === providerBody && await replayedResponse.text() === providerBody)
    const asciiFiles = await readdir(asciiDir)
    const fixtureBytes = await Promise.all(asciiFiles.map((file) => readFile(join(asciiDir, file))))
    check('recorded fixture files contain ASCII bytes only', fixtureBytes.every((bytes) => bytes.every((byte) => byte <= 0x7e)))
  } finally {
    await rm(asciiDir, { recursive: true, force: true })
  }

  console.log('CoinGecko path normalization')
  const keyedToPublicDir = await mkdtemp(join(HERE, 'tmp-replay-keyed-'))
  const publicToKeyedDir = await mkdtemp(join(HERE, 'tmp-replay-public-'))
  try {
    const keyedRecorder = createRecorder({ fetchImpl: async () => new Response(JSON.stringify({ direction: 'keyed-to-public' }), { status: 200 }), dir: keyedToPublicDir })
    await keyedRecorder('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/X?include=top_pools', { headers: { 'x-cg-pro-api-key': SECRET } })
    const publicReplay = createReplayer({ dir: keyedToPublicDir })
    const publicResponse = await publicReplay('https://api.geckoterminal.com/api/v2/networks/solana/tokens/X?include=top_pools')
    check('keyed CoinGecko recording replays for keyless GeckoTerminal', publicResponse.status === 200 && (await publicResponse.json()).direction === 'keyed-to-public')

    const publicRecorder = createRecorder({ fetchImpl: async () => new Response(JSON.stringify({ direction: 'public-to-keyed' }), { status: 200 }), dir: publicToKeyedDir })
    await publicRecorder('https://api.geckoterminal.com/api/v2/networks/solana/tokens/Y')
    const keyedReplay = createReplayer({ dir: publicToKeyedDir })
    const keyedResponse = await keyedReplay('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/Y', { headers: { 'x-cg-pro-api-key': SECRET } })
    check('keyless GeckoTerminal recording replays for keyed CoinGecko', keyedResponse.status === 200 && (await keyedResponse.json()).direction === 'public-to-keyed')
  } finally {
    await rm(keyedToPublicDir, { recursive: true, force: true })
    await rm(publicToKeyedDir, { recursive: true, force: true })
  }

  console.log('unknown replay request')
  const replayer = createReplayer({ dir })
  const unknown = await replayer('https://provider.invalid/not-recorded')
  check('unknown fixture returns status 599', unknown.status === 599)
  check('unknown fixture body names not_recorded', (await unknown.json()).error === 'not_recorded')

  const cg = createClient({ env: {}, fetchImpl: replayer, sleepImpl: async () => {}, now: replayer.now, paceMs: 0 })
  const solana = createSolana({ env: {}, fetchImpl: replayer })
  const guard = createGuard({
    cg,
    solana,
    jupiter: {},
    fetchImpl: replayer,
    now: replayer.now,
    mode: 'replay',
    recordedAt: replayer.recorded_at,
    rpcUrl: 'https://rpc.invalid'
  })
  const result = await guard.checkTrade({ token: '11111111111111111111111111111111', side: 'buy', size_usd: 100 })
  check('unrecorded provider calls make the guard unknown', result.verdict === 'unknown', result.verdict)
  check('replay result is labeled replay', result.mode === 'replay' && result.answer.includes('(replay of data recorded 2026-12-12T12:00:00.000Z)'))
  check('replay clock prevents stale fixture data', !result.reasons.some((reason) => reason.code === 'stale_data'))
} finally {
  await rm(dir, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const line of failures) console.log(line); process.exit(1) }
