import { ChevronDownIcon, ChevronRightIcon, EllipsisIcon, FolderPlusIcon, MessageSquarePlusIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useRoute } from 'wouter'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useChat } from '@/features/chat/store'
import { cn } from '@/lib/utils'

import { CategoryDialog } from './category-dialog'
import { useSessions, type Category, type SessionRow } from './store'

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const categories = useSessions((s) => s.categories)
  const sessions = useSessions((s) => s.sessions)
  const loaded = useSessions((s) => s.loaded)
  const error = useSessions((s) => s.error)
  const createCategory = useSessions((s) => s.createCategory)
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
        {categories.map((c) => (
          <CategorySection key={c.id} category={c} sessions={sessions.filter((s) => s.categoryId === c.id)} onNavigate={onNavigate} />
        ))}
      </div>
      <div className="border-t border-sidebar-border p-2">
        <Button variant="ghost" size="sm" className="w-full justify-start text-sidebar-foreground/80" onClick={() => setCreating(true)}>
          <FolderPlusIcon /> New category
        </Button>
      </div>
      <CategoryDialog
        open={creating}
        onOpenChange={setCreating}
        mode="create"
        onSubmit={async (name) => {
          const id = await createCategory(name)
          setCreating(false)
          onNavigate?.()
          navigate(`/c/${id}`)
        }}
      />
    </nav>
  )
}

const INITIAL_VISIBLE = 5
const PAGE_STEP = 10

function CategorySection({ category, sessions, onNavigate }: { category: Category; sessions: SessionRow[]; onNavigate?: () => void }) {
  const [collapsed, setCollapsed] = useState(false)
  const [limit, setLimit] = useState(INITIAL_VISIBLE)
  const [, activeParams] = useRoute<{ id: string }>('/s/:id')
  const activeIdx = activeParams?.id ? sessions.findIndex((s) => s.id === activeParams.id) : -1
  useEffect(() => {
    if (activeIdx >= 0) setCollapsed(false)
  }, [activeIdx])
  const shownCount = Math.max(limit, activeIdx + 1)
  const visible = sessions.slice(0, shownCount)
  const remaining = sessions.length - visible.length
  const newChatHref = category.isInbox ? '/' : `/c/${category.id}`
  return (
    <section className="mt-3 first:mt-1" aria-label={category.name}>
      <div className="group/category flex items-center gap-1 pr-1">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((c) => !c)}
        >
          <ChevronRightIcon className={cn('size-3.5 shrink-0 transition-transform', !collapsed && 'rotate-90')} />
          <span className="truncate">{category.name}</span>
        </button>
        {!category.isInbox && <CategoryMenu category={category} />}
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          nativeButton={false}
          render={<Link href={newChatHref} onClick={onNavigate} />}
          aria-label={`New chat in ${category.name}`}
        >
          <PlusIcon />
        </Button>
      </div>
      {!collapsed && (
        <ul className="flex flex-col gap-px">
          {sessions.length === 0 && <li className="px-2 py-1 text-xs text-muted-foreground/70">No chats yet</li>}
          {visible.map((s) => (
            <li key={s.id}>
              <SessionLink session={s} onNavigate={onNavigate} />
            </li>
          ))}
          {remaining > 0 && (
            <li>
              <button
                type="button"
                onClick={() => setLimit((n) => Math.max(n, shownCount) + PAGE_STEP)}
                aria-label={`Show ${remaining} more in ${category.name}`}
                title={`Show ${remaining} more`}
                className="flex w-full items-center justify-center rounded-md py-1 text-muted-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              >
                <ChevronDownIcon className="size-3.5" />
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  )
}

function CategoryMenu({ category }: { category: Category }) {
  const renameCategory = useSessions((s) => s.renameCategory)
  const deleteCategory = useSessions((s) => s.deleteCategory)
  const refreshError = (err: unknown) => useSessions.setState({ error: (err as Error).message })
  const [renaming, setRenaming] = useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon-xs" className="text-muted-foreground opacity-0 group-hover/category:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100" aria-label={`${category.name} actions`} />}
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuItem onClick={() => setRenaming(true)}>
            <PencilIcon /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => deleteCategory(category.id).catch(refreshError)}>
            <Trash2Icon /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CategoryDialog
        open={renaming}
        onOpenChange={setRenaming}
        mode="rename"
        initialName={category.name}
        onSubmit={async (name) => {
          await renameCategory(category.id, name)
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
  const ref = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [active])
  return (
    <Link
      ref={ref}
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
          className={cn('absolute top-1/2 left-2.5 size-1.5 -translate-y-1/2 rounded-full', waiting ? 'bg-amber-400' : 'animate-pulse bg-primary')}
        />
      )}
      {session.title}
    </Link>
  )
}
