import { fileURLToPath } from 'node:url'
import { checkPluginTexts, validatePlugin } from '@shadestack/plugin-sdk/testing'
import { describe, expect, it } from 'vitest'
import analytics from '../plugin.ts'

describe('analytics manifest', () => {
  it('passes the loader checks', () => {
    expect(() => validatePlugin(analytics)).not.toThrow()
  })

  it('has its texts in English and Dutch: admin texts and error messages', () => {
    expect(checkPluginTexts(analytics, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
  })
})
