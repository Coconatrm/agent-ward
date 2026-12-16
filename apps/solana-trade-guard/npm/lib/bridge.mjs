// The bridge itself; bin/agent-ward-mcp.mjs only runs it.
// Agent Ward over MCP stdio. Every JSON-RPC message from the client is forwarded to the hosted Agent Ward MCP endpoint
// (https://agentward.trade/mcp) and its answer written back as one line, so the tool, its schema and its verdicts are
// exactly the hosted ones. Nothing is stored, no key is needed, nothing is signed or sent on chain.
// AGENT_WARD_URL points it at another Agent Ward server, e.g. one you run yourself: http://127.0.0.1:8788/mcp
import fs from 'node:fs'
import readline from 'node:readline'

export const DEFAULT_URL = 'https://agentward.trade/mcp'
export const MAX_LINE_BYTES = 64 * 1024
export const TIMEOUT_MS = 60_000
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export function endpointFrom(env = process.env) {
  const raw = (env.AGENT_WARD_URL || '').trim() || DEFAULT_URL
  let url
  try { url = new URL(raw) } catch { throw new Error('AGENT_WARD_URL is not a URL') }
  if (url.username || url.password) throw new Error('AGENT_WARD_URL must not carry credentials')
  if (url.protocol === 'https:') return url.href
  if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return url.href
  throw new Error('AGENT_WARD_URL must be https, or http on localhost')
}

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
const hasId = (m) => m && typeof m === 'object' && !Array.isArray(m) && Object.hasOwn(m, 'id')

// A tool call that never reached the guard is not a verdict: say so in the words an agent acts on.
function unreachable(message, why) {
  if (!hasId(message)) return null
  if (message.method === 'tools/call') {
    const text = `Unknown: Agent Ward could not be reached (${why}). Do not sign or send the swap on this answer.`
    return { jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text }], isError: true } }
  }
  return rpcError(message.id, -32603, `Agent Ward could not be reached (${why})`)
}

export function createForwarder({ endpoint, fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  return async function forward(line) {
    if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) return rpcError(null, -32600, 'request is too large')
    let message
    try { message = JSON.parse(line) } catch { return rpcError(null, -32700, 'Parse error') }
    let res
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': `agentward-mcp/${VERSION}` },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(timeoutMs)
      })
    } catch (error) {
      return unreachable(message, error?.name === 'TimeoutError' ? 'timed out' : 'network error')
    }
    const text = await res.text().catch(() => '')
    if (res.status === 202 || !text.trim()) return null
    try { return JSON.parse(text) } catch { return unreachable(message, `HTTP ${res.status}`) }
  }
}

export async function main() {
  const arg = process.argv[2]
  if (arg === '--version' || arg === '-v') { process.stdout.write(VERSION + '\n'); return }
  if (arg === '--help' || arg === '-h') {
    process.stdout.write('agent-ward-mcp: Agent Ward MCP server over stdio (tool: check_trade).\n' +
      `Forwards to ${DEFAULT_URL}; set AGENT_WARD_URL to use another Agent Ward server.\n`)
    return
  }
  const endpoint = endpointFrom()
  const forward = createForwarder({ endpoint })
  process.stderr.write(`agent ward MCP stdio ${VERSION} -> ${endpoint}\n`)
  const pending = new Set()
  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of lines) {
    if (!line.trim()) continue
    const job = forward(line).then((reply) => { if (reply != null) process.stdout.write(JSON.stringify(reply) + '\n') })
    pending.add(job)
    job.finally(() => pending.delete(job))
  }
  await Promise.allSettled([...pending])
}
