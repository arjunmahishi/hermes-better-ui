import { CircleHelpIcon, ShieldAlertIcon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import type { ClarifyQuestion, Prompt } from './store'

const CHOICE_LABELS: Record<string, string> = {
  once: 'Allow once',
  session: 'Allow for this chat',
  always: 'Always allow',
  deny: 'Deny',
}

type Props = {
  prompt: Prompt
  onApprove: (requestId: string, choice: string) => void
  onAnswer: (requestId: string, answers: Record<string, string> | null) => void
}

export function PromptCard({ prompt, onApprove, onAnswer }: Props) {
  return (
    <div role="group" aria-label={prompt.kind === 'approval' ? 'Approval needed' : 'Hermes has a question'} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-sm">
      {prompt.kind === 'approval' ? (
        <Approval prompt={prompt} onApprove={onApprove} />
      ) : (
        <Clarify prompt={prompt} onAnswer={onAnswer} />
      )}
    </div>
  )
}

function Approval({ prompt, onApprove }: { prompt: Extract<Prompt, { kind: 'approval' }>; onApprove: Props['onApprove'] }) {
  return (
    <>
      <div className="flex items-center gap-2 font-medium">
        <ShieldAlertIcon className="size-4 text-amber-400" />
        Hermes wants to run a command
      </div>
      {prompt.command && <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs whitespace-pre-wrap">{prompt.command}</pre>}
      {prompt.description && <p className="text-muted-foreground">{prompt.description}</p>}
      <div className="flex flex-wrap gap-2">
        {prompt.choices.map((c) => (
          <Button key={c} size="sm" variant={c === 'deny' ? 'outline' : c === 'once' ? 'default' : 'secondary'} onClick={() => onApprove(prompt.requestId, c)}>
            {CHOICE_LABELS[c] ?? c}
          </Button>
        ))}
      </div>
    </>
  )
}

function Clarify({ prompt, onAnswer }: { prompt: Extract<Prompt, { kind: 'clarify' }>; onAnswer: Props['onAnswer'] }) {
  // Per question: the picked choices, or the typed answer.
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [typed, setTyped] = useState<Record<string, string>>({})

  const answerFor = (q: ClarifyQuestion): string | null => {
    const text = typed[q.qid]?.trim()
    const sel = picked[q.qid] ?? []
    if (q.multiSelect) {
      const all = text ? [...sel, text] : sel
      // Hermes reads a multi-select answer as a JSON list.
      return all.length ? JSON.stringify(all) : null
    }
    return text || sel[0] || null
  }
  const complete = prompt.questions.every((q) => answerFor(q) !== null)

  const toggle = (q: ClarifyQuestion, choice: string) =>
    setPicked((p) => {
      const sel = p[q.qid] ?? []
      if (!q.multiSelect) return { ...p, [q.qid]: [choice] }
      return { ...p, [q.qid]: sel.includes(choice) ? sel.filter((c) => c !== choice) : [...sel, choice] }
    })

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (!complete) return
        onAnswer(prompt.requestId, Object.fromEntries(prompt.questions.map((q) => [q.qid, answerFor(q)!])))
      }}
    >
      {prompt.questions.map((q) => (
        <fieldset key={q.qid} className="flex flex-col gap-2">
          <legend className="mb-2 flex items-start gap-2 font-medium">
            <CircleHelpIcon className="mt-0.5 size-4 shrink-0 text-primary" />
            {q.question}
          </legend>
          {q.choices.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {q.choices.map((c) => {
                const on = (picked[q.qid] ?? []).includes(c)
                return (
                  <Button key={c} type="button" size="sm" variant={on ? 'default' : 'outline'} aria-pressed={on} onClick={() => toggle(q, c)} className={cn(!on && 'text-foreground')}>
                    {c}
                  </Button>
                )
              })}
            </div>
          )}
          <Input
            aria-label={`Answer: ${q.question}`}
            placeholder={q.choices.length ? 'Or type an answer…' : 'Type an answer…'}
            value={typed[q.qid] ?? ''}
            onChange={(e) => setTyped((t) => ({ ...t, [q.qid]: e.target.value }))}
          />
        </fieldset>
      ))}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!complete}>
          Answer
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => onAnswer(prompt.requestId, null)}>
          Skip
        </Button>
      </div>
    </form>
  )
}
