import { create } from 'zustand'

import { gateway } from '@/lib/gateway'

export const INBOX_ID = '__inbox__'

export type Category = {
  id: string
  name: string
  isInbox: boolean
}

export type SessionRow = {
  id: string
  title: string
  categoryId: string
  lastActive: number
}

type TreeNode = { id: string }
type StoredRow = { id: string; title?: string | null; source?: string | null; archived?: boolean | null; last_active?: number | null; started_at?: number | null }
type ProjectSessions = { project?: { repos?: { groups?: { sessions?: StoredRow[] }[] }[] } | null }
type Snapshot = { revision: number; execution_generation: number }
type StoredCategories = { categories: { id: string; name: string }[]; sessions: Record<string, string> }
// A guarded model answers confirmation_required with a token to resend in payload.confirm.
export type MutateResult = { status?: string; confirm?: string; message?: string; note?: string }

const INBOX: Category = { id: INBOX_ID, name: 'Inbox', isInbox: true }

function categoriesUrl() {
  return new URL('api/ui/categories', document.baseURI).toString()
}

async function fetchCategories(): Promise<StoredCategories> {
  const res = await fetch(categoriesUrl())
  if (!res.ok) throw new Error(`Failed to load categories (${res.status})`)
  return (await res.json()) as StoredCategories
}

async function saveCategories(data: StoredCategories): Promise<void> {
  const res = await fetch(categoriesUrl(), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw new Error(`Failed to save categories (${res.status})`)
}

type SessionsState = {
  categories: Category[]
  sessions: SessionRow[]
  loaded: boolean
  error: string | null
  refresh: () => Promise<void>
  rename: (id: string, title: string) => Promise<void>
  archive: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
  move: (id: string, categoryId: string) => Promise<void>
  createCategory: (name: string) => Promise<string>
  renameCategory: (id: string, name: string) => Promise<void>
  deleteCategory: (id: string) => Promise<void>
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
  // Mirrors the persisted session -> categoryId map so assignments for in-flight sessions survive refreshes.
  let assignments: Record<string, string> = {}
  let saving: Promise<void> = Promise.resolve()

  const persist = (cats: Category[], nextAssignments: Record<string, string>) => {
    assignments = nextAssignments
    const payload = {
      categories: cats.filter((c) => !c.isInbox).map(({ id, name }) => ({ id, name })),
      sessions: { ...nextAssignments },
    }
    const run = saving.catch(() => {}).then(() => saveCategories(payload))
    saving = run
    return run
  }

  const load = async () => {
    await saving.catch(() => {})
    const [tree, stored] = await Promise.all([
      gateway.request<{ projects: TreeNode[] }>('projects.tree', { preview_limit: 0 }),
      fetchCategories(),
    ])
    const lists = await Promise.all(
      tree.projects.map((p) => gateway.request<ProjectSessions>('projects.project_sessions', { project_id: p.id, session_limit: 500 })),
    )
    const userCategories: Category[] = stored.categories.map((c) => ({ id: c.id, name: c.name, isInbox: false }))
    const validIds = new Set(userCategories.map((c) => c.id))
    assignments = Object.fromEntries(Object.entries(stored.sessions).filter(([, cid]) => validIds.has(cid)))

    const seen = new Set<string>()
    const sessions: SessionRow[] = []
    for (const res of lists) {
      for (const repo of res.project?.repos ?? [])
        for (const group of repo.groups ?? [])
          for (const row of group.sessions ?? []) {
            if (row.archived || seen.has(row.id)) continue
            seen.add(row.id)
            sessions.push({
              id: row.id,
              title: row.title || 'Untitled',
              categoryId: assignments[row.id] ?? INBOX_ID,
              lastActive: row.last_active ?? row.started_at ?? 0,
            })
          }
    }
    sessions.sort((a, b) => b.lastActive - a.lastActive)
    set({ categories: [INBOX, ...userCategories], sessions, loaded: true, error: null })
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
    categories: [INBOX],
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
      if (id in assignments) {
        const next = { ...assignments }
        delete next[id]
        await persist(get().categories, next)
      }
    },
    move: async (id, categoryId) => {
      const next = { ...assignments }
      if (categoryId === INBOX_ID) delete next[id]
      else next[id] = categoryId
      set({ sessions: get().sessions.map((s) => (s.id === id ? { ...s, categoryId } : s)) })
      await persist(get().categories, next)
    },
    createCategory: async (name) => {
      const id = `cat-${crypto.randomUUID().slice(0, 8)}`
      const categories = [...get().categories, { id, name, isInbox: false }]
      set({ categories })
      await persist(categories, assignments)
      return id
    },
    renameCategory: async (id, name) => {
      const categories = get().categories.map((c) => (c.id === id ? { ...c, name } : c))
      set({ categories })
      await persist(categories, assignments)
    },
    deleteCategory: async (id) => {
      const categories = get().categories.filter((c) => c.id !== id)
      const next = Object.fromEntries(Object.entries(assignments).filter(([, cid]) => cid !== id))
      set({
        categories,
        sessions: get().sessions.map((s) => (s.categoryId === id ? { ...s, categoryId: INBOX_ID } : s)),
      })
      await persist(categories, next)
    },
  }
})
