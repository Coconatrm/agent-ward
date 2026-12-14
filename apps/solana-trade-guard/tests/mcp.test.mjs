import { CHECK_TRADE_TOOL, createMcpHandler, createStdioLineHandler, stdioStartupLine } from '../lib/mcp.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const result = { answer: 'Blocked: fake market disagreement.', verdict: 'block', mode: 'live', reasons: [] }
let guardCalls = 0
const guard = { async checkTrade() { guardCalls++; return result } }
const handle = createMcpHandler({ guard })
const call = (id, method, params) => handle({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })

console.log('initialize and tools')
const initialized = await call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
check('initialize echoes a supported protocol version', initialized.body.result.protocolVersion === '2025-06-18')
const negotiated = await call(10, 'initialize', { protocolVersion: '1900-01-01', capabilities: {}, clientInfo: { name: 'old', version: '1' } })
check('initialize negotiates the newest version for an unsupported request', negotiated.body.result.protocolVersion === '2025-06-18' && !negotiated.body.error)
const listed = await call(2, 'tools/list', {})
const tool = listed.body.result.tools[0]
check('tools/list exposes exactly check_trade', listed.body.result.tools.length === 1 && tool.name === 'check_trade')
check('tool description starts with the required warning', tool.description.startsWith('Call BEFORE any swap on Solana.'))
check('schema requires token, side, and size_usd', JSON.stringify(tool.inputSchema.required) === JSON.stringify(['token', 'side', 'size_usd']))
check('schema constrains side and size', tool.inputSchema.properties.side.enum.includes('sell') && tool.inputSchema.properties.size_usd.maximum === 1_000_000)
check('exported tool matches listed tool', CHECK_TRADE_TOOL === tool)
check('the server is named agent-ward, as the README and landing call it', initialized.body.result.serverInfo.name === 'agent-ward')
check('the tool is annotated read-only and not destructive', tool.annotations.readOnlyHint === true && tool.annotations.destructiveHint === false && typeof tool.title === 'string')
check('the tool says the agent must not send unless go', tool.description.includes('Do not sign or send the swap unless the verdict is go.') && !/\bBlocks the trade\b/.test(tool.description))
check('the output schema requires the verdict fields every answer carries', tool.outputSchema.type === 'object' && ['answer', 'verdict', 'mode', 'reasons', 'data_time', 'checked_at', 'sources', 'attribution'].every((key) => tool.outputSchema.required.includes(key)))

console.log('tool call')
const called = await call(3, 'tools/call', { name: 'check_trade', arguments: { token: '11111111111111111111111111111111', side: 'buy', size_usd: 100 } })
check('tool text starts with the verdict word', called.body.result.content[0].text.startsWith('Blocked:'))
check('tool returns structuredContent', called.body.result.structuredContent === result)
check('block verdict is not a protocol error', called.body.result.isError === false)

console.log('JSON-RPC errors')
const invalid = await handle({ id: 4, method: 'ping' })
check('bad JSON-RPC envelope returns -32600', invalid.body.error.code === -32600)
const emptyEnvelope = await handle({})
check('empty object is invalid, not a notification', emptyEnvelope.status === 200 && emptyEnvelope.body.id === null && emptyEnvelope.body.error.code === -32600)
const nonStringMethod = await handle({ jsonrpc: '2.0', method: 7 })
check('non-string method is invalid, not a notification', nonStringMethod.status === 200 && nonStringMethod.body.id === null && nonStringMethod.body.error.code === -32600)
const missing = await call(5, 'missing/method', {})
check('unknown method returns -32601', missing.body.error.code === -32601)
const badParams = await call(6, 'tools/call', { name: 'check_trade', arguments: { token: 'x', side: 'hold', size_usd: 0 } })
check('bad tool params return -32602', badParams.body.error.code === -32602)
const notification = await handle({ jsonrpc: '2.0', method: 'notifications/initialized' })
check('initialized notification returns 202 with no body', notification.status === 202 && notification.body === null)
const toolNotification = await handle({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'check_trade', arguments: { token: '11111111111111111111111111111111', side: 'buy', size_usd: 100 } } })
check('tool call notification returns no body and is not executed', toolNotification.status === 202 && toolNotification.body === null && guardCalls === 1)

console.log('stdio notifications')
let stdout = ''
const handleLine = createStdioLineHandler({ handle, write: (text) => { stdout += text } })
await handleLine(JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'check_trade', arguments: { token: '11111111111111111111111111111111', side: 'buy', size_usd: 100 } } }))
await handleLine(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping' }))
const outputLines = stdout.trim().split('\n').filter(Boolean)
const stdioReply = outputLines.length === 1 ? JSON.parse(outputLines[0]) : null
check('stdio writes nothing for a tool notification', outputLines.length === 1 && stdioReply?.id === 9, stdout)
check('stdio startup line reports replay mode', stdioStartupLine('replay').includes('(replay)'))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const line of failures) console.log(line); process.exit(1) }
