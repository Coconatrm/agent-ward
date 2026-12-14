// apps/solana-trade-guard/tests/server-source.test.mjs: startup environment loading source checks.
//
// Run: node apps/solana-trade-guard/tests/server-source.test.mjs

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const source = fs.readFileSync(fileURLToPath(new URL('../server.mjs', import.meta.url)), 'utf8')
const direct = source.indexOf('if (invokedDirectly)')
const body = source.slice(direct)
const existsAt = body.indexOf('fs.existsSync(ENV_FILE)')
const loadAt = body.indexOf('process.loadEnvFile(ENV_FILE)')
const envAt = body.indexOf('const env = process.env')

console.log('server startup source')
check('direct startup builds the adjacent environment file path', body.includes("const ENV_FILE = path.join(HERE, '.env')"))
check('direct startup guards environment loading with file existence', existsAt >= 0 && existsAt < loadAt)
check('direct startup guards environment loading with API availability', body.includes("typeof process.loadEnvFile === 'function'") && loadAt >= 0)
check('direct startup loads before reading the environment', loadAt >= 0 && loadAt < envAt)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const failure of failures) console.log(failure); process.exit(1) }
