import { ArrowUpIcon, FileIcon, PaperclipIcon, SquareIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
import { cn } from '@/lib/utils'

import { isImage } from './attachments'

// On touch keyboards Enter adds a line, as in other chat apps; the button sends.
const touch = window.matchMedia('(pointer: coarse)').matches

type Props = {
  // While Hermes is replying, typing is allowed but sending is not; Stop interrupts the turn.
  running: boolean
  onSend: (text: string, files: File[]) => void
  onStop: () => void
}

export function Composer({ running, onSend, onStop }: Props) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [dragging, setDragging] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const ready = (text.trim() !== '' || files.length > 0) && !running

  // Copied now: a drop's or paste's file list is emptied once the event is over.
  const add = (list: FileList | null) => {
    const picked = Array.from(list ?? [])
    if (picked.length) setFiles((f) => [...f, ...picked])
    textarea.current?.focus()
  }

  const submit = () => {
    if (!ready) return
    onSend(text.trim(), files)
    setText('')
    setFiles([])
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !touch && !e.nativeEvent.isComposing) {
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
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        add(e.dataTransfer.files)
      }}
    >
      <InputGroup className={cn(dragging && 'ring-2 ring-ring/50')}>
        {files.length > 0 && (
          <InputGroupAddon align="block-start" className="flex-wrap gap-2 p-2 pb-0">
            {files.map((f, i) => (
              <FileChip key={`${f.name}-${i}`} file={f} onRemove={() => setFiles((all) => all.filter((_, j) => j !== i))} />
            ))}
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          ref={textarea}
          aria-label="Message"
          autoFocus
          placeholder="Message Hermes…"
          className="max-h-60 min-h-10"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            if (e.clipboardData.files.length === 0) return
            e.preventDefault()
            add(e.clipboardData.files)
          }}
        />
        <InputGroupAddon align="block-end" className="p-2">
          <input ref={picker} type="file" multiple hidden aria-label="Attach files" onChange={(e) => {
              add(e.target.files)
              e.target.value = '' // so picking the same file again still fires
            }}
          />
          <InputGroupButton type="button" variant="ghost" size="icon-sm" onClick={() => picker.current?.click()}>
            <PaperclipIcon />
            <span className="sr-only">Attach</span>
          </InputGroupButton>
          {running ? (
            <InputGroupButton type="button" variant="secondary" size="icon-sm" className="ml-auto" onClick={onStop}>
              <SquareIcon className="fill-current" />
              <span className="sr-only">Stop</span>
            </InputGroupButton>
          ) : (
            <InputGroupButton type="submit" variant="default" size="icon-sm" className="ml-auto" disabled={!ready}>
              <ArrowUpIcon />
              <span className="sr-only">Send</span>
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </form>
  )
}

function FileChip({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => {
    if (!isImage(file)) return
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return (
    <span className="flex max-w-56 items-center gap-2 rounded-lg border border-border bg-muted/50 py-1 pr-1 pl-1 text-xs" data-testid="attachment">
      {preview ? <img src={preview} alt="" className="size-8 rounded object-cover" /> : <FileIcon className="mx-1.5 size-4 shrink-0 text-muted-foreground" />}
      <span className="truncate">{file.name}</span>
      <button type="button" className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={onRemove} aria-label={`Remove ${file.name}`}>
        <XIcon className="size-3.5" />
      </button>
    </span>
  )
}
