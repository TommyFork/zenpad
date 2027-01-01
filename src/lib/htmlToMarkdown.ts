// Turns HTML from the clipboard into the Markdown Zenpad writes, so text copied from web pages, Google Docs,
// Notion, Word, and mail keeps its headings, lists, links, and emphasis.

interface Marks {
  bold?: boolean
  italic?: boolean
  strike?: boolean
  code?: boolean
  href?: string
}

interface Run extends Marks {
  text: string
}

interface Block {
  text: string
  // Lines sit right under one another. Anything else is set apart by a blank line.
  line?: boolean
}

interface Context {
  marks: Marks
  // Line breaks in the source are meant to be seen, as in white-space: pre-wrap.
  preserve: boolean
}

const SKIPPED = new Set(['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'HEAD', 'TEMPLATE', 'SVG', 'NOSCRIPT', 'BUTTON', 'IFRAME', 'OBJECT', 'SELECT'])
const BLOCKS = new Set(
  ('ADDRESS ARTICLE ASIDE BLOCKQUOTE BODY CENTER DD DETAILS DIALOG DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 ' +
    'HEADER HR LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY TD TFOOT TH THEAD TR UL').split(' '),
)
const LETTERS = 26
const NO_MARKS: Marks = {}

const tagOf = (element: Element) => element.tagName.toUpperCase()
const styleOf = (element: Element) => (element.getAttribute('style') ?? '').toLowerCase().replace(/\s*([:;])\s*/g, '$1')

function isElement(node: Node): node is Element {
  return node.nodeType === 1
}

function isHidden(element: Element): boolean {
  return SKIPPED.has(tagOf(element)) || element.getAttribute('aria-hidden') === 'true' || /(^|;)display:none/.test(styleOf(element))
}

function isBlockElement(node: Node): boolean {
  return isElement(node) && !isHidden(node) && (BLOCKS.has(tagOf(node)) || [...node.childNodes].some(isBlockElement))
}

function safeHref(element: Element): string | undefined {
  const href = element.getAttribute('href')?.trim() ?? ''
  return /^(https?:|mailto:|tel:)/i.test(href) ? href.replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29') : undefined
}

function contextFor(element: Element, { marks, preserve }: Context): Context {
  const tag = tagOf(element)
  const style = styleOf(element)
  const next = { ...marks }
  const weight = /(?:^|;)font-weight:(\w+)/.exec(style)?.[1]
  // Google Docs wraps everything it copies in <b style="font-weight:normal">.
  if (weight) next.bold = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600
  else if (tag === 'B' || tag === 'STRONG') next.bold = true
  if (/(?:^|;)font-style:normal/.test(style)) next.italic = false
  else if (tag === 'I' || tag === 'EM' || /(?:^|;)font-style:(italic|oblique)/.test(style)) next.italic = true
  if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE' || /text-decoration[\w-]*:[^;]*line-through/.test(style)) next.strike = true
  if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP' || tag === 'TT') next.code = true
  if (tag === 'A') next.href = safeHref(element)
  const space = /(?:^|;)white-space:([\w-]+)/.exec(style)?.[1]
  return { marks: next, preserve: space ? space.startsWith('pre') || space === 'break-spaces' : preserve }
}

function inlineRuns(node: Node, context: Context): Run[] {
  if (node.nodeType === 3) {
    const raw = (node.nodeValue ?? '').replaceAll('\u00a0', ' ').replace(/[\u200b\ufeff]/g, '')
    const text = context.preserve ? raw.replace(/\r\n?/g, '\n').replace(/\t/g, ' ') : raw.replace(/[ \t\r\n\f]+/g, ' ')
    return text ? [{ text, ...context.marks }] : []
  }
  if (!isElement(node) || isHidden(node)) return []
  const tag = tagOf(node)
  if (tag === 'BR') return [{ text: '\n' }]
  if (tag === 'IMG') {
    const source = node.getAttribute('src') ?? ''
    const alt = (node.getAttribute('alt') ?? '').replace(/[[\]\n]/g, ' ').trim()
    // Images embedded as data would fill the note with their bytes.
    return [{ text: /^https?:/i.test(source) ? `![${alt}](${source.replace(/\s/g, '%20')})` : alt }]
  }
  const inner = contextFor(node, context)
  return [...node.childNodes].flatMap((child) => inlineRuns(child, inner))
}

function wrapMark(text: string, mark: string): string {
  // Markdown marks have to touch the words and can't span lines.
  return text
    .split('\n')
    .map((line) => {
      const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(line)!
      return words ? `${before}${mark}${words}${mark}${after}` : line
    })
    .join('\n')
}

function wrapCode(text: string): string {
  const fence = '`'.repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length)) + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return wrapMark(text, fence + pad).replaceAll(`${pad}${fence}${pad}`, `${pad}${fence}`)
}

const MARK_ORDER = ['href', 'bold', 'strike', 'italic', 'code'] as const

function renderRuns(runs: Run[], depth = 0): string {
  const mark = MARK_ORDER[depth]
  if (!mark) return runs.map((run) => run.text).join('')
  let result = ''
  for (let from = 0; from < runs.length; ) {
    const value = runs[from][mark]
    let to = from + 1
    while (to < runs.length && (runs[to][mark] || undefined) === (value || undefined)) to++
    const text = renderRuns(runs.slice(from, to), depth + 1)
    if (!value) result += text
    else if (mark === 'code') result += wrapCode(text)
    else if (mark !== 'href') result += wrapMark(text, mark === 'bold' ? '**' : mark === 'strike' ? '~~' : '*')
    else result += renderLink(text, String(value))
    from = to
  }
  return result
}

function renderLink(text: string, href: string): string {
  const label = text.trim()
  if (!label) return text
  const bare = href.replace(/^mailto:/i, '').replace(/\/$/, '')
  const link = label.replace(/\/$/, '') === bare ? label : `[${label.replace(/\s*\n\s*/g, ' ')}](${href})`
  return text.replace(label, () => link)
}

function renderInline(runs: Run[]): string {
  const tidy: Run[] = []
  for (const run of runs) {
    // Spaces on both sides of a tag would double up.
    const text = /\s$/.test(tidy.at(-1)?.text ?? ' ') ? run.text.replace(/^ +/, '') : run.text
    if (text) tidy.push({ ...run, text })
  }
  return renderRuns(tidy)
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim()
}

function fenced(element: Element): string {
  const copy = element.cloneNode(true) as Element
  for (const br of copy.querySelectorAll('br')) br.replaceWith('\n')
  const code = (copy.textContent ?? '').replaceAll('\u00a0', ' ').replace(/^\n|\s+$/g, '')
  const classes = [element, ...element.querySelectorAll('code')].map((item) => item.getAttribute('class') ?? '').join(' ')
  const language = /(?:^|\s)(?:language|lang|highlight-source)-([\w+#-]+)/.exec(classes)?.[1] ?? ''
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((match) => match[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}${language}\n${code}\n${fence}`
}

function indentLines(text: string, width: number): string {
  return text
    .split('\n')
    .map((line) => (line ? ' '.repeat(width) + line : line))
    .join('\n')
}

function checkboxOf(item: Element): string {
  const box = item.getAttribute('role') === 'checkbox' ? item : item.querySelector('input[type=checkbox], [role=checkbox]')
  // A nested item's box isn't this one's.
  if (!box || box.closest('li') !== item) return ''
  return box.hasAttribute('checked') || box.getAttribute('aria-checked') === 'true' ? '[x] ' : '[ ] '
}

function isLettered(list: Element): boolean {
  const style = `${styleOf(list)};${list.firstElementChild ? styleOf(list.firstElementChild) : ''}`
  return list.getAttribute('type')?.toLowerCase() === 'a' || /list-style-type:lower-(alpha|latin)/.test(style)
}

function listLines(list: Element, context: Context): string[] {
  const lines: string[] = []
  const ordered = tagOf(list) === 'OL'
  const lettered = ordered && isLettered(list)
  let number = Number.parseInt(list.getAttribute('start') ?? '1', 10) || 1
  let width = 2
  for (const child of list.children) {
    if (isHidden(child)) continue
    const tag = tagOf(child)
    if (tag === 'UL' || tag === 'OL') {
      // Google Docs puts nested lists beside the item they belong to.
      lines.push(...listLines(child, context).map((line) => indentLines(line, lines.length > 0 ? width : 0)))
      continue
    }
    const marker = !ordered ? '-' : lettered && number <= LETTERS ? `${String.fromCharCode(96 + number)}.` : `${number}.`
    width = marker.length + 1
    number++
    const box = checkboxOf(child)
    const [first, ...rest] = blocksIn(child, contextFor(child, context))
    // An item holding only a nested list has no text of its own.
    const opening = [...child.childNodes].find((node) => (isElement(node) ? !isHidden(node) : node.nodeType === 3 && node.nodeValue?.trim()))
    const startsWithText = first !== undefined && !(opening && isElement(opening) && /^(UL|OL|PRE|TABLE)$/.test(tagOf(opening)))
    const [head = '', ...more] = (startsWithText ? first.text : '').split('\n')
    lines.push(`${marker} ${box}${head}`.trimEnd() + (head || box ? '' : ' '))
    for (const line of more) lines.push(indentLines(line, width))
    for (const block of startsWithText ? rest : [first, ...rest]) {
      if (block?.text) lines.push(indentLines(block.text, width))
    }
  }
  return lines
}

function tableText(table: Element, context: Context): string | null {
  const rows = [...table.querySelectorAll('tr')].filter((row) => row.closest('table') === table)
  const cells = rows.map((row) => [...row.children].filter((cell) => /^T[DH]$/.test(tagOf(cell))))
  const columns = Math.max(0, ...cells.map((row) => row.length))
  // Mail and old web pages use tables for layout, which read better as plain text.
  if (columns < 2 || rows.length < 2 || table.querySelector('table')) return null
  const line = (row: string[]) => `| ${Array.from({ length: columns }, (_, index) => row[index] ?? '').join(' | ')} |`
  const [head, ...body] = cells.map((row) =>
    row.map((cell) =>
      blocksIn(cell, tagOf(cell) === 'TH' ? { marks: { ...context.marks, bold: false }, preserve: context.preserve } : contextFor(cell, context))
        .map((block) => block.text)
        .join(' ')
        .replace(/\s*\n\s*/g, ' ')
        .replaceAll('|', '\\|'),
    ),
  )
  return [line(head), line(head.map(() => '---').concat(Array.from({ length: columns - head.length }, () => '---'))), ...body.map(line)].join('\n')
}

// Word writes lists as paragraphs, with the marker as text and the level in a style.
function wordListLine(element: Element, context: Context): string | null {
  const level = /mso-list:[^;]*level(\d+)/.exec(styleOf(element))?.[1]
  if (!level) return null
  const copy = element.cloneNode(true) as Element
  let marker = ''
  for (const span of copy.querySelectorAll('[style]')) {
    if (!styleOf(span).includes('mso-list:ignore')) continue
    marker = (span.textContent ?? '').trim()
    span.remove()
  }
  const text = renderInline([...copy.childNodes].flatMap((child) => inlineRuns(child, context)))
  return `${'   '.repeat(Number(level) - 1)}${/^(\d+|[a-zA-Z])[.)]$/.test(marker) ? marker : '-'} ${text}`
}

function blockFrom(element: Element, outer: Context): Block[] {
  const tag = tagOf(element)
  const context = contextFor(element, outer)
  if (tag === 'HR') return [{ text: '---' }]
  if (tag === 'PRE') return [{ text: fenced(element) }]
  if (/^H[1-6]$/.test(tag)) {
    // Headings are already bold.
    const marks = { ...context.marks, bold: false }
    const runs = [...element.childNodes].flatMap((child) => inlineRuns(child, { ...context, marks })).map((run) => ({ ...run, bold: false }))
    const text = renderInline(runs).replace(/\s*\n\s*/g, ' ')
    return text ? [{ text: `${'#'.repeat(Number(tag[1]))} ${text}` }] : []
  }
  if (tag === 'UL' || tag === 'OL') {
    const lines = listLines(element, context)
    return lines.length > 0 ? [{ text: lines.join('\n') }] : []
  }
  if (tag === 'BLOCKQUOTE') {
    const text = joinBlocks(blocksIn(element, context))
    return text ? [{ text: text.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n') }] : []
  }
  if (tag === 'TABLE') {
    const text = tableText(element, context)
    if (text) return [{ text }]
  }
  if (tag === 'P') {
    const line = wordListLine(element, context)
    if (line) return [{ text: line, line: true }]
  }
  if (tag === 'LI') return [{ text: `- ${joinBlocks(blocksIn(element, context))}`, line: true }]
  const blocks = blocksIn(element, context)
  if (tag !== 'DIV' && tag !== 'TR') return blocks
  // Editors and mail write each line as its own <div>, and a blank line as an empty one.
  if (blocks.length === 0) return element.querySelector('br') ? [{ text: '', line: true }] : []
  return [...element.childNodes].some(isBlockElement) ? blocks : blocks.map((block) => ({ ...block, line: true }))
}

function blocksIn(parent: Element, context: Context): Block[] {
  const blocks: Block[] = []
  let runs: Run[] = []
  const flush = () => {
    const text = renderInline(runs)
    // Two breaks in a row are how some pages separate paragraphs.
    if (text) blocks.push(...text.split(/\n{2,}/).map((paragraph) => ({ text: paragraph })))
    runs = []
  }
  for (const node of parent.childNodes) {
    if (isElement(node) && isBlockElement(node)) {
      flush()
      blocks.push(...blockFrom(node, context))
    } else {
      runs.push(...inlineRuns(node, context))
    }
  }
  flush()
  return blocks
}

function joinBlocks(blocks: Block[]): string {
  let result = ''
  let previous: Block | null = null
  for (const block of blocks) {
    if (!block.text && !previous?.text) continue
    if (previous) result += previous.line && block.line ? '\n' : previous.text ? '\n\n' : '\n'
    result += block.text
    previous = block
  }
  return result.trim()
}

export function htmlToMarkdown(html: string): string {
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  return joinBlocks(blocksIn(body, { marks: NO_MARKS, preserve: false }))
}

const withoutSpace = (text: string) => text.replace(/\s+/g, '')

// The Markdown for pasted HTML, or null when the plain text already says it all. Plain text keeps line breaks
// and indentation better, so it wins whenever the HTML adds no formatting (such as code copied from an editor).
export function markdownForPaste(html: string, plain: string): string | null {
  const markdown = htmlToMarkdown(html)
  if (!markdown || withoutSpace(markdown) === withoutSpace(plain)) return null
  return markdown
}
