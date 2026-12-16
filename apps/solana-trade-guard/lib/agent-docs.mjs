// What an agent, an LLM or a catalog reads about Agent Ward: the /mcp page for people, /llms.txt for models and the
// server card for machines. All three are built from the tool objects tools/list serves, so the tools described are
// always the tools served.
import { CHECK_TRADE_TOOL, MAX_SAFE_SIZE_TOOL, SUPPORTED_PROTOCOL_VERSIONS, TOOL_COST, TOOLS, TYPICAL_SECONDS } from './mcp.mjs'

export const SITE = 'https://agentward.trade'
export const MCP_URL = `${SITE}/mcp`
export const REPO_URL = 'https://github.com/Coconatrm/agent-ward'
export const REGISTRY_NAME = 'io.github.Coconatrm/agent-ward'
export const GLAMA_URL = 'https://glama.ai/mcp/servers/Coconatrm/agent-ward'
// The hosted defaults (server.mjs): GUARD_RATE_PER_MIN and GUARD_MAX_CONCURRENT are not set on the public service.
export const LIMITS = Object.freeze({ per_client_per_minute: 30, concurrent_checks: 4, body_bytes: 64 * 1024 })
export const SERVER_VERSION = '1.3.0'
// The npm stdio bridge to this endpoint (apps/solana-trade-guard/npm). version is the one published on npm and in the
// MCP Registry entry (registry-server.json); npm/package.json may be ahead of it, as the next release.
export const NPM_PACKAGE = Object.freeze({ name: '@agentward/mcp', version: '1.0.0', url: 'https://www.npmjs.com/package/@agentward/mcp' })
export const NPX_CONFIG = `{ "mcpServers": { "agent-ward": { "command": "npx", "args": ["-y", "${NPM_PACKAGE.name}"] } } }`
const SUMMARY = 'A read-only pre-trade check for AI agents on Solana. Before a swap it compares the Jupiter quote for the exact size with the CoinGecko market price, the deepest dollar pool and the token mint, and answers go, no_go, block or unknown with the reasons. max_safe_size finds the largest size that answers go.'

export const VERDICTS = Object.freeze([
  { verdict: 'go', meaning: 'check_trade only: every check passed at the size checked. Warnings, if any, are named in reasons.', action: 'The agent may send the swap at that size.' },
  { verdict: 'no_go', meaning: 'A soft limit was crossed: the quote is over 1% worse than market, or the wallet dry run fails.', action: 'Do not send. Retry smaller or later; max_safe_size finds the largest size that goes, if one does.' },
  { verdict: 'block', meaning: 'A hard stop at this size: over 3% worse than market, over 2% of the pool, a thin or idle pool, no route, a honeypot, a paused mint or stale data.', action: 'Do not send. A smaller size may still go if the price or the pool share was the cause.' },
  { verdict: 'unknown', meaning: 'A source failed or timed out, or the input was invalid. Missing data is never a go.', action: 'Do not send. Retry later.' }
])

// max_safe_size answers an outcome, never a verdict, so a search can never be read as a go.
export const SIZE_OUTCOMES = Object.freeze([
  { outcome: 'found', meaning: 'max_go_usd is the largest size check_trade answered go during the search.', action: 'Not permission to send: check your exact size with check_trade, and send only on its go.' },
  { outcome: 'none', meaning: 'No size answers go, for the reasons given (even $1, or a check that does not depend on size).', action: 'Do not trade this token and side now.' },
  { outcome: 'unknown', meaning: 'A source failed or timed out on the way, or the input was invalid. No number is given.', action: 'Do not send. Retry later.' }
])

const outcomeRows = () => SIZE_OUTCOMES.map((x) => `<tr><td><code>${esc(x.outcome)}</code></td><td>${esc(x.meaning)}</td><td>${esc(x.action)}</td></tr>`).join('')
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const rule = (p) => p.enum ? p.enum.join(' or ')
  : p.pattern ? 'base58, 32 to 44 characters'
  : (p.minimum != null && p.maximum != null) ? `${p.minimum.toLocaleString('en-US')} to ${p.maximum.toLocaleString('en-US')}`
  : ''
const paramsOf = (tool) => Object.freeze(Object.entries(tool.inputSchema.properties).map(([name, p]) => ({
  name, type: p.type, required: tool.inputSchema.required.includes(name), rule: rule(p), description: p.description || ''
})))
export const PARAMS = paramsOf(CHECK_TRADE_TOOL)
export const SIZE_PARAMS = paramsOf(MAX_SAFE_SIZE_TOOL)

// What each tool is for, in one line, and its typical time and rate-limit cost.
export const TOOL_GUIDE = Object.freeze([
  { name: CHECK_TRADE_TOOL.name, params: PARAMS, use: 'Before every swap, at the exact size you will send. Send only on go.', seconds: TYPICAL_SECONDS.check_trade, cost: TOOL_COST.check_trade },
  { name: MAX_SAFE_SIZE_TOOL.name, params: SIZE_PARAMS, use: 'To size an order, or after a no_go or block: the largest size in USD that check_trade answers go, the check that stops the next size, and every size tried. unknown gives no number.', seconds: TYPICAL_SECONDS.max_safe_size, cost: TOOL_COST.max_safe_size }
])

export const CLIENTS = Object.freeze([
  { name: 'Claude Code', code: `claude mcp add --transport http agent-ward ${MCP_URL}` },
  { name: 'Claude Desktop, Cursor, Windsurf and other clients (mcp.json)', code: `{ "mcpServers": { "agent-ward": { "url": "${MCP_URL}" } } }` },
  { name: 'Clients that start a local command (stdio, Node 20+): the npm bridge to the same endpoint', code: NPX_CONFIG },
  { name: 'Run it yourself over stdio', code: `git clone ${REPO_URL}\nnode agent-ward/apps/solana-trade-guard/mcp-stdio.mjs` }
])

export function serverCard() {
  return {
    name: REGISTRY_NAME,
    title: 'Agent Ward',
    version: SERVER_VERSION,
    description: SUMMARY,
    websiteUrl: SITE,
    repository: { url: REPO_URL, source: 'github' },
    remotes: [{ type: 'streamable-http', url: MCP_URL }],
    packages: [{ registryType: 'npm', identifier: NPM_PACKAGE.name, version: NPM_PACKAGE.version, transport: { type: 'stdio' } }],
    protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
    capabilities: { tools: {} },
    authentication: { required: false },
    tools: [...TOOLS],
    verdicts: VERDICTS,
    size_outcomes: SIZE_OUTCOMES,
    rules: [
      'Call check_trade before every Solana swap, with the exact size you will send.',
      'Use max_safe_size to size an order or after a no_go: it returns the largest size check_trade answers go, then check that exact size again before sending.',
      'Send the swap only when verdict is go.',
      'unknown is never a go: missing data stops the trade, and max_safe_size then gives no number.',
      'max_safe_size answers an outcome (found, none or unknown), never a verdict: found is not permission to send.',
      'Both tools are read-only: they never sign or send a transaction, and wallet is used for simulation only.'
    ],
    limits: { one_tool_call_per_request: true, rate_limited_per_client: true, checks_per_minute_per_client: LIMITS.per_client_per_minute, calls_at_a_time: LIMITS.concurrent_checks, cost_in_checks: { ...TOOL_COST } },
    typical_seconds: { ...TYPICAL_SECONDS },
    links: { llms_txt: `${SITE}/llms.txt`, npm: NPM_PACKAGE.url, http_api: `${SITE}/api/check?token=<mint>&side=buy&size_usd=1000`, http_max_size: `${SITE}/api/max-size?token=<mint>&side=buy`, mcp_registry: REGISTRY_NAME, glama: GLAMA_URL }
  }
}

export function llmsTxt() {
  const params = (list) => list.map((x) => `- \`${x.name}\` (${x.type}${x.required ? ', required' : ', optional'}${x.rule ? `, ${x.rule}` : ''}): ${x.description}`).join('\n')
  const v = VERDICTS.map((x) => `- \`${x.verdict}\`: ${x.meaning} ${x.action}`).join('\n')
  const o = SIZE_OUTCOMES.map((x) => `- \`${x.outcome}\`: ${x.meaning} ${x.action}`).join('\n')
  const tools = TOOL_GUIDE.map((t) => `## ${t.name}\n\n${t.use} Typically ${t.seconds} s; counts as ${t.cost} check${t.cost === 1 ? '' : 's'} toward the rate limit.\n\n${params(t.params)}`).join('\n\n')
  return `# Agent Ward

> ${SUMMARY}

Agent Ward is two read-only MCP tools. Call \`check_trade\` before every Solana swap and send the swap only when the verdict is \`go\`; call \`max_safe_size\` to find how large a trade can be. Neither signs or sends a transaction.

## Connect

- MCP endpoint (streamable HTTP, JSON-RPC over POST, no key): ${MCP_URL}
- Claude Code: \`claude mcp add --transport http agent-ward ${MCP_URL}\`
- mcp.json: \`{ "mcpServers": { "agent-ward": { "url": "${MCP_URL}" } } }\`
- stdio, for clients that start a local command: \`npx -y ${NPM_PACKAGE.name}\` (npm package [${NPM_PACKAGE.name}](${NPM_PACKAGE.url}), a bridge to the same endpoint; mcp.json: \`${NPX_CONFIG}\`)
- HTTP without MCP: \`GET ${SITE}/api/check?token=<mint>&side=buy&size_usd=1000\` and \`GET ${SITE}/api/max-size?token=<mint>&side=buy\`
- Limits of the hosted service: ${LIMITS.per_client_per_minute} checks a minute per client (max_safe_size counts as ${TOOL_COST.max_safe_size}), ${LIMITS.concurrent_checks} at a time, one tools/call per request
- Full reference for people: ${SITE}/docs

${tools}

## Verdicts

${v}

A \`check_trade\` answer carries \`answer\` (one sentence that starts with the verdict), \`verdict\`, \`reasons\` (code, severity, text), \`data_time\`, \`checked_at\`, \`sources\` and \`attribution\`. Every field is described in the tools' \`outputSchema\`.

## max_safe_size outcomes

\`max_safe_size\` has no \`verdict\`: it answers \`outcome\`, with \`max_go_usd\`, \`limiting_check\`, \`first_fail\` (the check_trade answer at the first size that did not go) and \`tried\`, and an \`answer\` that starts with Found, None or Unknown.

${o}

## Limits

- 30 checks a minute per client; \`max_safe_size\` counts as ${TOOL_COST.max_safe_size}. Over the limit: HTTP 429 with Retry-After, or the JSON-RPC error \`rate limited\`.
- 4 calls at a time across the server; a fifth gets HTTP 503 or the JSON-RPC error \`busy\`. Retry shortly.
- A source that fails or times out makes the answer \`unknown\`, never \`go\`.

## Machine-readable

- [Server card](${SITE}/.well-known/mcp/server-card.json): name, endpoint, tool schemas, verdicts, rules and limits as JSON
- [Docs](${SITE}/docs): connect, both tools, verdicts, the HTTP API and limits, for people
- [MCP page](${MCP_URL}): the endpoint, opened in a browser
- [Live demo](${SITE}/): a $1,000,000 NVDAx buy that the guard blocks

## Optional

- [Source code](${REPO_URL})
- [Official MCP Registry entry](https://registry.modelcontextprotocol.io/v0/servers?search=agent-ward): \`${REGISTRY_NAME}\`
- [Glama listing](${GLAMA_URL})
- [npm package ${NPM_PACKAGE.name}](${NPM_PACKAGE.url}): the stdio bridge
- Data: prices by CoinGecko, on-chain pools by GeckoTerminal, quotes by Jupiter, mint reads from Solana RPC.
`
}

const jsonLd = () => JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'WebAPI',
  name: 'Agent Ward MCP',
  description: SUMMARY,
  url: MCP_URL,
  documentation: `${SITE}/docs`,
  provider: { '@type': 'Organization', name: 'Agent Ward', url: SITE },
  isAccessibleForFree: true,
  sameAs: [REPO_URL, GLAMA_URL]
}).replace(/</g, '\\u003c')

const LOGO = '<svg class="doc-logo" viewBox="0 0 512 512" aria-hidden="true" focusable="false"><path class="logo-body" d="M41 42C86 42 147 6 256 6S426 42 471 42V190Q471 220 467 245H304V159H41ZM41 190H208V277H460Q425 408 256 506Q41 374 41 190Z"/><rect class="logo-dot" x="224" y="186" width="64" height="64"/></svg>'

export function mcpPageHtml() {
  const clients = CLIENTS.map((c) => `<h3>${esc(c.name)}</h3><pre><code>${esc(c.code)}</code></pre>`).join('')
  const call = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_trade', arguments: { token: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', side: 'buy', size_usd: 1000 } } }, null, 2)
  const paramRows = (list) => list.map((x) => `<tr><td><code>${esc(x.name)}</code></td><td>${esc(x.type)}</td><td>${x.required ? 'yes' : 'no'}</td><td>${esc([x.rule, x.description].filter(Boolean).join('. '))}</td></tr>`).join('')
  const toolSections = TOOL_GUIDE.map((t) => `<div class="doc-sec"><h2>The tool: ${esc(t.name)}</h2><p>${esc(t.use)} Typically ${esc(t.seconds)} s; counts as ${t.cost} check${t.cost === 1 ? '' : 's'} toward the rate limit.</p><div class="doc-table"><table><thead><tr><th>Argument</th><th>Type</th><th>Required</th><th>Rule</th></tr></thead><tbody>${paramRows(t.params)}</tbody></table></div>${t.name === 'check_trade' ? `<h3>A call</h3><pre><code>${esc(call)}</code></pre>` : ''}</div>`).join('\n')
  const verdicts = VERDICTS.map((x) => `<tr><td><code class="v-${esc(x.verdict)}">${esc(x.verdict)}</code></td><td>${esc(x.meaning)}</td><td>${esc(x.action)}</td></tr>`).join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agent Ward MCP: check a Solana swap before an agent sends it</title>
<meta name="description" content="${esc(SUMMARY)}">
<link rel="canonical" href="${MCP_URL}"><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="text/markdown" title="llms.txt" href="/llms.txt">
<link rel="alternate" type="application/json" title="MCP server card" href="/.well-known/mcp/server-card.json">
<link rel="stylesheet" href="/style.css">
<script type="application/ld+json">${jsonLd()}</script>
</head><body><main class="doc">
<p class="doc-brand"><a href="/">${LOGO}<span>Agent Ward</span></a> <span class="doc-tag">MCP endpoint</span></p>
<h1>Check every Solana swap before your agent sends it</h1>
<p class="doc-lede">Two read-only tools. <code>check_trade</code> compares the Jupiter quote for the exact size with the CoinGecko market price, the deepest pool and the mint, and answers <code>go</code>, <code>no_go</code>, <code>block</code> or <code>unknown</code>; send the swap only on <code>go</code>. <code>max_safe_size</code> finds the largest size that answers <code>go</code>.</p>
<p class="doc-endpoint"><span>Endpoint</span> <code>${MCP_URL}</code> <span>streamable HTTP · no key · never signs</span></p>
<p class="doc-note">The full reference, with the HTTP API, the answer fields and the limits: <a href="/docs">agentward.trade/docs</a>.</p>
<div class="doc-sec"><h2>Connect</h2>${clients}</div>
${toolSections}
<div class="doc-sec"><h2>Verdicts</h2><div class="doc-table"><table><thead><tr><th>Verdict</th><th>Meaning</th><th>What the agent does</th></tr></thead><tbody>${verdicts}</tbody></table></div>
<h3>max_safe_size outcomes</h3><div class="doc-table"><table><thead><tr><th>Outcome</th><th>Meaning</th><th>What the agent does</th></tr></thead><tbody>${outcomeRows()}</tbody></table></div>
<p class="doc-note">A <code>check_trade</code> answer carries <code>answer</code>, <code>verdict</code>, <code>reasons</code>, <code>data_time</code>, <code>checked_at</code>, <code>sources</code> and <code>attribution</code>, including a timeout or bad input. A <code>max_safe_size</code> answer carries <code>outcome</code> (found, none or unknown) instead of <code>verdict</code>, with <code>max_go_usd</code>; <code>found</code> is never permission to send. Limits: 30 checks a minute per client (<code>max_safe_size</code> counts as ${TOOL_COST.max_safe_size}) and 4 calls at a time; over them the answer is rate limited or busy, so retry shortly.</p></div>
<div class="doc-sec"><h2>For machines</h2><ul class="doc-links">
<li><a href="/docs">/docs</a>: the full reference, with the HTTP API, the answer fields and the limits</li>
<li><a href="/llms.txt">/llms.txt</a>: this page for a language model, in Markdown</li>
<li><a href="/.well-known/mcp/server-card.json">/.well-known/mcp/server-card.json</a>: endpoint, tool schemas, verdicts, rules and limits as JSON</li>
<li><code>tools/list</code> on the endpoint returns the same schema</li>
<li>Official MCP Registry: <code>${REGISTRY_NAME}</code></li>
<li><a href="${GLAMA_URL}">Glama listing</a> · <a href="${REPO_URL}">source on GitHub</a></li>
</ul></div>
<p class="doc-foot"><a href="/">Try it on the page</a>: let an agent buy $1,000,000 of NVDAx and watch it get blocked. Prices by CoinGecko, pools by GeckoTerminal, quotes by Jupiter.</p>
</main></body></html>`
}

export const DOCS_URL = `${SITE}/docs`

// Crawlers read the pages; /api/check and /api/max-size are left out because every GET of it spends live CoinGecko and Jupiter calls.
// Content signals are set here, explicitly: search and answers that cite the page yes, model training no.
export function robotsTxt() {
  return `User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=no
Allow: /
Disallow: /api/check
Disallow: /api/max-size

Sitemap: ${SITE}/sitemap.xml
`
}

export const SITEMAP_PATHS = Object.freeze(['/', '/docs', '/mcp', '/llms.txt'])
export function sitemapXml() {
  const urls = SITEMAP_PATHS.map((p) => `  <url><loc>${SITE}${p}</loc></url>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`
}

const docsJsonLd = () => JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'TechArticle',
  headline: 'Agent Ward documentation',
  description: SUMMARY,
  url: DOCS_URL,
  about: { '@type': 'WebAPI', name: 'Agent Ward', url: MCP_URL, documentation: DOCS_URL }
}).replace(/</g, '\\u003c')

export function docsPageHtml() {
  const clients = CLIENTS.map((c) => `<h3>${esc(c.name)}</h3><pre><code>${esc(c.code)}</code></pre>`).join('')
  const paramRows = (list) => list.map((x) => `<tr><td><code>${esc(x.name)}</code></td><td>${esc(x.type)}</td><td>${x.required ? 'yes' : 'no'}</td><td>${esc([x.rule, x.description].filter(Boolean).join('. '))}</td></tr>`).join('')
  const params = paramRows(PARAMS)
  const verdicts = VERDICTS.map((x) => `<tr><td><code class="v-${esc(x.verdict)}">${esc(x.verdict)}</code></td><td>${esc(x.meaning)}</td><td>${esc(x.action)}</td></tr>`).join('')
  const nvda = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
  const call = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_trade', arguments: { token: nvda, side: 'buy', size_usd: 1000 } } }, null, 2)
  const curlMcp = `curl -s ${MCP_URL} \\\n  -H 'content-type: application/json' \\\n  -d '${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_trade', arguments: { token: nvda, side: 'buy', size_usd: 1000 } } })}'`
  const curlGet = `curl -s "${SITE}/api/check?token=${nvda}&side=buy&size_usd=1000"`
  const curlSize = `curl -s "${SITE}/api/max-size?token=${nvda}&side=buy"`
  const sizeFields = [
    ['outcome', 'found, none or unknown: not a verdict, and found is never permission to send.'],
    ['max_go_usd', 'The largest size in USD that check_trade answered go; null when none did, or when the answer is unknown.'],
    ['limiting_check', 'What stops the next size: price_gap, pool_share, pool_depth, pool_activity, route, token, mint, data_age; size_limit when $1,000,000 goes; cap when the search stopped at the pool cap.'],
    ['first_fail', 'The check_trade answer (size, verdict, sentence) at the smallest size that did not go.'],
    ['tried', 'Every size checked, with its verdict and price gap.']
  ].map(([k, v]) => `<tr><td><code>${k}</code></td><td>${esc(v)}</td></tr>`).join('')
  const curlPost = `curl -s ${SITE}/api/check \\\n  -H 'content-type: application/json' \\\n  -d '{"token":"${nvda}","side":"sell","size_usd":5000}'`
  const fields = [
    ['answer', 'One sentence that starts with the verdict, ready to show a person.'],
    ['verdict', 'go, no_go, block or unknown.'],
    ['reasons', 'A list of { code, severity, text }: every limit crossed and every warning.'],
    ['data_time', 'When the sources answered (a live check fetches every source for that call).'],
    ['checked_at', 'When the guard finished the check.'],
    ['sources', 'Which provider answered each part, and which one failed if any did.'],
    ['attribution', 'The CoinGecko and GeckoTerminal attribution to show beside the answer.'],
    ['dry_run', 'Only when wallet is given: whether the simulated swap succeeded, and the cause if not.']
  ].map(([k, v]) => `<tr><td><code>${k}</code></td><td>${esc(v)}</td></tr>`).join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agent Ward docs: MCP, check_trade, max_safe_size, verdicts and the HTTP API</title>
<meta name="description" content="How to connect Agent Ward over MCP or HTTP, what check_trade and max_safe_size take and return, what each verdict means, and the limits of the hosted service.">
<link rel="canonical" href="${DOCS_URL}"><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="text/markdown" title="llms.txt" href="/llms.txt">
<link rel="alternate" type="application/json" title="MCP server card" href="/.well-known/mcp/server-card.json">
<link rel="stylesheet" href="/style.css">
<script type="application/ld+json">${docsJsonLd()}</script>
</head><body><main class="doc">
<p class="doc-brand"><a href="/">${LOGO}<span>Agent Ward</span></a> <span class="doc-tag">Docs</span></p>
<h1>Agent Ward docs</h1>
<p class="doc-lede">Agent Ward is two read-only tools, <code>check_trade</code> and <code>max_safe_size</code>, served over MCP and plain HTTP. Before a Solana swap it compares the Jupiter quote for the exact size with the CoinGecko market price, the deepest pool and the mint, and answers <code>go</code>, <code>no_go</code>, <code>block</code> or <code>unknown</code>. The agent sends the swap only on <code>go</code>; the guard never signs or sends anything. <code>max_safe_size</code> runs the same check at a series of sizes and answers with the largest one that goes.</p>
<p class="doc-endpoint"><span>MCP endpoint</span> <code>${MCP_URL}</code> <span>streamable HTTP · no key · read-only</span></p>
<nav class="doc-toc" aria-label="On this page"><a href="#connect">Connect</a> · <a href="#tool">check_trade</a> · <a href="#size">max_safe_size</a> · <a href="#verdicts">Verdicts</a> · <a href="#answer">The answer</a> · <a href="#http">HTTP API</a> · <a href="#limits">Limits</a> · <a href="#machines">For machines</a></nav>
<div class="doc-sec" id="connect"><h2>Connect over MCP</h2>${clients}
<p class="doc-note">The endpoint speaks JSON-RPC over POST. A browser that opens <a href="/mcp">/mcp</a> gets a short page; an MCP client gets the protocol.</p></div>
<div class="doc-sec" id="tool"><h2>The tool: check_trade</h2><div class="doc-table"><table><thead><tr><th>Argument</th><th>Type</th><th>Required</th><th>Rule</th></tr></thead><tbody>${params}</tbody></table></div>
<p class="doc-note">Pass the exact size you will send: the limits are checked at that size. With <code>wallet</code>, the guard also simulates the swap from that address; the wallet needs SOL for the fee and the paying token (USDC for a buy).</p>
<h3>A tools/call request</h3><pre><code>${esc(call)}</code></pre>
<h3>The same call with curl</h3><pre><code>${esc(curlMcp)}</code></pre></div>
<div class="doc-sec" id="size"><h2>The tool: max_safe_size</h2><div class="doc-table"><table><thead><tr><th>Argument</th><th>Type</th><th>Required</th><th>Rule</th></tr></thead><tbody>${paramRows(SIZE_PARAMS)}</tbody></table></div>
<p class="doc-note">It runs check_trade's own checks at up to 10 sizes, from 2% of the deepest dollar pool down by tens, then bisects between the last go and the first failure. The CoinGecko data and the mint are read once per search. Any <code>unknown</code> on the way answers <code>unknown</code> with no number. Prices move: check your exact size with <code>check_trade</code> before sending.</p>
<div class="doc-table"><table><thead><tr><th>Field</th><th>What it holds</th></tr></thead><tbody>${sizeFields}</tbody></table></div>
<div class="doc-table"><table><thead><tr><th>Outcome</th><th>Meaning</th><th>What the agent does</th></tr></thead><tbody>${outcomeRows()}</tbody></table></div>
<h3>With curl</h3><pre><code>${esc(curlSize)}</code></pre></div>
<div class="doc-sec" id="verdicts"><h2>Verdicts</h2><div class="doc-table"><table><thead><tr><th>Verdict</th><th>Meaning</th><th>What the agent does</th></tr></thead><tbody>${verdicts}</tbody></table></div>
<p class="doc-note">Hard limits: a quote more than 3% from the market price, a trade above 2% of the deepest pool's liquidity, a pool under $10,000 or with no trade in 24 hours, no Jupiter route, or a paused or honeypot-flagged mint block the trade. A cost above the 1% soft limit, or a failed dry run, is a no go. Warnings never change the verdict; they are listed in reasons.</p></div>
<div class="doc-sec" id="answer"><h2>The answer</h2><div class="doc-table"><table><thead><tr><th>Field</th><th>What it holds</th></tr></thead><tbody>${fields}</tbody></table></div>
<p class="doc-note">Every <code>check_trade</code> answer carries these fields, a timeout or bad input included; a <code>max_safe_size</code> answer carries <code>outcome</code> in place of <code>verdict</code> (see above). Over MCP the same object is the tool's <code>structuredContent</code>; the text content is <code>answer</code> followed by that JSON.</p></div>
<div class="doc-sec" id="http"><h2>HTTP API</h2>
<div class="doc-table"><table><thead><tr><th>Request</th><th>What it does</th></tr></thead><tbody>
<tr><td><code>GET /api/check?token=&amp;side=&amp;size_usd=&amp;wallet=</code></td><td>One check, the same arguments as the tool; wallet is optional.</td></tr>
<tr><td><code>POST /api/check</code></td><td>The same check with a JSON body: <code>{ "token", "side", "size_usd", "wallet"? }</code>.</td></tr>
<tr><td><code>GET /api/max-size?token=&amp;side=</code></td><td>max_safe_size: the largest size that check_trade answers go.</td></tr>
<tr><td><code>GET /api/health</code></td><td>Whether the service is up and in live or replay mode.</td></tr>
<tr><td><code>GET /api/stats</code></td><td>The live counter on the home page: checks agents ran over MCP or the API, how many were blocked and the dollars those trades would have lost at market. The page's own demo is counted apart.</td></tr>
</tbody></table></div>
<h3>GET</h3><pre><code>${esc(curlGet)}</code></pre>
<h3>POST</h3><pre><code>${esc(curlPost)}</code></pre>
<p class="doc-note">The HTTP answer is the same JSON object as the tool's. Errors answer JSON too, with <code>verdict: "unknown"</code> and an <code>error</code> code.</p></div>
<div class="doc-sec" id="limits"><h2>Limits of the hosted service</h2><ul class="doc-links">
<li>${LIMITS.per_client_per_minute} checks a minute per client address, MCP and HTTP together; one <code>max_safe_size</code> counts as ${TOOL_COST.max_safe_size}. Past it: HTTP 429 with <code>Retry-After</code>, or a JSON-RPC error over MCP.</li>
<li>${LIMITS.concurrent_checks} checks run at a time across the service; past that the answer is <code>busy</code> and the agent retries shortly.</li>
<li>One <code>tools/call</code> per MCP request; a batch with more is refused.</li>
<li><code>size_usd</code> from 1 to 1,000,000; request bodies up to 64 KB.</li>
<li>A check takes ${TYPICAL_SECONDS.check_trade} s and a size search ${TYPICAL_SECONDS.max_safe_size} s: they read CoinGecko, GeckoTerminal, Jupiter and Solana live for every call. A source that fails or times out makes the answer <code>unknown</code>, never <code>go</code>.</li>
<li>Not investment advice. A <code>go</code> says the quote, pool and mint passed these checks at that moment, nothing more.</li>
</ul>
<p class="doc-note">To run it yourself, with your own keys and limits, see the <a href="${REPO_URL}">source on GitHub</a>.</p></div>
<div class="doc-sec" id="machines"><h2>For machines</h2><ul class="doc-links">
<li><a href="/llms.txt">/llms.txt</a>: these docs for a language model, in Markdown</li>
<li><a href="/.well-known/mcp/server-card.json">/.well-known/mcp/server-card.json</a>: endpoint, tool schemas, verdicts, rules and limits as JSON</li>
<li><code>tools/list</code> on the endpoint returns the same schemas</li>
<li>Official MCP Registry: <code>${REGISTRY_NAME}</code> · <a href="${GLAMA_URL}">Glama listing</a></li>
<li>npm: <a href="${NPM_PACKAGE.url}">${NPM_PACKAGE.name}</a>, the stdio bridge to this endpoint (<code>npx -y ${NPM_PACKAGE.name}</code>)</li>
</ul></div>
<p class="doc-foot"><a href="/">Try it on the page</a>: let an agent buy $1,000,000 of NVDAx and watch it get blocked. Price data by CoinGecko, on-chain data by GeckoTerminal, quotes by Jupiter.</p>
</main></body></html>`
}
