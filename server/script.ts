/**
 * The script other sites include (decision 0018): it reads its own key (`data-site`) and address, and sends each page
 * view (with the address's campaign parameters, AN3, the device's class and the page's language, AN5), and each click on an element with `data-goal` (AN2), the way
 * SHADE's own site does: a beacon as text, no cookies, nothing when the browser asks not to be tracked.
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
    navigator.sendBeacon && navigator.sendBeacon(api + '/api/v1/account/analytics/' + route, new Blob([body], { type: 'text/plain' }))
  }
  // The page before: the one that linked here, then, in a single-page app, the previous address (page paths, AN4).
  let referrer = document.referrer
  // With the address's campaign parameters, when it has them (AN3); nothing else of the query is sent.
  const send = () => {
    const query = new URLSearchParams(location.search)
    const utm = { source: query.get('utm_source') || undefined, medium: query.get('utm_medium') || undefined, campaign: query.get('utm_campaign') || undefined }
    // The device's class and the page's language (AN5): only the class and the code are sent.
    const device = matchMedia('(pointer: coarse)').matches ? (Math.min(screen.width, screen.height) < 600 ? 'phone' : 'tablet') : 'desktop'
    beacon('hit', { path: location.pathname, referrer: referrer || undefined, utm: utm.source || utm.medium || utm.campaign ? utm : undefined, device, language: document.documentElement.lang || undefined })
  }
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
  const check = () => { if (location.pathname !== last) { referrer = location.origin + last; last = location.pathname; send() } }
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name]
    history[name] = function (...args) { const result = original.apply(this, args); check(); return result }
  }
  addEventListener('popstate', check)
})()
`
