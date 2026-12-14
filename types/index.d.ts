/** The Prompt Master card shown above the prompt box. */
export type Card = {
  /** working: asking / rewriting; ready: showing the better prompt; editing: the person is changing it; error: something failed. */
  phase: 'working' | 'ready' | 'editing' | 'error'
  /** The rough prompt as the person wrote it. */
  original: string
  /** The improved prompt (empty until ready). */
  improved: string
  /** One line on what changed and why. */
  note: string
  /** A short status or error line. */
  message: string
}

declare module 'claude-code' {
  interface PluginState {
    'prompt-master': { card: Card | null }
  }
}
