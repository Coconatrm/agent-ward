const form = document.querySelector('#check-form')
const mintInput = document.querySelector('#mint')
const sideInput = document.querySelector('#side')
const sizeInput = document.querySelector('#size-usd')
const submitButton = document.querySelector('#check-button')
const result = document.querySelector('#result')
// Theme control (owner 2026-12-14): light, dark and linen (the calm one). The first visit shows the system's theme; a click
// moves to the next one and is remembered.
const THEMES = ['light', 'dark', 'linen']
const themeButton = document.querySelector('#theme-toggle')
function currentTheme () {
  try { const value = localStorage.getItem('theme'); if (THEMES.includes(value)) return value } catch {}
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}
const THEME_ICONS = {
  light: [['circle', { cx: 12, cy: 12, r: 4 }], ['path', { d: 'M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4' }]],
  dark: [['path', { d: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z' }]],
  linen: [['path', { d: 'M5 19c0-8 5-13 14-14-1 9-6 14-14 14z' }], ['path', { d: 'M5 19l7-7' }]]
}
function themeIcon (value) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  for (const [tag, attrs] of THEME_ICONS[value] || []) {
    const part = document.createElementNS(ns, tag)
    for (const [k, v] of Object.entries(attrs)) part.setAttribute(k, String(v))
    svg.append(part)
  }
  return svg
}
function showTheme (value) {
  const next = THEMES[(THEMES.indexOf(value) + 1) % THEMES.length]
  themeButton.replaceChildren(themeIcon(value))
  themeButton.setAttribute('aria-label', `Theme: ${value}. Switch to ${next}`)
  themeButton.title = `Theme: ${value} (click for ${next})`
}
function applyTheme (value) {
  document.documentElement.dataset.theme = value
  showTheme(value)
  try { localStorage.setItem('theme', value) } catch {}
}
showTheme(currentTheme())
themeButton.addEventListener('click', () => applyTheme(THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length]))

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

// CoinGecko attribution sits right under the numbers it covers, in the guide's words: the sentence comes from the
// answer's attribution object and only its link_text ("CoinGecko", "GeckoTerminal") is the link. Links go only to
// those two sites; anything else falls back to plain text.
const ATTRIBUTION_HOSTS = /^https:\/\/www\.(?:coingecko|geckoterminal)\.com(?:\/[\w\-/]*)?$/
const FALLBACK_ATTRIBUTION = [
  { text: 'Price data by CoinGecko', link_text: 'CoinGecko', href: 'https://www.coingecko.com' },
  { text: 'On-chain data provided by GeckoTerminal', link_text: 'GeckoTerminal', href: 'https://www.geckoterminal.com' }
]
function attributionLine(data) {
  const line = element('p', 'attribution')
  let items = [data?.attribution?.coingecko, data?.attribution?.geckoterminal].filter((item) => typeof item?.text === 'string')
  if (!items.length) items = FALLBACK_ATTRIBUTION
  for (const item of items) {
    const linkable = typeof item.href === 'string' && ATTRIBUTION_HOSTS.test(item.href)
    const linkText = typeof item.link_text === 'string' && item.text.includes(item.link_text) ? item.link_text : item.text
    const at = linkable ? item.text.indexOf(linkText) : -1
    if (at < 0) {
      line.append(document.createTextNode(item.text + '. '))
      continue
    }
    const link = element('a', '', linkText)
    link.href = item.href
    link.target = '_blank'
    link.rel = 'noopener'
    line.append(document.createTextNode(item.text.slice(0, at)), link, document.createTextNode(item.text.slice(at + linkText.length) + '. '))
  }
  line.append(document.createTextNode('Quotes by Jupiter.'))
  return line
}

function showMessage(message) {
  result.replaceChildren(element('p', 'error-message', message))
}

function renderList(title, items) {
  const heading = element('h3', '', title)
  if (title === 'Sources') { const tip = element('span', '', title); tip.dataset.tip = 'Where each number came from: ok answered, failed did not.'; tip.tabIndex = 0; heading.replaceChildren(tip) }
  const list = element('ul')
  for (const item of items) {
    if (typeof item === 'string') { list.append(element('li', '', item)); continue }
    // A source line: its name, then ok in green or failed in red.
    const li = element('li', '', item.name + ': ')
    li.append(element('span', item.ok ? 'source-ok' : 'source-failed', item.ok ? 'ok' : 'failed'))
    list.append(li)
  }
  return [heading, list]
}

function renderResult(data) {
  const verdict = typeof data.verdict === 'string' ? data.verdict : 'unknown'
  const title = element('div', 'result-title')
  const VERDICT_CLASS = { go: 'verdict-go', no_go: 'verdict-no-go', block: 'verdict-block', unknown: 'verdict-unknown' }
  title.classList.add(VERDICT_CLASS[verdict] || 'verdict-unknown')
  const VERDICT_TIP = { go: 'Inside the limits: the agent may send it.', no_go: 'Do not send it now; it may pass later.', block: 'Do not send this swap.', unknown: 'Not enough data: do not send.' }
  const stamp = element('span', 'verdict-stamp', verdict)
  stamp.dataset.tip = VERDICT_TIP[verdict] || VERDICT_TIP.unknown
  stamp.tabIndex = 0
  title.append(stamp)
  title.append(element('p', '', typeof data.answer === 'string' ? data.answer : 'No answer was returned.'))

  const reasons = Array.isArray(data.reasons)
    ? data.reasons.map((item) => typeof item?.text === 'string' ? item.text : 'Unspecified reason.')
    : []
  const sources = Array.isArray(data.sources)
    ? data.sources.map((item) => ({ name: typeof item?.name === 'string' ? item.name : 'source', ok: item?.ok === true }))
    : []
  const children = [title]
  // What an agent trusting the quote alone would have done: the reason this guard exists, on every answer it gives.
  const contrast = window.AgentWardSaved ? window.AgentWardSaved.naiveContrast(data) : null
  if (contrast) {
    const box = element('div', 'contrast')
    box.append(element('p', 'contrast-naive', contrast.naive), element('p', 'contrast-caught', contrast.caught))
    children.push(box)
  }
  // What was measured, each against its limit: a Go is grounded in the same numbers a block is.
  const checks = window.AgentWardSaved ? window.AgentWardSaved.checksList(data) : []
  if (checks.length) {
    const list = element('ul', 'checks')
    for (const item of checks) {
      const line = element('li', item.warn ? 'check-warn' : item.ok ? 'check-ok' : 'check-bad')
      line.append(element('span', 'check-mark', item.warn ? '!' : item.ok ? '\u2713' : '\u2717'), document.createTextNode(' ' + item.text))
      list.append(line)
    }
    children.push(element('h3', '', 'What was checked'), list)
  }
  if (reasons.length) children.push(...renderList('Reasons', reasons))
  children.push(...renderList('Sources', sources.length ? sources : ['No sources were returned.']))
  const time = window.AgentWardSaved ? window.AgentWardSaved.utcTime(data.data_time) : null
  children.push(element('p', 'data-time', `Data time: ${time || 'unavailable'}`))
  children.push(attributionLine(data))
  result.replaceChildren(...children)
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', () => {
    const target = document.getElementById(button.dataset.copy)
    if (!target) return
    // When the browser refuses the clipboard, the text is selected and the button says how to copy it by hand.
    const byHand = () => {
      const range = document.createRange()
      range.selectNodeContents(target)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      button.textContent = 'Press Ctrl+C'
      window.setTimeout(() => { button.textContent = 'Copy' }, 2500)
    }
    if (!navigator.clipboard) return byHand()
    navigator.clipboard.writeText(target.textContent).then(() => {
      button.textContent = 'Copied'
      window.setTimeout(() => { button.textContent = 'Copy' }, 1200)
    }).catch(byHand)
  })
}

for (const button of document.querySelectorAll('[data-mint]')) {
  button.addEventListener('click', () => {
    mintInput.value = button.dataset.mint
    // an example may also carry a side and a size (the blocked one does); the others reset to a $1,000 buy
    sideInput.value = button.dataset.side || 'buy'
    sizeInput.value = button.dataset.size || '1000'
    mintInput.focus()
  })
}

// A trap card fills the form like an example and runs the check at once, then brings the answer into view.
for (const button of document.querySelectorAll('[data-trap]')) {
  button.addEventListener('click', () => {
    mintInput.value = button.dataset.trap
    sideInput.value = button.dataset.side || 'buy'
    sizeInput.value = button.dataset.size || '1000'
    form.requestSubmit()
    document.getElementById('result').scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
}

// The demo sentence with its dollar amounts and percentages in bold: the eye lands on the numbers that make the case.
// Built as text nodes and <strong> elements, never as markup.
function withFigures(node, text) {
  const parts = String(text).split(/(\$[0-9][0-9,]*(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?%)/)
  parts.forEach((part, i) => {
    if (!part) return
    node.append(i % 2 ? element('strong', 'figure', part) : document.createTextNode(part))
  })
  return node
}

// "Connect your agent": the config for the client the reader uses, and an HTTP call they can build and run here.
const MCP_URL = 'https://agentward.trade/mcp'
const CLIENTS = {
  cursor: { code: JSON.stringify({ mcpServers: { 'agent-ward': { url: MCP_URL } } }), hint: 'Paste into ~/.cursor/mcp.json (Windsurf: ~/.codeium/windsurf/mcp_config.json).' },
  'claude-code': { code: `claude mcp add --transport http agent-ward ${MCP_URL}`, hint: 'Run once in a terminal; the tool is then there in every session.' },
  'claude-desktop': { code: JSON.stringify({ mcpServers: { 'agent-ward': { command: 'npx', args: ['-y', 'mcp-remote', MCP_URL] } } }), hint: 'Add to claude_desktop_config.json and restart the app. Needs Node.js.' },
  vscode: { code: JSON.stringify({ servers: { 'agent-ward': { type: 'http', url: MCP_URL } } }), hint: 'Paste into .vscode/mcp.json in your project.' }
}
for (const tab of document.querySelectorAll('.client-tab')) {
  tab.addEventListener('click', () => {
    const c = CLIENTS[tab.dataset.client]
    if (!c) return
    for (const t of document.querySelectorAll('.client-tab')) t.setAttribute('aria-selected', String(t === tab))
    document.getElementById('mcp-config').textContent = c.code
    document.getElementById('mcp-hint').textContent = c.hint
  })
}

const httpToken = document.getElementById('http-token')
const httpSide = document.getElementById('http-side')
const httpSize = document.getElementById('http-size')
const httpParams = () => new URLSearchParams({ token: httpToken.value, side: httpSide.value, size_usd: httpSize.value })
function showCurl() {
  document.getElementById('curl-example').textContent = `curl "https://agentward.trade/api/check?${httpParams().toString()}"`
}
for (const input of [httpToken, httpSide, httpSize]) input.addEventListener('change', showCurl)
document.getElementById('http-run').addEventListener('click', async () => {
  const run = document.getElementById('http-run')
  const box = document.getElementById('http-answer-box')
  const out = document.getElementById('http-answer')
  run.disabled = true
  run.textContent = 'Checking…'
  box.hidden = false
  out.textContent = 'Asking CoinGecko, Jupiter and Solana…'
  // The same answer an agent gets, as JSON: the page adds nothing to it.
  const answer = await requestCheck(httpParams())
  out.textContent = answer.data ? JSON.stringify(answer.data, null, 2) : answer.message
  run.disabled = false
  run.textContent = 'Run it'
})

// One request to the guard. Resolves to { data } on an answer or { message } with a plain failure sentence.
async function requestCheck(params) {
  try {
    const response = await fetch('/api/check?' + params.toString(), { headers: { accept: 'application/json', 'x-agent-ward-client': 'page' }, signal: AbortSignal.timeout(90_000) })
    setTimeout(loadStats, 1500)
    let data = null
    try { data = await response.json() } catch {}

    if (response.status === 429) {
      const retryHeader = response.headers.get('retry-after')
      const retryBody = typeof data?.answer === 'string' ? /retry in (\d+) seconds/i.exec(data.answer)?.[1] : null
      const retryN = Number(retryHeader)
      const wait = retryHeader && Number.isFinite(retryN) && retryN >= 0 ? String(retryN) : retryBody || 'a few'
      return { message: `Too many checks from your address; try again in ${wait} seconds.` }
    }
    if (response.status === 503) return { message: 'The guard is busy; try again shortly.' }
    if (!response.ok || !data) return { message: 'The check could not be completed.' }
    return { data }
  } catch {
    return { message: 'Network failure. Check your connection and try again.' }
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (!form.reportValidity()) return

  const params = new URLSearchParams({
    token: mintInput.value.trim(),
    side: sideInput.value,
    size_usd: sizeInput.value
  })
  submitButton.disabled = true
  submitButton.textContent = 'Checking...'
  result.setAttribute('aria-busy', 'true')
  result.replaceChildren(element('p', 'result-placeholder', 'Checking the quote, market, pool and mint...'))

  const outcome = await requestCheck(params)
  if (outcome.data) renderResult(outcome.data)
  else showMessage(outcome.message)
  submitButton.disabled = false
  submitButton.textContent = 'Check trade'
  result.setAttribute('aria-busy', 'false')
})

// The one-click demo: an agent tries a $1,000,000 NVDAx buy; the page shows one sentence and one number.
const DEMO_MINT = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
const demoResult = document.querySelector('#demo-result')
const demoButtons = [...document.querySelectorAll('[data-demo-size]')]
// The three token endpoints are CoinGecko's on-chain API, served by GeckoTerminal: named as the footer names them.
const PROVIDERS = [[/^coingecko/i, 'GeckoTerminal'], [/^jupiter/i, 'Jupiter'], [/^solana rpc/i, 'Solana RPC']]

function sourcesLine(data) {
  // one entry per provider, marked failed when any of its calls failed
  const failedBy = new Map()
  for (const item of Array.isArray(data.sources) ? data.sources : []) {
    const raw = typeof item?.name === 'string' ? item.name : 'source'
    const name = (PROVIDERS.find(([pattern]) => pattern.test(raw)) || [null, raw])[1]
    failedBy.set(name, failedBy.get(name) === true || item?.ok !== true)
  }
  const names = [...failedBy].map(([name, failed]) => failed ? name + ' (failed)' : name)
  const time = (window.AgentWardSaved && window.AgentWardSaved.utcTime(data.data_time)) || 'unavailable'
  return `Sources: ${names.length ? names.join(', ') : 'none returned'}. Data time: ${time}.`
}

function renderDemo(data) {
  const saved = window.AgentWardSaved ? window.AgentWardSaved.savedUsd(data) : null
  const verdict = typeof data.verdict === 'string' ? data.verdict : 'unknown'
  const VERDICT_CLASS = { go: 'verdict-go', no_go: 'verdict-no-go', block: 'verdict-block', unknown: 'verdict-unknown' }
  const headline = element('p', 'demo-headline ' + (VERDICT_CLASS[verdict] || 'verdict-unknown'))
  const children = [headline]
  if (saved != null) {
    // Say what the trade would get at market, not a counterfactual "saved": the agent lost nothing, it was stopped.
    const S = window.AgentWardSaved, symbol = typeof data.token?.symbol === 'string' && data.token.symbol ? data.token.symbol : 'the token'
    const worth = element('span', 'demo-number', S.dollars(data.size_usd - saved))
    if (data.side === 'buy') headline.append(element('span', 'demo-stamp', 'Blocked.'), document.createTextNode(` This ${S.dollars(data.size_usd)} buy would get ${symbol} worth `), worth, document.createTextNode(' at market.'))
    else headline.append(element('span', 'demo-stamp', 'Blocked.'), document.createTextNode(` ${symbol} worth ${S.dollars(data.size_usd)} at market would sell for `), worth, document.createTextNode('.'))
    children.push(withFigures(element('p', 'demo-reason'), S.differenceLine(data)))
  } else {
    headline.textContent = typeof data.answer === 'string' ? data.answer : 'No answer was returned.'
  }
  children.push(element('p', 'demo-sources', sourcesLine(data)))
  children.push(attributionLine(data))
  demoResult.replaceChildren(...children)
}

for (const button of demoButtons) {
  button.addEventListener('click', async () => {
    const size = button.dataset.demoSize
    for (const other of demoButtons) other.disabled = true
    demoResult.setAttribute('aria-busy', 'true')
    demoResult.replaceChildren(element('p', 'demo-hint', `The agent asks Agent Ward about a $${Number(size).toLocaleString('en-US')} NVDAx buy...`))
    const outcome = await requestCheck(new URLSearchParams({ token: DEMO_MINT, side: 'buy', size_usd: size }))
    if (outcome.data) renderDemo(outcome.data)
    else demoResult.replaceChildren(element('p', 'error-message', outcome.message))
    for (const other of demoButtons) other.disabled = false
    demoResult.setAttribute('aria-busy', 'false')
  })
}

// The live counter under the intro (/api/stats): checks agents ran over MCP or the API, how many were blocked and the
// dollars those blocked trades would have lost at market. The page's own demo is counted apart, so clicking the $1M
// button never inflates what agents were spared. Nothing is shown when the counter is unavailable.
const statsLine = document.querySelector('#ward-stats')
const STAT_DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const count = (n) => n.toLocaleString('en-US')
async function loadStats () {
  if (!statsLine) return
  let data = null
  try { data = await (await fetch('/api/stats', { headers: { accept: 'application/json' } })).json() } catch {}
  if (!data?.available || !data.since) { statsLine.hidden = true; return }
  const since = STAT_DATE.format(new Date(data.since))
  const a = data.agents, page = data.page
  const pageText = page.checks ? ` This page's demo has run ${count(page.checks)} more, counted apart.` : ''
  statsLine.replaceChildren()
  if (a.checks === 0) {
    statsLine.append(`Live counter since ${since}: no agent has called the guard over MCP or the API yet.${pageText}`)
  } else if (a.blocked === 0) {
    statsLine.append(`Live counter since ${since}: agents ran ${count(a.checks)} check${a.checks === 1 ? '' : 's'} over MCP or the API, none blocked.${pageText}`)
  } else {
    const b = document.createElement('strong'); b.textContent = '$' + count(a.saved_usd)
    statsLine.append(`Live counter since ${since}: agents ran ${count(a.checks)} check${a.checks === 1 ? '' : 's'} over MCP or the API; the ${count(a.blocked)} blocked ${a.blocked === 1 ? 'one was' : 'ones were'} `, b, ` worse than the market price.${pageText}`)
  }
  statsLine.hidden = false
}
loadStats()
