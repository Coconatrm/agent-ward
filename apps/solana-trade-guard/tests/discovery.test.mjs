// apps/solana-trade-guard/tests/discovery.test.mjs: /docs, robots.txt, sitemap.xml and the landing's JSON-LD; every
// link to the docs points at /docs, and /mcp stays the endpoint.
//
// Run: node apps/solana-trade-guard/tests/discovery.test.mjs

import fs from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { PARAMS, SIZE_PARAMS, VERDICTS, SITEMAP_PATHS, docsPageHtml, llmsTxt, mcpPageHtml, robotsTxt, sitemapXml } from '../lib/agent-docs.mjs'
import { createGuardServer } from '../server.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const ldOf = (html) => [...html.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)].map((m) => JSON.parse(m[1]))

console.log('the docs page')
const docs = docsPageHtml()
check('names every argument and verdict', PARAMS.every((p) => docs.includes(`<code>${p.name}</code>`)) && VERDICTS.every((v) => docs.includes(`>${v.verdict}</code>`)))
check('covers connect, the tool, verdicts, the answer, the HTTP API and limits', ['id="connect"', 'id="tool"', 'id="verdicts"', 'id="answer"', 'id="http"', 'id="limits"'].every((s) => docs.includes(s)))
check('documents every HTTP route', ['GET /api/check', 'POST /api/check', 'GET /api/max-size', 'GET /api/health', 'GET /api/stats'].every((s) => docs.includes(s)))
check('documents max_safe_size, its arguments and its fields', docs.includes('id="size"') && SIZE_PARAMS.every((p) => docs.includes(`<code>${p.name}</code>`)) && ['max_go_usd', 'limiting_check', 'first_fail', 'tried'].every((f) => docs.includes(`<code>${f}</code>`)))
check('is canonical at /docs', docs.includes('<link rel="canonical" href="https://agentward.trade/docs">'))
check('has no inline executable script', !/<script(?![^>]*application\/ld\+json)[^>]*>/.test(docs))
check('carries valid JSON-LD', ldOf(docs)[0]?.['@type'] === 'TechArticle')
check('the /mcp page and llms.txt point at /docs', mcpPageHtml().includes('href="/docs"') && llmsTxt().includes('https://agentward.trade/docs'))
check('the /mcp page still names the tools in its first sentence', mcpPageHtml().includes('Two read-only tools. <code>check_trade</code>'))

console.log('crawlers')
const robots = robotsTxt()
check('robots.txt allows all, keeps crawlers off the paid check and names the sitemap', /^User-agent: \*$/m.test(robots) && /^Allow: \/$/m.test(robots) && /^Disallow: \/api\/check$/m.test(robots) && /^Sitemap: https:\/\/agentward\.trade\/sitemap\.xml$/m.test(robots))
check('robots.txt keeps crawlers off the size search too', /^Disallow: \/api\/max-size$/m.test(robots))
check('robots.txt sets its content signals explicitly', /^Content-Signal: search=yes, ai-input=yes, ai-train=no$/m.test(robots))
const sitemap = sitemapXml()
check('sitemap.xml lists the pages', sitemap.startsWith('<?xml') && SITEMAP_PATHS.every((p) => sitemap.includes(`<loc>https://agentward.trade${p}</loc>`)) && SITEMAP_PATHS.includes('/docs'))

console.log('the landing page')
const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8')
const graph = ldOf(html)[0]?.['@graph'] || []
check('JSON-LD has a SoftwareApplication and a WebAPI', graph.some((n) => n['@type'] === 'SoftwareApplication') && graph.some((n) => n['@type'] === 'WebAPI' && n.url === 'https://agentward.trade/mcp' && n.documentation === 'https://agentward.trade/docs'))
check('the Docs link and the nav point at /docs', html.includes('<a class="mcp-strip-docs" href="/docs">') && /<nav class="site-nav"[^]*?<a href="\/docs">Docs<\/a>[^]*?<\/nav>/.test(html))
check('the endpoint shown is still /mcp', html.includes('<code id="mcp-endpoint">https://agentward.trade/mcp</code>'))

console.log('served')
const server = createGuardServer({ env: {}, guard: { async checkTrade() { return { verdict: 'go', answer: 'Go.' } } } })
server.listen(0, '127.0.0.1'); await once(server, 'listening')
const base = `http://127.0.0.1:${server.address().port}`
try {
  for (const [route, type, body] of [['/docs', 'text/html; charset=utf-8', docs], ['/robots.txt', 'text/plain; charset=utf-8', robots], ['/sitemap.xml', 'application/xml; charset=utf-8', sitemap]]) {
    const r = await fetch(base + route)
    const csp = r.headers.get('content-security-policy') || ''
    check(`${route} is ${type}`, r.status === 200 && r.headers.get('content-type') === type && (await r.text()) === body)
    check(`${route} carries the page CSP`, csp.includes("default-src 'none'") && csp.includes("script-src 'self' https://static.cloudflareinsights.com;"))
    const h = await fetch(base + route, { method: 'HEAD' })
    check(`HEAD ${route} has no body`, h.status === 200 && (await h.text()) === '')
  }
  const verification = fs.readFileSync(path.join(HERE, '..', 'public', 'google5b2be7fbcfc4ebc7.html'))
  check('the Search Console file is the line Google issued', verification.toString('utf8') === 'google-site-verification: google5b2be7fbcfc4ebc7.html')
  const g = await fetch(base + '/google5b2be7fbcfc4ebc7.html')
  check('it is served byte for byte as text/html', g.status === 200 && g.headers.get('content-type') === 'text/html; charset=utf-8' && Buffer.from(await g.arrayBuffer()).equals(verification))
  check('it is not in the sitemap and robots.txt does not block it', !sitemap.includes('google5b2be7fbcfc4ebc7') && !/^Disallow: \/(google|$)/m.test(robots))
  const bing = fs.readFileSync(path.join(HERE, '..', 'public', 'BingSiteAuth.xml'))
  check('the Bing file is the XML Bing issued, one user id', /^<\?xml version="1\.0"\?>\n<users>\n\t<user>[0-9A-F]{32}<\/user>\n<\/users>$/.test(bing.toString('utf8')))
  const b = await fetch(base + '/BingSiteAuth.xml')
  check('it is served byte for byte as XML', b.status === 200 && b.headers.get('content-type') === 'application/xml; charset=utf-8' && Buffer.from(await b.arrayBuffer()).equals(bing))
  check('it is not in the sitemap and robots.txt does not block it', !sitemap.includes('BingSiteAuth') && !/^Disallow: \/(Bing|$)/m.test(robots))
  const page = await fetch(base + '/mcp', { headers: { accept: 'text/html' } })
  check('a browser on /mcp still gets the endpoint page', page.status === 200 && (await page.text()).includes('MCP endpoint'))
  const rpc = await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
  check('/mcp still answers MCP', (await rpc.json()).result.tools[0].name === 'check_trade')
} finally { server.close() }

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exitCode = 1
