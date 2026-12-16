// apps/solana-trade-guard/tests/agent-docs.test.mjs: /mcp page, /llms.txt and the server card describe the tool served.
//
// Run: node apps/solana-trade-guard/tests/agent-docs.test.mjs

import { once } from 'node:events'
import fs from 'node:fs'
import { CHECK_TRADE_TOOL, MAX_SAFE_SIZE_TOOL, TOOLS } from '../lib/mcp.mjs'
import { NPM_PACKAGE, PARAMS, SIZE_OUTCOMES, SIZE_PARAMS, VERDICTS, docsPageHtml, llmsTxt, mcpPageHtml, serverCard, SERVER_VERSION } from '../lib/agent-docs.mjs'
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
check('the card carries both tools, as tools/list serves them', JSON.stringify(card.tools) === JSON.stringify(TOOLS) && card.tools[1].name === 'max_safe_size')
check('every max_safe_size argument is documented', SIZE_PARAMS.map((p) => p.name).join() === Object.keys(MAX_SAFE_SIZE_TOOL.inputSchema.properties).join() && SIZE_PARAMS.every((p) => p.description.length > 0))
check('the card states the limits and the cost of a size search', card.limits.checks_per_minute_per_client === 30 && card.limits.calls_at_a_time === 4 && card.limits.cost_in_checks.max_safe_size > 1 && card.links.http_max_size.includes('/api/max-size'))
check('llms.txt has a section per tool and the HTTP route', llms.includes('## check_trade') && llms.includes('## max_safe_size') && llms.includes('/api/max-size?token=') && llms.includes('## Limits'))
check('llms.txt documents every argument of both tools', [...PARAMS, ...SIZE_PARAMS].every((p) => llms.includes(p.description)))
const html = mcpPageHtml()
check('the page has a section per tool', html.includes('The tool: check_trade') && html.includes('The tool: max_safe_size'))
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
console.log('max_safe_size outcomes are not verdicts')
{
  const outcomes = SIZE_OUTCOMES.map((x) => x.outcome)
  check('every outcome of the search schema is explained', outcomes.join() === MAX_SAFE_SIZE_TOOL.outputSchema.properties.outcome.enum.join())
  check('found says it is not permission to send', /Not permission to send/.test(SIZE_OUTCOMES[0].action))
  check('the card carries the outcomes and the rule', JSON.stringify(serverCard().size_outcomes) === JSON.stringify(SIZE_OUTCOMES) && serverCard().rules.some((r) => /found is not permission to send/.test(r)))
  check('go is check_trade only', /^check_trade only/.test(VERDICTS[0].meaning))
  const text = llmsTxt()
  check('llms.txt has the outcomes section', text.includes('## max_safe_size outcomes') && outcomes.every((o) => text.includes('`' + o + '`')))
  check('no page says every answer carries verdict', [docsPageHtml(), mcpPageHtml()].every((page) => !/Every answer carries/.test(page) && page.includes('<code>outcome</code>')))
  check('/docs and /mcp show the outcome table', [docsPageHtml(), mcpPageHtml()].every((page) => page.includes('<th>Outcome</th>') && outcomes.every((o) => page.includes(`<code>${o}</code>`))))
}
console.log('the npm stdio bridge')
{
  const pkg = JSON.parse(fs.readFileSync(new URL('../npm/package.json', import.meta.url), 'utf8'))
  check('the docs name the package the npm directory publishes', NPM_PACKAGE.name === pkg.name && NPM_PACKAGE.version === pkg.version, pkg.name + '@' + pkg.version)
  check('the package carries the registry name the card uses', pkg.mcpName === serverCard().name)
  const npmEntry = serverCard().packages?.[0]
  check('the server card lists it as an npm stdio package', serverCard().packages.length === 1 && npmEntry.registryType === 'npm' && npmEntry.identifier === pkg.name && npmEntry.version === pkg.version && npmEntry.transport.type === 'stdio')
  const npx = 'npx -y @agentward/mcp'
  check('llms.txt gives the npx line', llmsTxt().includes(npx))
  check('/docs gives the npx line and the mcp.json for it', docsPageHtml().includes(npx) && docsPageHtml().includes('&quot;command&quot;: &quot;npx&quot;, &quot;args&quot;: [&quot;-y&quot;, &quot;@agentward/mcp&quot;]'))
}
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exitCode = 1
