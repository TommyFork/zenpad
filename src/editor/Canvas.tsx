import { useRef, useState, type PointerEvent } from 'react'
import { bounds, colors, papers, tools, label, wrapLines, type Point, type Shape, type Tool } from '../lib/board'

function shape(s: Shape) {
  const { w, h, tool, color } = s
  const width = Math.abs(w), height = Math.abs(h)
  const x = Math.min(0, w), y = Math.min(0, h)
  if (s.image) return <image href={s.image} width={width} height={height} />
  if (tool === 'Pen') return <polyline points={s.points?.map(p => p.x + ',' + p.y).join(' ')} />
  if (tool === 'Arrow') return <>
    <line x2={w} y2={h} />
    <path d="M-13 -6 L0 0 L-13 6" transform={'translate(' + w + ' ' + h + ') rotate(' + Math.atan2(h, w) * 180 / Math.PI + ')'} />
  </>
  if (tool === 'Circle') return <ellipse cx={w/2} cy={h/2} rx={width/2} ry={height/2} fill={color + '12'} />
  if (tool === 'Diamond') return <polygon points={[w/2,0,w,h/2,w/2,h,0,h/2].join(' ')} fill={color + '12'} />
  if (tool === 'Box') return <rect x={x} y={y} width={width} height={height} rx="9" fill={color + '12'} />
  const sticky = tool === 'Sticky'
  return <g stroke="none">
    <rect width={width} height={height} rx="6" fill={sticky ? papers[colors.indexOf(color)] : 'transparent'} />
    <text fill={sticky ? '#303842' : color} fontFamily="sans-serif" fontSize="16">
      {wrapLines(s.text ?? '').map((line, i) => <tspan key={i} x="14" y={28 + i*22}>{line}</tspan>)}
    </text>
  </g>
}

export function Drawing({ items }: { items: Shape[] }) {
  return <g fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
    {items.map((s, i) => <g key={i} data-index={i} transform={'translate(' + s.x + ' ' + s.y + ')'} stroke={s.color}>{shape(s)}</g>)}
  </g>
}

export function Canvas({ initial, save, close }: { initial: Shape[], save: (items: Shape[]) => void, close: (outline?: string) => void }) {
  const [items, setItems] = useState(initial)
  const [tool, setTool] = useState<Tool>('Move')
  const [color, setColor] = useState(colors[0])
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 50, y: 50 })
  const [draft, setDraft] = useState<{ index: number, item: Shape, left: number, top: number } | null>(null)
  const [imageError, setImageError] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const [loading, setLoading] = useState(false)
  const [undo, setUndo] = useState<Shape[][]>([])
  const [redo, setRedo] = useState<Shape[][]>([])
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ start: Point, before: Shape[], index: number } | null>(null)
  function commit(next: Shape[], before = items, record = true) {
    if (record) {
      setUndo([...undo.slice(-79), before])
      setRedo([])
    }
    setItems(next)
    save(next)
  }
  function step(back: boolean) {
    const stack = back ? undo : redo
    const next = stack.at(-1)
    if (!next) return
    setUndo(back ? undo.slice(0,-1) : [...undo, items])
    setRedo(back ? [...redo,items] : redo.slice(0,-1))
    commit(next, items, false)
  }
  function point(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: (e.clientX - rect.left - pan.x) / zoom, y: (e.clientY - rect.top - pan.y) / zoom }
  }
  function down(e: PointerEvent<SVGSVGElement>) {
    if (drag.current) return
    const start = point(e)
    let index = Number((e.target as Element).closest('[data-index]')?.getAttribute('data-index') ?? -1)
    if (tool === 'Erase') {
      if (index >= 0) commit(items.filter((_, i) => i !== index))
      return
    }
    if (tool === 'Sticky' || tool === 'Text') {
      e.preventDefault()
      setDraft({ index: items.length, item: { ...start, tool, color, ...label('') }, left: e.clientX, top: e.clientY })
      return
    }
    if (tool !== 'Move' && tool !== 'Pan') {
      index = items.length
      setItems([...items, { ...start, tool, color, w: 0, h: 0, points: tool === 'Pen' ? [{ x: 0, y: 0 }, { x: 0, y: 0 }] : undefined }])
    }
    // Capture on the shape so double-clicks still target its editable text.
    const target = (e.target as Element).closest('[data-index]') ?? e.currentTarget
    target.setPointerCapture(e.pointerId)
    drag.current = { start, index, before: items }
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    if (!drag.current) return
    const { start, index, before } = drag.current
    const p = point(e)
    const x = Math.round(p.x - start.x), y = Math.round(p.y - start.y)
    if (tool === 'Pan' || index < 0) {
      setPan({ x: pan.x + x * zoom, y: pan.y + y * zoom })
      return
    }
    setItems(prev => prev.map((s, i) => {
      if (i !== index) return s
      if (tool === 'Move') return { ...s, x: before[i].x + x, y: before[i].y + y }
      return { ...s, w: x, h: y, points: s.points?.concat({ x, y }) }
    }))
  }
  function finish() {
    const gesture = drag.current
    drag.current = null
    if (!gesture || gesture.before === items) return
    if (gesture.index === gesture.before.length) {
      const shape = items[gesture.index]
      const distance = shape.points
        ? shape.points.some(p => Math.hypot(p.x, p.y) * zoom >= 4)
        : Math.hypot(shape.w, shape.h) * zoom >= 4
      if (!distance || (shape.tool !== 'Arrow' && !shape.points && (!shape.w || !shape.h))) {
        setItems(gesture.before)
        return
      }
    }
    commit(items, gesture.before)
  }
  function scale(value: number, cx: number, cy: number) {
    const next = Math.max(.1, Math.min(5, value))
    setPan({ x: cx - (cx - pan.x)*next/zoom, y: cy - (cy - pan.y)*next/zoom })
    setZoom(next)
  }
  function fit() {
    const [x,y,w,h] = bounds(items)
    const rect = svg.current!.getBoundingClientRect()
    const z = Math.min(rect.width/w, rect.height/h, 1.5)
    setZoom(z)
    setPan({ x: (rect.width - w*z)/2 - x*z, y: (rect.height - h*z)/2 - y*z })
  }
  async function addImage(file: File) {
    setImageError('')
    if (file.size > 5 * 1024 * 1024) {
      setImageError('Choose an image smaller than 5 MB.')
      return
    }
    setLoading(true)
    let bitmap: ImageBitmap | undefined
    try {
      bitmap = await createImageBitmap(file)
      const canvas = document.createElement('canvas')
      const ratio = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const image = canvas.toDataURL('image/webp', 0.8)
      if (image.length > 1024 * 1024) {
        setImageError('This image takes too much space. Try a smaller image.')
        return
      }
      if (!svg.current) return
      commit([...items, {
        tool: 'Box', image, color, x: (100 - pan.x) / zoom, y: (100 - pan.y) / zoom,
        w: 300, h: 300 * bitmap.height / bitmap.width,
      }])
      setTool('Move')
    } catch {
      setImageError('Could not read the image. Choose a PNG, JPEG or WebP file.')
    } finally {
      bitmap?.close()
      setLoading(false)
    }
  }
  function download() {
    const copy = svg.current!.cloneNode(true) as SVGSVGElement
    copy.firstElementChild?.removeAttribute('transform')
    copy.removeAttribute('style')
    copy.setAttribute('viewBox', bounds(items).join(' '))
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' }))
    link.download = 'Whiteboard.svg'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return <div className="zp-canvas" inert={loading} onKeyDown={e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      step(!e.shiftKey)
    }
  }}>
    <header>
      <strong>Whiteboard</strong>
      <button onClick={() => step(true)} disabled={!undo.length}>Undo</button>
      <button onClick={() => step(false)} disabled={!redo.length}>Redo</button>
      <button onClick={download}>Save SVG</button>
      <button disabled={!items.some(s => s.text)} onClick={() => close(items.filter(s => s.text).sort((a,b) => a.y-b.y || a.x-b.x).map(s => '- ' + s.text!.replace(/\n/g, ' ')).join('\n'))}>Add outline</button>
      <button className="zp-done" onClick={() => close()}>Done</button>
    </header>
    {imageError && <p role="alert">{imageError}</p>}
    <nav>
      {tools.map(t => <button key={t} aria-pressed={t === tool} onClick={() => setTool(t)}>{t}</button>)}
      <button onClick={() => picker.current?.click()}>Image</button>
      <input type="file" ref={picker} hidden accept="image/png,image/jpeg,image/webp" onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void addImage(file)
      }} />
      {colors.map((c,i) => <button key={c} aria-label={['Slate','Green','Blue','Red','Gold'][i]} className="zp-color" aria-pressed={c === color} style={{ background: tool === 'Sticky' ? papers[i] : c }} onClick={() => setColor(c)} />)}
    </nav>
    <svg ref={svg} role="img" aria-label="Whiteboard drawing area" style={{ backgroundPosition: pan.x + 'px ' + pan.y + 'px', backgroundSize: 24*zoom + 'px ' + 24*zoom + 'px', cursor: tool === 'Move' || tool === 'Pan' ? 'grab' : 'crosshair' }}
      onPointerDown={down} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
      onDoubleClick={e => {
        const index = Number((e.target as Element).closest('[data-index]')?.getAttribute('data-index') ?? -1)
        if (tool !== 'Move' || !items[index]?.text) return
        setDraft({ index, item: items[index], left: e.clientX, top: e.clientY })
      }}
      onWheel={e => {
        const rect = e.currentTarget.getBoundingClientRect()
        scale(zoom*Math.exp(-e.deltaY*.001), e.clientX-rect.left, e.clientY-rect.top)
      }}>
      <g transform={'translate(' + pan.x + ' ' + pan.y + ') scale(' + zoom + ')'}><Drawing items={items} /></g>
    </svg>
    {draft && <textarea
      aria-label="Board text"
      ref={node => { node?.focus() }}
      placeholder="Type an idea…"
      defaultValue={draft.item.text}
      style={{
        left: Math.min(draft.left, window.innerWidth - 230),
        top: Math.min(draft.top, window.innerHeight - 150),
        background: draft.item.tool === 'Sticky' ? papers[colors.indexOf(draft.item.color)] : 'white',
      }}
      onKeyDown={e => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          e.currentTarget.dataset.cancelled = 'true'
          e.currentTarget.blur()
        } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      onBlur={e => {
        const text = e.currentTarget.value.trim()
        if (e.currentTarget.dataset.cancelled) {
          setDraft(null)
          return
        }
        if (!text && items[draft.index]) {
          commit(items.filter((_, i) => i !== draft.index))
        } else if (text && text !== draft.item.text) {
          const next = items.slice()
          next[draft.index] = { ...draft.item, ...label(text) }
          commit(next)
        }
        setDraft(null)
      }}
    />}
    <footer>
      <button onClick={() => scale(zoom/1.2, 200, 200)}>−</button>
      {Math.round(zoom*100)}%
      <button onClick={() => scale(zoom*1.2, 200, 200)}>+</button>
      <button onClick={fit}>Fit</button>
      <button onClick={e => e.currentTarget.closest('dialog')?.classList.toggle('zp-split')}>Split view</button>
    </footer>
  </div>
}
