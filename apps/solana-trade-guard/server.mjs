import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRuntime, guardModeFromEnv } from './lib/build.mjs'
import { createMcpHandler, errorResponse, TOOL_COST, toolArgumentsProblem, toolCallCost } from './lib/mcp.mjs'
import { docsPageHtml, llmsTxt, mcpPageHtml, robotsTxt, serverCard, sitemapXml } from './lib/agent-docs.mjs'
import { clientKey, createGate, createRateLimiter } from '../solana-common/lib/limits.mjs'
import { versionAssetUrls } from '../solana-common/lib/asset-version.mjs'

// HTTPS-only for a year, no window.opener across origins, and no browser features the page never uses (outside audit 14.12).
const HARDENING = Object.freeze({ 'strict-transport-security': 'max-age=31536000', 'cross-origin-opener-policy': 'same-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()' })
const HERE = path.dirname(fileURLToPath(import.meta.url))
const BODY_LIMIT = 64 * 1024
// Cloudflare Web Analytics: Cloudflare injects its beacon into every page it proxies (owner's dashboard setting). The
// beacon is allowed by name, its script host and its report host only; nothing else outside the site may run or connect.
const STATIC_CSP = "default-src 'none'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' https://cloudflareinsights.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
const STATIC_ASSETS = Object.freeze({
  // The page names its script and stylesheet with a content hash, so no cache can pair new HTML with old assets.
  index: Object.freeze({ body: Buffer.from(versionAssetUrls(fs.readFileSync(path.join(HERE, 'public', 'index.html'), 'utf8'), {
    '/style.css': fs.readFileSync(path.join(HERE, 'public', 'style.css')),
    '/app.js': fs.readFileSync(path.join(HERE, 'public', 'app.js')),
    '/saved.js': fs.readFileSync(path.join(HERE, 'public', 'saved.js')),
    '/theme.js': fs.readFileSync(path.join(HERE, 'public', 'theme.js'))
  })), type: 'text/html; charset=utf-8' }),
  style: Object.freeze({ body: fs.readFileSync(path.join(HERE, 'public', 'style.css')), type: 'text/css; charset=utf-8' }),
  app: Object.freeze({ body: fs.readFileSync(path.join(HERE, 'public', 'app.js')), type: 'text/javascript; charset=utf-8' }),
  saved: Object.freeze({ body: fs.readFileSync(path.join(HERE, 'public', 'saved.js')), type: 'text/javascript; charset=utf-8' }),
  theme: Object.freeze({ body: fs.readFileSync(path.join(HERE, 'public', 'theme.js')), type: 'text/javascript; charset=utf-8' }),
  favicon: Object.freeze({ body: fs.readFileSync(path.join(HERE, 'public', 'favicon.svg')), type: 'image/svg+xml' }),
  docs: Object.freeze({ body: Buffer.from(docsPageHtml()), type: 'text/html; charset=utf-8' }),
  robots: Object.freeze({ body: Buffer.from(robotsTxt()), type: 'text/plain; charset=utf-8' }),
  sitemap: Object.freeze({ body: Buffer.from(sitemapXml()), type: 'application/xml; charset=utf-8' }),
  // Google Search Console ownership check: the file Google issued, served byte for byte (owner 16.12).
  googleVerification: Object.freeze({ body: fs.readFileSync(path.join(HERE, 'public', 'google5b2be7fbcfc4ebc7.html')), type: 'text/html; charset=utf-8' }),
  // Bing Webmaster Tools ownership check: the file Bing issued, served byte for byte (owner 16.12).
  bingVerification: Object.freeze({ body: fs.readFileSync(path.join(HERE, 'public', 'BingSiteAuth.xml')), type: 'application/xml; charset=utf-8' }),
  ogImage: Object.freeze({ body: fs.readFileSync(path.join(HERE, 'public', 'og.jpg')), type: 'image/jpeg' }),
  martianMono: Object.freeze({ body: fs.readFileSync(path.join(HERE, 'public', 'fonts', 'martian-mono-latin.woff2')), type: 'font/woff2' })
})
const STATIC_ROUTES = Object.freeze({
  '/': STATIC_ASSETS.index,
  '/index.html': STATIC_ASSETS.index,
  '/style.css': STATIC_ASSETS.style,
  '/app.js': STATIC_ASSETS.app,
  '/saved.js': STATIC_ASSETS.saved,
  '/theme.js': STATIC_ASSETS.theme,
  '/favicon.svg': STATIC_ASSETS.favicon,
  '/favicon.ico': STATIC_ASSETS.favicon,
  '/og.jpg': STATIC_ASSETS.ogImage,
  '/docs': STATIC_ASSETS.docs,
  '/docs/': STATIC_ASSETS.docs,
  '/robots.txt': STATIC_ASSETS.robots,
  '/google5b2be7fbcfc4ebc7.html': STATIC_ASSETS.googleVerification,
  '/BingSiteAuth.xml': STATIC_ASSETS.bingVerification,
  '/sitemap.xml': STATIC_ASSETS.sitemap,
  '/fonts/martian-mono-latin.woff2': STATIC_ASSETS.martianMono
})

const send = (res, code, body, headers = {}) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...HARDENING, ...headers })
  res.end(body == null ? '' : JSON.stringify(body))
}
const unknown = (error, answer) => ({ error, verdict: 'unknown', answer })
// A person who mistypes an address gets a page with a way back; an API or MCP client still gets the JSON answer.
const NOT_FOUND_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found: Agent Ward</title><link rel="stylesheet" href="/style.css"></head><body><main class="not-found"><h1>Nothing here</h1><p>This address is not a page of Agent Ward.</p><p><a href="/">Go to Agent Ward</a></p></main></body></html>'
// /mcp opened in a browser (the README links it) explains itself; an MCP client never sends Accept: text/html alone.
const MCP_HTML = mcpPageHtml()
// For agents and catalogs: the same description as Markdown for a model and as JSON for a machine.
const AGENT_DOCS = Object.freeze({
  '/llms.txt': Object.freeze({ body: Buffer.from(llmsTxt()), type: 'text/markdown; charset=utf-8' }),
  '/.well-known/mcp/server-card.json': Object.freeze({ body: Buffer.from(JSON.stringify(serverCard(), null, 2)), type: 'application/json; charset=utf-8' })
})
const jsonOnMcp = (req) => /application\/json/.test(req.headers.accept || '') && !/text\/(html|event-stream)/.test(req.headers.accept || '')
const browserOnMcp = (req) => /text\/html/.test(req.headers.accept || '') && !/text\/event-stream/.test(req.headers.accept || '')
const wantsHtml = (req, pathname) => !pathname.startsWith('/api/') && pathname !== '/mcp' && /text\/html/.test(req.headers.accept || '')

const sendStatic = (req, res, asset) => {
  res.writeHead(200, {
    'content-type': asset.type,
    'content-length': String(asset.body.length),
    'cache-control': 'no-store',
    'content-security-policy': STATIC_CSP,
    'x-content-type-options': 'nosniff', ...HARDENING,
    'referrer-policy': 'no-referrer'
  })
  res.end(req.method === 'HEAD' ? undefined : asset.body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > BODY_LIMIT) {
        settled = true
        resolve({ tooLarge: true, text: '' })
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => { if (!settled) resolve({ tooLarge: false, text: Buffer.concat(chunks).toString('utf8') }) })
    req.on('error', reject)
  })
}

export function createGuardServer({ env = process.env, fetchImpl = fetch, fixturesDir = path.join(HERE, 'fixtures'), now = Date.now, guard: providedGuard = null } = {}) {
  const mode = guardModeFromEnv(env)
  const runtime = createRuntime({ env, mode, here: HERE, fixturesDir, fetchImpl, now })
  const { cg, recordedAt } = runtime
  const guard = providedGuard || runtime.guard
  const mcpFor = (via) => createMcpHandler({ guard: {
    checkTrade: (input) => guard.checkTrade(input, { via }),
    ...(typeof guard.maxSafeSize === 'function' ? { maxSafeSize: (input) => guard.maxSafeSize(input, { via }) } : {})
  } })
  const handleMcp = mcpFor('mcp')
  // The site's own demo recordings call MCP too; marked as the page, they are kept out of the agents' count.
  const handleMcpPage = mcpFor('page')
  const rateValue = Number(env.GUARD_RATE_PER_MIN)
  const maxValue = Number(env.GUARD_MAX_CONCURRENT)
  const limiter = createRateLimiter({ perMinute: Number.isFinite(rateValue) && rateValue > 0 ? rateValue : 30, now })
  const gate = createGate({ max: Number.isInteger(maxValue) && maxValue > 0 ? maxValue : 4 })
  // Both tools run through here: a throw or a rejection becomes an unknown answer, never a 500 with a stack.
  const runTool = (tool, input, via) => {
    let task
    try {
      task = tool === 'max_safe_size' ? guard.maxSafeSize(input, { via }) : guard.checkTrade(input, { via })
    } catch {
      console.error('trade guard check failed')
      return Promise.resolve({
        verdict: 'unknown',
        answer: 'Unknown: the guard hit an internal error, so this trade was not checked.'
      })
    }
    const response = Promise.resolve(task).catch(() => {
      console.error('trade guard check failed')
      return {
        verdict: 'unknown',
        answer: 'Unknown: the guard hit an internal error, so this trade was not checked.'
      }
    })
    if (task?.settled) response.settled = task.settled
    return response
  }

  const server = http.createServer(async (req, res) => {
    try {
      let url
      try {
        url = new URL(req.url, 'http://guard.invalid')
      } catch {
        return send(res, 400, unknown('bad_request_target', 'Unknown: request target is not valid.'))
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && Object.hasOwn(STATIC_ROUTES, url.pathname)) {
        return sendStatic(req, res, STATIC_ROUTES[url.pathname])
      }
      const limited = (cost = 1) => {
        const taken = limiter.take(clientKey(req), cost)
        if (taken.ok) return false
        send(res, 429, unknown('rate_limited', `Unknown: too many checks from this client; retry in ${taken.retry_after_s} seconds.`), { 'retry-after': String(taken.retry_after_s) })
        return true
      }
      // The site's own page marks its requests, so its demo clicks are counted apart from agents (/api/stats).
      const via = req.headers['x-agent-ward-client'] === 'page' ? 'page' : 'http'
      const gatedCheck = async (input, tool = 'check_trade') => {
        const result = await gate.run(() => runTool(tool, input, via))
        return result?.busy === true ? null : result
      }
      if (req.method === 'GET' && url.pathname === '/api/stats') {
        if (!runtime.ledger?.summary) return send(res, 200, { available: false })
        try { return send(res, 200, { available: true, ...(await runtime.ledger.summary()) }) } catch {
          return send(res, 200, { available: false })
        }
      }
      if (req.method === 'GET' && url.pathname === '/api/health') {
        return send(res, 200, { ok: true, mode, plan: cg.plan, ...(mode === 'replay' ? { recorded_at: recordedAt } : {}) })
      }
      if (req.method === 'GET' && url.pathname === '/api/check') {
        if (limited()) return
        const size = url.searchParams.has('size_usd') ? Number(url.searchParams.get('size_usd')) : null
        const result = await gatedCheck({
          token: url.searchParams.get('token'),
          side: url.searchParams.get('side'),
          size_usd: size,
          wallet: url.searchParams.get('wallet') || null
        })
        if (!result) return send(res, 503, unknown('busy', 'Unknown: the guard is busy; retry shortly.'))
        return send(res, 200, result)
      }
      if (req.method === 'GET' && url.pathname === '/api/max-size' && typeof guard.maxSafeSize === 'function') {
        const input = { token: url.searchParams.get('token'), side: url.searchParams.get('side') }
        // Input the search refuses runs no quote, so it costs one check, not the search's price.
        if (limited(toolArgumentsProblem('max_safe_size', input) ? 1 : TOOL_COST.max_safe_size)) return
        const result = await gatedCheck(input, 'max_safe_size')
        if (!result) return send(res, 503, unknown('busy', 'Unknown: the guard is busy; retry shortly.'))
        return send(res, 200, result)
      }
      if (req.method === 'POST' && (url.pathname === '/api/check' || url.pathname === '/mcp')) {
        const raw = await readBody(req)
        if (raw.tooLarge) {
          res.once('finish', () => req.destroy())
          return send(res, 413, unknown('request_too_large', 'Unknown: request body is too large.'))
        }
        let body
        try { body = JSON.parse(raw.text) } catch {
          if (url.pathname === '/api/check') return send(res, 400, unknown('bad_json', 'Unknown: request body is not valid JSON.'))
          return send(res, 200, errorResponse(null, -32700, 'Parse error'))
        }
        if (url.pathname === '/api/check') {
          if (limited()) return
          const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
          const result = await gatedCheck(input)
          if (!result) return send(res, 503, unknown('busy', 'Unknown: the guard is busy; retry shortly.'))
          return send(res, 200, result)
        }
        try {
          const toolCallCount = Array.isArray(body)
            ? body.filter((item) => item && typeof item === 'object' && !Array.isArray(item) && item.method === 'tools/call').length
            : body?.method === 'tools/call' ? 1 : 0
          // JSON-RPC: notifications (no id) never get a response, errors included.
          const batchErrors = (code, message) => body.filter((item) => item && typeof item === 'object' && item.id !== undefined).map((item) => errorResponse(item.id, code, message))
          if (Array.isArray(body) && toolCallCount > 1) {
            return send(res, 200, batchErrors(-32600, 'one tools/call per request'))
          }
          const toolCall = toolCallCount > 0
          if (toolCall) {
            const taken = limiter.take(clientKey(req), toolCallCost(body))
            if (!taken.ok) {
              if (Array.isArray(body)) return send(res, 429, batchErrors(-32000, 'rate limited'), { 'retry-after': String(taken.retry_after_s) })
              return send(res, 200, errorResponse(body?.id, -32000, 'rate limited'))
            }
          }
          const mcp = via === 'page' ? handleMcpPage : handleMcp
          const reply = toolCall ? await gate.run(() => mcp(body)) : await mcp(body)
          if (reply?.busy === true) return send(res, 200, errorResponse(body?.id, -32000, 'busy'))
          return send(res, reply.status, reply.body)
        } catch {
          if (body && typeof body === 'object' && !Array.isArray(body) && !Object.hasOwn(body, 'id')) {
            return send(res, 202, null)
          }
          return send(res, 200, errorResponse(body?.id, -32603, 'internal error'))
        }
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && Object.hasOwn(AGENT_DOCS, url.pathname)) {
        const doc = AGENT_DOCS[url.pathname]
        res.writeHead(200, { 'content-type': doc.type, 'content-length': String(doc.body.length), 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff', ...HARDENING })
        return res.end(req.method === 'HEAD' ? undefined : doc.body)
      }
      if (url.pathname === '/mcp' && (req.method === 'GET' || req.method === 'HEAD') && jsonOnMcp(req)) {
        const card = AGENT_DOCS['/.well-known/mcp/server-card.json']
        res.writeHead(200, { 'content-type': card.type, 'content-length': String(card.body.length), 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff', ...HARDENING, link: '</llms.txt>; rel="alternate"; type="text/markdown"' })
        return res.end(req.method === 'HEAD' ? undefined : card.body)
      }
      if (url.pathname === '/mcp' && (req.method === 'GET' || req.method === 'HEAD') && browserOnMcp(req)) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': STATIC_CSP, 'x-content-type-options': 'nosniff', ...HARDENING, 'referrer-policy': 'no-referrer' })
        return res.end(req.method === 'HEAD' ? undefined : MCP_HTML)
      }
      if (url.pathname === '/api/check' || (url.pathname === '/api/max-size' && typeof guard.maxSafeSize === 'function') || url.pathname === '/api/health' || url.pathname === '/api/stats' || url.pathname === '/mcp') {
        return send(res, 405, unknown('method_not_allowed', 'Unknown: request method is not allowed.'))
      }
      if (wantsHtml(req, url.pathname)) {
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': STATIC_CSP, 'x-content-type-options': 'nosniff', ...HARDENING, 'referrer-policy': 'no-referrer' })
        return res.end(req.method === 'HEAD' ? undefined : NOT_FOUND_HTML)
      }
      return send(res, 404, unknown('not_found', 'Unknown: request path was not found.'))
    } catch {
      return send(res, 500, unknown('internal', 'Unknown: the server hit an internal error.'))
    }
  })
  server.requestTimeout = 30_000
  server.headersTimeout = 15_000
  server.guardMode = mode
  server.recordedAt = recordedAt
  return server
}

export function listenGuardServer(server, { port, host, log = console.log, writeError = (line) => process.stderr.write(line + '\n') } = {}) {
  const startupError = (error) => {
    writeError(`trade guard startup failed: ${error?.code || error?.message || 'unknown error'}`)
    process.exitCode = 1
  }
  const serverError = (error) => {
    writeError(`trade guard server error: ${error?.code || error?.message || 'unknown error'}`)
  }
  server.once('error', startupError)
  server.once('listening', () => {
    server.removeListener('error', startupError)
    server.on('error', serverError)
    log(`trade guard on http://${host}:${port} (${server.guardMode})`)
  })
  server.listen(port, host)
  return server
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  // A .env beside this file is loaded when present (Node 20.12+ process.loadEnvFile). Variables already set in the
  // environment win: loadEnvFile does not overwrite them. Nothing from it is ever printed.
  const ENV_FILE = path.join(HERE, '.env')
  if (fs.existsSync(ENV_FILE) && typeof process.loadEnvFile === 'function') {
    try { process.loadEnvFile(ENV_FILE) } catch (_) { console.error('could not read .env (values not shown)') }
  }

  const env = process.env
  try {
    const server = createGuardServer({ env })
    const port = Number(env.PORT) || 8788
    const host = env.HOST || '127.0.0.1'
    listenGuardServer(server, { port, host })
  } catch (error) {
    process.stderr.write(String(error?.message || 'trade guard startup failed') + '\n')
    process.exitCode = 1
  }
}
