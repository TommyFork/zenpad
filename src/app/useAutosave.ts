import { useCallback, useEffect, useRef, useState } from 'react'
import { readDocumentBody, saveDocumentBody, type BodySaveConflict } from '../lib/library'
import type { DocumentRef } from './documents'

const SAVE_DELAY_MS = 100

export type SaveStatus = 'saved' | 'saving' | 'failed' | 'conflict'

interface SaveSession {
  doc: DocumentRef
  base: string
  draft: string | null
  conflict: BodySaveConflict | null
}

export function useAutosave(onError: (error: unknown) => void) {
  const [status, setStatus] = useState<SaveStatus>('saved')
  const [conflict, setConflict] = useState<BodySaveConflict | null>(null)
  const session = useRef<SaveSession | null>(null)
  const inFlight = useRef<Promise<boolean> | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const onErrorRef = useRef(onError)

  useEffect(() => {
    onErrorRef.current = onError
  })

  const warnAboutDraft = useCallback((event: BeforeUnloadEvent) => {
    event.preventDefault()
    event.returnValue = true
  }, [])

  const reset = useCallback((doc: DocumentRef, body: string) => {
    session.current = { doc, base: body, draft: null, conflict: null }
    window.removeEventListener('beforeunload', warnAboutDraft)
    setConflict(null)
    setStatus('saved')
  }, [warnAboutDraft])

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    const active = session.current
    if (!active) return true
    while (session.current === active && active.draft !== null) {
      if (active.conflict) return false
      if (!inFlight.current) {
        const body = active.draft
        inFlight.current = saveDocumentBody(active.doc.kind, active.doc.id, active.base, body)
          .then((foundConflict) => {
            if (foundConflict) {
              active.conflict = foundConflict
              setConflict(foundConflict)
              setStatus('conflict')
              return false
            }
            active.base = body
            if (active.draft === body) {
              active.draft = null
              window.removeEventListener('beforeunload', warnAboutDraft)
              setStatus('saved')
            }
            return true
          })
          .catch((error: unknown) => {
            setStatus('failed')
            onErrorRef.current(error)
            return false
          })
          .finally(() => { inFlight.current = null })
      }
      if (!(await inFlight.current)) return false
    }
    return true
  }, [warnAboutDraft])

  const schedule = useCallback((body: string) => {
    const active = session.current
    if (!active) return
    if (active.draft === null) window.addEventListener('beforeunload', warnAboutDraft)
    active.draft = body
    if (active.conflict) return
    setStatus('saving')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, SAVE_DELAY_MS)
  }, [flush, warnAboutDraft])

  const isClean = useCallback(() => session.current?.draft == null, [])

  const refresh = useCallback(async (apply: (body: string) => void, signal: AbortSignal) => {
    const active = session.current
    if (!active || active.draft !== null) return
    const { base, doc } = active
    try {
      // A live query can still show the old value just after our own save commits.
      const body = await readDocumentBody(doc.kind, doc.id)
      if (signal.aborted || session.current !== active || active.draft !== null || active.base !== base) return
      if (body === undefined || body === base) return
      active.base = body
      apply(body)
    } catch (error) {
      if (!signal.aborted) onErrorRef.current(error)
    }
  }, [])

  const replaceSaved = useCallback(() => {
    const active = session.current
    const storedBody = active?.conflict?.storedBody
    if (!active || storedBody === undefined) return
    // Compare against the version the user agreed to replace, not any newer save.
    active.base = storedBody
    active.conflict = null
    setConflict(null)
    setStatus('saving')
    void flush()
  }, [flush])

  useEffect(() => {
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') void flush()
    }
    document.addEventListener('visibilitychange', flushWhenHidden)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', flushWhenHidden)
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', warnAboutDraft)
      window.clearTimeout(timer.current)
    }
  }, [flush, warnAboutDraft])

  return { status, conflict, schedule, flush, reset, isClean, refresh, replaceSaved }
}
