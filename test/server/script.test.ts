import { describe, expect, it } from 'vitest'
import { SCRIPT } from '../../server/script.ts'

/*
 * The script other sites include, run against a stand-in for the browser: what it sends, where, and when not.
 */

class FakeElement {
  readonly attributes: Record<string, string>
  readonly parent: FakeElement | null
  constructor(attributes: Record<string, string>, parent: FakeElement | null = null) {
    this.attributes = attributes
    this.parent = parent
  }
  getAttribute(name: string) { return this.attributes[name] ?? null }
  closest(selector: string): FakeElement | null {
    const name = /^\[(.+)\]$/.exec(selector)![1]!
    return name in this.attributes ? this : this.parent?.closest(selector) ?? null
  }
}

function run(options: { doNotTrack?: string, site?: string, search?: string, referrer?: string } = {}) {
  const sent: { url: string, body: Record<string, unknown> }[] = []
  const listeners: Record<string, (event: unknown) => void> = {}
  const pending: Promise<void>[] = []
  const navigator = {
    doNotTrack: options.doNotTrack ?? null,
    globalPrivacyControl: false,
    sendBeacon: (url: string, blob: Blob) => { pending.push(blob.text().then(text => { sent.push({ url, body: JSON.parse(text) }) })); return true }
  }
  const document = { currentScript: { dataset: { site: options.site ?? 'site_abc' }, src: 'https://admin.example.org/api/v1/user/analytics/script.js' }, referrer: options.referrer ?? '' }
  const location = { pathname: '/pricing', search: options.search ?? '', origin: 'https://shop.example.org' }
  const history = { pushState(_state: unknown, _title: string, url: string) { location.pathname = url }, replaceState() {} }
  const addEventListener = (name: string, listener: (event: unknown) => void) => { listeners[name] = listener }
  new Function('navigator', 'document', 'location', 'history', 'addEventListener', 'Element', SCRIPT)(navigator, document, location, history, addEventListener, FakeElement)
  const settled = async () => { await Promise.all(pending); return sent }
  return { listeners, settled, history }
}

describe('the script other sites include', () => {
  it('sends nothing from a script tag without a site key', () => {
    expect(SCRIPT).toContain('if (!site) return')
  })

  it('counts the goal of a clicked element with data-goal, or of the one it is inside, on the page it is on', async () => {
    const { listeners, settled } = run()
    const link = new FakeElement({ 'data-goal': 'github' })
    listeners.click!({ type: 'click', target: new FakeElement({}, link) })
    listeners.click!({ type: 'click', target: new FakeElement({}) })
    // A middle click opens a new tab and counts; a right click doesn't.
    listeners.auxclick!({ type: 'auxclick', button: 1, target: link })
    listeners.auxclick!({ type: 'auxclick', button: 2, target: link })
    expect(await settled()).toEqual([
      { url: 'https://admin.example.org/api/v1/user/analytics/hit', body: { path: '/pricing', site: 'site_abc' } },
      { url: 'https://admin.example.org/api/v1/user/analytics/event', body: { goal: 'github', path: '/pricing', site: 'site_abc' } },
      { url: 'https://admin.example.org/api/v1/user/analytics/event', body: { goal: 'github', path: '/pricing', site: 'site_abc' } }
    ])
  })

  it('sends the address’s campaign parameters with the page view, and nothing else of its query (AN3)', async () => {
    const { settled } = run({ search: '?utm_source=newsletter&utm_campaign=launch&email=jan%40example.org&utm_content=x' })
    expect((await settled())[0]!.body).toEqual({ path: '/pricing', site: 'site_abc', utm: { source: 'newsletter', campaign: 'launch' } })
  })

  it('in a single-page app, sends the previous address as the referrer of the next view (page paths, AN4)', async () => {
    const { history, settled } = run({ referrer: 'https://news.example/item' })
    history.pushState(null, '', '/contact')
    expect((await settled()).map(({ body }) => [body.path, body.referrer])).toEqual([['/pricing', 'https://news.example/item'], ['/contact', 'https://shop.example.org/pricing']])
  })

  it('sends nothing, and listens to nothing, when the browser asks not to be tracked', async () => {
    const { listeners, settled } = run({ doNotTrack: '1' })
    expect(listeners).toEqual({})
    expect(await settled()).toEqual([])
  })
})
