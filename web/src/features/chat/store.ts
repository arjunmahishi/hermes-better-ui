import { create } from 'zustand'

import { Gateway, gatewayUrl, type ConnectionState, type GatewayEvent } from '@/lib/gateway'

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
}

type ChatState = {
  connection: ConnectionState
  sessionId: string | null
  running: boolean
  messages: ChatMessage[]
  error: string | null
  send: (text: string) => Promise<void>
}

const gateway = new Gateway(gatewayUrl())

export const useChat = create<ChatState>((set, get) => {
  // Apply fn to the assistant message currently streaming, if any.
  const updateStreaming = (fn: (m: ChatMessage) => ChatMessage) =>
    set((s) => {
      const i = s.messages.findLastIndex((m) => m.role === 'assistant' && m.streaming)
      if (i < 0) return s
      const messages = s.messages.slice()
      messages[i] = fn(messages[i])
      return { messages }
    })

  const onEvent = (e: GatewayEvent) => {
    if (!e.session_id || e.session_id !== get().sessionId) return
    const p = e.payload ?? {}
    switch (e.type) {
      case 'message.start':
        set((s) => ({
          running: true,
          messages: [
            ...s.messages,
            { id: e.admission_id ?? crypto.randomUUID(), role: 'assistant', text: '', reasoning: '', tools: [], streaming: true },
          ],
        }))
        break
      case 'reasoning.delta':
        if (typeof p.text === 'string') updateStreaming((m) => ({ ...m, reasoning: m.reasoning + p.text }))
        break
      case 'message.delta':
        // A null text marks a segment boundary; nothing to render.
        if (typeof p.text === 'string') updateStreaming((m) => ({ ...m, text: m.text + p.text }))
        break
      case 'tool.start':
        updateStreaming((m) => ({
          ...m,
          tools: [...m.tools, { id: String(p.tool_id), name: String(p.name ?? p.tool_name), args: p.args, done: false }],
        }))
        break
      case 'tool.complete':
        updateStreaming((m) => ({
          ...m,
          tools: m.tools.map((t) =>
            t.id === String(p.tool_id) ? { ...t, done: true, result: String(p.result ?? ''), isError: Boolean(p.is_error) } : t,
          ),
        }))
        break
      case 'message.complete':
        updateStreaming((m) => ({
          ...m,
          text: typeof p.text === 'string' ? p.text : m.text,
          reasoning: typeof p.reasoning === 'string' ? p.reasoning : m.reasoning,
          streaming: false,
        }))
        set({ running: false })
        break
      case 'session.info':
        if (typeof p.running === 'boolean') set({ running: p.running })
        break
      case 'error':
        set({ error: String(p.message ?? 'Hermes reported an error') })
        break
    }
  }

  gateway.onEvent(onEvent)
  gateway.onState((connection) => {
    set({ connection })
    const id = get().sessionId
    // A new socket has no subscriptions; re-attach to the open session.
    if (connection === 'open' && id) {
      gateway.request('session.resume', { session_id: id }).catch((err: Error) => set({ error: err.message }))
    }
  })
  gateway.connect()

  return {
    connection: gateway.state,
    sessionId: null,
    running: false,
    messages: [],
    error: null,

    send: async (text: string) => {
      set({ error: null })
      try {
        let id = get().sessionId
        // Sessions are created on the first message, so reloading never leaves empty ones behind.
        if (!id) {
          const created = await gateway.request<{ session_id: string }>('session.create', {
            request_id: crypto.randomUUID(),
            source: 'gui',
          })
          id = created.session_id
          set({ sessionId: id })
        }
        set((s) => ({
          messages: [
            ...s.messages,
            { id: crypto.randomUUID(), role: 'user', text, reasoning: '', tools: [], streaming: false },
          ],
        }))
        await gateway.request('prompt.submit', { session_id: id, submission_id: crypto.randomUUID(), text })
      } catch (err) {
        set({ error: (err as Error).message })
      }
    },
  }
})
