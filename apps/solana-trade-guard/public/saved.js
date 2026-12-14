// The demo's one number: how many dollars a blocked trade would have lost against the CoinGecko market price.
//
// Computed only from what /api/check returned. A buy of size_usd at the Jupiter price buys tokens worth
// size_usd × market / exec at market, so it loses size_usd × (1 − market / exec). A sell of tokens worth size_usd at
// market receives size_usd × exec / market, so it loses size_usd × (1 − exec / market). Any missing or non-positive
// field, a verdict other than block, or no loss at all gives null: the page then shows the guard's own answer.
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

  root.AgentWardSaved = Object.freeze({ savedUsd, savedReason, dollars })
})(globalThis)
