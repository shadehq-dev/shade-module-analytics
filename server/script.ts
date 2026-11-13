/**
 * The script other sites include (decision 0018): it reads its own key (`data-site`) and address, and sends each page
 * view the way SHADE's own site does: a beacon as text, no cookies, nothing when the browser asks not to be tracked.
 */
export const SCRIPT = `(() => {
  const script = document.currentScript
  if (!script || navigator.doNotTrack === '1' || navigator.globalPrivacyControl) return
  const site = script.dataset.site
  // Without its key (missing or empty) a view would land on SHADE's own site: this script is for other sites only.
  if (!site) return
  const api = new URL(script.src).origin
  const send = () => {
    const body = JSON.stringify({ path: location.pathname, referrer: document.referrer || undefined, site })
    navigator.sendBeacon && navigator.sendBeacon(api + '/api/v1/user/analytics/hit', new Blob([body], { type: 'text/plain' }))
  }
  send()
  // Sites that change pages without loading them (single-page apps) count each new address too.
  let last = location.pathname
  const check = () => { if (location.pathname !== last) { last = location.pathname; send() } }
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name]
    history[name] = function (...args) { const result = original.apply(this, args); check(); return result }
  }
  addEventListener('popstate', check)
})()
`
