import type { ReactNode } from 'react'
import type { DocumentKind } from '../app/documents'
import { MOD_LABEL } from '../app/keys'
import type { Note } from '../lib/db'
import { noteTitle } from '../lib/notes'
import { Icon } from './Icon'

interface TopBarProps {
  sidebarOpen: boolean
  kind: DocumentKind
  // The title field of an open whiteboard, which has no page to show it on.
  boardTitle?: ReactNode
  returnTo: Note | undefined
  previewing: boolean
  favorite: boolean | undefined
  onShowSidebar: () => void
  onPeekSidebar: () => void
  onEndPeek: () => void
  onNewNote: () => void
  onReturn: () => void
  onTogglePreview: () => void
  onCopy: () => void
  onDownload: () => void
  onDelete: () => void
  onToggleFavorite: () => void
}

export function TopBar({
  sidebarOpen,
  kind,
  boardTitle,
  returnTo,
  previewing,
  favorite,
  onShowSidebar,
  onPeekSidebar,
  onEndPeek,
  onNewNote,
  onReturn,
  onTogglePreview,
  onCopy,
  onDownload,
  onDelete,
  onToggleFavorite,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-start">
        {!sidebarOpen && (
          <>
            <button
              className="icon-button"
              onClick={onShowSidebar}
              onPointerEnter={(event) => event.pointerType === 'mouse' && onPeekSidebar()}
              onPointerLeave={onEndPeek}
              aria-label="Show sidebar"
              title={`Show sidebar  ${MOD_LABEL} \\`}
            >
              <Icon name="sidebar" />
            </button>
            <button className="icon-button" onClick={onNewNote} aria-label="New note" title={`New note  ${MOD_LABEL} ⌥ N`}>
              <Icon name="compose" />
            </button>
          </>
        )}
        {returnTo && (
          <button className="back-link" onClick={onReturn} title="Back to your note">
            <Icon name="back" size={16} />
            <span>{noteTitle(returnTo.body)}</span>
          </button>
        )}
        {boardTitle}
      </div>

      <div className="topbar-end">
        {kind !== 'board' && (
          <button
            className={`preview-button${previewing ? ' is-active' : ''}`}
            onClick={onTogglePreview}
            aria-pressed={previewing}
            title={previewing ? `Back to editing  ${MOD_LABEL} E` : `Preview with snippets filled in  ${MOD_LABEL} E`}
          >
            <Icon name={previewing ? 'pencil' : 'eye'} size={16} />
            <span>{previewing ? 'Edit' : 'Preview'}</span>
          </button>
        )}
        {favorite !== undefined && (
          <button
            className={favorite ? 'icon-button favorite-button is-favorite' : 'icon-button favorite-button'}
            onClick={onToggleFavorite}
            aria-pressed={favorite}
            aria-label={favorite ? 'Remove from favorites' : 'Add to favorites'}
            title={favorite ? 'Remove from favorites' : 'Add to favorites'}
          >
            <Icon name="star" filled={favorite} />
          </button>
        )}
        <button className="icon-button" onClick={onDelete} aria-label={`Delete ${kind === 'board' ? 'whiteboard' : kind}`} title="Delete">
          <Icon name="trash" />
        </button>
        {kind === 'board' ? (
          <button className="copy-button" onClick={onDownload} title="Download as an image">
            <Icon name="download" size={16} />
            <span>PNG</span>
          </button>
        ) : (
          <button className="copy-button" onClick={onCopy} title={`Copy with snippets filled in  ${MOD_LABEL} Enter`}>
            <Icon name="copy" size={16} />
            <span>Copy</span>
          </button>
        )}
      </div>
    </header>
  )
}
