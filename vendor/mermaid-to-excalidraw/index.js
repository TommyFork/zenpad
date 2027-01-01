// Excalidraw only imports this when Mermaid text is pasted, and pastes it as plain text when this throws.
export async function parseMermaidToExcalidraw() {
  throw new Error('Mermaid diagrams are not supported.')
}
