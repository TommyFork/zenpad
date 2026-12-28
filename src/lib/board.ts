export type Point = { x: number, y: number }
export const tools = ['Move', 'Pan', 'Pen', 'Sticky', 'Text', 'Box', 'Circle', 'Diamond', 'Arrow', 'Erase'] as const
export type Tool = typeof tools[number]
export type Shape = Point & { tool: Tool, w: number, h: number, color: string, text?: string, points?: Point[], image?: string }
export const colors = ['#303842', '#287966', '#4869bb', '#b54a44', '#bd811b']
export const papers = ['#fff1a8', '#bcead7', '#cfdfff', '#ffd2ce', '#ffdfab']

export function encode(items: Shape[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(items))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return '<!--zenboard:' + btoa(binary) + '-->'
}

function validPoint(p: Point) {
  return Number.isFinite(p.x) && Number.isFinite(p.y)
}

export function valid(s: Shape) {
  return validPoint(s) && Number.isFinite(s.w) && Number.isFinite(s.h) && tools.includes(s.tool)
    && colors.includes(s.color) && (!s.text || typeof s.text === 'string')
    && (!s.points || s.points.every(validPoint))
    && (!s.image || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s.image))
}

export function bounds(items: Shape[]) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const { x, y, w, h, points } of items) {
    for (const p of points ?? [{ x: 0, y: 0 }, { x: w, y: h }]) {
      left = Math.min(left, x + p.x)
      top = Math.min(top, y + p.y)
      right = Math.max(right, x + p.x)
      bottom = Math.max(bottom, y + p.y)
    }
  }
  return items.length ? [left - 32, top - 32, right - left + 64, bottom - top + 64] : [0, 0, 640, 320]
}

export function wrapLines(text: string) {
  return text.split('\n').flatMap(line => line.match(/.{1,18}(?:\s|$)|.{1,18}/gu) ?? [''])
}

export function label(text: string) {
  return { text, w: 202, h: Math.max(124, wrapLines(text).length * 22 + 26) }
}


export const boardPattern = /<!--zenboard:([A-Za-z0-9+/=]+)-->/g

export function decode(encoded: string): Shape[] | undefined {
  try {
    const items = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0))))
    if (Array.isArray(items) && items.every(valid)) return items
  } catch {
    // Leave invalid imports editable as plain text.
  }
}

export function boardSummary(text: string) {
  return text.replace(boardPattern, (token, encoded) => {
    const items = decode(encoded)
    if (!items) return token
    return ['[Whiteboard]', ...items.filter(s => s.text).map(s => s.text!.replace(/\n/g, ' '))].join('\n')
  })
}
