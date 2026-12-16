// The npm package @agentward/mcp: a stdio bridge to the hosted guard. Checked against a local server built from the
// same MCP handler, so the bridge must hand back the served tool unchanged.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { CHECK_TRADE_TOOL, createMcpHandler } from '../lib/mcp.mjs'
import { createForwarder, endpointFrom, DEFAULT_URL } from '../npm/lib/bridge.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const PKG_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'npm')
const BIN = path.join(PKG_DIR, 'bin', 'agent-ward-mcp.mjs')
const pkg = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8'))

console.log('package.json')
check('name is @agentward/mcp', pkg.name === '@agentward/mcp')
check('bin points at the bridge', pkg.bin?.['agent-ward-mcp'] === 'bin/agent-ward-mcp.mjs')
check('files whitelist is the bridge and its runner', JSON.stringify(pkg.files) === JSON.stringify(['bin/agent-ward-mcp.mjs', 'lib/bridge.mjs']))
check('mcpName is the registry name', pkg.mcpName === 'io.github.Coconatrm/agent-ward')
check('repository is the public repo (trusted publishing matches it exactly)', pkg.repository?.url === 'git+https://github.com/Coconatrm/agent-ward.git')
check('no dependencies and no install scripts', !pkg.dependencies && !pkg.scripts && !pkg.optionalDependencies)
check('public access, MIT, Node 20+', pkg.publishConfig?.access === 'public' && pkg.license === 'MIT' && pkg.engines?.node === '>=20')
check('bridge starts with a node shebang', fs.readFileSync(BIN, 'utf8').startsWith('#!/usr/bin/env node\n'))
check('LICENSE and README ship beside it', fs.existsSync(path.join(PKG_DIR, 'LICENSE')) && fs.existsSync(path.join(PKG_DIR, 'README.md')))

console.log('npm pack --dry-run')
// npm is a .cmd on Windows, which only a shell runs; the command is a fixed string either way.
const packed = process.platform === 'win32'
  ? spawnSync('npm pack --dry-run --json', { cwd: PKG_DIR, encoding: 'utf8', shell: true })
  : spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: PKG_DIR, encoding: 'utf8' })
if (packed.status === 0) {
  const files = JSON.parse(packed.stdout)[0].files.map((f) => f.path).sort()
  check('the tarball holds exactly five files', JSON.stringify(files) === JSON.stringify(['LICENSE', 'README.md', 'bin/agent-ward-mcp.mjs', 'lib/bridge.mjs', 'package.json']), files.join(','))
} else {
  check('npm pack --dry-run runs', false, (packed.stderr || '').slice(-300))
}

console.log('endpoint')
check('defaults to the hosted guard', endpointFrom({}) === DEFAULT_URL && DEFAULT_URL === 'https://agentward.trade/mcp')
check('takes a local http server', endpointFrom({ AGENT_WARD_URL: 'http://127.0.0.1:8788/mcp' }) === 'http://127.0.0.1:8788/mcp')
const throws = (env) => { try { endpointFrom(env); return false } catch { return true } }
check('refuses plain http off localhost', throws({ AGENT_WARD_URL: 'http://agentward.trade/mcp' }))
check('refuses credentials in the URL', throws({ AGENT_WARD_URL: 'https://a:b@agentward.trade/mcp' }))
check('refuses a non-URL and another scheme', throws({ AGENT_WARD_URL: 'agentward' }) && throws({ AGENT_WARD_URL: 'file:///etc/passwd' }))

const result = { answer: 'Blocked: fake.', verdict: 'block', mode: 'live', reasons: [], data_time: null, checked_at: 'now', sources: [], attribution: {} }
const handle = createMcpHandler({ guard: { async checkTrade() { return result } } })
const seen = []
const server = http.createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  seen.push({ ua: req.headers['user-agent'], type: req.headers['content-type'] })
  const reply = await handle(JSON.parse(raw))
  res.writeHead(reply.status, { 'content-type': 'application/json' })
  res.end(reply.body == null ? undefined : JSON.stringify(reply.body))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const endpoint = `http://127.0.0.1:${server.address().port}/mcp`

console.log('stdio round trip')
const child = spawn(process.execPath, [BIN], { env: { ...process.env, AGENT_WARD_URL: endpoint }, stdio: ['pipe', 'pipe', 'pipe'] })
let out = '', err = ''
child.stdout.on('data', (d) => { out += d })
child.stderr.on('data', (d) => { err += d })
const mint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
const send = (m) => child.stdin.write((typeof m === 'string' ? m : JSON.stringify(m)) + '\n')
send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })
send({ jsonrpc: '2.0', method: 'notifications/initialized' })
send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'check_trade', arguments: { token: mint, side: 'buy', size_usd: 1000 } } })
send('{not json')
child.stdin.end()
const code = await new Promise((resolve) => child.on('close', resolve))
const replies = out.trim().split('\n').map((l) => JSON.parse(l))
const byId = (id) => replies.find((r) => r.id === id)
check('exits cleanly after stdin closes', code === 0, err)
check('one line per request, none for the notification', replies.length === 4, out)
check('initialize comes back from the server', byId(1)?.result?.serverInfo?.name === 'agent-ward')
check('tools/list is the served tool, unchanged', JSON.stringify(byId(2)?.result?.tools) === JSON.stringify([CHECK_TRADE_TOOL]))
check('tools/call returns the guard verdict', byId(3)?.result?.structuredContent?.verdict === 'block')
check('bad JSON is a parse error, not a crash', replies.some((r) => r.id === null && r.error?.code === -32700))
check('announces itself on stderr, never on stdout', err.includes(endpoint) && !out.includes('agent ward MCP stdio'))
check('sends JSON with its own user agent', seen.every((s) => s.type === 'application/json' && /^agentward-mcp\/\d/.test(s.ua)))
server.close()

console.log('when the guard is unreachable')
const dead = createForwarder({ endpoint: 'http://127.0.0.1:9/mcp', timeoutMs: 3000 })
const callDown = await dead(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'check_trade', arguments: {} } }))
check('a tool call answers Unknown and says not to send', callDown?.result?.isError === true && /^Unknown: .*Do not sign or send/.test(callDown.result.content[0].text))
const listDown = await dead(JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/list' }))
check('other requests get a JSON-RPC error', listDown?.error?.code === -32603 && listDown.id === 8)
check('a notification gets nothing', (await dead(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))) === null)
check('an oversized line is refused before sending', (await dead('x'.repeat(70 * 1024)))?.error?.code === -32600)
const html = createForwarder({ endpoint, fetchImpl: async () => new Response('<html>busy</html>', { status: 502 }) })
const call502 = await html(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: {} }))
check('a non-JSON answer (a proxy page) is Unknown, not passed on', call502?.result?.isError === true && call502.result.content[0].text.includes('HTTP 502'))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
