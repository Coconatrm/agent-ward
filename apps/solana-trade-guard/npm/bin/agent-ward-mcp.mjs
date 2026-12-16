#!/usr/bin/env node
// Agent Ward MCP over stdio: see lib/bridge.mjs.
import { main } from '../lib/bridge.mjs'

main().catch((error) => {
  process.stderr.write(String(error?.message || 'agent ward MCP stdio failed') + '\n')
  process.exitCode = 1
})
