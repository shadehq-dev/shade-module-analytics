import { describe, expect, it } from 'vitest'
import { COUNTRY_DATA as SHIPPED } from '../../server/countries.data.ts'
import { countryOf, packCountries } from '../../server/countries.ts'
import { COUNTRY_DATA, CSV } from '../testing/fixtures/countries.ts'

describe('the country lookup (AN5)', () => {
  it('gives the two-letter code of an IPv4 or IPv6 address in a range', () => {
    expect(countryOf('1.0.0.5', COUNTRY_DATA)).toBe('AU')
    expect(countryOf('1.0.2.1', COUNTRY_DATA)).toBe('AU')
    expect(countryOf('1.0.7.255', COUNTRY_DATA)).toBe('CN')
    expect(countryOf('2.1.2.3', COUNTRY_DATA)).toBe('FR')
    expect(countryOf('::ffff:2.1.2.3', COUNTRY_DATA)).toBe('FR')
    expect(countryOf('2001:200:1::1', COUNTRY_DATA)).toBe('JP')
    expect(countryOf('2A02:A410::5', COUNTRY_DATA)).toBe('NL')
  })

  it('gives null between ranges, after the last, for what isn’t an address, and without data', () => {
    for (const ip of ['1.0.8.0', '0.0.0.1', '255.255.255.255', '2001:db8::1', '::1', 'not an address', '1.0.0.256', '1.0.0', '2001:200::1::1', '2001:200:1:1:1:1:1:1:1', '2001:200::g', '', null, undefined]) {
      expect(countryOf(ip, COUNTRY_DATA)).toBeNull()
    }
    expect(countryOf('1.0.0.5', { month: null, countries: '', v4: '', v6: '' })).toBeNull()
  })

  it('makes the same data again from the CSV, merging neighbouring ranges of one country, and refuses a changed format', () => {
    expect(packCountries(CSV, '2026-11')).toEqual(COUNTRY_DATA)
    // AU's two neighbouring ranges are one: the v4 list starts 0 (ZZ), 1.0.0.0 (AU), 1.0.4.0 (CN), 1.0.8.0 (ZZ)…
    expect(packCountries('1.0.0.0,1.0.0.255,AU\n1.0.1.0,1.0.1.255,AU\n', 'x').v4).toBe(packCountries('1.0.0.0,1.0.1.255,AU\n', 'x').v4)
    expect(() => packCountries('1.0.0.0;1.0.0.255;AU\n', 'x')).toThrow(/Line 1/)
    expect(() => packCountries('1.0.0.0,2001:db8::,AU\n', 'x')).toThrow(/Line 1/)
  })

  it('ships a month of data that knows long-standing addresses', () => {
    expect(SHIPPED.month).toMatch(/^\d{4}-\d{2}$/)
    // APNIC's research network and the first WIDE block: allocated for decades, so any month's file has them.
    expect(countryOf('1.0.0.1', SHIPPED)).toBe('AU')
    expect(countryOf('2001:200::1', SHIPPED)).toBe('JP')
    expect(countryOf('10.0.0.1', SHIPPED)).toBeNull()
  })
})
