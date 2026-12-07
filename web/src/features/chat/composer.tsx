import { ArrowUpIcon, SquareIcon } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'

import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'

type Props = {
  // While Hermes is replying, typing is allowed but sending is not; Stop interrupts the turn.
  running: boolean
  onSend: (text: string) => void
  onStop: () => void
}

export function Composer({ running, onSend, onStop }: Props) {
  const [text, setText] = useState('')

  const submit = () => {
    const t = text.trim()
    if (!t || running) return
    onSend(t)
    setText('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <InputGroup>
        <InputGroupTextarea
          aria-label="Message"
          autoFocus
          placeholder="Message Hermes…"
          className="max-h-60 min-h-10"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <InputGroupAddon align="block-end" className="p-2">
          {running ? (
            <InputGroupButton type="button" variant="secondary" size="icon-sm" className="ml-auto" onClick={onStop}>
              <SquareIcon className="fill-current" />
              <span className="sr-only">Stop</span>
            </InputGroupButton>
          ) : (
            <InputGroupButton type="submit" variant="default" size="icon-sm" className="ml-auto" disabled={!text.trim()}>
              <ArrowUpIcon />
              <span className="sr-only">Send</span>
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </form>
  )
}
