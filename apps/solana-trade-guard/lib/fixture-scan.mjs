import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'

const forbidden = /x-cg-pro-api-key|x_cg_pro_api_key|x-cg-demo-api-key|x_cg_demo_api_key|api-key|apikey|api_key|authorization|bearer |CG-[A-Za-z0-9]{16,}/i

function hasKeyedUrl(text) {
  const urls = text.match(/https?:\/\/[^\s"'<>]+/gi) || []
  return urls.some((value) => {
    try {
      return [...new URL(value).searchParams.keys()].some((name) => /key|token/i.test(name))
    } catch {
      return false
    }
  })
}

export async function scanFixtures(fixturesDir, { secrets = [] } = {}) {
  const files = []

  async function walk(dir) {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    for (const entry of entries) {
      const target = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(target)
      else if (entry.isFile()) files.push(target)
    }
  }

  await walk(fixturesDir)
  const tooLarge = []
  const unsafe = []
  const nonAscii = []
  let keyFound = false
  const actualSecrets = secrets.filter((value) => typeof value === 'string' && value.length > 0)
  for (const file of files) {
    const info = await stat(file)
    if (info.size > 200 * 1024) tooLarge.push(path.relative(fixturesDir, file))
    const bytes = await readFile(file)
    const relative = path.relative(fixturesDir, file)
    if (bytes.some((byte) => byte > 0x7e)) nonAscii.push(relative)
    const text = bytes.toString('utf8')
    if (forbidden.test(text) || hasKeyedUrl(text)) unsafe.push(relative)
    if (actualSecrets.some((secret) => text.includes(secret))) keyFound = true
  }

  return { fileCount: files.length, tooLarge, unsafe, nonAscii, keyFound }
}
