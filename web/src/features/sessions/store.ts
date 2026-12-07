import { create } from 'zustand'

import { gateway } from '@/lib/gateway'

export type Project = {
  id: string
  name: string
  // The project's folder; sessions created in the project run there. Null for the Inbox.
  path: string | null
  isInbox: boolean
}

export type SessionRow = {
  id: string
  title: string
  projectId: string
  lastActive: number
}

type TreeNode = { id: string; label: string; path?: string | null; isNoProject?: boolean }
type StoredRow = { id: string; title?: string | null; source?: string | null; archived?: boolean | null; last_active?: number | null; started_at?: number | null }
type ProjectSessions = { project?: (TreeNode & { repos?: { groups?: { sessions?: StoredRow[] }[] }[] }) | null }
type Snapshot = { revision: number; execution_generation: number }
// A guarded model answers confirmation_required with a token to resend in payload.confirm.
export type MutateResult = { status?: string; confirm?: string; message?: string; note?: string }

// Sessions from messaging platforms belong to their own clients.
const HIDDEN_SOURCES = new Set(['discord'])

type SessionsState = {
  projects: Project[]
  sessions: SessionRow[]
  loaded: boolean
  error: string | null
  refresh: () => Promise<void>
  rename: (id: string, title: string) => Promise<void>
  archive: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
  // Moves a session into a project's folder; its next turn runs there.
  move: (id: string, projectId: string) => Promise<void>
  createProject: (name: string, folder: string) => Promise<string>
  renameProject: (id: string, name: string) => Promise<void>
  archiveProject: (id: string) => Promise<void>
}

// session.mutate is fenced on the session's revision (and, for anything but metadata, its execution
// generation), so read both first, as Hermes' own clients do.
export async function mutateSession(id: string, operation: string, payload: Record<string, unknown>) {
  const snap = await gateway.request<Snapshot>('session.resume', { session_id: id, omit_messages: true })
  const metadata = operation === 'rename' || operation === 'archive'
  return gateway.request<MutateResult>('session.mutate', {
    session_id: id,
    request_id: crypto.randomUUID(),
    expected_revision: snap.revision,
    operation,
    payload,
    ...(metadata ? {} : { expected_generation: snap.execution_generation }),
  })
}

export const useSessions = create<SessionsState>((set, get) => {
  let inflight: Promise<void> | null = null
  let again = false

  const load = async () => {
    const tree = await gateway.request<{ projects: TreeNode[] }>('projects.tree', { preview_limit: 0 })
    const projects: Project[] = tree.projects.map((n) => ({ id: n.id, name: n.isNoProject ? 'Inbox' : n.label, path: n.path ?? null, isInbox: Boolean(n.isNoProject) }))
    const lists = await Promise.all(
      projects.map((p) => gateway.request<ProjectSessions>('projects.project_sessions', { project_id: p.id, session_limit: 500 })),
    )
    const sessions: SessionRow[] = []
    lists.forEach((res, i) => {
      for (const repo of res.project?.repos ?? [])
        for (const group of repo.groups ?? [])
          for (const row of group.sessions ?? []) {
            if (row.archived || HIDDEN_SOURCES.has(row.source ?? '')) continue
            sessions.push({ id: row.id, title: row.title || 'Untitled', projectId: projects[i].id, lastActive: row.last_active ?? row.started_at ?? 0 })
          }
    })
    sessions.sort((a, b) => b.lastActive - a.lastActive)
    // The Inbox always comes first.
    projects.sort((a, b) => Number(b.isInbox) - Number(a.isInbox))
    set({ projects, sessions, loaded: true, error: null })
  }

  // Change signals arrive in bursts; one refresh runs at a time and one more follows if needed.
  const refresh = async () => {
    if (inflight) {
      again = true
      return inflight
    }
    inflight = (async () => {
      try {
        do {
          again = false
          await load()
        } while (again)
      } catch (err) {
        set({ error: (err as Error).message })
      } finally {
        inflight = null
      }
    })()
    return inflight
  }

  gateway.onEvent((e) => {
    if (e.type === 'sessions.changed' || e.type === 'projects.changed' || e.type === 'session.title') void refresh()
  })
  gateway.onState((s) => {
    if (s === 'open') void refresh()
  })
  if (gateway.state === 'open') void refresh()

  const drop = (id: string) => set({ sessions: get().sessions.filter((s) => s.id !== id) })

  return {
    projects: [],
    sessions: [],
    loaded: false,
    error: null,
    refresh,
    rename: async (id, title) => {
      set({ sessions: get().sessions.map((s) => (s.id === id ? { ...s, title } : s)) })
      await mutateSession(id, 'rename', { title })
    },
    archive: async (id) => {
      await mutateSession(id, 'archive', { archived: true })
      drop(id)
    },
    remove: async (id) => {
      await mutateSession(id, 'delete', {})
      drop(id)
    },
    move: async (id, projectId) => {
      const path = get().projects.find((p) => p.id === projectId)?.path
      if (!path) throw new Error('That project has no folder')
      await mutateSession(id, 'workspace', { cwd: path })
      set({ sessions: get().sessions.map((s) => (s.id === id ? { ...s, projectId } : s)) })
    },
    createProject: async (name, folder) => {
      const res = await gateway.request<{ project?: { id: string } | null }>('projects.create', { name, primary_path: folder })
      if (!res.project) throw new Error('Hermes did not create the project')
      await refresh()
      return res.project.id
    },
    renameProject: async (id, name) => {
      await gateway.request('projects.update', { id, name })
      await refresh()
    },
    archiveProject: async (id) => {
      await gateway.request('projects.archive', { id })
      await refresh()
    },
  }
})
