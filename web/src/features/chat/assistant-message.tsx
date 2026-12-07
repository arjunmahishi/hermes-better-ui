import { ChevronRightIcon } from 'lucide-react'
import { lazy, Suspense } from 'react'

import type { ChatMessage } from './store'

// The markdown pipeline is most of the bundle; load it after the shell, show plain text until then.
const Streamdown = lazy(() => import('streamdown').then((m) => ({ default: m.Streamdown })))

// Reasoning and tool calls share one collapsed trace above the reply.
function Trace({ message }: { message: ChatMessage }) {
  const steps = message.tools.length + (message.reasoning ? 1 : 0)
  if (steps === 0) return null
  return (
    <details className="group/trace text-xs text-muted-foreground">
      <summary className="flex cursor-pointer list-none items-center gap-1 select-none hover:text-foreground">
        <ChevronRightIcon className="size-3.5 transition-transform group-open/trace:rotate-90" />
        {message.streaming ? 'Working…' : `${steps} step${steps === 1 ? '' : 's'}`}
      </summary>
      <div className="mt-2 flex flex-col gap-2 border-l border-border pl-3">
        {message.reasoning && <p className="whitespace-pre-wrap">{message.reasoning}</p>}
        {message.tools.map((t) => (
          <div key={t.id} className="font-mono">
            <div className={t.isError ? 'text-destructive' : 'text-foreground'}>
              {t.done ? '✓' : '…'} {t.name} <span className="text-muted-foreground">{JSON.stringify(t.args)}</span>
            </div>
            {t.result && <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap">{t.result}</pre>}
          </div>
        ))}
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
      {message.stopped && <p className="text-xs text-muted-foreground">Stopped</p>}
    </div>
  )
}
