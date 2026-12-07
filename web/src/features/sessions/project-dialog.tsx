import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Renaming edits only the name; creating also asks for the folder.
  mode: 'create' | 'rename'
  initialName?: string
  onSubmit: (name: string, folder: string) => Promise<void>
}

export function ProjectDialog({ open, onOpenChange, mode, initialName = '', onSubmit }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* Remounted on each open so the fields start fresh. */}
        {open && <ProjectForm mode={mode} initialName={initialName} onSubmit={onSubmit} onCancel={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function ProjectForm({ mode, initialName, onSubmit, onCancel }: Omit<Props, 'open' | 'onOpenChange'> & { onCancel: () => void }) {
  const [name, setName] = useState(initialName ?? '')
  const [folder, setFolder] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const ready = name.trim() !== '' && (mode === 'rename' || folder.trim() !== '')

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!ready) return
        setBusy(true)
        setError(null)
        try {
          await onSubmit(name.trim(), folder.trim())
        } catch (err) {
          setError((err as Error).message)
          setBusy(false)
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>{mode === 'create' ? 'New project' : 'Rename project'}</DialogTitle>
        {mode === 'create' && (
          <DialogDescription>Chats in a project run in its folder on the Hermes machine, and read its .hermes.md.</DialogDescription>
        )}
      </DialogHeader>
      <label className="flex flex-col gap-1.5 text-sm">
        Name
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Website" />
      </label>
      {mode === 'create' && (
        <label className="flex flex-col gap-1.5 text-sm">
          Folder
          <Input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="~/code/website" className="font-mono" />
        </label>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready || busy}>
          {mode === 'create' ? 'Create' : 'Save'}
        </Button>
      </DialogFooter>
    </form>
  )
}
