import { useEffect, useState } from 'react'
import { Route, Switch, useParams } from 'wouter'

import { ChatView } from '@/features/chat/chat-view'
import { Palette } from '@/features/palette/palette'
import { SessionHeader } from '@/features/sessions/session-header'
import { Sidebar } from '@/features/sessions/sidebar'
import { useSessions } from '@/features/sessions/store'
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
          <Route path="/p/:project">{() => <ProjectPage onToggleSidebar={toggle} onOpenPalette={openPalette} />}</Route>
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

// A new chat in a project: its session is created in the project's folder.
function ProjectPage(props: PageProps) {
  const { project } = useParams<{ project: string }>()
  const path = useSessions((s) => s.projects.find((p) => p.id === project)?.path)
  return (
    <>
      <SessionHeader sessionId={null} projectId={project} {...props} />
      <ChatView key={`p:${project}`} sessionId={null} cwd={path} />
    </>
  )
}
