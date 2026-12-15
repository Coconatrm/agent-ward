// apps/solana-trade-guard/tests/agent-docs.test.mjs: /mcp page, /llms.txt and the server card describe the tool served.
//
// Run: node apps/solana-trade-guard/tests/agent-docs.test.mjs

import { once } from 'node:events'
import { CHECK_TRADE_TOOL } from '../lib/mcp.mjs'
import { PARAMS, VERDICTS, llmsTxt, mcpPageHtml, serverCard, SERVER_VERSION } from '../lib/agent-docs.mjs'
import { createGuardServer } from '../server.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

console.log('built from the served tool')
const card = serverCard()
check('the card carries the exact tool tools/list serves', JSON.stringify(card.tools[0]) === JSON.stringify(CHECK_TRADE_TOOL))
check('every argument of the schema is documented', PARAMS.map((p) => p.name).join() === Object.keys(CHECK_TRADE_TOOL.inputSchema.properties).join())
check('required arguments are marked', PARAMS.filter((p) => p.required).map((p) => p.name).join() === CHECK_TRADE_TOOL.inputSchema.required.join())
check('every verdict of the output schema is explained', VERDICTS.map((v) => v.verdict).join() === CHECK_TRADE_TOOL.outputSchema.properties.verdict.enum.join())
const llms = llmsTxt()
check('llms.txt starts with a title and a summary line', /^# Agent Ward\n\n> /.test(llms))
check('llms.txt names every argument and verdict', PARAMS.every((p) => llms.includes('`' + p.name + '`')) && VERDICTS.every((v) => llms.includes('`' + v.verdict + '`')))
const html = mcpPageHtml()
const ld = html.match(/<script type="application\/ld\+json">([^<]*)<\/script>/)
let ldOk = false; try { ldOk = JSON.parse(ld[1])['@type'] === 'WebAPI' } catch {}
check('the page carries valid JSON-LD', ldOk)
check('the page has no inline executable script', !/<script(?![^>]*application\/ld\+json)[^>]*>/.test(html))
check('the page links the machine-readable copies', html.includes('href="/llms.txt"') && html.includes('href="/.well-known/mcp/server-card.json"'))

console.log('served')
const server = createGuardServer({ env: {}, guard: { async checkTrade() { return { verdict: 'go', answer: 'Go.' } } } })
server.listen(0, '127.0.0.1'); await once(server, 'listening')
const base = `http://127.0.0.1:${server.address().port}`
try {
  const t = await fetch(base + '/llms.txt')
  check('/llms.txt is Markdown, open to any origin', t.status === 200 && t.headers.get('content-type').startsWith('text/markdown') && t.headers.get('access-control-allow-origin') === '*' && (await t.text()) === llms)
  const c = await fetch(base + '/.well-known/mcp/server-card.json')
  const cj = await c.json()
  check('/.well-known/mcp/server-card.json is the card', c.status === 200 && cj.name === card.name && cj.remotes[0].url === 'https://agentward.trade/mcp')
  const j = await fetch(base + '/mcp', { headers: { accept: 'application/json' } })
  check('GET /mcp asking for JSON gets the card', j.status === 200 && (await j.json()).tools[0].name === 'check_trade')
  const p = await fetch(base + '/mcp', { headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } })
  const pb = await p.text()
  check('GET /mcp from a browser gets the page', p.status === 200 && p.headers.get('content-type').startsWith('text/html') && pb.includes('Check every Solana swap'))
  const s = await fetch(base + '/mcp', { headers: { accept: 'text/event-stream' } })
  check('GET /mcp asking for a stream is still refused', s.status === 405)
  const h = await fetch(base + '/llms.txt', { method: 'HEAD' })
  check('HEAD /llms.txt has headers and no body', h.status === 200 && (await h.text()) === '')
  const rpc = await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
  check('POST /mcp still answers JSON-RPC', (await rpc.json()).result.tools[0].name === 'check_trade')
} finally { server.close() }

{
  const mcpSrc = (await import('node:fs')).readFileSync(new URL('../lib/mcp.mjs', import.meta.url), 'utf8')
  const m = /serverInfo:\s*\{[^}]*version:\s*'([^']+)'/.exec(mcpSrc)
  check('serverInfo, the server card and server.json carry one version', m && m[1] === SERVER_VERSION, m && m[1])
}
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exitCode = 1
