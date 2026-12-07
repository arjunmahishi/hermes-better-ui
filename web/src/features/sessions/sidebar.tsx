import { MessageSquarePlusIcon } from 'lucide-react'
import { Link, useRoute } from 'wouter'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { useSessions, type Project, type SessionRow } from './store'

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const projects = useSessions((s) => s.projects)
  const sessions = useSessions((s) => s.sessions)
  const loaded = useSessions((s) => s.loaded)
  const error = useSessions((s) => s.error)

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
    </nav>
  )
}

function ProjectSection({ project, sessions, onNavigate }: { project: Project; sessions: SessionRow[]; onNavigate?: () => void }) {
  return (
    <section className="mt-3 first:mt-1" aria-label={project.name}>
      <h2 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{project.name}</h2>
      {sessions.length === 0 && <p className="px-2 py-1 text-xs text-muted-foreground/70">No chats yet</p>}
      <ul className="flex flex-col gap-px">
        {sessions.map((s) => (
          <li key={s.id}>
            <SessionLink session={s} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function SessionLink({ session, onNavigate }: { session: SessionRow; onNavigate?: () => void }) {
  const [active] = useRoute(`/s/${session.id}`)
  return (
    <Link
      href={`/s/${session.id}`}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      data-session-id={session.id}
      className={cn(
        'block truncate rounded-md px-2 py-1.5 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        active && 'bg-sidebar-accent text-sidebar-accent-foreground',
      )}
    >
      {session.title}
    </Link>
  )
}
