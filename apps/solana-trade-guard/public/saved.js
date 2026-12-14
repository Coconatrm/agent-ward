// The demo's one number: how many dollars a blocked trade would have lost against the CoinGecko market price.
//
// Computed only from what /api/check returned. A buy of size_usd at the Jupiter price buys tokens worth
// size_usd × market / exec at market, so it loses size_usd × (1 − market / exec). A sell of tokens worth size_usd at
// market receives size_usd × exec / market, so it loses size_usd × (1 − exec / market). Any missing or non-positive
// field, a verdict other than block, or no loss at all gives null: the page then shows the guard's own answer.
// Also: utcTime (one format for data times) and checksList (what was measured, each against its limit).
(function (root) {
  const positive = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0

  function savedUsd (data) {
    if (!data || typeof data !== 'object' || data.verdict !== 'block') return null
    if (data.side !== 'buy' && data.side !== 'sell') return null
    const size = data.size_usd
    const market = data.market?.price_usd
    const exec = data.quote?.exec_price_usd
    if (!positive(size) || !positive(market) || !positive(exec)) return null
    // written as a difference over a price so whole-number inputs stay exact; the tiny epsilon keeps 199.9999… at 200
    const loss = data.side === 'buy' ? size * (exec - market) / exec : size * (market - exec) / market
    const saved = Math.floor(loss + 1e-9)
    return Number.isFinite(saved) && saved >= 1 ? saved : null
  }

  const dollars = (number) => '$' + Math.round(number).toLocaleString('en-US', { maximumFractionDigits: 0 })

  // The plain line under the number: what the agent would have paid and got, priced at market.
  function savedReason (data, saved) {
    const symbol = typeof data.token?.symbol === 'string' && data.token.symbol ? data.token.symbol : 'the token'
    const gap = data.quote?.gap_pct
    const gapText = typeof gap === 'number' && Number.isFinite(gap) ? ` The Jupiter price is ${gap}% worse than the CoinGecko market price.` : ''
    const worth = dollars(data.size_usd - saved)
    if (data.side === 'buy') return `It would have paid ${dollars(data.size_usd)} for ${symbol} worth ${worth} at market.${gapText}`
    return `It would have sold ${symbol} worth ${dollars(data.size_usd)} at market for ${worth}.${gapText}`
  }

  // One UTC format for every data time on the page: 2026-12-14 14:16:08 UTC.
  function utcTime (iso) {
    return typeof iso === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(iso) ? iso.slice(0, 10) + ' ' + iso.slice(11, 19) + ' UTC' : null
  }

  const num = (value) => typeof value === 'number' && Number.isFinite(value)
  const pct = (value) => (Math.round(value * 1000) / 1000) + '%'

  // What the guard measured, each against its limit, from the fields /api/check returned. A check whose numbers are
  // missing is left out rather than guessed; ok is false when the measured value is past its limit. warn marks a fact
  // the guard discloses without blocking on it (a live mint or freeze authority, a permanent delegate).
  function checksList (data) {
    const out = []
    const t = data?.thresholds || {}
    const gap = data?.quote?.gap_pct
    if (num(gap) && num(t.noGoGapPct) && num(t.blockGapPct)) {
      out.push({ ok: gap <= t.noGoGapPct, text: `Price: the Jupiter price is ${pct(Math.abs(gap))} ${gap >= 0 ? 'worse' : 'better'} than the CoinGecko market price (no go above ${pct(t.noGoGapPct)}, blocked above ${pct(t.blockGapPct)}).` })
    }
    const liquidity = data?.pool?.liquidity_usd
    if (num(liquidity) && num(t.minPoolUsd)) {
      const trades = num(data.pool.tx_h24) ? `, ${data.pool.tx_h24.toLocaleString('en-US')} trades in 24 h` : ''
      out.push({ ok: liquidity >= t.minPoolUsd && data.pool.tx_h24 !== 0, text: `Pool: the deepest dollar pool${data.pool.dex ? ' (' + data.pool.dex + ')' : ''} holds ${dollars(liquidity)}${trades} (blocked under ${dollars(t.minPoolUsd)}).` })
      if (num(data.size_usd) && liquidity > 0 && num(t.maxSizeShareOfPool)) {
        const share = data.size_usd / liquidity * 100
        out.push({ ok: share <= t.maxSizeShareOfPool * 100, text: `Size: this trade is ${share < 0.01 ? 'under 0.01%' : pct(Math.round(share * 100) / 100)} of that pool (blocked above ${pct(t.maxSizeShareOfPool * 100)}).` })
      }
    }
    const s = data?.security
    if (s && (s.mint_authority === 'yes' || s.mint_authority === 'no') && (s.freeze_authority === 'yes' || s.freeze_authority === 'no')) {
      const parts = [`mint authority ${s.mint_authority === 'yes' ? 'live' : 'none'}`, `freeze authority ${s.freeze_authority === 'yes' ? 'live' : 'none'}`]
      if (s.permanent_delegate) parts.push('a permanent delegate')
      if (s.paused === true) parts.push('paused')
      const clean = s.mint_authority === 'no' && s.freeze_authority === 'no' && !s.permanent_delegate
      out.push({ ok: s.paused !== true, warn: s.paused !== true && !clean, text: `Mint: ${parts.join(', ')} (read on Solana${clean || s.paused === true ? '' : '; disclosed, not a block'}).` })
    }
    // A live check fetches every source while it runs, so its age is fetch time and says nothing about how old the
    // provider's own price is; only a replay of recorded data has an age worth measuring against the limit.
    if (data?.mode === 'replay' && num(data?.data_age_s) && num(t.maxDataAgeS)) {
      out.push({ ok: data.data_age_s <= t.maxDataAgeS, text: `Freshness: the recorded data is ${data.data_age_s} s old (blocked above ${t.maxDataAgeS} s).` })
    } else if (data?.mode === 'live' && typeof data?.data_time === 'string') {
      out.push({ ok: true, text: 'Freshness: every source was fetched live for this check; the data time below is when each one answered.' })
    }
    return out
  }

  root.AgentWardSaved = Object.freeze({ savedUsd, savedReason, dollars, utcTime, checksList })
})(globalThis)
