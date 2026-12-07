// JSON-RPC 2.0 client for Hermes' gateway socket, reached through hermes-better-ui at /api/ws.
// hermes-better-ui adds the credential; this side only speaks the protocol.

export type GatewayEvent = {
  type: string
  session_id?: string
  payload?: Record<string, unknown>
  seq?: number
  replay_epoch?: string
  execution_generation?: number
  admission_id?: string
}

export type ConnectionState = 'connecting' | 'open' | 'closed'

// A server→client request (approval, clarify, …): Hermes waits for the matching response.
export type ServerRequest = { id: string; method: string; params: Record<string, unknown> }

export class RpcError extends Error {
  readonly code: number
  readonly data: unknown

  constructor(code: number, message: string, data: unknown) {
    super(message)
    this.code = code
    this.data = data
  }
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: number }

const REQUEST_TIMEOUT_MS = 60_000
const MAX_BACKOFF_MS = 10_000

export class Gateway {
  private ws: WebSocket | null = null
  private nextId = 0
  private pending = new Map<string, Pending>()
  private eventHandlers = new Set<(e: GatewayEvent) => void>()
  private requestHandlers = new Map<string, (r: ServerRequest) => void>()
  private stateHandlers = new Set<(s: ConnectionState) => void>()
  private attempts = 0
  private stopped = false
  state: ConnectionState = 'closed'

  private readonly url: string

  constructor(url: string) {
    this.url = url
  }

  connect(): void {
    this.stopped = false
    this.setState('connecting')
    const ws = new WebSocket(this.url)
    this.ws = ws
    ws.onopen = () => {
      this.attempts = 0
      // Without this, Hermes sends no server→client requests and an approval waits out its timeout.
      ws.send(JSON.stringify({ jsonrpc: '2.0', id: `t${++this.nextId}`, method: 'client.capabilities', params: { server_requests: true } }))
      this.setState('open')
    }
    ws.onmessage = (msg) => this.receive(String(msg.data))
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.failPending(new Error('connection closed'))
      this.setState('closed')
      if (!this.stopped) {
        const delay = Math.min(MAX_BACKOFF_MS, 500 * 2 ** this.attempts++)
        window.setTimeout(() => this.connect(), delay)
      }
    }
  }

  close(): void {
    this.stopped = true
    this.ws?.close()
  }

  // Requests made while (re)connecting wait for the socket rather than failing.
  async request<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const ws = await this.whenOpen(method)
    const id = `t${++this.nextId}`
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} timed out`))
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
      ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    })
  }

  private whenOpen(method: string): Promise<WebSocket> {
    const ready = () => (this.ws?.readyState === WebSocket.OPEN ? this.ws : null)
    const ws = ready()
    if (ws) return Promise.resolve(ws)
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        off()
        reject(new Error(`${method}: not connected to Hermes`))
      }, REQUEST_TIMEOUT_MS)
      const off = this.onState(() => {
        const ws = ready()
        if (!ws) return
        window.clearTimeout(timer)
        off()
        resolve(ws)
      })
    })
  }

  onEvent(handler: (e: GatewayEvent) => void): () => void {
    this.eventHandlers.add(handler)
    return () => this.eventHandlers.delete(handler)
  }

  // Handles server→client requests for method. Hermes may send others; those are refused at once.
  onRequest(method: string, handler: (r: ServerRequest) => void): void {
    this.requestHandlers.set(method, handler)
  }

  // Delivers a request as if Hermes had just sent it (a resume's open_requests re-deliver them).
  deliver(r: ServerRequest): void {
    const handler = this.requestHandlers.get(r.method)
    if (handler) handler(r)
    else this.respondError(r.id, -32601, `${r.method} is not supported by this client`)
  }

  respond(id: string, result: Record<string, unknown>): void {
    this.ws?.send(JSON.stringify({ jsonrpc: '2.0', id, result }))
  }

  respondError(id: string, code: number, message: string): void {
    this.ws?.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }))
  }

  onState(handler: (s: ConnectionState) => void): () => void {
    this.stateHandlers.add(handler)
    return () => this.stateHandlers.delete(handler)
  }

  private receive(text: string) {
    let frame: { id?: string; method?: string; params?: GatewayEvent; result?: unknown; error?: { code: number; message: string; data?: unknown } }
    try {
      frame = JSON.parse(text)
    } catch {
      console.error('gateway: unparseable frame', text.slice(0, 200))
      return
    }
    if (frame.method === 'event' && frame.params) {
      for (const h of this.eventHandlers) h(frame.params)
      return
    }
    if (frame.id === undefined) return
    if (frame.method) {
      this.deliver({ id: String(frame.id), method: frame.method, params: (frame.params ?? {}) as Record<string, unknown> })
      return
    }
    const p = this.pending.get(frame.id)
    if (!p) return
    this.pending.delete(frame.id)
    window.clearTimeout(p.timer)
    if (frame.error) p.reject(new RpcError(frame.error.code, frame.error.message, frame.error.data))
    else p.resolve(frame.result)
  }

  private failPending(err: Error) {
    for (const p of this.pending.values()) {
      window.clearTimeout(p.timer)
      p.reject(err)
    }
    this.pending.clear()
  }

  private setState(s: ConnectionState) {
    this.state = s
    for (const h of this.stateHandlers) h(s)
  }
}

export function gatewayUrl(): string {
  const url = new URL('api/ws', document.baseURI)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.href
}

// The app's one connection to Hermes.
export const gateway = new Gateway(gatewayUrl())
gateway.connect()
