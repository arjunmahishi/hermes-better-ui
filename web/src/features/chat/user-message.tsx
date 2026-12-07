import { FileIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Bubble, BubbleContent } from '@/components/ui/bubble'

import { hermesFileUrl, type Attachment } from './attachments'
import type { ChatMessage } from './store'

export function UserMessage({ message }: { message: ChatMessage }) {
  const attachments = message.attachments ?? []
  return (
    <div className="flex flex-col items-end gap-2" data-role="user">
      {attachments.length > 0 && (
        <div className="flex flex-wrap justify-end gap-2">
          {attachments.map((a, i) => (a.kind === 'image' ? <AttachedImage key={i} attachment={a} /> : <AttachedFile key={i} attachment={a} />))}
        </div>
      )}
      {message.text && (
        <Bubble variant="tinted">
          <BubbleContent className="whitespace-pre-wrap">{message.text}</BubbleContent>
        </Bubble>
      )}
    </div>
  )
}

function AttachedImage({ attachment }: { attachment: Attachment }) {
  const [src, setSrc] = useState(attachment.src ?? null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (attachment.src || !attachment.path) return
    hermesFileUrl(attachment.path).then(setSrc, () => setFailed(true))
  }, [attachment.src, attachment.path])
  if (failed) return <AttachedFile attachment={attachment} />
  return src ? (
    <a href={src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-border">
      <img src={src} alt={attachment.name} className="max-h-64 max-w-72 object-contain" />
    </a>
  ) : (
    <div className="size-24 animate-pulse rounded-xl bg-muted" aria-label={`Loading ${attachment.name}`} />
  )
}

function AttachedFile({ attachment }: { attachment: Attachment }) {
  return (
    <span className="flex max-w-64 items-center gap-2 rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs" title={attachment.path}>
      <FileIcon className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate">{attachment.name}</span>
    </span>
  )
}
