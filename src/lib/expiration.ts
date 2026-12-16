import type { Note } from './db'

export const DAY = 86_400_000
export const TRASH_DURATION = 30 * DAY

export function validDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 36500
}

export function expiresAt(note: Note): number {
  return note.ttlDays && validDays(note.ttlDays)
    ? Math.max(note.updatedAt, note.ttlStart ?? note.updatedAt) + note.ttlDays * DAY
    : Infinity
}

export function countdown(ms: number): string {
  if (ms <= 0) return 'now'
  const minutes = Math.ceil(ms / 60000)
  if (minutes < 60) return minutes + 'm'
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours + 'h' + (minutes % 60 ? ' ' + minutes % 60 + 'm' : '')
  return Math.floor(hours / 24) + 'd' + (hours % 24 ? ' ' + hours % 24 + 'h' : '')
}

export function timeLeft(note: Note, now: number) {
  return Math.min((note.ttlDays ?? 0) * DAY, expiresAt(note) - now)
}

export const presets = new Map([[1, '24 hours'], [7, '7 days'], [14, '2 weeks'], [30, '30 days'], [90, '90 days'], [0, 'Keep forever']])

export function duration(days: number) {
  return presets.get(days) ?? days + ' days'
}
