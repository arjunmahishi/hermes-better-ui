import { useEffect, useState } from 'react'
import { Route, Switch, useParams } from 'wouter'

import { ChatView } from '@/features/chat/chat-view'
import { Palette } from '@/features/palette/palette'
import { SessionHeader } from '@/features/sessions/session-header'
import { Sidebar } from '@/features/sessions/sidebar'
import { cn } from '@/lib/utils'

export default function App() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const toggle = () => setSidebarOpen((o) => !o)
  const close = () => setSidebarOpen(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const openPalette = () => setPaletteOpen(true)

  return (
    <div className="flex h-dvh bg-background text-foreground">
      {/* Always shown on wide screens; a slide-over on narrow ones. */}
      <div
        className={cn(
          'fixed inset-y-0 left-0 z-40 w-72 border-r border-sidebar-border transition-transform md:static md:w-64 md:translate-x-0',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <Sidebar onNavigate={close} />
      </div>
      {sidebarOpen && <div className="fixed inset-0 z-30 bg-black/50 md:hidden" onClick={close} aria-hidden />}
      <main className="flex min-w-0 flex-1 flex-col">
        <Switch>
          <Route path="/s/:id">{() => <SessionPage onToggleSidebar={toggle} onOpenPalette={openPalette} />}</Route>
          <Route path="/c/:category">{() => <CategoryPage onToggleSidebar={toggle} onOpenPalette={openPalette} />}</Route>
          <Route>
            <SessionHeader sessionId={null} onToggleSidebar={toggle} onOpenPalette={openPalette} />
            <ChatView key="new" sessionId={null} />
          </Route>
        </Switch>
      </main>
      <Palette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  )
}

type PageProps = { onToggleSidebar: () => void; onOpenPalette: () => void }

function SessionPage(props: PageProps) {
  const { id } = useParams<{ id: string }>()
  return (
    <>
      <SessionHeader sessionId={id} {...props} />
      <ChatView key={id} sessionId={id} />
    </>
  )
}

// A new chat in a category: once created, the session is filed into that category.
function CategoryPage(props: PageProps) {
  const { category } = useParams<{ category: string }>()
  return (
    <>
      <SessionHeader sessionId={null} categoryId={category} {...props} />
      <ChatView key={`c:${category}`} sessionId={null} categoryId={category} />
    </>
  )
}
