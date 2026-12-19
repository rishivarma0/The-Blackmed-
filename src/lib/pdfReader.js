import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
GlobalWorkerOptions.workerSrc = workerUrl

export async function openPdf(file) {
  const pdf = await getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise
  if (pdf.numPages > 500) { await pdf.destroy(); throw new Error('Choose a PDF with at most 500 pages.') }
  return pdf
}

export async function renderPage(pdf, number, width = 1654) {
  const page = await pdf.getPage(number)
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
  return canvas
}

export async function extractPage(pdf, number, ocr) {
  const page = await pdf.getPage(number)
  const content = await page.getTextContent()
  const text = content.items.map(item => item.str + (item.hasEOL ? '\n' : ' ')).join('')
  if (text.trim().length > 100) return { number, text, method: 'text', confidence: null }
  const canvas = await renderPage(pdf, number)
  try {
    const { data } = await ocr.recognize(canvas)
    return { number, text: data.text, method: 'ocr', confidence: data.confidence }
  } finally { canvas.width = canvas.height = 0 }
}

// Preserve tables/figures as source images alongside editable OCR text.
export async function pageImage(pdf, numbers) {
  const canvases = []
  try {
    for (const number of numbers) canvases.push(await renderPage(pdf, number, 1100))
    const height = canvases.reduce((sum, c) => sum + c.height, 0)
    if (height > 16000) throw new Error('Too many explanation pages for one image. Review this question separately.')
    const combined = document.createElement('canvas')
    combined.width = 1100; combined.height = height
    const ctx = combined.getContext('2d')
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1100, height)
    let y = 0
    for (const canvas of canvases) { ctx.drawImage(canvas, 0, y); y += canvas.height }
    const blob = await new Promise(resolve => combined.toBlob(resolve, 'image/webp', .82))
    combined.width = combined.height = 0
    if (!blob || blob.size > 4 * 1024 * 1024) throw new Error('Source image exceeds 4 MB. Review this question separately.')
    return blob
  } finally { for (const c of canvases) c.width = c.height = 0 }
}
