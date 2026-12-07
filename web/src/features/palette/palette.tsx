import {
  ArchiveIcon,
  BrainIcon,
  CpuIcon,
  FolderIcon,
  FolderInputIcon,
  FolderPlusIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  SquareIcon,
  StarIcon,
  Trash2Icon,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLocation, useRoute } from 'wouter'

import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useChat } from '@/features/chat/store'
import { CategoryDialog } from '@/features/sessions/category-dialog'
import { useSessions } from '@/features/sessions/store'
import { gateway } from '@/lib/gateway'
import { defaultModel, setDefaultModel, type ModelChoice } from '@/lib/prefs'

type Page =
  | { name: 'root' }
  | { name: 'model'; forDefault: boolean }
  | { name: 'confirm-model'; choice: ModelChoice; confirm: string; message: string }
  | { name: 'reasoning' }
  | { name: 'move' }
  | { name: 'rename' }
  | { name: 'delete' }

// The levels Hermes accepts for a session's reasoning effort.
const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh']

type ModelOptions = { providers: { slug: string; name: string; models?: string[]; authenticated?: boolean | null; is_current?: boolean | null }[] }

let modelCache: { at: number; models: (ModelChoice & { providerName: string })[] } | null = null

async function loadModels() {
  if (modelCache && Date.now() - modelCache.at < 5 * 60_000) return modelCache.models
  const res = await gateway.request<ModelOptions>('model.options', {})
  const models = res.providers
    .filter((p) => p.authenticated !== false)
    // The provider in use first.
    .sort((a, b) => Number(Boolean(b.is_current)) - Number(Boolean(a.is_current)))
    .flatMap((p) => (p.models ?? []).map((model) => ({ model, provider: p.slug, providerName: p.name })))
  modelCache = { at: Date.now(), models }
  return models
}

export const modKey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

export function Palette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [creatingCategory, setCreatingCategory] = useState(false)
  const createCategory = useSessions((s) => s.createCategory)
  const [, navigate] = useLocation()
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="top-[15%] translate-y-0 overflow-hidden p-0 sm:max-w-lg" showCloseButton={false}>
          <DialogHeader className="sr-only">
            <DialogTitle>Command palette</DialogTitle>
            <DialogDescription>Go to a chat or run a command</DialogDescription>
          </DialogHeader>
          {/* Remounted on each open, so it starts on the root page with an empty query. */}
          {open && (
            <PaletteBody
              close={() => onOpenChange(false)}
              newCategory={() => {
                onOpenChange(false)
                setCreatingCategory(true)
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <CategoryDialog
        open={creatingCategory}
        onOpenChange={setCreatingCategory}
        mode="create"
        onSubmit={async (name) => {
          const id = await createCategory(name)
          setCreatingCategory(false)
          navigate(`/c/${id}`)
        }}
      />
    </>
  )
}

function PaletteBody({ close, newCategory }: { close: () => void; newCategory: () => void }) {
  const [, params] = useRoute<{ id: string }>('/s/:id')
  const sessionId = params?.id ?? null
  const [, navigate] = useLocation()
  const [page, setPage] = useState<Page>({ name: 'root' })
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)

  const sessions = useSessions((s) => s.sessions)
  const categories = useSessions((s) => s.categories)
  const { rename, archive, remove, move } = useSessions.getState()
  const chat = useChat((s) => (sessionId ? s.chats[sessionId] : undefined))
  const { stop, setModel, setReasoning } = useChat.getState()
  const row = sessions.find((s) => s.id === sessionId)
  const moveTargets = categories.filter((c) => c.id !== row?.categoryId)

  const go = (p: Page) => {
    setPage(p)
    setQuery('')
    setError(null)
  }
  // Runs a command; the palette closes on success and shows the error otherwise.
  const run = async (action: () => Promise<unknown>, after?: () => void) => {
    setError(null)
    try {
      await action()
      close()
      after?.()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const goTo = (path: string) => {
    close()
    navigate(path)
  }

  const pickModel = async (choice: ModelChoice, forDefault: boolean, confirm?: string) => {
    if (forDefault) {
      setDefaultModel(choice)
      return close()
    }
    if (!sessionId) return
    try {
      const needs = await setModel(sessionId, choice.model, choice.provider, confirm)
      if (needs) go({ name: 'confirm-model', choice, ...needs })
      else close()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  if (page.name === 'rename' && sessionId) {
    return <RenamePage initial={row?.title ?? chat?.title ?? ''} error={error} onBack={() => go({ name: 'root' })} onSubmit={(title) => run(() => rename(sessionId, title))} />
  }

  const back = (e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && query === '' && page.name !== 'root') {
      e.preventDefault()
      go({ name: 'root' })
    }
  }

  const placeholder = {
    root: 'Search chats and commands…',
    model: 'Search models…',
    'confirm-model': 'Confirm…',
    reasoning: 'Reasoning effort…',
    move: 'Move to category…',
    delete: 'Delete this chat?',
    rename: '',
  }[page.name]

  return (
    <Command loop className="rounded-none!">
      <CommandInput autoFocus value={query} onValueChange={setQuery} onKeyDown={back} placeholder={placeholder} aria-label="Command" />
      {error && <p className="px-3 pt-2 text-sm text-destructive">{error}</p>}
      <CommandList className="max-h-[min(60vh,26rem)]">
        <CommandEmpty>Nothing found.</CommandEmpty>

        {page.name === 'root' && (
          <>
            {sessionId && (
              <CommandGroup heading="This chat">
                <CommandItem onSelect={() => go({ name: 'model', forDefault: false })}>
                  <CpuIcon /> Switch model… {chat?.model && <CommandShortcut className="truncate tracking-normal">{chat.model}</CommandShortcut>}
                </CommandItem>
                <CommandItem onSelect={() => go({ name: 'reasoning' })}>
                  <BrainIcon /> Reasoning effort… {chat?.reasoning && <CommandShortcut className="tracking-normal">{chat.reasoning}</CommandShortcut>}
                </CommandItem>
                <CommandItem onSelect={() => go({ name: 'rename' })}>
                  <PencilIcon /> Rename…
                </CommandItem>
                {moveTargets.length > 0 && (
                  <CommandItem onSelect={() => go({ name: 'move' })}>
                    <FolderInputIcon /> Move to category…
                  </CommandItem>
                )}
                <CommandItem onSelect={() => run(() => archive(sessionId), () => navigate('/'))}>
                  <ArchiveIcon /> Archive
                </CommandItem>
                <CommandItem onSelect={() => go({ name: 'delete' })}>
                  <Trash2Icon /> Delete…
                </CommandItem>
                {chat?.running && (
                  <CommandItem onSelect={() => run(() => stop(sessionId))}>
                    <SquareIcon /> Stop
                  </CommandItem>
                )}
              </CommandGroup>
            )}
            <CommandGroup heading="General">
              <CommandItem onSelect={() => goTo('/')}>
                <MessageSquarePlusIcon /> New chat
              </CommandItem>
              <CommandItem onSelect={newCategory}>
                <FolderPlusIcon /> New category…
              </CommandItem>
              <CommandItem onSelect={() => go({ name: 'model', forDefault: true })}>
                <StarIcon /> Default model for new chats…
                {defaultModel() && <CommandShortcut className="truncate tracking-normal">{defaultModel()!.model}</CommandShortcut>}
              </CommandItem>
            </CommandGroup>
            {categories.some((c) => !c.isInbox) && (
              <CommandGroup heading="Categories">
                {categories
                  .filter((c) => !c.isInbox)
                  .map((c) => (
                    <CommandItem key={c.id} value={`category ${c.name} ${c.id}`} onSelect={() => goTo(`/c/${c.id}`)}>
                      <FolderIcon /> New chat in {c.name}
                    </CommandItem>
                  ))}
              </CommandGroup>
            )}
            <CommandGroup heading="Chats">
              {sessions.map((s) => (
                <CommandItem key={s.id} value={`${s.title} ${s.id}`} onSelect={() => goTo(`/s/${s.id}`)}>
                  <MessageSquareIcon /> <span className="flex-1 truncate">{s.title}</span>
                  {s.categoryId !== categories.find((c) => c.isInbox)?.id && (
                    <CommandShortcut className="tracking-normal">{categories.find((c) => c.id === s.categoryId)?.name}</CommandShortcut>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {page.name === 'model' && <ModelItems current={page.forDefault ? defaultModel() : chat ? { model: chat.model, provider: chat.provider } : null} onPick={(c) => pickModel(c, page.forDefault)} onError={setError} />}

        {page.name === 'confirm-model' && (
          <CommandGroup heading={page.message}>
            <CommandItem onSelect={() => pickModel(page.choice, false, page.confirm)}>Switch to {page.choice.model}</CommandItem>
            <CommandItem onSelect={() => go({ name: 'root' })}>Cancel</CommandItem>
          </CommandGroup>
        )}

        {page.name === 'reasoning' && sessionId && (
          <CommandGroup heading="Reasoning effort">
            {EFFORTS.map((e) => (
              <CommandItem key={e} data-checked={chat?.reasoning === e} onSelect={() => run(() => setReasoning(sessionId, e))}>
                {e}
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {page.name === 'move' && sessionId && (
          <CommandGroup heading="Move to category">
            {moveTargets.map((c) => (
              <CommandItem key={c.id} value={`${c.name} ${c.id}`} onSelect={() => run(() => move(sessionId, c.id))}>
                <FolderIcon /> {c.name}
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {page.name === 'delete' && sessionId && (
          <CommandGroup heading="Hermes deletes the session and its transcript. This can't be undone.">
            <CommandItem className="text-destructive data-selected:text-destructive" onSelect={() => run(() => remove(sessionId), () => navigate('/'))}>
              <Trash2Icon /> Delete this chat
            </CommandItem>
            <CommandItem onSelect={() => go({ name: 'root' })}>Cancel</CommandItem>
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  )
}

function ModelItems({ current, onPick, onError }: { current: ModelChoice | null; onPick: (c: ModelChoice) => void; onError: (e: string) => void }) {
  const [models, setModels] = useState<Awaited<ReturnType<typeof loadModels>> | null>(null)
  useEffect(() => {
    loadModels().then(setModels, (err: Error) => onError(err.message))
  }, [onError])
  if (!models) return <p className="py-6 text-center text-sm text-muted-foreground">Loading models…</p>
  return (
    <CommandGroup heading="Models">
      {models.map((m) => (
        <CommandItem
          key={`${m.provider}/${m.model}`}
          value={`${m.model} ${m.providerName} ${m.provider}`}
          data-checked={current?.model === m.model && current.provider === m.provider}
          onSelect={() => onPick(m)}
        >
          <span className="flex-1 truncate">{m.model}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{m.providerName}</span>
        </CommandItem>
      ))}
    </CommandGroup>
  )
}

function RenamePage({ initial, error, onBack, onSubmit }: { initial: string; error: string | null; onBack: () => void; onSubmit: (title: string) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <form
      className="flex flex-col gap-2 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) onSubmit(value.trim())
      }}
    >
      <label className="text-xs text-muted-foreground" htmlFor="palette-rename">
        Rename chat
      </label>
      <input
        id="palette-rename"
        autoFocus
        onFocus={(e) => e.target.select()}
        className="rounded-md border border-input bg-transparent px-2 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onBack()
          }
        }}
      />
      {error && <p className="text-sm text-destructive">{error}</p>}
    </form>
  )
}
