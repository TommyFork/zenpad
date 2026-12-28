import { useRef, useState } from 'react'

interface BoardTitleProps {
  title: string
  // Resolves with the title that was saved.
  onRename: (title: string) => Promise<string>
  onDone: () => void
}

export function BoardTitle({ title, onRename, onDone }: BoardTitleProps) {
  const [draft, setDraft] = useState(title)
  const discardOnBlur = useRef(false)

  async function commit() {
    if (discardOnBlur.current) {
      discardOnBlur.current = false
      setDraft(title)
      return
    }
    setDraft(await onRename(draft))
  }

  return (
    <input
      className="board-name-field"
      value={draft}
      spellCheck={false}
      autoComplete="off"
      aria-label="Whiteboard title"
      title="Rename whiteboard"
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') discardOnBlur.current = true
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault()
          event.currentTarget.blur()
          onDone()
        }
      }}
    />
  )
}
