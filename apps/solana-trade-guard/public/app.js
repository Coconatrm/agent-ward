const form = document.querySelector('#check-form')
const mintInput = document.querySelector('#mint')
const sideInput = document.querySelector('#side')
const sizeInput = document.querySelector('#size-usd')
const submitButton = document.querySelector('#check-button')
const result = document.querySelector('#result')
const themeButton = document.querySelector('#theme-toggle')
const themeOrder = ['system', 'light', 'dark']

function currentTheme() {
  try { const value = localStorage.getItem('theme'); return themeOrder.includes(value) ? value : 'system' } catch { return 'system' }
}

function applyThemeChoice(value) {
  if (value === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.dataset.theme = value
  themeButton.textContent = 'Theme: ' + value
  try { localStorage.setItem('theme', value) } catch {}
}

themeButton.textContent = 'Theme: ' + currentTheme()
themeButton.addEventListener('click', () => {
  const next = themeOrder[(themeOrder.indexOf(currentTheme()) + 1) % themeOrder.length]
  applyThemeChoice(next)
})

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

function showMessage(message) {
  result.replaceChildren(element('p', 'error-message', message))
}

function renderList(title, items) {
  const heading = element('h3', '', title)
  const list = element('ul')
  for (const item of items) list.append(element('li', '', item))
  return [heading, list]
}

function renderResult(data) {
  const verdict = typeof data.verdict === 'string' ? data.verdict : 'unknown'
  const title = element('div', 'result-title')
  const VERDICT_CLASS = { go: 'verdict-go', no_go: 'verdict-no-go', block: 'verdict-block', unknown: 'verdict-unknown' }
  title.classList.add(VERDICT_CLASS[verdict] || 'verdict-unknown')
  title.append(element('span', 'verdict-stamp', verdict))
  title.append(element('p', '', typeof data.answer === 'string' ? data.answer : 'No answer was returned.'))

  const reasons = Array.isArray(data.reasons)
    ? data.reasons.map((item) => typeof item?.text === 'string' ? item.text : 'Unspecified reason.')
    : []
  const sources = Array.isArray(data.sources)
    ? data.sources.map((item) => `${typeof item?.name === 'string' ? item.name : 'source'}: ${item?.ok === true ? 'ok' : 'failed'}`)
    : []
  const children = [title]
  children.push(...renderList('Reasons', reasons.length ? reasons : ['No blocking reasons were returned.']))
  children.push(...renderList('Sources', sources.length ? sources : ['No sources were returned.']))
  children.push(element('p', 'data-time', `Data time: ${typeof data.data_time === 'string' ? data.data_time : 'unavailable'}`))
  result.replaceChildren(...children)
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', () => {
    const target = document.getElementById(button.dataset.copy)
    if (!target || !navigator.clipboard) return
    navigator.clipboard.writeText(target.textContent).then(() => {
      button.textContent = 'Copied'
      window.setTimeout(() => { button.textContent = 'Copy' }, 1200)
    }).catch(() => {})
  })
}

for (const button of document.querySelectorAll('[data-mint]')) {
  button.addEventListener('click', () => {
    mintInput.value = button.dataset.mint
    mintInput.focus()
  })
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (!form.reportValidity()) return

  const params = new URLSearchParams({
    token: mintInput.value.trim(),
    side: sideInput.value,
    size_usd: sizeInput.value
  })
  submitButton.disabled = true
  submitButton.textContent = 'Checking...'
  result.setAttribute('aria-busy', 'true')
  result.replaceChildren(element('p', 'result-placeholder', 'Checking the quote, market, pool and mint...'))

  try {
    const response = await fetch('/api/check?' + params.toString(), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(90_000) })
    let data = null
    try { data = await response.json() } catch {}

    if (response.status === 429) {
      const retryHeader = response.headers.get('retry-after')
      const retryBody = typeof data?.answer === 'string' ? /retry in (\d+) seconds/i.exec(data.answer)?.[1] : null
      const retryN = Number(retryHeader)
      const wait = retryHeader && Number.isFinite(retryN) && retryN >= 0 ? String(retryN) : retryBody || 'a few'
      showMessage(`Too many checks from your address; try again in ${wait} seconds.`)
    } else if (response.status === 503) {
      showMessage('The guard is busy; try again shortly.')
    } else if (!response.ok || !data) {
      showMessage('The check could not be completed.')
    } else {
      renderResult(data)
    }
  } catch {
    showMessage('Network failure. Check your connection and try again.')
  } finally {
    submitButton.disabled = false
    submitButton.textContent = 'Check trade'
    result.setAttribute('aria-busy', 'false')
  }
})
