import net from 'node:net'
import { once } from 'node:events'
import { createGuardServer } from '../server.mjs'

let passed = 0, failed = 0
const failures = []
const check = (name, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + name); return }
  failed++; const line = '  FAIL ' + name + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const TOKEN = '11111111111111111111111111111111'
const toolBody = (id) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'check_trade', arguments: { token: TOKEN, side: 'buy', size_usd: 100 } } })
const listen = async (server) => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `http://127.0.0.1:${server.address().port}`
}
const close = (server) => new Promise((resolve) => server.close(resolve))
const rawRequest = (port, target) => new Promise((resolve, reject) => {
  const socket = net.createConnection({ host: '127.0.0.1', port }, () => socket.write(`GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`))
  let text = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk) => { text += chunk })
  socket.on('end', () => resolve(text))
  socket.on('error', reject)
})
const fakeFetch = async () => new Response('{}', { status: 500 })
const goodResult = { verdict: 'go', answer: 'Go: fake check passed.', reasons: [] }

console.log('HTTP errors and rate limits')
{
  const server = createGuardServer({
    env: { GUARD_RATE_PER_MIN: '1' },
    fetchImpl: fakeFetch,
    now: () => 0,
    guard: { async checkTrade() { return goodResult } }
  })
  const base = await listen(server)
  try {
    const raw = await rawRequest(server.address().port, '//[')
    check('malformed raw request target returns 400 without killing the server', raw.startsWith('HTTP/1.1 400') && raw.includes('"verdict":"unknown"') && raw.includes('"answer":'))
    check('server remains alive after malformed raw request target', (await fetch(base + '/api/health')).status === 200)

    const badJson = await fetch(base + '/api/check', { method: 'POST', body: '{' })
    const missing = await fetch(base + '/missing')
    const wrongMethod = await fetch(base + '/api/health', { method: 'POST', body: '{}' })
    const tooLarge = await fetch(base + '/api/check', { method: 'POST', body: 'x'.repeat(70_000) })
    for (const [name, response] of [['400', badJson], ['404', missing], ['405', wrongMethod], ['413', tooLarge]]) {
      const body = await response.json()
      check(name + ' reply carries unknown verdict and an answer', response.status === Number(name) && body.verdict === 'unknown' && typeof body.answer === 'string' && body.answer.endsWith('.'), JSON.stringify(body))
    }

    const headers = { 'x-forwarded-for': '198.51.100.20' }
    const first = await fetch(base + `/api/check?token=${TOKEN}&side=buy&size_usd=100`, { headers })
    const second = await fetch(base + `/api/check?token=${TOKEN}&side=buy&size_usd=100`, { headers })
    const limited = await second.json()
    check('guard REST rate limit has exact safe shape', first.status === 200 && second.status === 429 && second.headers.get('retry-after') === '60' && limited.verdict === 'unknown' && limited.answer === 'Unknown: too many checks from this client; retry in 60 seconds.', JSON.stringify(limited))

    const mcpHeaders = { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.21' }
    await fetch(base + '/mcp', { method: 'POST', headers: mcpHeaders, body: JSON.stringify(toolBody(1)) })
    const mcpLimited = await fetch(base + '/mcp', { method: 'POST', headers: mcpHeaders, body: JSON.stringify(toolBody(2)) })
    const mcpBody = await mcpLimited.json()
    check('MCP tool rate limit remains HTTP 200 JSON-RPC error', mcpLimited.status === 200 && mcpBody.error?.code === -32000 && mcpBody.error?.message === 'rate limited', JSON.stringify(mcpBody))
    const ping = await fetch(base + '/mcp', { method: 'POST', headers: mcpHeaders, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }) })
    check('non-tool MCP methods are free', (await ping.json()).result != null)
    check('guard server applies request and header deadlines', server.requestTimeout === 30_000 && server.headersTimeout === 15_000)
  } finally {
    await close(server)
  }
}

console.log('global busy gate')
{
  let release
  let entered
  const enteredPromise = new Promise((resolve) => { entered = resolve })
  const guard = { async checkTrade() { entered(); return new Promise((resolve) => { release = () => resolve(goodResult) }) } }
  const server = createGuardServer({ env: { GUARD_RATE_PER_MIN: '100', GUARD_MAX_CONCURRENT: '1' }, fetchImpl: fakeFetch, guard })
  const base = await listen(server)
  try {
    const first = fetch(base + `/api/check?token=${TOKEN}&side=buy&size_usd=100`, { headers: { 'x-forwarded-for': '198.51.100.30' } })
    await enteredPromise
    const busy = await fetch(base + `/api/check?token=${TOKEN}&side=buy&size_usd=100`, { headers: { 'x-forwarded-for': '198.51.100.31' } })
    const busyBody = await busy.json()
    check('REST gate returns busy immediately', busy.status === 503 && busyBody.error === 'busy' && busyBody.verdict === 'unknown' && busyBody.answer.startsWith('Unknown:'), JSON.stringify(busyBody))
    release()
    await first
  } finally {
    await close(server)
  }
}
{
  let release
  let entered
  const enteredPromise = new Promise((resolve) => { entered = resolve })
  const guard = { async checkTrade() { entered(); return new Promise((resolve) => { release = () => resolve(goodResult) }) } }
  const server = createGuardServer({ env: { GUARD_RATE_PER_MIN: '100', GUARD_MAX_CONCURRENT: '1' }, fetchImpl: fakeFetch, guard })
  const base = await listen(server)
  try {
    const first = fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.40' }, body: JSON.stringify(toolBody(4)) })
    await enteredPromise
    const busy = await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.41' }, body: JSON.stringify(toolBody(5)) })
    const body = await busy.json()
    check('MCP gate returns HTTP 200 busy JSON-RPC error', busy.status === 200 && body.error?.code === -32000 && body.error?.message === 'busy', JSON.stringify(body))
    release()
    await first
  } finally {
    await close(server)
  }
}

console.log('internal HTTP error shape')
{
  const server = createGuardServer({ env: {}, fetchImpl: fakeFetch, now: () => { throw new Error('clock failure') }, guard: { async checkTrade() { return goodResult } } })
  const base = await listen(server)
  try {
    const response = await fetch(base + `/api/check?token=${TOKEN}&side=buy&size_usd=100`)
    const body = await response.json()
    check('500 reply carries unknown verdict and an answer', response.status === 500 && body.verdict === 'unknown' && body.answer === 'Unknown: the server hit an internal error.', JSON.stringify(body))
  } finally {
    await close(server)
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const line of failures) console.log(line); process.exit(1) }
