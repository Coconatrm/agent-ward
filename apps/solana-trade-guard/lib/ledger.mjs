import { appendFile, mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

const isoNow = (now) => new Date(now()).toISOString()

// Who asked: an agent over MCP, a client over the HTTP API, or this site's own page (its demo and examples).
export const VIAS = Object.freeze(['mcp', 'http', 'page'])

const positive = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0

// Dollars a blocked trade would have lost against the CoinGecko market price at the Jupiter price: the same formula
// as the page's savedUsd (public/saved.js), from the ledger row. Anything missing, or a verdict other than block, is 0.
export function savedFromRow(row) {
  if (row?.verdict !== 'block') return 0
  const side = row?.input?.side, size = row?.input?.size_usd, market = row?.market_price_usd, exec = row?.exec_price_usd
  if ((side !== 'buy' && side !== 'sell') || !positive(size) || !positive(market) || !positive(exec)) return 0
  const loss = side === 'buy' ? size * (exec - market) / exec : size * (market - exec) / market
  const saved = Math.floor(loss + 1e-9)
  return Number.isFinite(saved) && saved >= 1 ? saved : 0
}

// Which tool wrote the row. Rows written before max_safe_size existed carry no tool and are check_trade rows.
export const TOOLS = Object.freeze(['check_trade', 'max_safe_size'])
// A size search answers an outcome, never a verdict: its rows carry outcome and verdict null.
export const SEARCH_OUTCOMES = Object.freeze(['found', 'none', 'unknown'])

function ledgerEntry(entry, at) {
  const search = entry?.tool === 'max_safe_size'
  return {
    at,
    tool: search ? 'max_safe_size' : 'check_trade',
    ...(search ? { outcome: SEARCH_OUTCOMES.includes(entry?.outcome) ? entry.outcome : 'unknown', max_go_usd: typeof entry?.max_go_usd === 'number' ? entry.max_go_usd : null, checks: Number.isInteger(entry?.checks) ? entry.checks : null } : {}),
    input: {
      token: entry?.input?.token ?? null,
      side: entry?.input?.side ?? null,
      size_usd: entry?.input?.size_usd ?? null,
      wallet_given: entry?.input?.wallet_given === true
    },
    verdict: search ? null : entry?.verdict ?? 'unknown',
    reason_codes: Array.isArray(entry?.reason_codes) ? entry.reason_codes : [],
    gap_pct: entry?.gap_pct ?? null,
    market_price_usd: entry?.market_price_usd ?? null,
    exec_price_usd: entry?.exec_price_usd ?? null,
    via: VIAS.includes(entry?.via) ? entry.via : null,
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
  let summaryCache = null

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

    // Totals over every ledger file, split by who asked. Rows written before the channel was recorded count as
    // unattributed and carry no saved dollars (they lack the Jupiter price); `since` is the first attributed row.
    async summary() {
      const at = now()
      if (summaryCache && at - summaryCache.at < 60_000) return summaryCache.value
      const empty = () => ({ checks: 0, blocked: 0, saved_usd: 0, size_searches: 0 })
      const out = { agents: empty(), page: empty(), unattributed: empty(), since: null, updated_at: new Date(at).toISOString() }
      let files = []
      try { files = (await readdir(dir)).filter((name) => /^ledger-\d{4}-\d\d-\d\d\.jsonl$/.test(name)).sort() } catch (error) { if (error?.code !== 'ENOENT') throw error }
      for (const name of files) {
        let text
        try { text = await readFile(join(dir, name), 'utf8') } catch { continue }
        for (const line of text.split('\n')) {
          if (!line) continue
          let row
          try { row = JSON.parse(line) } catch { continue }
          const bucket = row.via === 'page' ? out.page : (row.via === 'mcp' || row.via === 'http') ? out.agents : out.unattributed
          if (row.tool === 'max_safe_size') {
            // A size search is several checks run as one; it is counted on its own, never as a check or a block.
            bucket.size_searches++
            if (row.via && typeof row.at === 'string' && (!out.since || row.at < out.since)) out.since = row.at
            continue
          }
          bucket.checks++
          if (row.verdict === 'block') bucket.blocked++
          bucket.saved_usd += savedFromRow(row)
          if (row.via && typeof row.at === 'string' && (!out.since || row.at < out.since)) out.since = row.at
        }
      }
      summaryCache = { at, value: out }
      return out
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
