import { fileURLToPath } from 'node:url'
import { checkPluginTexts, folderProblems, validatePlugin } from '@shadestack/plugin-sdk/testing'
import { describe, expect, it } from 'vitest'
import analytics from '../plugin.ts'

describe('analytics manifest', () => {
  it('passes the loader checks', () => {
    expect(() => validatePlugin(analytics)).not.toThrow()
  })

  it('says why its head part needs no consent, so the site asks none for counting (SHADE decision 0018 point 6)', () => {
    expect(folderProblems(analytics, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
    expect(analytics.consent?.exempt?.reason).toMatch(/no cookies/)
    expect(analytics.consent?.categories).toBeUndefined()
  })

  it('has its texts in English and Dutch: admin texts and error messages', () => {
    expect(checkPluginTexts(analytics, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
  })
})
