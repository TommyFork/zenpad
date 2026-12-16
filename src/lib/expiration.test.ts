import { expect, it } from 'vitest'
import { countdown, DAY, expiresAt } from './expiration'
import { createBackup, parseBackup } from './backup'

const note = { id: '1', body: 'Plan', createdAt: 0, updatedAt: DAY }

it('protects legacy notes, explicit keep and invalid lifespans', () => {
  for (const ttlDays of [undefined, 0, -1, 0.5, Infinity]) {
    expect(expiresAt({ ...note, ttlDays })).toBe(Infinity)
  }
})

it('starts at the later of applying a lifespan and editing', () => {
  const timed = { ...note, ttlDays: 14, ttlStart: DAY * 5 }
  expect(expiresAt(timed)).toBe(19 * DAY)
  expect(expiresAt({ ...timed, updatedAt: 6 * DAY })).toBe(20 * DAY)
})

it('preserves lifespans and legacy notes across backup parsing', () => {
  const notes = [note, { ...note, id: '2', ttlDays: 0 }, { ...note, id: '3', ttlDays: 14, ttlStart: DAY }]
  expect(parseBackup(JSON.stringify(createBackup(notes, []))).notes).toEqual(notes)
})

it('counts down in days, hours and minutes', () => {
  expect(countdown(14 * DAY)).toBe('14d')
  expect(countdown(14 * DAY - 3600000)).toBe('13d 23h')
  expect(countdown(3660000)).toBe('1h 1m')
  expect(countdown(1)).toBe('1m')
})
