import { ArchiveIcon, ChevronRightIcon, EllipsisIcon, FolderPlusIcon, MessageSquarePlusIcon, PencilIcon, PlusIcon } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useRoute } from 'wouter'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useChat } from '@/features/chat/store'
import { cn } from '@/lib/utils'

import { ProjectDialog } from './project-dialog'
import { useSessions, type Project, type SessionRow } from './store'

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const projects = useSessions((s) => s.projects)
  const sessions = useSessions((s) => s.sessions)
  const loaded = useSessions((s) => s.loaded)
  const error = useSessions((s) => s.error)
  const createProject = useSessions((s) => s.createProject)
  const [creating, setCreating] = useState(false)
  const [, navigate] = useLocation()

  return (
    <nav aria-label="Sessions" className="flex h-full w-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
        <span className="text-sm font-semibold tracking-tight">Hermes</span>
        <Button variant="ghost" size="icon-sm" nativeButton={false} render={<Link href="/" onClick={onNavigate} />} aria-label="New chat">
          <MessageSquarePlusIcon />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {!loaded && !error && <p className="px-2 py-1 text-xs text-muted-foreground">Loading…</p>}
        {error && <p className="px-2 py-1 text-xs text-destructive">{error}</p>}
        {projects.map((p) => (
          <ProjectSection key={p.id} project={p} sessions={sessions.filter((s) => s.projectId === p.id)} onNavigate={onNavigate} />
        ))}
      </div>
      <div className="border-t border-sidebar-border p-2">
        <Button variant="ghost" size="sm" className="w-full justify-start text-sidebar-foreground/80" onClick={() => setCreating(true)}>
          <FolderPlusIcon /> New project
        </Button>
      </div>
      <ProjectDialog
        open={creating}
        onOpenChange={setCreating}
        mode="create"
        onSubmit={async (name, folder) => {
          const id = await createProject(name, folder)
          setCreating(false)
          onNavigate?.()
          navigate(`/p/${id}`)
        }}
      />
    </nav>
  )
}

function ProjectSection({ project, sessions, onNavigate }: { project: Project; sessions: SessionRow[]; onNavigate?: () => void }) {
  const [collapsed, setCollapsed] = useState(false)
  const newChatHref = project.isInbox ? '/' : `/p/${project.id}`
  return (
    <section className="mt-3 first:mt-1" aria-label={project.name}>
      <div className="group/project flex items-center gap-1 pr-1">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((c) => !c)}
        >
          <ChevronRightIcon className={cn('size-3.5 shrink-0 transition-transform', !collapsed && 'rotate-90')} />
          <span className="truncate">{project.name}</span>
        </button>
        {!project.isInbox && <ProjectMenu project={project} />}
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          nativeButton={false}
          render={<Link href={newChatHref} onClick={onNavigate} />}
          aria-label={`New chat in ${project.name}`}
        >
          <PlusIcon />
        </Button>
      </div>
      {!collapsed && (
        <ul className="flex flex-col gap-px">
          {sessions.length === 0 && <li className="px-2 py-1 text-xs text-muted-foreground/70">No chats yet</li>}
          {sessions.map((s) => (
            <li key={s.id}>
              <SessionLink session={s} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ProjectMenu({ project }: { project: Project }) {
  const renameProject = useSessions((s) => s.renameProject)
  const archiveProject = useSessions((s) => s.archiveProject)
  const refreshError = (err: unknown) => useSessions.setState({ error: (err as Error).message })
  const [renaming, setRenaming] = useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon-xs" className="text-muted-foreground opacity-0 group-hover/project:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100" aria-label={`${project.name} actions`} />}
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <div className="truncate px-2 py-1 font-mono text-xs text-muted-foreground" title={project.path ?? ''}>
            {project.path}
          </div>
          <DropdownMenuItem onClick={() => setRenaming(true)}>
            <PencilIcon /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => archiveProject(project.id).catch(refreshError)}>
            <ArchiveIcon /> Archive
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ProjectDialog
        open={renaming}
        onOpenChange={setRenaming}
        mode="rename"
        initialName={project.name}
        onSubmit={async (name) => {
          await renameProject(project.id, name)
          setRenaming(false)
        }}
      />
    </>
  )
}

function SessionLink({ session, onNavigate }: { session: SessionRow; onNavigate?: () => void }) {
  const [active] = useRoute(`/s/${session.id}`)
  const waiting = useChat((s) => (s.chats[session.id]?.prompts.length ?? 0) > 0)
  const running = useChat((s) => s.chats[session.id]?.running ?? false)
  return (
    <Link
      href={`/s/${session.id}`}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      data-session-id={session.id}
      className={cn(
        'relative block truncate rounded-md py-1.5 pr-2 pl-6 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        active && 'bg-sidebar-accent text-sidebar-accent-foreground',
      )}
    >
      {/* Amber: Hermes is waiting on an answer. Pulsing: a turn is running. */}
      {(waiting || running) && (
        <span
          aria-label={waiting ? 'Needs your input' : 'Working'}
          className={cn('absolute top-1/2 left-2.5 size-1.5 -translate-y-1/2 rounded-full', waiting ? 'bg-amber-400' : 'animate-pulse bg-sky-400')}
        />
      )}
      {session.title}
    </Link>
  )
}
