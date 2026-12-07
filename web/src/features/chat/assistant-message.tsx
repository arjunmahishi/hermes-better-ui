import { CheckIcon, ChevronRightIcon, Loader2Icon, XIcon } from 'lucide-react'
import { lazy, Suspense } from 'react'

import type { ChatMessage, ToolCall } from './store'
import { ThinkingIndicator } from './thinking-indicator'

// The markdown pipeline is most of the bundle; load it after the shell, show plain text until then.
const Streamdown = lazy(() => import('streamdown').then((m) => ({ default: m.Streamdown })))

const PRIMARY_ARG_KEYS = ['command', 'query', 'path', 'file_path', 'name', 'pattern', 'urls', 'url', 'image_url', 'question', 'queries', 'names', 'target', 'action', 'code'] as const
const SKIP_ARG_KEYS = new Set(['content', 'old_string', 'new_string', 'patch', 'timeout', 'timeout_s', 'limit', 'offset', 'char_limit'])

function firstLine(s: string): string {
  const lines = s.split('\n').map((l) => l.trim()).filter(Boolean)
  const meaningful = lines.find((l) => !l.startsWith('#') && !l.startsWith('//')) ?? lines[0] ?? ''
  return meaningful.replace(/\s+/g, ' ')
}

function summarizeArgs(args: unknown): string {
  if (args == null) return ''
  if (typeof args === 'string') return firstLine(args)
  if (typeof args !== 'object' || Array.isArray(args)) return String(args)
  const obj = args as Record<string, unknown>

  if (Array.isArray(obj.operations) && obj.operations.length > 0) {
    const ops = obj.operations
      .map((op) => {
        if (!op || typeof op !== 'object') return ''
        const { action, name } = op as Record<string, unknown>
        return [action, name].filter((x) => typeof x === 'string' && x).join(' ')
      })
      .filter(Boolean)
    if (ops.length > 0) return ops.join(', ')
  }

  if (Array.isArray(obj.calls) && obj.calls.length > 0) {
    return `${obj.calls.length} call${obj.calls.length === 1 ? '' : 's'}`
  }

  if (Array.isArray(obj.questions) && obj.questions.length > 0) {
    const q = (obj.questions[0] as Record<string, unknown> | undefined)?.question
    if (typeof q === 'string' && q) return firstLine(q)
  }

  for (const key of PRIMARY_ARG_KEYS) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) return firstLine(val)
    if (Array.isArray(val) && val.length > 0) {
      const strs = val.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      if (strs.length > 0) return strs.slice(0, 2).join(', ') + (strs.length > 2 ? ` +${strs.length - 2}` : '')
    }
  }

  for (const [k, v] of Object.entries(obj)) {
    if (SKIP_ARG_KEYS.has(k)) continue
    if (typeof v === 'string' && v.trim()) return `${k}: ${firstLine(v)}`
    if (typeof v === 'number' || typeof v === 'boolean') return `${k}: ${v}`
  }
  return ''
}

function ToolStatus({ tool }: { tool: ToolCall }) {
  if (!tool.done) return <Loader2Icon className="size-3 shrink-0 animate-spin text-muted-foreground" aria-label="Running" />
  if (tool.isError) return <XIcon className="size-3 shrink-0 text-destructive" aria-label="Failed" />
  return <CheckIcon className="size-3 shrink-0 text-muted-foreground" aria-label="Done" />
}

function ToolRow({ tool }: { tool: ToolCall }) {
  const summary = summarizeArgs(tool.args)
  const hasDetails = Boolean(tool.result) || (tool.args != null && typeof tool.args === 'object' && Object.keys(tool.args).length > 0)

  const row = (
    <div className="flex min-w-0 items-center gap-2 py-0.5">
      <ToolStatus tool={tool} />
      <span className={tool.isError ? 'shrink-0 font-mono text-destructive' : 'shrink-0 font-mono text-foreground/90'}>{tool.name}</span>
      {summary && <span className="min-w-0 truncate text-muted-foreground">{summary}</span>}
    </div>
  )

  if (!hasDetails) return row

  return (
    <details className="group/tool min-w-0">
      <summary className="cursor-pointer list-none rounded-md px-1.5 -mx-1.5 select-none hover:bg-muted/50">{row}</summary>
      <div className="mt-1 mb-1.5 ml-5 flex flex-col gap-1.5 border-l border-border/70 pl-2.5 font-mono text-[11px] text-muted-foreground">
        {tool.args != null && typeof tool.args === 'object' && Object.keys(tool.args).length > 0 && (
          <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words">{JSON.stringify(tool.args, null, 2)}</pre>
        )}
        {tool.result && <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words text-foreground/80">{tool.result}</pre>}
      </div>
    </details>
  )
}

// Reasoning and tool calls share one trace that opens while the reply streams.
function Trace({ message }: { message: ChatMessage }) {
  const steps = message.tools.length + (message.reasoning ? 1 : 0)
  if (steps === 0) return null
  return (
    <details open={message.streaming} className="group/trace text-xs text-muted-foreground">
      <summary className="flex cursor-pointer list-none items-center gap-1 select-none hover:text-foreground">
        <ChevronRightIcon className="size-3.5 transition-transform group-open/trace:rotate-90" />
        {message.streaming ? 'Working…' : `${steps} step${steps === 1 ? '' : 's'}`}
      </summary>
      <div className="mt-2 flex flex-col gap-2.5 border-l border-border pl-3">
        {message.reasoning && (
          <div className="text-xs leading-relaxed text-muted-foreground [&_[data-streamdown=strong]]:font-medium [&_[data-streamdown=strong]]:text-foreground/85 [&_[data-streamdown=inline-code]]:text-[11px]">
            <Suspense fallback={<p className="whitespace-pre-wrap">{message.reasoning}</p>}>
              <Streamdown className="text-xs leading-relaxed" isAnimating={message.streaming}>
                {message.reasoning}
              </Streamdown>
            </Suspense>
          </div>
        )}
        {message.tools.length > 0 && (
          <div className="flex flex-col gap-0.5">
            {message.tools.map((t) => (
              <ToolRow key={t.id} tool={t} />
            ))}
          </div>
        )}
      </div>
    </details>
  )
}

export function AssistantMessage({ message }: { message: ChatMessage }) {
  return (
    <div className="flex min-w-0 flex-col gap-2" data-role="assistant">
      <Trace message={message} />
      {message.text && (
        <div data-role="reply">
          <Suspense fallback={<p className="text-sm leading-relaxed whitespace-pre-wrap">{message.text}</p>}>
            <Streamdown className="text-sm leading-relaxed" isAnimating={message.streaming}>
              {message.text}
            </Streamdown>
          </Suspense>
        </div>
      )}
      {message.streaming && !message.text && <ThinkingIndicator />}
      {message.stopped && <p className="text-xs text-muted-foreground">Stopped</p>}
    </div>
  )
}
