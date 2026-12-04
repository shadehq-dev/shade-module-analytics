import { fileURLToPath } from 'node:url'
import { checkModuleTexts, folderProblems, validateModule } from '@shadestack/module-sdk/testing'
import { describe, expect, it } from 'vitest'
import analytics from '../module.ts'

describe('analytics manifest', () => {
  it('passes the loader checks', () => {
    expect(() => validateModule(analytics)).not.toThrow()
  })

  it('says why its head part needs no consent, and declares the category an owner may choose to ask for (SHADE decision 0017 point 6, analytics:0001 point 13)', () => {
    expect(folderProblems(analytics, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
    expect(analytics.consent?.exempt?.reason).toMatch(/no cookies/)
    // The category applies only while the owner's setting asks (`askWhen`), and then gates the head part.
    expect(analytics.consent?.categories?.map(category => category.key)).toEqual(['statistics'])
    expect(analytics.consent?.head).toBe('statistics')
    expect(typeof analytics.consent?.askWhen).toBe('function')
    expect(analytics.settings?.fields).toContainEqual(expect.objectContaining({ kind: 'toggle', name: 'askConsent', defaultValue: false }))
  })

  it('has its texts in English and Dutch: admin texts and error messages', () => {
    expect(checkModuleTexts(analytics, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
  })
})
