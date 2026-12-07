import { ArchiveIcon, EllipsisIcon, FolderInputIcon, PanelLeftIcon, PencilIcon, SearchIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'wouter'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { useChat } from '@/features/chat/store'
import { modKey } from '@/features/palette/palette'

import { useSessions } from './store'

type Props = { sessionId: string | null; projectId?: string; onToggleSidebar: () => void; onOpenPalette: () => void }

export function SessionHeader({ sessionId, projectId, onToggleSidebar, onOpenPalette }: Props) {
  const row = useSessions((s) => s.sessions.find((r) => r.id === sessionId))
  const project = useSessions((s) => s.projects.find((p) => p.id === (row?.projectId ?? projectId)))
  const chatTitle = useChat((s) => (sessionId ? s.chats[sessionId]?.title : undefined))
  const model = useChat((s) => (sessionId ? s.chats[sessionId]?.model : undefined))
  const contextPercent = useChat((s) => (sessionId ? s.chats[sessionId]?.contextPercent : undefined))
  const title = sessionId ? row?.title || chatTitle || 'Untitled' : 'New chat'
  const [renaming, setRenaming] = useState(false)

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
      <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={onToggleSidebar} aria-label="Show sessions">
        <PanelLeftIcon />
      </Button>
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        {project && !project.isInbox && <span className="shrink-0 text-xs text-muted-foreground">{project.name} /</span>}
        {renaming && sessionId ? (
          <RenameInput sessionId={sessionId} initial={title} onDone={() => setRenaming(false)} />
        ) : (
          <h1 className="truncate text-sm font-medium" data-testid="session-title">
            {title}
          </h1>
        )}
      </div>
      {model && (
        <button type="button" onClick={onOpenPalette} className="hidden max-w-48 truncate text-xs text-muted-foreground hover:text-foreground sm:block" title="Switch model">
          {model}
        </button>
      )}
      {contextPercent !== undefined && (
        <span
          role="img"
          aria-label={`Context window used: ${contextPercent}%`}
          title={`Context window used: ${contextPercent}%`}
          className="relative grid size-8 shrink-0 place-items-center text-[9px] font-medium tabular-nums text-muted-foreground"
        >
          <svg viewBox="0 0 32 32" className="absolute inset-0 size-full -rotate-90" aria-hidden="true" fill="none" strokeWidth="2">
            <circle cx="16" cy="16" r="14" className="stroke-border" />
            <circle cx="16" cy="16" r="14" pathLength="100" stroke="currentColor" strokeDasharray={`${Math.min(contextPercent, 100)} 100`} />
          </svg>
          {contextPercent}%
        </span>
      )}
      <Button variant="ghost" size="sm" onClick={onOpenPalette} aria-label="Open command palette" className="text-muted-foreground">
        <SearchIcon />
        <Kbd className="hidden sm:inline-flex">{modKey}K</Kbd>
      </Button>
      {sessionId && <SessionMenu sessionId={sessionId} onRename={() => setRenaming(true)} />}
    </header>
  )
}

function RenameInput({ sessionId, initial, onDone }: { sessionId: string; initial: string; onDone: () => void }) {
  const rename = useSessions((s) => s.rename)
  const [value, setValue] = useState(initial)
  const [error, setError] = useState<string | null>(null)

  const commit = async () => {
    const title = value.trim()
    if (!title || title === initial) return onDone()
    try {
      await rename(sessionId, title)
      onDone()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        void commit()
      }}
    >
      <input
        aria-label="Session title"
        autoFocus
        className="min-w-0 flex-1 rounded-md border border-input bg-transparent px-2 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => e.key === 'Escape' && onDone()}
      />
      {error && <span className="text-xs text-destructive">{error}</span>}
    </form>
  )
}

function SessionMenu({ sessionId, onRename }: { sessionId: string; onRename: () => void }) {
  const archive = useSessions((s) => s.archive)
  const remove = useSessions((s) => s.remove)
  const move = useSessions((s) => s.move)
  const currentProject = useSessions((s) => s.sessions.find((r) => r.id === sessionId)?.projectId)
  const allProjects = useSessions((s) => s.projects)
  // Hermes has no folder for the Inbox, so a session can only move into a project.
  const targets = allProjects.filter((p) => !p.isInbox && p.id !== currentProject)
  const [, navigate] = useLocation()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: () => Promise<void>, leave = true) => {
    setError(null)
    try {
      await action()
      if (leave) navigate('/')
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <>
      {error && <span className="text-xs text-destructive">{error}</span>}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Session actions" />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuItem onClick={onRename}>
            <PencilIcon /> Rename
          </DropdownMenuItem>
          {targets.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <FolderInputIcon /> Move to
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-44">
                {targets.map((p) => (
                  <DropdownMenuItem key={p.id} onClick={() => void run(() => move(sessionId, p.id), false)}>
                    {p.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuItem onClick={() => void run(() => archive(sessionId))}>
            <ArchiveIcon /> Archive
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
            <Trash2Icon /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Delete this chat?</DialogTitle>
            <DialogDescription>Hermes deletes the session and its transcript. This can't be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmDelete(false)
                void run(() => remove(sessionId))
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
