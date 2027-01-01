import { LIST_MARKER, linesOutsideFences, listItems, markerKind, type ListItem } from './lists'
import { parseBlocks } from './variables'

// Notes are plain text, so blocks are worked out from the lines: each line is a block, except that code fences,
// folded $blocks, quotes, and tables stay whole, list items bring their children, and headings bring their section.

const HEADING = /^ {0,3}(#{1,6})(?:\s|$)/
const QUOTE = /^\s*>/
const TABLE = /^\s*\|/

// Line indexes, both included.
export interface LineRange {
  from: number
  to: number
}

interface Layout {
  lines: readonly string[]
  // The unbreakable group of lines each line belongs to.
  units: LineRange[]
  items: Map<number, ListItem>
  headings: Map<number, number>
}

const isBlank = (line: string | undefined) => line === undefined || line.trim() === ''
const indentOf = (line: string) => /^[ \t]*/.exec(line)![0]
const indentWidth = (line: string) => [...indentOf(line)].reduce((width, char) => (char === '\t' ? width + 4 - (width % 4) : width + 1), 0)

// Hovering and dragging ask about the same text many times over.
let latest: Layout | null = null

function readLayout(lines: readonly string[]): Layout {
  if (latest?.lines === lines) return latest
  return (latest = computeLayout(lines))
}

function computeLayout(lines: readonly string[]): Layout {
  const text = lines.join('\n')
  const units: LineRange[] = []
  const headings = new Map<number, number>()
  const plain = new Set([...linesOutsideFences(text)].map(({ index }) => index))
  const variableBlocks = new Map(parseBlocks(lines).map((block) => [block.open, block.close]))
  for (let from = 0; from < lines.length; from++) {
    let to = from
    const close = plain.has(from) ? variableBlocks.get(from) : undefined
    if (close !== undefined) {
      to = close
    } else if (!plain.has(from)) {
      // The fence that opens here ends at the first line of its own kind.
      const marker = lines[from].trim().match(/^(`+|~+)/)![0]
      while (to + 1 < lines.length && !plain.has(to + 1)) {
        to++
        const line = lines[to].trim()
        if (line.length >= marker.length && line === marker[0].repeat(line.length)) break
      }
    } else {
      const group = [QUOTE, TABLE].find((pattern) => pattern.test(lines[from]))
      while (group && to + 1 < lines.length && plain.has(to + 1) && group.test(lines[to + 1])) to++
      const heading = HEADING.exec(lines[from])
      if (heading) headings.set(from, heading[1].length)
    }
    for (let index = from; index <= to; index++) units.push({ from, to })
    from = to
  }
  return { lines, units, items: listItems(text), headings }
}

function isDescendant(items: Map<number, ListItem>, index: number, ancestor: number): boolean {
  for (let parent = items.get(index)?.parent; parent !== undefined; parent = items.get(parent)?.parent) {
    if (parent === ancestor) return true
  }
  return false
}

function blockRange({ lines, units, items, headings }: Layout, line: number): LineRange | null {
  if (isBlank(lines[line])) {
    // Blank lines inside code or a folded block still belong to it.
    const unit = units[line]
    return unit && unit.to > unit.from ? unit : null
  }
  const unit = units[line]
  let to = unit.to
  const level = headings.get(line)
  if (level !== undefined) {
    for (let next = to + 1; next < lines.length; next++) {
      if ((headings.get(next) ?? Infinity) <= level) break
      if (!isBlank(lines[next])) to = next
    }
  } else if (LIST_MARKER.test(lines[line]) && unit.from === unit.to) {
    const width = indentWidth(lines[line])
    for (let next = to + 1; next < lines.length; next = units[next].to + 1) {
      if (isBlank(lines[next])) continue
      if (indentWidth(lines[next]) <= width && !isDescendant(items, next, line)) break
      to = units[next].to
    }
  }
  return { from: unit.from, to }
}

// The block that a line starts or sits in, or null for a blank line.
export function blockAt(lines: readonly string[], line: number): LineRange | null {
  return blockRange(readLayout(lines), line)
}

// The lines that can't be split around a line: a whole fence, folded block, quote, or table, or just the line itself.
export function unitAt(lines: readonly string[], line: number): LineRange {
  return readLayout(lines).units[line]
}

// Every whole block a run of lines touches.
export function blocksBetween(lines: readonly string[], first: number, last: number): LineRange | null {
  const layout = readLayout(lines)
  const blocks: LineRange[] = []
  for (let line = first; line <= last; line++) {
    const block = blockRange(layout, line)
    if (block) blocks.push(block)
  }
  if (blocks.length === 0) return null
  return { from: Math.min(...blocks.map(({ from }) => from)), to: Math.max(...blocks.map(({ to }) => to)) }
}

export interface DropTarget {
  // The block goes in front of the line with this index. Equal to the line count for the end of the text.
  at: number
  // The line it lands next to: the one at `at`, or the one above it.
  side: 'before' | 'after'
  // The line whose list level it takes on.
  levelOf: number
}

function targetNear({ lines, units, items }: Layout, line: number, side: 'before' | 'after', block?: LineRange): DropTarget {
  const unit = units[line]
  if (side === 'before') return { at: unit.from, side, levelOf: unit.from }
  const next = unit.to + 1
  // Below an item that has children is above its first child.
  if (!isBlank(lines[next]) && isDescendant(items, next, line) && next !== block?.from) return { at: next, side: 'before', levelOf: next }
  return { at: next, side: 'after', levelOf: unit.from }
}

export function dropTarget(lines: readonly string[], line: number, side: 'before' | 'after', block?: LineRange): DropTarget | null {
  const layout = readLayout(lines)
  const unit = layout.units[line]
  if (unit && (!isBlank(lines[line]) || unit.to > unit.from)) return targetNear(layout, line, side, block)
  const next = lines.findIndex((text, index) => index > line && !isBlank(text))
  if (next !== -1) return targetNear(layout, next, 'before', block)
  const previous = lines.findLastIndex((text) => !isBlank(text))
  return previous === -1 ? null : targetNear(layout, previous, 'after', block)
}

// Where a block goes when it moves one step up or down: past its neighbor of the same kind where there is one.
export function stepTarget(lines: readonly string[], block: LineRange, direction: -1 | 1): DropTarget | null {
  const layout = readLayout(lines)
  const { items, headings, units } = layout
  const item = items.get(block.from)
  const level = headings.get(block.from)
  if (direction === -1) {
    const previous = lines.findLastIndex((line, index) => index < block.from && !isBlank(line))
    if (previous === -1) return null
    if (item) {
      let sibling: number | undefined = previous
      while (sibling !== undefined && items.has(sibling) && items.get(sibling)!.parent !== item.parent) sibling = items.get(sibling)!.parent
      if (sibling !== undefined && items.has(sibling)) return targetNear(layout, sibling, 'before')
    }
    if (level !== undefined) {
      const above = [...headings].findLast(([line, other]) => line < block.from && other <= level)
      if (above && above[1] === level) return targetNear(layout, above[0], 'before')
    }
    return targetNear(layout, previous, 'before')
  }
  const next = lines.findIndex((line, index) => index > block.to && !isBlank(line))
  if (next === -1) return null
  const sameKind = item ? items.get(next)?.parent === item.parent && items.has(next) : level !== undefined && headings.get(next) === level
  if (sameKind) {
    const end = blockRange(layout, next)!.to
    return { at: end + 1, side: 'after', levelOf: next }
  }
  return targetNear(layout, units[next].from, 'after')
}

// Puts numbered and lettered items back in order around a line, unless they all share one number on purpose.
// `left` is the number a list started at before an item was taken out, so it still starts there.
function renumber(lines: string[], around: number, left?: { kind: string; value: number }) {
  const items = listItems(lines.join('\n'))
  if (!items.has(around)) return
  let first = around
  while (items.has(first - 1)) first--
  const runs = new Map<string, number[]>()
  for (let index = first; items.has(index); index++) {
    const { marker, parent } = items.get(index)!
    if (marker.length === 1) continue
    const key = `${parent ?? 'top'} ${markerKind(marker)}`
    runs.set(key, [...(runs.get(key) ?? []), index])
  }
  for (const run of runs.values()) {
    const values = run.map((index) => markerValue(items.get(index)!.marker))
    if (run.length > 1 && new Set(values).size === 1) continue
    const lost = left && run.includes(around) && markerKind(items.get(around)!.marker) === left.kind ? left.value : Infinity
    const start = Math.min(...values, lost)
    for (const [offset, index] of run.entries()) {
      const { marker, markerFrom } = items.get(index)!
      const label = /^\d/.test(marker) ? String(start + offset) : String.fromCharCode(marker.charCodeAt(0) - values[offset] + start + offset)
      // Letters run out at z.
      if (!/^(\d+|[a-z]|[A-Z])$/.test(label)) break
      lines[index] = lines[index].slice(0, markerFrom) + label + marker.at(-1) + lines[index].slice(markerFrom + marker.length)
    }
  }
}

function markerValue(marker: string): number {
  return /^\d/.test(marker) ? Number.parseInt(marker, 10) : marker.toLowerCase().charCodeAt(0) - 96
}

export interface TextChange {
  from: number
  to: number
  insert: string
}

export interface BlockMove {
  // Changes to the original text, in order and not overlapping.
  changes: TextChange[]
  // Where the block is in the new text.
  lines: LineRange
  text: string
}

export function moveBlock(lines: readonly string[], block: LineRange, target: DropTarget): BlockMove | null {
  const { at, side, levelOf } = target
  if (at >= block.from && at <= block.to + 1) return null
  const standsAlone = (range: LineRange) => isBlank(lines[range.from - 1]) && isBlank(lines[range.to + 1])
  const neighbor = readLayout(lines).units[side === 'before' ? at : at - 1]
  const blockAlone = standsAlone(block)

  // A block set apart by blank lines stays set apart, and one inside a list or paragraph stays tight.
  const openSide = isBlank(lines[side === 'before' ? at - 1 : at])
  const spaced = openSide && (blockAlone || standsAlone(neighbor))

  let cutFrom = block.from
  let cutTo = block.to + 1
  if (blockAlone) {
    let after = cutTo
    while (after < lines.length && isBlank(lines[after])) after++
    if (after < lines.length) cutTo = after
    else while (cutFrom > 0 && isBlank(lines[cutFrom - 1])) cutFrom--
  }

  let moved = lines.slice(block.from, block.to + 1)
  if (LIST_MARKER.test(moved[0])) {
    const indent = indentOf(moved[0])
    const level = LIST_MARKER.test(lines[levelOf]) ? indentOf(lines[levelOf]) : ''
    moved = moved.map((line) => (line.startsWith(indent) && !isBlank(line) ? level + line.slice(indent.length) : line))
  }
  const gap = spaced ? [''] : []
  const inserted = side === 'before' ? [...moved, ...gap] : [...gap, ...moved]

  // Each kept line remembers where it came from, so renumbering turns into small edits.
  const kept = lines.map((_, index) => index).filter((index) => index < cutFrom || index >= cutTo)
  const split = kept.filter((index) => index < at).length
  const result = [...kept.slice(0, split).map((index) => lines[index]), ...inserted, ...kept.slice(split).map((index) => lines[index])]
  const start = split + (side === 'after' ? gap.length : 0)
  const hole = kept.filter((index) => index < cutFrom).length
  const cutAt = hole >= split ? hole + inserted.length : hole
  const marker = listItems(lines.join('\n')).get(block.from)?.marker
  const left = marker && marker.length > 1 ? { kind: markerKind(marker), value: markerValue(marker) } : undefined
  renumber(result, cutAt, left)
  renumber(result, cutAt - 1)
  renumber(result, start)
  if (result.length === lines.length && result.every((line, index) => line === lines[index])) return null

  const starts = [0]
  for (const line of lines) starts.push(starts[starts.length - 1] + line.length + 1)
  const end = starts[lines.length] - 1
  const changes: TextChange[] = []
  for (const [position, index] of kept.entries()) {
    const line = result[position < split ? position : position + inserted.length]
    if (line !== lines[index]) changes.push({ from: starts[index], to: starts[index] + lines[index].length, insert: line })
  }
  changes.push(cutTo < lines.length ? { from: starts[cutFrom], to: starts[cutTo], insert: '' } : { from: starts[cutFrom] - 1, to: end, insert: '' })
  const insert = result.slice(split, split + inserted.length).join('\n')
  changes.push(at < lines.length ? { from: starts[at], to: starts[at], insert: `${insert}\n` } : { from: end, to: end, insert: `\n${insert}` })
  changes.sort((a, b) => a.from - b.from || a.to - b.to)
  return { changes, lines: { from: start, to: start + moved.length - 1 }, text: result.join('\n') }
}
