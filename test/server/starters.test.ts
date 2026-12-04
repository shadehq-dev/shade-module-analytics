import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadModules } from '@shadestack/module-sdk/testing'
import { checkComponent } from '@shadestack/module-website/sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import plugin from '../../module.ts'
import { STARTERS } from '../../server/starters.ts'

// Each starter is a component the website editor takes as it is (review rendering 3): checked here, not first when an
// admin adds it.
describe('the starter components', () => {
  beforeAll(async () => {
    // No database: the registry is all the check reads.
    await loadModules([plugin], { db: undefined as never, migrate: false, moduleDirs: { [plugin.name]: fileURLToPath(new URL('../..', import.meta.url)) } })
  })

  for (const starter of STARTERS) {
    it(`${starter.name} is a component the editor takes`, () => {
      expect(checkComponent(starter as never, { uses: STARTERS as never })).toEqual([])
    })
  }

  it('counts through the data-goal attribute the head part reads, its goal chosen per use', () => {
    for (const starter of STARTERS) {
      expect(JSON.stringify(starter.component.tree)).toContain('"data-goal":{"kind":"binding"')
      expect(starter.component.props.goal).toMatchObject({ type: 'text', required: true, translatable: false })
    }
  })

  it('has its texts in the locale files, the same keys in each (a language is one more file)', () => {
    const keysOf = (value: unknown, prefix = ''): string[] => typeof value === 'string' ? [prefix] : Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => keysOf(item, prefix ? `${prefix}.${key}` : key))
    const read = (language: string) => keysOf(JSON.parse(readFileSync(new URL(`../../locales/${language}.json`, import.meta.url), 'utf8'))).sort()
    expect(read('nl')).toEqual(read('en'))
    const used = [...JSON.stringify(STARTERS).matchAll(/"\$t":"([^"]+)"/g)].map(match => match[1]!)
    expect(used.length).toBeGreaterThan(0)
    expect(used.filter(key => !read('en').includes(key))).toEqual([])
  })
})
