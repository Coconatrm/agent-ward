// What an agent, an LLM or a catalog reads about Agent Ward: the /mcp page for people, /llms.txt for models and the
// server card for machines. All three are built from CHECK_TRADE_TOOL, so the tool described is always the tool served.
import { CHECK_TRADE_TOOL, SUPPORTED_PROTOCOL_VERSIONS } from './mcp.mjs'

export const SITE = 'https://agentward.trade'
export const MCP_URL = `${SITE}/mcp`
export const REPO_URL = 'https://github.com/Coconatrm/agent-ward'
export const REGISTRY_NAME = 'io.github.Coconatrm/agent-ward'
export const GLAMA_URL = 'https://glama.ai/mcp/servers/Coconatrm/agent-ward'
export const SERVER_VERSION = '1.0.0'
const SUMMARY = 'A read-only pre-trade check for AI agents on Solana. Before a swap it compares the Jupiter quote for the exact size with the CoinGecko market price, the deepest dollar pool and the token mint, and answers go, no_go, block or unknown with the reasons.'

export const VERDICTS = Object.freeze([
  { verdict: 'go', meaning: 'Every check passed. Warnings, if any, are named in reasons.', action: 'The agent may send the swap.' },
  { verdict: 'no_go', meaning: 'A limit was crossed, for example the quote is too far from the market price.', action: 'Do not send. Retry smaller or later.' },
  { verdict: 'block', meaning: 'A hard stop: the price, the pool or the mint makes this trade unsafe at this size.', action: 'Do not send.' },
  { verdict: 'unknown', meaning: 'A source could not answer, or the input was invalid. Missing data is never a go.', action: 'Do not send. Retry later.' }
])

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const props = CHECK_TRADE_TOOL.inputSchema.properties
const required = new Set(CHECK_TRADE_TOOL.inputSchema.required)
const rule = (p) => p.enum ? p.enum.join(' or ')
  : p.pattern ? 'base58, 32 to 44 characters'
  : (p.minimum != null && p.maximum != null) ? `${p.minimum.toLocaleString('en-US')} to ${p.maximum.toLocaleString('en-US')}`
  : ''
export const PARAMS = Object.freeze(Object.entries(props).map(([name, p]) => ({
  name, type: p.type, required: required.has(name), rule: rule(p),
  description: p.description || { side: 'Direction of the trade.', size_usd: 'Trade size in US dollars.' }[name] || ''
})))

export const CLIENTS = Object.freeze([
  { name: 'Claude Code', code: `claude mcp add --transport http agent-ward ${MCP_URL}` },
  { name: 'Claude Desktop, Cursor, Windsurf and other clients (mcp.json)', code: `{ "mcpServers": { "agent-ward": { "url": "${MCP_URL}" } } }` },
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
    protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
    capabilities: { tools: {} },
    authentication: { required: false },
    tools: [CHECK_TRADE_TOOL],
    verdicts: VERDICTS,
    rules: [
      'Call check_trade before every Solana swap, with the exact size you will send.',
      'Send the swap only when verdict is go.',
      'unknown is never a go: missing data stops the trade.',
      'The tool is read-only: it never signs or sends a transaction, and wallet is used for simulation only.'
    ],
    limits: { one_tool_call_per_request: true, rate_limited_per_client: true },
    links: { llms_txt: `${SITE}/llms.txt`, http_api: `${SITE}/api/check?token=<mint>&side=buy&size_usd=1000`, mcp_registry: REGISTRY_NAME, glama: GLAMA_URL }
  }
}

export function llmsTxt() {
  const p = PARAMS.map((x) => `- \`${x.name}\` (${x.type}${x.required ? ', required' : ', optional'}${x.rule ? `, ${x.rule}` : ''}): ${x.description}`).join('\n')
  const v = VERDICTS.map((x) => `- \`${x.verdict}\`: ${x.meaning} ${x.action}`).join('\n')
  return `# Agent Ward

> ${SUMMARY}

Agent Ward is one MCP tool, \`check_trade\`. Call it before every Solana swap and send the swap only when the verdict is \`go\`. It never signs or sends a transaction.

## Connect

- MCP endpoint (streamable HTTP, JSON-RPC over POST, no key): ${MCP_URL}
- Claude Code: \`claude mcp add --transport http agent-ward ${MCP_URL}\`
- mcp.json: \`{ "mcpServers": { "agent-ward": { "url": "${MCP_URL}" } } }\`
- HTTP without MCP: \`GET ${SITE}/api/check?token=<mint>&side=buy&size_usd=1000\`

## check_trade arguments

${p}

## Verdicts

${v}

Every answer carries \`answer\` (one sentence that starts with the verdict), \`verdict\`, \`reasons\` (code, severity, text), \`data_time\`, \`checked_at\`, \`sources\` and \`attribution\`.

## Machine-readable

- [Server card](${SITE}/.well-known/mcp/server-card.json): name, endpoint, tool schema, verdicts and rules as JSON
- [MCP page](${MCP_URL}): the same for people
- [Live demo](${SITE}/): a $1,000,000 NVDAx buy that the guard blocks

## Optional

- [Source code](${REPO_URL})
- [Official MCP Registry entry](https://registry.modelcontextprotocol.io/v0/servers?search=agent-ward): \`${REGISTRY_NAME}\`
- [Glama listing](${GLAMA_URL})
- Data: prices by CoinGecko, on-chain pools by GeckoTerminal, quotes by Jupiter, mint reads from Solana RPC.
`
}

const jsonLd = () => JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'WebAPI',
  name: 'Agent Ward MCP',
  description: SUMMARY,
  url: MCP_URL,
  documentation: `${SITE}/llms.txt`,
  provider: { '@type': 'Organization', name: 'Agent Ward', url: SITE },
  isAccessibleForFree: true,
  sameAs: [REPO_URL, GLAMA_URL]
}).replace(/</g, '\\u003c')

const LOGO = '<svg class="doc-logo" viewBox="0 0 512 512" aria-hidden="true" focusable="false"><path class="logo-body" d="M41 42C86 42 147 6 256 6S426 42 471 42V190Q471 220 467 245H304V159H41ZM41 190H208V277H460Q425 408 256 506Q41 374 41 190Z"/><rect class="logo-dot" x="224" y="186" width="64" height="64"/></svg>'

export function mcpPageHtml() {
  const clients = CLIENTS.map((c) => `<h3>${esc(c.name)}</h3><pre><code>${esc(c.code)}</code></pre>`).join('')
  const params = PARAMS.map((x) => `<tr><td><code>${esc(x.name)}</code></td><td>${esc(x.type)}</td><td>${x.required ? 'yes' : 'no'}</td><td>${esc([x.rule, x.description].filter(Boolean).join('. '))}</td></tr>`).join('')
  const verdicts = VERDICTS.map((x) => `<tr><td><code class="v-${esc(x.verdict)}">${esc(x.verdict)}</code></td><td>${esc(x.meaning)}</td><td>${esc(x.action)}</td></tr>`).join('')
  const call = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_trade', arguments: { token: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', side: 'buy', size_usd: 1000 } } }, null, 2)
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
<p class="doc-lede">One read-only tool, <code>check_trade</code>. It compares the Jupiter quote for the exact size with the CoinGecko market price, the deepest pool and the mint, and answers <code>go</code>, <code>no_go</code>, <code>block</code> or <code>unknown</code>. Send the swap only on <code>go</code>.</p>
<p class="doc-endpoint"><span>Endpoint</span> <code>${MCP_URL}</code> <span>streamable HTTP · no key · never signs</span></p>
<div class="doc-sec"><h2>Connect</h2>${clients}</div>
<div class="doc-sec"><h2>The tool: check_trade</h2><div class="doc-table"><table><thead><tr><th>Argument</th><th>Type</th><th>Required</th><th>Rule</th></tr></thead><tbody>${params}</tbody></table></div>
<h3>A call</h3><pre><code>${esc(call)}</code></pre></div>
<div class="doc-sec"><h2>Verdicts</h2><div class="doc-table"><table><thead><tr><th>Verdict</th><th>Meaning</th><th>What the agent does</th></tr></thead><tbody>${verdicts}</tbody></table></div>
<p class="doc-note">Every answer carries <code>answer</code>, <code>verdict</code>, <code>reasons</code>, <code>data_time</code>, <code>checked_at</code>, <code>sources</code> and <code>attribution</code>, including a timeout or bad input.</p></div>
<div class="doc-sec"><h2>For machines</h2><ul class="doc-links">
<li><a href="/llms.txt">/llms.txt</a>: this page for a language model, in Markdown</li>
<li><a href="/.well-known/mcp/server-card.json">/.well-known/mcp/server-card.json</a>: endpoint, tool schema, verdicts and rules as JSON</li>
<li><code>tools/list</code> on the endpoint returns the same schema</li>
<li>Official MCP Registry: <code>${REGISTRY_NAME}</code></li>
<li><a href="${GLAMA_URL}">Glama listing</a> · <a href="${REPO_URL}">source on GitHub</a></li>
</ul></div>
<p class="doc-foot"><a href="/">Try it on the page</a>: let an agent buy $1,000,000 of NVDAx and watch it get blocked. Prices by CoinGecko, pools by GeckoTerminal, quotes by Jupiter.</p>
</main></body></html>`
}
