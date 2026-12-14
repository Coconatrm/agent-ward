import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stringifyAscii } from '../lib/replay.mjs'

const fixturesDir = fileURLToPath(new URL('../fixtures/', import.meta.url))
const entries = await readdir(fixturesDir, { withFileTypes: true })
const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.json'))

for (const file of files) {
  const target = join(fixturesDir, file.name)
  const value = JSON.parse(await readFile(target, 'utf8'))
  await writeFile(target, stringifyAscii(value) + '\n', 'utf8')
}

console.log(`Re-encoded ${files.length} fixture files as ASCII JSON`)
