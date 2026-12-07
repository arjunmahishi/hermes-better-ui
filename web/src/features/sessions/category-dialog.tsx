import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: 'create' | 'rename'
  initialName?: string
  onSubmit: (name: string) => Promise<void>
}

export function CategoryDialog({ open, onOpenChange, mode, initialName = '', onSubmit }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* Remounted on each open so the field starts fresh. */}
        {open && <CategoryForm mode={mode} initialName={initialName} onSubmit={onSubmit} onCancel={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function CategoryForm({ mode, initialName, onSubmit, onCancel }: Omit<Props, 'open' | 'onOpenChange'> & { onCancel: () => void }) {
  const [name, setName] = useState(initialName ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const ready = name.trim() !== ''

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!ready) return
        setBusy(true)
        setError(null)
        try {
          await onSubmit(name.trim())
        } catch (err) {
          setError((err as Error).message)
          setBusy(false)
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>{mode === 'create' ? 'New category' : 'Rename category'}</DialogTitle>
      </DialogHeader>
      <label className="flex flex-col gap-1.5 text-sm">
        Name
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Travel" />
      </label>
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
