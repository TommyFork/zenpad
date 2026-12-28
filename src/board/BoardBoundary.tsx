import { Component, type ReactNode } from 'react'

// Keeps a whiteboard that can't open (damaged data, or drawing tools that didn't load) from taking the app down with it.
export class BoardBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  render() {
    if (this.state.error === null) return this.props.children
    return (
      <div className="board-host board-error" role="alert">
        <p>This whiteboard couldn’t be opened. Nothing was changed, so you can reload to try again.</p>
        <button className="soft-button" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    )
  }
}
