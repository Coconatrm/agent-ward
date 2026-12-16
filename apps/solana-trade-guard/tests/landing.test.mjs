// Landing page serving and browser safety checks. No provider network calls.
//
// Run: node apps/solana-trade-guard/tests/landing.test.mjs

import { once } from 'node:events'
import { createGuardServer } from '../server.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const CSP = "default-src 'none'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' https://cloudflareinsights.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
let guardCalls = 0
const server = createGuardServer({
  env: { GUARD_RATE_PER_MIN: '2' },
  guard: {
    async checkTrade() {
      guardCalls++
      return { verdict: 'unknown', answer: 'Unknown: test response.', reasons: [], sources: [], data_time: null }
    }
  }
})

server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = `http://127.0.0.1:${server.address().port}`

try {
  console.log('static allow-list')
  const pageResponse = await fetch(base + '/')
  const html = await pageResponse.text()
  check('GET / serves HTML with the exact security headers', pageResponse.status === 200 && pageResponse.headers.get('content-type') === 'text/html; charset=utf-8' && pageResponse.headers.get('content-security-policy') === CSP && pageResponse.headers.get('x-content-type-options') === 'nosniff')
  check('landing responses use the static cache policy and referrer policy', pageResponse.headers.get('cache-control') === 'no-store' && pageResponse.headers.get('referrer-policy') === 'no-referrer')

  const versioned = ['/style.css', '/app.js', '/saved.js', '/theme.js'].every((route) => new RegExp('(src|href)="' + route.replace('.', '\\.') + '\\?v=[0-9a-f]{12}"').test(html))
  check('the page names its script and stylesheets with a content hash', versioned)
  const hashed = await fetch(base + (/href="(\/style\.css\?v=[0-9a-f]{12})"/.exec(html) || [])[1])
  check('a versioned asset URL is served with no-store', hashed.status === 200 && hashed.headers.get('cache-control') === 'no-store')

  const styleResponse = await fetch(base + '/style.css')
  const appResponse = await fetch(base + '/app.js')
  const savedResponse = await fetch(base + '/saved.js')
  check('saved.js is served as JavaScript and defines the saved-amount helper', savedResponse.status === 200 && savedResponse.headers.get('content-type') === 'text/javascript; charset=utf-8' && (await savedResponse.text()).includes('AgentWardSaved'))
  check('the demo button sits above the Try it section', html.indexOf('id="demo-button"') > 0 && html.indexOf('id="demo-button"') < html.indexOf('id="try-title"'))
  const app = await appResponse.text()
  check('style.css has the CSS content type', styleResponse.status === 200 && styleResponse.headers.get('content-type') === 'text/css; charset=utf-8')
  check('app.js has the JavaScript content type', appResponse.status === 200 && appResponse.headers.get('content-type') === 'text/javascript; charset=utf-8')
  check('assets carry the page security and cache headers', [styleResponse, appResponse].every((response) => response.headers.get('content-security-policy') === CSP && response.headers.get('x-content-type-options') === 'nosniff' && response.headers.get('cache-control') === 'no-store'))
  const fontResponse = await fetch(base + '/fonts/martian-mono-latin.woff2')
  check('the allow-listed local font has its exact content type and CSP', fontResponse.status === 200 && fontResponse.headers.get('content-type') === 'font/woff2' && fontResponse.headers.get('content-security-policy') === CSP && (await fontResponse.arrayBuffer()).byteLength > 0)

  console.log('denied paths')
  for (const route of ['/../server.mjs', '/public/index.html', '/.env', '/foo']) {
    const response = await fetch(base + route)
    const body = await response.json()
    check(`${route} stays a JSON 404`, response.status === 404 && response.headers.get('content-type') === 'application/json; charset=utf-8' && body.verdict === 'unknown')
  }

  const headResponse = await fetch(base + '/', { method: 'HEAD' })
  check('HEAD / has the same status and headers with no body', headResponse.status === 200 && headResponse.headers.get('content-type') === 'text/html; charset=utf-8' && headResponse.headers.get('content-security-policy') === CSP && await headResponse.text() === '')

  console.log('browser source safety')
  const scriptBodies = [...html.matchAll(/<script(?![^>]*application\/ld\+json)(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map((match) => match[1].trim())
  check('HTML has no inline script content', scriptBodies.every((text) => text === ''))
  check('HTML has no style attribute', !/\sstyle\s*=/i.test(html))
  const links = [...html.matchAll(/\s(?:src|href)="([^"]+)"/gi)].map((match) => match[1])
  // two outbound links, both plain navigation: the sibling desk and this guard's own public source code
  // plus the CoinGecko and GeckoTerminal attribution links (attribution guide) and the page's own canonical URL
  const allowedExternal = new Set(['https://premiumdesk.xyz/', 'https://github.com/Coconatrm/agent-ward', 'https://www.coingecko.com', 'https://www.geckoterminal.com', 'https://agentward.trade/'])
  check('the footer links the CoinGecko and GeckoTerminal attribution', html.includes('Price data by <a href="https://www.coingecko.com" target="_blank" rel="noopener">CoinGecko</a>') && html.includes('On-chain data provided by <a href="https://www.geckoterminal.com" target="_blank" rel="noopener">GeckoTerminal</a>'))
  check('the page has a canonical URL, a favicon and Open Graph tags', html.includes('<link rel="canonical" href="https://agentward.trade/">') && html.includes('rel="icon"') && html.includes('property="og:image" content="https://agentward.trade/og.jpg"') && html.includes('name="twitter:card"'))
  for (const [route, type] of [['/favicon.svg', 'image/svg+xml'], ['/og.jpg', 'image/jpeg']]) {
    const response = await fetch(base + route)
    check(`${route} is served as ${type} with the page CSP`, response.status === 200 && response.headers.get('content-type') === type && response.headers.get('content-security-policy') === CSP && (await response.arrayBuffer()).byteLength > 0)
  }
  check('HTML has no external source except Premium Desk, its own source code and attribution', links.every((value) => !/^https?:\/\//i.test(value) || allowedExternal.has(value)), JSON.stringify(links))
  check('app.js avoids unsafe DOM and code execution APIs', !app.includes('innerHTML') && !/\beval\s*\(/.test(app))
  check('app.js fetches only a relative check URL', /fetch\('\/api\/check\?'/.test(app) && !/fetch\s*\(\s*['"]https?:\/\//i.test(app))

  console.log('rate limit isolation')
  for (let index = 0; index < 5; index++) await fetch(base + (index % 2 ? '/style.css' : '/'))
  const checkResponse = await fetch(base + '/api/check?token=11111111111111111111111111111111&side=buy&size_usd=1')
  check('static requests do not consume the check rate limit', checkResponse.status === 200 && guardCalls === 1)
} finally {
  server.close()
  await once(server, 'close')
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const failure of failures) console.log(failure); process.exit(1) }
