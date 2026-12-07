// Preferences kept in this browser.

export type ModelChoice = { model: string; provider: string }

const DEFAULT_MODEL = 'hermes-better-ui.default-model'

// The model new chats start with; null leaves it to Hermes' configured default.
export function defaultModel(): ModelChoice | null {
  try {
    const v = JSON.parse(localStorage.getItem(DEFAULT_MODEL) ?? 'null')
    return v && typeof v.model === 'string' && typeof v.provider === 'string' ? v : null
  } catch {
    return null
  }
}

export function setDefaultModel(choice: ModelChoice | null): void {
  if (choice) localStorage.setItem(DEFAULT_MODEL, JSON.stringify(choice))
  else localStorage.removeItem(DEFAULT_MODEL)
}
