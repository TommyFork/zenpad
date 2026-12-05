const FENCE = /^\s{0,3}(`{3,}|~{3,})/
export const LIST_MARKER = /^([ \t]*)([-*+]|\d{1,9}[.)]|[a-zA-Z][.)])([ \t]+|$)/

export function* linesOutsideFences(text: string) {
  let fence: string | null = null
  for (const [index, line] of text.split('\n').entries()) {
    const marker = FENCE.exec(line)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = null
    } else if (marker) {
      fence = marker
    } else {
      yield { index, line }
    }
  }
}

export function markerKind(marker: string) {
  if (marker.length === 1) return 'bullet'
  const label = marker[0]
  const kind = /[0-9]/.test(label) ? 'number' : label === label.toLowerCase() ? 'lower' : 'upper'
  return kind + marker.at(-1)
}

export function emptyListMarker(text: string): string | undefined {
  const match = LIST_MARKER.exec(text)
  return match?.[0] === text ? match[2] : undefined
}

export function nextListMarker(marker: string): string | null {
  if (marker.length === 1) return marker
  const suffix = marker.at(-1)
  const label = marker.slice(0, -1)
  if (/^[0-9]/.test(label)) return `${Number(label) + 1}${suffix}`
  if (label === 'z' || label === 'Z') return null
  return `${String.fromCharCode(label.charCodeAt(0) + 1)}${suffix}`
}

export function firstListMarker(marker: string): string {
  if (marker.length === 1) return marker
  const label = marker[0]
  const first = /[0-9]/.test(label) ? '1' : label === label.toLowerCase() ? 'a' : 'A'
  return first + marker.at(-1)
}

export interface ListItem {
  indent: string
  marker: string
  markerFrom: number
  textFrom: number
  padding: number
  visualColumn: number
  parent: number | undefined
}

interface ListLevel {
  index: number
  item: ListItem
  column: number
  kind: string
}

export function listItems(text: string): Map<number, ListItem> {
  const items = new Map<number, ListItem>()
  const levels: ListLevel[] = []
  let previous = -1
  for (const { index, line } of linesOutsideFences(text)) {
    if (index !== previous + 1) levels.length = 0
    previous = index
    const match = LIST_MARKER.exec(line)
    if (!match) {
      levels.length = 0
      continue
    }
    const [prefix, indent, marker] = match
    const sourceColumn = [...indent].reduce((width, char) => char === '\t' ? width + 4 - width % 4 : width + 1, 0)
    while (levels.length && levels[levels.length - 1].column > sourceColumn) levels.pop()
    if (!levels.length && sourceColumn >= 4) continue

    const kind = markerKind(marker)
    const last = levels.at(-1)
    let column = sourceColumn
    const lastWidth = last ? last.item.textFrom - last.item.markerFrom : 0
    let visualColumn = last
      ? Math.max(sourceColumn, last.item.visualColumn + Math.min(sourceColumn - last.column, lastWidth))
      : sourceColumn
    let listIndent = indent
    // Spaces left behind when deleting a marker shouldn't hide a matching ancestor.
    const continuation = levels.findLastIndex((level) => level.kind === kind && (kind === 'bullet'
      ? level.column === sourceColumn
      : nextListMarker(level.item.marker) === marker && sourceColumn < level.column + level.item.textFrom - level.item.markerFrom))
    const sibling = continuation !== -1 ? continuation
      : last?.column === sourceColumn && (sourceColumn > 0 || last.kind === kind) ? levels.length - 1 : -1
    if (sibling !== -1) {
      const level = levels[sibling]
      column = level.column
      visualColumn = level.item.visualColumn
      listIndent = level.item.indent
      levels.length = sibling
    } else if (last?.column === sourceColumn) {
      visualColumn += lastWidth
    }

    const item = {
      indent: listIndent,
      marker,
      markerFrom: indent.length,
      textFrom: prefix.length,
      padding: Math.max(0, visualColumn - sourceColumn),
      visualColumn,
      parent: levels.at(-1)?.index,
    }
    levels.push({ index, item, column, kind })
    items.set(index, item)
  }
  return items
}
