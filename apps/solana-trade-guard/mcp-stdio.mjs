import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createRuntime, guardModeFromEnv } from './lib/build.mjs'
import { createMcpHandler, createStdioLineHandler, stdioStartupLine } from './lib/mcp.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
try {
  const env = process.env
  const mode = guardModeFromEnv(env)
  const { guard } = createRuntime({ env, mode, here: HERE })
  const handle = createMcpHandler({ guard: {
    checkTrade: (input) => guard.checkTrade(input, { via: 'mcp' }),
    maxSafeSize: (input) => guard.maxSafeSize(input, { via: 'mcp' })
  } })
  const handleLine = createStdioLineHandler({ handle, write: (text) => process.stdout.write(text) })
  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  process.stderr.write(stdioStartupLine(mode) + '\n')

  for await (const line of lines) {
    if (!line.trim()) continue
    await handleLine(line)
  }
} catch (error) {
  process.stderr.write(String(error?.message || 'trade guard startup failed') + '\n')
  process.exitCode = 1
}
