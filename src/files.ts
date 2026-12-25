/** Opening, saving and exporting files. Uses the file pickers where the browser has them. */
export type Handle = FileSystemFileHandle & {
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
}

declare global {
  interface Window {
    showOpenFilePicker?: (options: object) => Promise<Handle[]>
    showSaveFilePicker?: (options: object) => Promise<Handle>
  }
}

/** Whether Save can write back to the same file. Without this, saving downloads a copy. */
export const pickers = !!window.showOpenFilePicker && !!window.showSaveFilePicker

const types = [{ description: 'Hand Studio project', accept: { 'application/json': ['.json'] } }]
const cancelled = (e: unknown) => (e as Error).name === 'AbortError'

/** The picked file, or null if the dialog was cancelled. Throws if the browser will not show the dialog. */
export async function chooseOpen(): Promise<Handle | null> {
  try {
    return (await window.showOpenFilePicker!({ types }))[0]
  } catch (e) {
    if (cancelled(e)) return null
    throw e
  }
}

/** The file to write to, or null if the dialog was cancelled. Throws if the browser will not show the dialog. */
export async function chooseSave(suggestedName: string): Promise<Handle | null> {
  try {
    return await window.showSaveFilePicker!({ suggestedName, types })
  } catch (e) {
    if (cancelled(e)) return null
    throw e
  }
}

/** Writes to a picked file, asking for permission first if needed. Returns false if it was declined. */
export async function write(handle: Handle, content: string): Promise<boolean> {
  const mode = { mode: 'readwrite' } as const
  if ((await handle.queryPermission(mode)) !== 'granted' && (await handle.requestPermission(mode)) !== 'granted') return false
  const out = await handle.createWritable()
  await out.write(content)
  await out.close()
  return true
}

export function download(name: string, content: BlobPart, type: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}

/** Draws an SVG with explicit pixel size into a PNG. */
export function rasterize(svg: string, width: number, height: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    const image = new Image()
    const fail = () => reject(new Error('The picture could not be drawn'))
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      canvas.getContext('2d')!.drawImage(image, 0, 0, width, height)
      URL.revokeObjectURL(url)
      canvas.toBlob(blob => (blob ? resolve(blob) : fail()), 'image/png')
    }
    image.onerror = () => { URL.revokeObjectURL(url); fail() }
    image.src = url
  })
}

// The picked file is remembered across reloads so Save keeps writing to it.

function store<T>(mode: IDBTransactionMode, run: (kv: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('hand-studio', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('kv')
    opening.onerror = () => reject(opening.error)
    opening.onsuccess = () => {
      const db = opening.result, tx = db.transaction('kv', mode), request = run(tx.objectStore('kv'))
      tx.oncomplete = () => { db.close(); resolve(request.result as T) }
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error) }
    }
  })
}

export async function keepHandle(handle: Handle | null) {
  if (!pickers) return
  try {
    await store('readwrite', kv => (handle ? kv.put(handle, 'file') : kv.delete('file')))
  } catch { /* Save will ask where to write after a reload. */ }
}

export async function lastHandle(): Promise<Handle | null> {
  if (!pickers) return null
  try {
    return (await store<Handle | undefined>('readonly', kv => kv.get('file'))) ?? null
  } catch {
    return null
  }
}
