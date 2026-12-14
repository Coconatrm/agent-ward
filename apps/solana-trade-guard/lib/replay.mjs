import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const hash = (value) => createHash('sha256').update(value).digest('hex')
export const stringifyAscii = (value) => JSON.stringify(value).replace(/[\u007f-\uffff]/g, (character) => {
  return '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0')
})
const sensitiveName = (name) => {
  const lower = String(name).toLowerCase()
  return ['key', 'token', 'auth', 'secret', 'cookie', 'signature', 'session'].some((part) => lower.includes(part))
}

function requestBody(options = {}) {
  if (options.body == null) return ''
  if (typeof options.body === 'string') return options.body
  if (options.body instanceof Uint8Array) return Buffer.from(options.body).toString('utf8')
  return String(options.body)
}

function headerEntries(headers) {
  if (!headers) return []
  if (typeof headers.entries === 'function') return [...headers.entries()]
  if (Array.isArray(headers)) return headers
  return Object.entries(headers)
}

function normalizePath(pathname) {
  return pathname.replace(/^\/(?:api\/v3\/onchain|api\/v2)(?=\/|$)/, '') || '/'
}

function cleanRequest(url, options = {}) {
  const parsed = new URL(String(url), 'https://replay.invalid')
  const secrets = []
  const credentials = []
  for (const [name, value] of [...parsed.searchParams.entries()]) {
    if (sensitiveName(name)) {
      secrets.push(value)
      parsed.searchParams.delete(name)
    }
  }
  for (const [name, value] of headerEntries(options.headers)) {
    if (sensitiveName(name)) {
      const text = String(value)
      secrets.push(text)
      const credential = /^(?:Bearer|Basic)\s+(.+)$/i.exec(text)?.[1]
      if (credential) credentials.push(credential)
    }
  }
  const method = String(options.method || 'GET').toUpperCase()
  const body = requestBody(options)
  const urlPath = normalizePath(parsed.pathname) + (parsed.search ? parsed.search : '')
  const bodyHash = hash(body)
  const key = hash(`${method}\n${urlPath}\n${body}`)
  return { method, urlPath, bodyHash, key, secrets, credentials }
}

function scrub(value, secrets) {
  if (typeof value === 'string') {
    return secrets.reduce((text, secret) => secret.length === 0 ? text : text.split(secret).join('[redacted]'), value)
  }
  if (Array.isArray(value)) return value.map((item) => scrub(item, secrets))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrub(item, secrets)]))
  }
  return value
}

function scrubBody(text, secrets, credentials = []) {
  const admittedSecrets = [
    ...secrets.filter((secret) => typeof secret === 'string' && secret.length >= 8),
    ...credentials.filter((secret) => typeof secret === 'string' && secret.length > 0)
  ]
  try {
    return scrub(JSON.parse(text), admittedSecrets)
  } catch {
    return scrub(text, admittedSecrets)
  }
}

function responseFrom(status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return new Response(text, { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } })
}

export function createRecorder({ fetchImpl, dir, now = Date.now } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl is required')
  if (typeof dir !== 'string' || dir.length === 0) throw new TypeError('dir is required')
  const recordedAt = new Date(now()).toISOString()
  let initialized = null
  const initialize = () => {
    initialized ??= mkdir(dir, { recursive: true })
      .then(() => writeFile(join(dir, 'index.json'), stringifyAscii({ recorded_at: recordedAt }) + '\n', 'utf8'))
    return initialized
  }

  return async function recordedFetch(url, options = {}) {
    const clean = cleanRequest(url, options)
    const response = await fetchImpl(url, options)
    const text = await response.text()
    const body = scrubBody(text, clean.secrets, clean.credentials)
    const fixture = {
      method: clean.method,
      url_path_and_query_without_secrets: clean.urlPath,
      request_body_hash: clean.bodyHash,
      status: response.status,
      body
    }
    await initialize()
    await writeFile(join(dir, clean.key + '.json'), stringifyAscii(fixture) + '\n', 'utf8')
    return responseFrom(response.status, body)
  }
}

export function createReplayer({ dir, now = Date.now } = {}) {
  if (typeof dir !== 'string' || dir.length === 0) throw new TypeError('dir is required')
  let recordedAt = null
  try {
    const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'))
    if (typeof index.recorded_at === 'string' && Number.isFinite(Date.parse(index.recorded_at))) recordedAt = index.recorded_at
  } catch {}
  recordedAt ??= new Date(now()).toISOString()

  const replayFetch = async (url, options = {}) => {
    const clean = cleanRequest(url, options)
    try {
      const fixture = JSON.parse(await readFile(join(dir, clean.key + '.json'), 'utf8'))
      return responseFrom(fixture.status, fixture.body)
    } catch (error) {
      if (error?.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
      return responseFrom(599, { error: 'not_recorded' })
    }
  }
  replayFetch.recorded_at = recordedAt
  replayFetch.now = () => Date.parse(recordedAt)
  return replayFetch
}
