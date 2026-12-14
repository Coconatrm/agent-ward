import { appendFile, mkdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

const isoNow = (now) => new Date(now()).toISOString()

function ledgerEntry(entry, at) {
  return {
    at,
    input: {
      token: entry?.input?.token ?? null,
      side: entry?.input?.side ?? null,
      size_usd: entry?.input?.size_usd ?? null,
      wallet_given: entry?.input?.wallet_given === true
    },
    verdict: entry?.verdict ?? 'unknown',
    reason_codes: Array.isArray(entry?.reason_codes) ? entry.reason_codes : [],
    gap_pct: entry?.gap_pct ?? null,
    market_price_usd: entry?.market_price_usd ?? null,
    data_time: entry?.data_time ?? null,
    data_age_s: entry?.data_age_s ?? null,
    sources: Array.isArray(entry?.sources)
      ? entry.sources.map((source) => ({
          name: source?.name ?? null,
          fetched_at: source?.fetched_at ?? null,
          ok: source?.ok === true
        }))
      : []
  }
}

export function createLedger({ dir, now = Date.now, env = process.env } = {}) {
  if (typeof dir !== 'string' || dir.length === 0) throw new TypeError('dir is required')
  const configuredMaxMb = Number(env?.GUARD_LEDGER_MAX_MB)
  const maxBytes = (Number.isFinite(configuredMaxMb) && configuredMaxMb > 0 ? configuredMaxMb : 50) * 1024 * 1024
  let appendQueue = Promise.resolve()

  const fileFor = (at) => join(dir, `ledger-${at.slice(0, 10)}.jsonl`)

  const appendEntry = async (entry) => {
    const at = typeof entry?.at === 'string' ? entry.at : isoNow(now)
    await mkdir(dir, { recursive: true })
    const file = fileFor(at)
    const line = JSON.stringify(ledgerEntry(entry, at)) + '\n'
    let size = 0
    try {
      size = (await stat(file)).size
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    if (size + Buffer.byteLength(line, 'utf8') > maxBytes) return { ledger_error: 'ledger_full' }
    await appendFile(file, line, 'utf8')
    return { ledger_error: null }
  }

  return {
    async append(entry) {
      const operation = appendQueue.then(() => appendEntry(entry))
      appendQueue = operation.catch(() => {})
      return operation
    },

    async tail(n) {
      if (!Number.isInteger(n) || n < 0) throw new RangeError('n must be a non-negative integer')
      if (n === 0) return []
      const rows = []
      const current = new Date(now())
      for (let day = 0; day < 7 && rows.length < n; day++) {
        const at = new Date(current.getTime() - day * 86_400_000).toISOString()
        let text
        try {
          text = await readFile(fileFor(at), 'utf8')
        } catch (error) {
          if (error?.code === 'ENOENT') continue
          throw error
        }
        const lines = text.split('\n').filter(Boolean)
        for (let index = lines.length - 1; index >= 0 && rows.length < n; index--) {
          try { rows.push(JSON.parse(lines[index])) } catch {}
        }
      }
      return rows.reverse()
    }
  }
}
