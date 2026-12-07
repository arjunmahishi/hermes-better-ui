import { create } from 'zustand'

import { mutateSession } from '@/features/sessions/store'
import { gateway, type ConnectionState, type GatewayEvent, type ServerRequest } from '@/lib/gateway'
import { defaultModel } from '@/lib/prefs'

import { isImage, MAX_ATTACHMENT_BYTES, readDataUrl, type Attachment } from './attachments'
import { fromTranscript, type ChatMessage } from './transcript'

export type { ChatMessage, ToolCall } from './transcript'

export type ClarifyQuestion = { qid: string; question: string; choices: string[]; multiSelect: boolean }

// A question Hermes is blocked on; requestId is the server request to answer.
export type Prompt =
  | { kind: 'approval'; requestId: string; approvalId: string; command: string; description: string; choices: string[] }
  | { kind: 'clarify'; requestId: string; questions: ClarifyQuestion[] }

export type Chat = {
  // The stored session id (the one in the URL and the session list).
  id: string
  // The live session id Hermes stamps on events; usually the same as id.
  runtimeId: string
  title: string
  messages: ChatMessage[]
  running: boolean
  // True between send() appending the user message and Hermes acknowledging with message.start.
  pending?: boolean
  generation: number
  contextPercent?: number
  model: string
  provider: string
  reasoning: string
  prompts: Prompt[]
  // The last event applied, so a reconnect can ask Hermes for only what it missed.
  seq: number
  epoch: string
  // False until a session.resume has filled in the transcript.
  loaded: boolean
}

type Snapshot = {
  session_id: string
  stored_session_id: string
  messages: Parameters<typeof fromTranscript>[0]
  running: boolean
  execution_generation: number
  last_sequence: number
  replay_epoch: string
  info?: { title?: string | null; model?: string | null; provider?: string | null; reasoning_effort?: string | null; usage?: unknown }
  open_requests?: { id: string; method: string; params: Record<string, unknown> }[] | null
}

type ChatState = {
  connection: ConnectionState
  chats: Record<string, Chat>
  // The chat on screen; it is re-attached after a reconnect.
  activeId: string | null
  error: string | null
  open: (id: string | null) => void
  // onCreated runs as soon as a new session exists, before the prompt is submitted.
  send: (opts: { sessionId: string | null; text: string; files?: File[]; cwd?: string | null; onCreated?: (id: string) => void }) => Promise<void>
  stop: (id: string) => Promise<void>
  // choice is one of the approval's choices (once, session, always, deny).
  approve: (id: string, requestId: string, choice: string) => void
  // answers maps question id to the answer; null skips the whole prompt.
  answer: (id: string, requestId: string, answers: Record<string, string> | null) => void
  // Resolves to Hermes' confirmation message when the model needs confirming (resend with confirm).
  setModel: (id: string, model: string, provider: string, confirm?: string) => Promise<{ confirm: string; message: string } | null>
  setReasoning: (id: string, effort: string) => Promise<void>
}

const emptyAssistant = (id: string): ChatMessage => ({ id, role: 'assistant', text: '', reasoning: '', tools: [], streaming: true })

function readContextPercent(usage: unknown): number | undefined {
  if (!usage || typeof usage !== 'object') return
  const { context_used: used, context_max: max } = usage as Record<string, unknown>
  if (typeof used === 'number' && used >= 0 && typeof max === 'number' && max > 0) {
    return Math.round((used / max) * 100)
  }
}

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
    contextPercent: readContextPercent(snap.info?.usage),
    model: snap.info?.model ?? '',
    provider: snap.info?.provider ?? '',
    reasoning: snap.info?.reasoning_effort ?? '',
    prompts: [],
    seq: snap.last_sequence ?? 0,
    epoch: snap.replay_epoch ?? '',
    loaded: true,
  }
}

type Replay = { events: GatewayEvent[]; snapshot_required?: boolean; truncated?: boolean }

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

function toPrompt(r: ServerRequest): Prompt | null {
  const p = r.params
  if (r.method === 'approval') {
    return {
      kind: 'approval',
      requestId: r.id,
      approvalId: String(p.request_id ?? ''),
      command: String(p.command ?? ''),
      description: String(p.description ?? ''),
      choices: strings(p.choices).length ? strings(p.choices) : ['once', 'deny'],
    }
  }
  const questions = (Array.isArray(p.questions) ? p.questions : []).map((q: Record<string, unknown>) => ({
    qid: String(q.qid),
    question: String(q.question ?? ''),
    choices: strings(q.choices),
    multiSelect: q.multi_select === true,
  }))
  return questions.length ? { kind: 'clarify', requestId: r.id, questions } : null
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

  // Live events for a chat whose missed events are being replayed wait here, so they apply in order.
  const held = new Map<string, GatewayEvent[]>()

  // Loads a chat from Hermes. After a reconnect mid-turn, the chat keeps what it already showed and
  // takes only the events it missed, so the reply streaming in isn't blanked; anything else (or a
  // replay Hermes can't serve) takes the snapshot.
  const resume = async (id: string) => {
    const before = get().chats[id]
    try {
      if (before?.running) held.set(id, [])
      const snap = await gateway.request<Snapshot>('session.resume', { session_id: id })
      let replayed: GatewayEvent[] | null = null
      if (before?.running && snap.running && before.epoch === snap.replay_epoch) {
        const r = await gateway
          .request<Replay>('session.events.since', { session_id: snap.session_id, last_seen: before.seq, replay_epoch: before.epoch })
          .catch(() => null)
        if (r && !r.snapshot_required && !r.truncated) replayed = r.events
      }
      const live = held.get(id) ?? []
      held.delete(id)
      if (replayed) {
        patch(id, () => ({ loaded: true, running: true, generation: snap.execution_generation, runtimeId: snap.session_id }))
        for (const e of [...replayed, ...live]) onEvent(e)
      } else {
        set((s) => ({ chats: { ...s.chats, [id]: { ...fromSnapshot(snap, s.chats[id]?.title), id } } }))
        for (const e of live) onEvent(e)
      }
      // Questions still waiting from before (another tab, a dropped socket) come back here.
      for (const r of snap.open_requests ?? []) gateway.deliver({ ...r, params: { session_id: snap.session_id, ...r.params } })
    } catch (err) {
      held.delete(id)
      set({ error: (err as Error).message })
    }
  }

  const onEvent = (e: GatewayEvent) => {
    if (!e.session_id) return
    const chat = Object.values(get().chats).find((c) => c.runtimeId === e.session_id)
    if (!chat) return
    const id = chat.id
    const waiting = held.get(id)
    if (waiting) return void waiting.push(e)
    if (typeof e.seq === 'number') {
      // Already applied (a replay overlapping live events); a new epoch restarts the numbering.
      if (e.replay_epoch === chat.epoch && e.seq <= chat.seq) return
      patch(id, () => ({ seq: e.seq, epoch: e.replay_epoch ?? chat.epoch }))
    }
    const p = e.payload ?? {}
    const contextPercent = readContextPercent(p.usage)
    if (contextPercent !== undefined) patch(id, () => ({ contextPercent }))
    if (typeof e.execution_generation === 'number') patch(id, () => ({ generation: e.execution_generation }))
    switch (e.type) {
      case 'message.start':
        patch(id, (c) => ({
          running: true,
          pending: false,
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
          stopped: p.status === 'interrupted',
        }))
        patch(id, () => ({ running: false, pending: false }))
        break
      case 'session.info':
        if (typeof p.running === 'boolean') patch(id, () => ({ running: p.running as boolean }))
        break
      case 'session.title':
        if (typeof p.title === 'string') patch(id, () => ({ title: p.title as string }))
        break
      case 'approval.cancelled': {
        const dropped = strings(p.request_ids)
        patch(id, (c) => ({ prompts: c.prompts.filter((q) => q.kind !== 'approval' || !dropped.includes(q.approvalId)) }))
        break
      }
      case 'error':
        set({ error: String(p.message ?? 'Hermes reported an error') })
        break
    }
  }

  const onPromptRequest = (r: ServerRequest) => {
    const chat = Object.values(get().chats).find((c) => c.runtimeId === r.params.session_id)
    const prompt = toPrompt(r)
    // A question for a chat this page doesn't show is refused, so Hermes asks elsewhere or moves on.
    if (!chat || !prompt) return gateway.respondError(r.id, 4404, 'This window is not showing the session.')
    patch(chat.id, (c) => ({ prompts: [...c.prompts.filter((q) => q.requestId !== r.id), prompt] }))
  }
  gateway.onRequest('approval', onPromptRequest)
  gateway.onRequest('clarify', onPromptRequest)

  // Hermes withdrew a request (timeout, answered elsewhere); request.cancel carries no session id.
  gateway.onEvent((e) => {
    if (e.type !== 'request.cancel') return
    const rid = String(e.payload?.id ?? '')
    set((s) => ({
      chats: Object.fromEntries(Object.entries(s.chats).map(([k, c]) => [k, { ...c, prompts: c.prompts.filter((q) => q.requestId !== rid) }])),
    }))
  })

  const settle = (id: string, requestId: string) => patch(id, (c) => ({ prompts: c.prompts.filter((q) => q.requestId !== requestId) }))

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

    stop: async (id) => {
      const chat = get().chats[id]
      if (!chat) return
      try {
        await gateway.request('session.interrupt', { session_id: chat.runtimeId, execution_generation: chat.generation })
      } catch (err) {
        set({ error: (err as Error).message })
      }
    },

    approve: (id, requestId, choice) => {
      gateway.respond(requestId, { choice })
      settle(id, requestId)
    },

    answer: (id, requestId, answers) => {
      // An empty result is Hermes' "skipped": the agent carries on without answers.
      gateway.respond(requestId, answers ? { answers, outcome: 'submitted' } : {})
      settle(id, requestId)
    },

    setModel: async (id, model, provider, confirm) => {
      const res = await mutateSession(id, 'model', { model, provider, ...(confirm ? { confirm } : {}) })
      if (res.status === 'confirmation_required' && res.confirm) {
        return { confirm: res.confirm, message: res.message || res.note || `Switching to ${model} needs confirming.` }
      }
      patch(id, () => ({ model, provider, contextPercent: undefined }))
      return null
    },

    setReasoning: async (id, effort) => {
      await mutateSession(id, 'reasoning', { effort })
      patch(id, () => ({ reasoning: effort }))
    },

    send: async ({ sessionId, text, files = [], cwd, onCreated }) => {
      set({ error: null })
      const tooBig = files.find((f) => f.size > MAX_ATTACHMENT_BYTES)
      if (tooBig) return set({ error: `${tooBig.name} is over ${MAX_ATTACHMENT_BYTES >> 20} MB` })
      let chatId: string | null = sessionId
      try {
        // Sessions are created on the first message, so a fresh page never leaves empty ones behind.
        if (!chatId) {
          const snap = await gateway.request<Snapshot>('session.create', {
            request_id: crypto.randomUUID(),
            source: 'gui',
            ...(cwd ? { cwd, cwd_explicit: true } : {}),
            ...defaultModel(),
          })
          const chat = fromSnapshot(snap)
          chatId = chat.id
          set((s) => ({ chats: { ...s.chats, [chat.id]: chat }, activeId: chat.id }))
          onCreated?.(chat.id)
        }
        const runtimeId = get().chats[chatId]?.runtimeId ?? chatId
        const shown: Attachment[] = files.map((f) => ({ kind: isImage(f) ? 'image' : 'file', name: f.name, src: isImage(f) ? URL.createObjectURL(f) : undefined }))
        patch(chatId, (c) => ({
          pending: true,
          messages: [...c.messages, { id: crypto.randomUUID(), role: 'user', text, attachments: shown, reasoning: '', tools: [], streaming: false }],
        }))
        // Uploads go to the Hermes machine first: images are queued for the turn by path, other
        // files are staged in the session's workspace and referenced from the text.
        const images: { path: string; mime: string }[] = []
        const refs: string[] = []
        for (const f of files) {
          const dataUrl = await readDataUrl(f)
          if (isImage(f)) {
            const res = await gateway.request<{ attached: boolean; path?: string | null; mime: string; message?: string | null }>('image.attach_bytes', {
              session_id: runtimeId,
              content_base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
              filename: f.name,
            })
            if (!res.attached || !res.path) throw new Error(res.message || `Hermes did not take ${f.name}`)
            images.push({ path: res.path, mime: res.mime || f.type })
          } else {
            const res = await gateway.request<{ attached: boolean; ref_text: string }>('file.attach', { session_id: runtimeId, data_url: dataUrl, name: f.name })
            if (!res.attached || !res.ref_text) throw new Error(`Hermes did not take ${f.name}`)
            refs.push(res.ref_text)
          }
        }
        // The same shape Hermes Desktop sends: file refs, a blank line, then the message.
        const prompt = [refs.join('\n'), text].filter(Boolean).join('\n\n') || (images.length ? 'What do you see in this image?' : '')
        await gateway.request('prompt.submit', {
          session_id: runtimeId,
          submission_id: crypto.randomUUID(),
          text: prompt,
          ...(images.length ? { attachments: images } : {}),
        })
      } catch (err) {
        if (chatId) patch(chatId, () => ({ pending: false }))
        set({ error: (err as Error).message })
      }
    },
  }
})
