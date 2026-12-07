import { create } from 'zustand'

import { gateway, type ConnectionState, type GatewayEvent } from '@/lib/gateway'

import { fromTranscript, type ChatMessage } from './transcript'

export type { ChatMessage, ToolCall } from './transcript'

export type Chat = {
  // The stored session id (the one in the URL and the session list).
  id: string
  // The live session id Hermes stamps on events; usually the same as id.
  runtimeId: string
  title: string
  messages: ChatMessage[]
  running: boolean
  generation: number
  // False until a session.resume has filled in the transcript.
  loaded: boolean
}

type Snapshot = {
  session_id: string
  stored_session_id: string
  messages: Parameters<typeof fromTranscript>[0]
  running: boolean
  execution_generation: number
  info?: { title?: string | null }
}

type ChatState = {
  connection: ConnectionState
  chats: Record<string, Chat>
  // The chat on screen; it is re-attached after a reconnect.
  activeId: string | null
  error: string | null
  open: (id: string | null) => void
  // onCreated runs as soon as a new session exists, before the prompt is submitted.
  send: (opts: { sessionId: string | null; text: string; cwd?: string | null; onCreated?: (id: string) => void }) => Promise<void>
}

const emptyAssistant = (id: string): ChatMessage => ({ id, role: 'assistant', text: '', reasoning: '', tools: [], streaming: true })

function fromSnapshot(snap: Snapshot, fallbackTitle = ''): Chat {
  const messages = fromTranscript(snap.messages ?? [])
  // A turn in flight shows as a streaming reply that the next events fill in.
  if (snap.running) messages.push(emptyAssistant(crypto.randomUUID()))
  return {
    id: snap.stored_session_id || snap.session_id,
    runtimeId: snap.session_id,
    title: snap.info?.title || fallbackTitle,
    messages,
    running: snap.running,
    generation: snap.execution_generation,
    loaded: true,
  }
}

export const useChat = create<ChatState>((set, get) => {
  const patch = (id: string, fn: (c: Chat) => Partial<Chat>) =>
    set((s) => {
      const chat = s.chats[id]
      return chat ? { chats: { ...s.chats, [id]: { ...chat, ...fn(chat) } } } : s
    })

  // Apply fn to the chat's assistant message that is streaming, if any.
  const updateStreaming = (id: string, fn: (m: ChatMessage) => ChatMessage) =>
    patch(id, (c) => {
      const i = c.messages.findLastIndex((m) => m.role === 'assistant' && m.streaming)
      if (i < 0) return {}
      const messages = c.messages.slice()
      messages[i] = fn(messages[i])
      return { messages }
    })

  const resume = async (id: string) => {
    try {
      const snap = await gateway.request<Snapshot>('session.resume', { session_id: id })
      set((s) => ({ chats: { ...s.chats, [id]: { ...fromSnapshot(snap, s.chats[id]?.title), id } } }))
    } catch (err) {
      set({ error: (err as Error).message })
    }
  }

  const onEvent = (e: GatewayEvent) => {
    if (!e.session_id) return
    const chat = Object.values(get().chats).find((c) => c.runtimeId === e.session_id)
    if (!chat) return
    const id = chat.id
    const p = e.payload ?? {}
    if (typeof e.execution_generation === 'number') patch(id, () => ({ generation: e.execution_generation }))
    switch (e.type) {
      case 'message.start':
        patch(id, (c) => ({
          running: true,
          // Re-attaching mid-turn already left a streaming reply in place.
          messages: c.messages.some((m) => m.streaming) ? c.messages : [...c.messages, emptyAssistant(e.admission_id ?? crypto.randomUUID())],
        }))
        break
      case 'reasoning.delta':
        if (typeof p.text === 'string') updateStreaming(id, (m) => ({ ...m, reasoning: m.reasoning + p.text }))
        break
      case 'message.delta':
        // A null text marks a segment boundary; nothing to render.
        if (typeof p.text === 'string') updateStreaming(id, (m) => ({ ...m, text: m.text + p.text }))
        break
      case 'tool.start':
        updateStreaming(id, (m) => ({
          ...m,
          tools: [...m.tools, { id: String(p.tool_id), name: String(p.name ?? p.tool_name), args: p.args, done: false }],
        }))
        break
      case 'tool.complete':
        updateStreaming(id, (m) => ({
          ...m,
          tools: m.tools.map((t) =>
            t.id === String(p.tool_id) ? { ...t, done: true, result: String(p.result ?? ''), isError: Boolean(p.is_error) } : t,
          ),
        }))
        break
      case 'message.complete':
        updateStreaming(id, (m) => ({
          ...m,
          text: typeof p.text === 'string' ? p.text : m.text,
          reasoning: typeof p.reasoning === 'string' ? p.reasoning : m.reasoning,
          streaming: false,
        }))
        patch(id, () => ({ running: false }))
        break
      case 'session.info':
        if (typeof p.running === 'boolean') patch(id, () => ({ running: p.running as boolean }))
        break
      case 'session.title':
        if (typeof p.title === 'string') patch(id, () => ({ title: p.title as string }))
        break
      case 'error':
        set({ error: String(p.message ?? 'Hermes reported an error') })
        break
    }
  }

  gateway.onEvent(onEvent)
  gateway.onState((connection) => {
    set({ connection })
    if (connection !== 'open') return
    // A new socket has no subscriptions: reload the chat on screen, and let others reload when opened.
    set((s) => ({ chats: Object.fromEntries(Object.entries(s.chats).map(([k, c]) => [k, { ...c, loaded: false }])) }))
    const id = get().activeId
    if (id) void resume(id)
  })

  return {
    connection: gateway.state,
    chats: {},
    activeId: null,
    error: null,

    open: (id) => {
      set({ activeId: id, error: null })
      // A chat already loaded stays current through its events.
      if (id && !get().chats[id]?.loaded) void resume(id)
    },

    send: async ({ sessionId, text, cwd, onCreated }) => {
      set({ error: null })
      try {
        let id = sessionId
        // Sessions are created on the first message, so a fresh page never leaves empty ones behind.
        if (!id) {
          const snap = await gateway.request<Snapshot>('session.create', {
            request_id: crypto.randomUUID(),
            source: 'gui',
            ...(cwd ? { cwd, cwd_explicit: true } : {}),
          })
          const chat = fromSnapshot(snap)
          id = chat.id
          set((s) => ({ chats: { ...s.chats, [chat.id]: chat }, activeId: chat.id }))
          onCreated?.(chat.id)
        }
        const chatId = id
        patch(chatId, (c) => ({
          messages: [...c.messages, { id: crypto.randomUUID(), role: 'user', text, reasoning: '', tools: [], streaming: false }],
        }))
        await gateway.request('prompt.submit', { session_id: get().chats[chatId]?.runtimeId ?? chatId, submission_id: crypto.randomUUID(), text })
      } catch (err) {
        set({ error: (err as Error).message })
      }
    },
  }
})
