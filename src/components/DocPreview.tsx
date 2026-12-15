import { useEffect, useState } from 'react'

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const s = String(reader.result)
      resolve(s.slice(s.indexOf(',') + 1))
    }
    reader.onerror = () => reject(new Error('Failed to read file'))
    reader.readAsDataURL(file)
  })
}

export async function compressImage(file: File, maxDim = 1600, quality = 0.82): Promise<File> {
  if (!file.type.startsWith('image/')) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size < 1_500_000) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality))
    if (!blob) return file
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  }
}

export function DocPreview({ fileData, fileType }: { fileData: string | null; fileType: string | null }) {
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  useEffect(() => {
    setZoom(1)
    setRotation(0)
  }, [fileData])

  if (!fileData) {
    return (
      <div className="flex h-full min-h-[320px] items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-slate-400">
        <div className="text-center">
          <FileOffIcon />
          <p className="mt-2 text-sm">No document attached</p>
        </div>
      </div>
    )
  }

  const isPdf = fileType === 'application/pdf'

  return (
    <div className="flex h-full min-h-[320px] flex-col rounded-lg border border-slate-200 bg-slate-100">
      <div className="flex items-center gap-1 border-b border-slate-200 bg-white px-3 py-2">
        <span className="mr-auto text-xs font-medium text-slate-500">Document Preview</span>
        <button type="button" onClick={() => setZoom((z) => Math.min(3, z + 0.25))} title="Zoom in"
          className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100">＋</button>
        <button type="button" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} title="Zoom out"
          className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100">－</button>
        <span className="w-12 text-center text-xs text-slate-500">{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => setRotation((r) => (r + 90) % 360)} title="Rotate"
          className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100">⟳</button>
      </div>
      <div className="flex-1 overflow-auto p-4">
        {isPdf ? (
          <iframe src={`data:application/pdf;base64,${fileData}`} title="Invoice PDF"
            className="h-[480px] w-full rounded border border-slate-200 bg-white" />
        ) : (
          <div className="flex min-h-full items-center justify-center">
            <img
              src={`data:${fileType ?? 'image/jpeg'};base64,${fileData}`}
              alt="Invoice preview"
              style={{ transform: `scale(${zoom}) rotate(${rotation}deg)` }}
              className="max-w-full rounded shadow-lg transition-transform duration-200"
            />
          </div>
        )}
      </div>
    </div>
  )
}

function FileOffIcon() {
  return (
    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M4 4l16 16M6 3h8l4 4v4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M18 15v6H6v-12" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
