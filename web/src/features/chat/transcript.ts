// Maps Hermes' stored transcript (session.resume `messages`) onto the UI's chat messages.

import { splitAttachments, type Attachment } from './attachments'

export type ToolCall = {
  id: string
  name: string
  args: unknown
  result?: string
  isError?: boolean
  done: boolean
}

export type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  reasoning: string
  tools: ToolCall[]
  streaming: boolean
  // The turn was interrupted before Hermes finished it.
  stopped?: boolean
  attachments?: Attachment[]
}

type TranscriptRow = {
  role: string
  content?: unknown
  text?: string | null
  reasoning?: string | null
  display_kind?: string | null
  tool_call_id?: string | null
  tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[]
  message_id?: string
  row_id?: number
}

// Content is a string, or a list of parts for multimodal turns.
export function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
}

function parseArgs(raw: string | undefined): unknown {
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

// One user row becomes one user message; every row after it until the next user row (assistant
// text, reasoning, tool calls and their results) folds into one assistant message.
export function fromTranscript(rows: TranscriptRow[]): ChatMessage[] {
  const out: ChatMessage[] = []
  let current: ChatMessage | null = null
  rows.forEach((row, i) => {
    if (row.display_kind === 'hidden' || row.role === 'system') return
    const id = row.message_id ?? String(row.row_id ?? i)
    if (row.role === 'user') {
      current = null
      const { text, attachments } = splitAttachments(contentText(row.content ?? row.text))
      out.push({ id, role: 'user', text, attachments, reasoning: '', tools: [], streaming: false })
      return
    }
    if (!current) {
      current = { id, role: 'assistant', text: '', reasoning: '', tools: [], streaming: false }
      out.push(current)
    }
    const msg: ChatMessage = current
    if (row.role === 'assistant') {
      const text = contentText(row.content ?? row.text).trim()
      if (text) msg.text = msg.text ? `${msg.text}\n\n${text}` : text
      if (row.reasoning) msg.reasoning = msg.reasoning ? `${msg.reasoning}\n\n${row.reasoning}` : row.reasoning
      for (const call of row.tool_calls ?? []) {
        msg.tools.push({ id: call.id ?? `${id}-${msg.tools.length}`, name: call.function?.name ?? 'tool', args: parseArgs(call.function?.arguments), done: true })
      }
    } else if (row.role === 'tool') {
      const tool = msg.tools.find((t) => t.id === row.tool_call_id)
      if (tool) tool.result = contentText(row.content)
    }
  })
  return out
}
