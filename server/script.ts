/**
 * The script other sites include (decision 0018): it reads its own key (`data-site`) and address, and sends each page
 * view, and each click on an element with `data-goal` (AN2), the way SHADE's own site does: a beacon as text, no
 * cookies, nothing when the browser asks not to be tracked.
 */
export const SCRIPT = `(() => {
  const script = document.currentScript
  if (!script || navigator.doNotTrack === '1' || navigator.globalPrivacyControl) return
  const site = script.dataset.site
  // Without its key (missing or empty) a view would land on SHADE's own site: this script is for other sites only.
  if (!site) return
  const api = new URL(script.src).origin
  const beacon = (route, data) => {
    const body = JSON.stringify(Object.assign(data, { site }))
    navigator.sendBeacon && navigator.sendBeacon(api + '/api/v1/user/analytics/' + route, new Blob([body], { type: 'text/plain' }))
  }
  const send = () => beacon('hit', { path: location.pathname, referrer: document.referrer || undefined })
  send()
  // A click on an element with \`data-goal\`, or inside one, counts that goal on this page; a middle click too.
  const count = event => {
    if (event.type === 'auxclick' && event.button !== 1) return
    const target = event.target instanceof Element ? event.target.closest('[data-goal]') : null
    if (target) beacon('event', { goal: target.getAttribute('data-goal'), path: location.pathname })
  }
  addEventListener('click', count, true)
  addEventListener('auxclick', count, true)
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
