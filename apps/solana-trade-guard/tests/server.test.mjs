import http from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRecorder } from '../lib/replay.mjs'
import { createGuardServer, listenGuardServer } from '../server.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const HERE = fileURLToPath(new URL('.', import.meta.url))
const root = await mkdtemp(join(HERE, 'tmp-server-'))
const fixturesDir = join(root, 'fixtures')
const dataDir = join(root, 'data')
const RECORDED_AT = '2026-12-12T12:00:00.000Z'
const TOKEN = '11111111111111111111111111111111'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const SECRET = 'S3CRETVALUE'

function bodyFor(url, options = {}) {
  const parsed = new URL(url)
  if (parsed.pathname.endsWith('/info')) {
    return { data: { attributes: { gt_score: 90, mint_authority: 'no', freeze_authority: 'no', is_honeypot: 'no' } } }
  }
  if (parsed.pathname.endsWith('/pools')) {
    return {
      data: [{
        attributes: { address: 'Pool1111111111111111111111111111111111111', reserve_in_usd: '1000000', transactions: { h24: { buys: 10, sells: 10 } } },
        relationships: {
          base_token: { data: { id: `solana_${TOKEN}` } },
          quote_token: { data: { id: `solana_${USDC}` } },
          dex: { data: { id: 'fake-dex' } }
        }
      }]
    }
  }
  if (parsed.pathname.endsWith('/quote')) {
    return {
      inputMint: USDC,
      outputMint: TOKEN,
      inAmount: '100000000',
      outAmount: '10000000',
      otherAmountThreshold: '9900000',
      priceImpactPct: '0',
      routePlan: [{ swapInfo: { label: 'Fake AMM', ammKey: TOKEN, inputMint: USDC, outputMint: TOKEN }, percent: 100 }],
      contextSlot: 1
    }
  }
  if (parsed.pathname === '/' && options.method === 'POST') {
    return {
      jsonrpc: '2.0',
      id: 1,
      result: {
        value: [{
          owner: 'TokenProgram111111111111111111111111111111',
          data: { parsed: { info: { decimals: 6, supply: '1000000000', mintAuthority: null, freezeAuthority: null, extensions: [] } } }
        }]
      }
    }
  }
  return { data: { attributes: { symbol: 'TEST', name: 'Test Token', decimals: 6, price_usd: '10' } } }
}

const fakeFetch = async (url, options = {}) => new Response(JSON.stringify(bodyFor(url, options)), { status: 200 })
const record = createRecorder({ fetchImpl: fakeFetch, dir: fixturesDir, now: () => Date.parse(RECORDED_AT) })

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `http://127.0.0.1:${server.address().port}`
}

async function close(server) {
  server.close()
  await once(server, 'close')
}

function oversizedPost(base) {
  return new Promise((resolve, reject) => {
    const target = new URL('/mcp', base)
    const agent = new http.Agent({ keepAlive: true })
    let socket = null
    let responseStarted = false
    const req = http.request({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname,
      method: 'POST',
      agent,
      headers: { 'content-type': 'application/json' }
    })
    req.on('socket', (value) => { socket = value })
    req.on('response', (res) => {
      responseStarted = true
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const finish = () => {
          agent.destroy()
          resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8'), socketDestroyed: socket?.destroyed === true })
        }
        if (socket?.destroyed) finish()
        else socket?.once('close', finish)
      })
    })
    req.on('error', (error) => { if (!responseStarted) { agent.destroy(); reject(error) } })
    req.end('x'.repeat(64 * 1024 + 1))
  })
}

try {
  console.log('record fake provider fixtures')
  await record(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${TOKEN}`, { headers: { accept: 'application/json' } })
  await record(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${TOKEN}/info`, { headers: { accept: 'application/json' } })
  await record(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${TOKEN}/pools?page=1`, { headers: { accept: 'application/json' } })
  await record('https://api.mainnet-beta.solana.com', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [[TOKEN], { encoding: 'jsonParsed' }] })
  })
  await record(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${TOKEN === USDC ? TOKEN : USDC}&outputMint=${TOKEN}&amount=100000000&slippageBps=50&swapMode=ExactIn`, { method: 'GET', headers: {} })

  const defaultServer = createGuardServer({ env: {}, fetchImpl: fakeFetch })
  check('no GUARD_MODE selects live mode', defaultServer.guardMode === 'live')
  check('invalid GUARD_MODE fails fast', (() => {
    try { createGuardServer({ env: { GUARD_MODE: 'invalid' }, fetchImpl: fakeFetch }); return false } catch (error) { return error.message === 'Invalid GUARD_MODE: expected live or replay' }
  })())

  const server = createGuardServer({
    env: {
      GUARD_MODE: 'replay',
      GUARD_DATA_DIR: dataDir,
      COINGECKO_API_KEY_HACKATHON: SECRET,
      COINGECKO_API_KEY: SECRET,
      COINGECKO_PLAN: 'demo',
      JUPITER_API_KEY: SECRET,
      SOLANA_RPC_URL: 'https://keyed-rpc.invalid'
    },
    fixturesDir
  })
  const base = await listen(server)
  try {
    console.log('HTTP API')
    const html404 = await fetch(base + '/no-such-page', { headers: { accept: 'text/html' } })
    const html404Body = await html404.text()
    check('a mistyped page address from a browser is an HTML 404 with a way home', html404.status === 404 && html404.headers.get('content-type').startsWith('text/html') && html404Body.includes('href="/"') && html404.headers.get('content-security-policy').includes("script-src 'self'"))
    const mcpPage = await fetch(base + '/mcp', { headers: { accept: 'text/html,application/xhtml+xml' } })
    const mcpPageBody = await mcpPage.text()
    check('/mcp opened in a browser explains itself', mcpPage.status === 200 && mcpPage.headers.get('content-type').startsWith('text/html') && mcpPageBody.includes('check_trade') && mcpPageBody.includes('mcpServers'))
    const mcpGet = await fetch(base + '/mcp', { headers: { accept: 'text/event-stream' } })
    check('an MCP client GET on /mcp still gets 405', mcpGet.status === 405)
    const json404 = await fetch(base + '/no-such-page')
    check('the same address without text/html stays JSON', json404.status === 404 && json404.headers.get('content-type').startsWith('application/json'))
    const api404 = await fetch(base + '/api/no-such', { headers: { accept: 'text/html' } })
    check('an unknown API path stays JSON even from a browser', api404.status === 404 && api404.headers.get('content-type').startsWith('application/json'))
    const healthText = await (await fetch(base + '/api/health')).text()
    const health = JSON.parse(healthText)
    check('health reports replay mode and recording time', health.ok === true && health.mode === 'replay' && health.recorded_at === RECORDED_AT)
    check('replay always reports the public CoinGecko plan', health.plan === 'public')
    const checkedText = await (await fetch(base + `/api/check?token=${TOKEN}&side=buy&size_usd=100`)).text()
    const checked = JSON.parse(checkedText)
    check('GET check uses recorded fixtures', checked.verdict === 'go', JSON.stringify(checked.reasons))
    check('GET check is labeled replay', checked.mode === 'replay' && checked.answer.includes(`(replay of data recorded ${RECORDED_AT})`))
    const malformedResponse = await fetch(base + '/api/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })
    const malformed = await malformedResponse.json()
    check('malformed check JSON returns 400 with an answer', malformedResponse.status === 400 && malformed.answer.startsWith('Unknown:'))

    console.log('HTTP MCP')
    const mcpResponse = await fetch(base + '/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'check_trade', arguments: { token: TOKEN, side: 'buy', size_usd: 100 } } })
    })
    const mcpText = await mcpResponse.text()
    const mcp = JSON.parse(mcpText)
    check('MCP tool call returns structured replay result', mcp.result.structuredContent.mode === 'replay' && mcp.result.structuredContent.verdict === 'go')
    check('MCP text carries replay mode', mcp.result.content[0].text.startsWith('Go:') && mcp.result.content[0].text.includes('"mode":"replay"'))
    check('fake key is absent from health, check, and MCP responses', ![healthText, checkedText, mcpText].some((text) => text.includes(SECRET)))

    const notificationResponse = await fetch(base + '/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'check_trade', arguments: { token: TOKEN, side: 'buy', size_usd: 100 } } })
    })
    check('HTTP tool notification returns 202 with an empty body', notificationResponse.status === 202 && await notificationResponse.text() === '')

    const oversized = await oversizedPost(base)
    check('oversized request returns 413 before the socket is destroyed', oversized.status === 413 && JSON.parse(oversized.body).error === 'request_too_large' && oversized.socketDestroyed, oversized.body)
  } finally {
    await close(server)
  }

  const failingServer = createGuardServer({
    env: {},
    guard: { async checkTrade() { throw new Error('test failure') } }
  })
  const failingBase = await listen(failingServer)
  const errorLines = []
  const originalConsoleError = console.error
  console.error = (text) => { errorLines.push(String(text)) }
  try {
    const failedGetResponse = await fetch(failingBase + `/api/check?token=${TOKEN}&side=buy&size_usd=100`)
    const failedGet = await failedGetResponse.json()
    check('throwing GET check returns the safe unknown response', failedGetResponse.status === 200 && failedGet.verdict === 'unknown' && failedGet.answer === 'Unknown: the guard hit an internal error, so this trade was not checked.')
    const failedPostResponse = await fetch(failingBase + '/api/check', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN, side: 'buy', size_usd: 100 })
    })
    const failedPost = await failedPostResponse.json()
    check('throwing POST check returns the safe unknown response', failedPostResponse.status === 200 && failedPost.verdict === 'unknown' && failedPost.answer === 'Unknown: the guard hit an internal error, so this trade was not checked.')
    check('check failures log short lines without raw error text', errorLines.length === 2 && errorLines.every((line) => line === 'trade guard check failed' && !line.includes('test failure')), JSON.stringify(errorLines))
    const failedResponse = await fetch(failingBase + '/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'check_trade', arguments: { token: TOKEN, side: 'buy', size_usd: 100 } } })
    })
    const failed = await failedResponse.json()
    check('HTTP MCP exception returns JSON-RPC internal error with status 200', failedResponse.status === 200 && failed.jsonrpc === '2.0' && failed.id === 11 && failed.error?.code === -32603 && failed.error?.message === 'internal error')
  } finally {
    console.error = originalConsoleError
    await close(failingServer)
  }

  console.log('deadline gate and MCP limits')
  let settleCheck
  let heldCalls = 0
  const heldServer = createGuardServer({
    env: { GUARD_MAX_CONCURRENT: '1' },
    guard: {
      checkTrade() {
        heldCalls++
        const task = Promise.resolve({ verdict: 'unknown', answer: 'Unknown: deadline answer.' })
        if (heldCalls === 1) task.settled = new Promise((resolve) => { settleCheck = resolve })
        return task
      }
    }
  })
  const heldBase = await listen(heldServer)
  try {
    const first = await fetch(heldBase + `/api/check?token=${TOKEN}&side=buy&size_usd=100`)
    check('deadline response is returned while its gate slot stays held', first.status === 200 && (await first.json()).verdict === 'unknown')
    const busy = await fetch(heldBase + `/api/check?token=${TOKEN}&side=buy&size_usd=100`)
    check('a timed-out underlying check still occupies the gate', busy.status === 503 && (await busy.json()).error === 'busy')
    settleCheck()
    await new Promise((resolve) => setImmediate(resolve))
    const after = await fetch(heldBase + `/api/check?token=${TOKEN}&side=buy&size_usd=100`)
    check('the gate slot releases after underlying settlement', after.status === 200 && heldCalls === 2)
  } finally {
    await close(heldServer)
  }

  const batchServer = createGuardServer({
    env: { GUARD_RATE_PER_MIN: '2' },
    guard: { async checkTrade() { return { verdict: 'go', answer: 'Go: fake check.' } } }
  })
  const batchBase = await listen(batchServer)
  try {
    const batch = Array.from({ length: 3 }, (_, index) => ({ id: index + 1, method: 'tools/call' }))
    const response = await fetch(batchBase + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(batch) })
    const errors = await response.json()
    check('an MCP batch with multiple tool calls is refused per item', response.status === 200 && Array.isArray(errors) && errors.length === 3 && errors.every((item, index) => item.id === index + 1 && item.error?.code === -32600 && item.error?.message === 'one tools/call per request'))
    const withNote = [...batch, { method: 'notifications/initialized' }]
    const noted = await (await fetch(batchBase + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(withNote) })).json()
    check('a refused batch answers no notification', Array.isArray(noted) && noted.length === 3 && noted.every((item) => item.id != null))
  } finally {
    await close(batchServer)
  }

  const batchRateServer = createGuardServer({
    env: { GUARD_RATE_PER_MIN: '1' },
    guard: { async checkTrade() { return { verdict: 'go', answer: 'Go: fake check.' } } }
  })
  const batchRateBase = await listen(batchRateServer)
  try {
    const batch = [{ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'check_trade', arguments: { token: TOKEN, side: 'buy', size_usd: 100 } } }]
    await fetch(batchRateBase + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(batch) })
    const response = await fetch(batchRateBase + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(batch) })
    const errors = await response.json()
    check('an MCP batch rate-limit answer is an error array', response.status === 429 && Array.isArray(errors) && errors.length === 1 && errors[0].id === 9 && errors[0].error?.message === 'rate limited')
  } finally {
    await close(batchRateServer)
  }

  const envelopeServer = createGuardServer({
    env: { GUARD_RATE_PER_MIN: '1' },
    guard: { async checkTrade() { return { verdict: 'go', answer: 'Go: fake check.' } } }
  })
  const envelopeBase = await listen(envelopeServer)
  try {
    const malformedTool = { id: 1, method: 'tools/call' }
    const first = await fetch(envelopeBase + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(malformedTool) })
    const second = await fetch(envelopeBase + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(malformedTool) })
    check('tools/call is rate limited even without a jsonrpc field', (await first.json()).error?.code === -32600 && (await second.json()).error?.message === 'rate limited')
  } finally {
    await close(envelopeServer)
  }

  console.log('errors after startup')
  const listeningServer = createGuardServer({ env: {}, fetchImpl: fakeFetch })
  const serverErrors = []
  const serverLogs = []
  const exitCodeBeforeServerError = process.exitCode
  listenGuardServer(listeningServer, {
    port: 0,
    host: '127.0.0.1',
    log: (line) => { serverLogs.push(line) },
    writeError: (line) => { serverErrors.push(line) }
  })
  await once(listeningServer, 'listening')
  try {
    const laterError = new Error('later failure')
    laterError.code = 'ELATER'
    listeningServer.emit('error', laterError)
    check('a later server error uses the server error message', serverErrors.length === 1 && serverErrors[0] === 'trade guard server error: ELATER', JSON.stringify(serverErrors))
    check('a later server error does not change the process exit code', process.exitCode === exitCodeBeforeServerError, String(process.exitCode))
    check('successful listening logs the server address once', serverLogs.length === 1 && serverLogs[0].includes('trade guard on http://127.0.0.1:0'))
  } finally {
    await close(listeningServer)
  }

  console.log('startup errors')
  const occupiedServer = createGuardServer({ env: {}, fetchImpl: fakeFetch })
  await listen(occupiedServer)
  const occupiedPort = occupiedServer.address().port
  const conflictingServer = createGuardServer({ env: {}, fetchImpl: fakeFetch })
  const startupErrors = []
  const previousExitCode = process.exitCode
  try {
    listenGuardServer(conflictingServer, {
      port: occupiedPort,
      host: '127.0.0.1',
      log: () => {},
      writeError: (line) => { startupErrors.push(line) }
    })
    await once(conflictingServer, 'error')
    check('a duplicate listen prints one clear EADDRINUSE line', startupErrors.length === 1 && startupErrors[0] === 'trade guard startup failed: EADDRINUSE', JSON.stringify(startupErrors))
    check('a duplicate listen sets the process exit code', process.exitCode === 1, String(process.exitCode))
  } finally {
    process.exitCode = previousExitCode
    await close(occupiedServer)
  }
} finally {
  await rm(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const line of failures) console.log(line); process.exit(1) }
