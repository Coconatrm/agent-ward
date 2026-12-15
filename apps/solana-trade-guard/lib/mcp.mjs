export const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze(['2025-06-18', '2025-03-26', '2024-11-05'])

export const CHECK_TRADE_TOOL = Object.freeze({
  name: 'check_trade',
  title: 'Check a Solana trade before sending it',
  description: 'Call BEFORE any swap on Solana. Compares the Jupiter quote for the exact size with the CoinGecko market price, the deepest dollar pool and the mint on chain, and returns go, no_go, block or unknown with the reasons. Do not sign or send the swap unless the verdict is go. Read-only: it never signs or sends a transaction.',
  inputSchema: {
    type: 'object',
    properties: {
      token: { type: 'string', pattern: '^[123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz]{32,44}$', description: 'Solana token mint address.' },
      side: { type: 'string', enum: ['buy', 'sell'] },
      size_usd: { type: 'number', minimum: 1, maximum: 1_000_000 },
      wallet: { type: 'string', pattern: '^[123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz]{32,44}$', description: 'Optional wallet for simulation only. Nothing is signed.' }
    },
    required: ['token', 'side', 'size_usd'],
    additionalProperties: false
  },
  // Every answer, including a timeout or bad input, carries these fields; the rest of the result is described in the README.
  outputSchema: {
    type: 'object',
    properties: {
      answer: { type: 'string', description: 'One plain sentence that starts with the verdict.' },
      verdict: { type: 'string', enum: ['go', 'no_go', 'block', 'unknown'] },
      mode: { type: 'string', enum: ['live', 'replay'] },
      reasons: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            code: { type: 'string' },
            severity: { type: 'string', enum: ['unknown', 'block', 'no_go', 'warn', 'info'] },
            text: { type: 'string' }
          },
          required: ['code', 'severity', 'text']
        }
      },
      data_time: { type: ['string', 'null'], description: 'When the oldest source answered (ISO 8601, UTC).' },
      checked_at: { type: 'string' },
      sources: { type: 'array', items: { type: 'object' } },
      attribution: { type: 'object' }
    },
    required: ['answer', 'verdict', 'mode', 'reasons', 'data_time', 'checked_at', 'sources', 'attribution']
  },
  annotations: {
    title: 'Check a Solana trade before sending it',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true
  }
})

export function errorResponse(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } }
}

function isNotification(message) {
  return message && typeof message === 'object' && !Array.isArray(message) &&
    message.jsonrpc === '2.0' && typeof message.method === 'string' && !Object.hasOwn(message, 'id')
}

export const stdioStartupLine = (mode) => `solana trade guard MCP stdio (${mode})`

export function createStdioLineHandler({ handle, write } = {}) {
  if (typeof handle !== 'function') throw new TypeError('handle is required')
  if (typeof write !== 'function') throw new TypeError('write is required')

  return async function handleLine(line) {
    let message
    try { message = JSON.parse(line) } catch {
      write(JSON.stringify(errorResponse(null, -32700, 'Parse error')) + '\n')
      return
    }
    try {
      const reply = await handle(message)
      if (reply.body != null) write(JSON.stringify(reply.body) + '\n')
    } catch {
      if (isNotification(message)) return
      write(JSON.stringify(errorResponse(message?.id, -32603, 'internal error')) + '\n')
    }
  }
}

function validToolArguments(value) {
  const address = /^[123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz]{32,44}$/
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (Object.keys(value).some((key) => !['token', 'side', 'size_usd', 'wallet'].includes(key))) return false
  if (typeof value.token !== 'string' || !address.test(value.token)) return false
  if (value.side !== 'buy' && value.side !== 'sell') return false
  if (typeof value.size_usd !== 'number' || !Number.isFinite(value.size_usd) || value.size_usd < 1 || value.size_usd > 1_000_000) return false
  if (value.wallet != null && (typeof value.wallet !== 'string' || !address.test(value.wallet))) return false
  return true
}

export function createMcpHandler({ guard } = {}) {
  if (typeof guard?.checkTrade !== 'function') throw new TypeError('guard is required')

  return function handle(message) {
    const id = message?.id ?? null
    if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return { status: 200, body: errorResponse(id, -32600, 'Invalid Request') }
    }
    if (isNotification(message)) return { status: 202, body: null }

    if (message.method === 'notifications/initialized') return { status: 200, body: errorResponse(id, -32600, 'Invalid Request') }

    if (message.method === 'initialize') {
      const protocolVersion = message.params?.protocolVersion
      const selectedVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(protocolVersion) ? protocolVersion : SUPPORTED_PROTOCOL_VERSIONS[0]
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: selectedVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'agent-ward', title: 'Agent Ward', version: '1.0.0' }
          }
        }
      }
    }

    if (message.method === 'ping') return { status: 200, body: { jsonrpc: '2.0', id, result: {} } }
    if (message.method === 'tools/list') {
      if (message.params != null && (typeof message.params !== 'object' || Array.isArray(message.params))) {
        return { status: 200, body: errorResponse(id, -32602, 'Invalid params') }
      }
      return { status: 200, body: { jsonrpc: '2.0', id, result: { tools: [CHECK_TRADE_TOOL] } } }
    }
    if (message.method === 'tools/call') {
      if (message.params?.name !== CHECK_TRADE_TOOL.name || !validToolArguments(message.params?.arguments)) {
        return { status: 200, body: errorResponse(id, -32602, 'Invalid params') }
      }
      const trade = guard.checkTrade(message.params.arguments)
      const response = Promise.resolve(trade).then((result) => ({
        status: 200,
        body: {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: result.answer + '\n\n' + JSON.stringify(result) }],
            structuredContent: result,
            isError: false
          }
        }
      }))
      if (trade?.settled) response.settled = trade.settled
      return response
    }
    return { status: 200, body: errorResponse(id, -32601, 'Method not found') }
  }
}
