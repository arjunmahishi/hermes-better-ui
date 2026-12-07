// Attachments: files picked in the composer, and the markers Hermes leaves in stored user text.

export type Attachment = {
  kind: 'image' | 'file'
  name: string
  // A URL the browser can show right away (an object URL for a local pick), or a path on the
  // Hermes machine to fetch.
  src?: string
  path?: string
}

// Hermes reads image bytes and files through its own attach calls, then stores these markers.
const IMAGE_MARKER = /^\[Image attached at: (.+)\]$/
const IMAGE_REF = /^@image:(\S.*)$/
const FILE_REF = /^@file:(\S+)$/
// Hermes' text projection of an image part; it stands for an image already listed above.
const SCREENSHOT_PLACEHOLDER = '[screenshot]'

// Refs may quote a path that has spaces.
const unquote = (v: string) => v.replace(/^([`"'])(.*)\1$/, '$2')

const baseName = (path: string) => path.split('/').filter(Boolean).pop() ?? path

// Splits a stored user message into its text and the attachments Hermes recorded in it.
export function splitAttachments(text: string): { text: string; attachments: Attachment[] } {
  const attachments: Attachment[] = []
  const kept: string[] = []
  for (const line of text.split('\n')) {
    const t = line.trim()
    const image = IMAGE_MARKER.exec(t) ?? IMAGE_REF.exec(t)
    const file = FILE_REF.exec(t)
    if (image) {
      const path = unquote(image[1])
      attachments.push({ kind: 'image', name: baseName(path), path })
    } else if (file) attachments.push({ kind: 'file', name: baseName(file[1]), path: file[1] })
    else if (!(t === SCREENSHOT_PLACEHOLDER && attachments.some((a) => a.kind === 'image'))) kept.push(line)
  }
  return { text: kept.join('\n').trim(), attachments }
}

export const isImage = (f: File) => /^image\/(png|jpe?g|gif|webp)$/.test(f.type)

// Hermes takes attachments inline in one socket frame; keep them well under its frame limit.
export const MAX_ATTACHMENT_BYTES = 20 << 20

export function readDataUrl(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error ?? new Error(`Could not read ${f.name}`))
    r.readAsDataURL(f)
  })
}

// Data URLs of images stored on the Hermes machine, fetched once per path.
const fetched = new Map<string, Promise<string>>()

export function hermesFileUrl(path: string): Promise<string> {
  let p = fetched.get(path)
  if (!p) {
    p = fetch(new URL(`api/fs/read-data-url?path=${encodeURIComponent(path)}`, document.baseURI))
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status} reading ${path}`))))
      .then((body: string | { dataUrl?: string }) => (typeof body === 'string' ? body : body.dataUrl ?? ''))
    p.catch(() => fetched.delete(path))
    fetched.set(path, p)
  }
  return p
}
