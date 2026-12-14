import { fileURLToPath } from 'node:url'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { scanFixtures } from '../lib/fixture-scan.mjs'
import { removeJsonFixtures } from '../lib/fixture-cleanup.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const line = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(line); console.log(line)
}

const fixturesDir = fileURLToPath(new URL('../fixtures/', import.meta.url))
const { fileCount, tooLarge, unsafe, nonAscii } = await scanFixtures(fixturesDir)

check('fixture folder holds at most 60 files', fileCount <= 60, String(fileCount))
check('every fixture file is at most 200 KB', tooLarge.length === 0, tooLarge.join(', '))
check('fixtures contain no key or authorization material', unsafe.length === 0, unsafe.join(', '))
check('every fixture file contains ASCII bytes only', nonAscii.length === 0, nonAscii.join(', '))
const recordSource = await readFile(fileURLToPath(new URL('../scripts/record.mjs', import.meta.url)), 'utf8')
check('record script cleans JSON fixtures on both scan failure branches', recordSource.match(/await removeJsonFixtures\(fixturesDir\)/g)?.length === 3)

const temp = await mkdtemp(join(fileURLToPath(new URL('.', import.meta.url)), 'tmp-cleanup-'))
try {
  await writeFile(join(temp, 'first.json'), '{}')
  await writeFile(join(temp, 'SECOND.JSON'), '{}')
  await writeFile(join(temp, 'keep.txt'), 'keep')
  await removeJsonFixtures(temp)
  check('post-scan cleanup deletes every JSON fixture and keeps other files', JSON.stringify(await readdir(temp)) === JSON.stringify(['keep.txt']))
} finally {
  await rm(temp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const line of failures) console.log(line); process.exit(1) }
