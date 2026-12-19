import { AwsClient } from 'aws4fetch'
import { createClient } from '@supabase/supabase-js'

export const PART_BYTES = 32 * 1024 * 1024
const MAX_BYTES = 4 * 1024 ** 3
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const decode = value => value.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'")
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' })
  const { id, operation, part } = req.body || {}
  if (!/^Bearer [\w.-]+$/.test(req.headers.authorization || '')) return res.status(401).json({ error: 'Sign in again.' })
  if (!uuid.test(id || '') || !['start', 'part', 'complete', 'download'].includes(operation)) return res.status(400).json({ error: 'Invalid upload request.' })
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY } = process.env
  if (!/^[a-f0-9]{32}$/i.test(R2_ACCOUNT_ID || '') || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !VITE_SUPABASE_URL || !VITE_SUPABASE_PUBLISHABLE_KEY) return res.status(503).json({ error: 'Private R2 storage is not configured.' })
  try {
    const db = createClient(VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, { global: { headers: { Authorization: req.headers.authorization } }, auth: { persistSession: false, autoRefreshToken: false } })
    const { data: auth, error: authError } = await db.auth.getUser()
    if (authError || !auth.user) return res.status(401).json({ error: 'Sign in again.' })
    const { data: profile, error: profileError } = await db.from('profiles').select('role').eq('id', auth.user.id).single()
    if (profileError || profile.role !== 'admin') return res.status(403).json({ error: 'Only admins can upload decks.' })
    const { data: job, error } = await db.from('apkg_uploads').select('*').eq('id', id).eq('created_by', auth.user.id).single()
    if (error || !job) return res.status(404).json({ error: 'Upload not found.' })
    if (!Number.isSafeInteger(job.size) || job.size < 1 || job.size > MAX_BYTES) return res.status(400).json({ error: 'APKG size must be at most 4 GiB.' })
    const signer = new AwsClient({ accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, region: 'auto', service: 's3' })
    const base = `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com/blackmed-media/blackmed-apkg/${auth.user.id}/${id}.apkg`
    async function call(method, params, body) {
      const url = new URL(base)
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
      const response = await signer.fetch(url, { method, ...(body && { body, headers: { 'Content-Type': 'application/xml' } }) })
      if (!response.ok) throw new Error('R2 rejected the request. Retry, or check bucket permissions.')
      return response
    }
    async function save(changes) {
      const { error } = await db.from('apkg_uploads').update(changes).eq('id', id).select('id').single()
      if (error) throw new Error('Could not checkpoint the upload. Retry to check its state.')
    }
    if (operation === 'download') {
      if (job.status !== 'uploaded') return res.status(409).json({ error: 'Finish the upload first.' })
      const url = new URL(base); url.searchParams.set('X-Amz-Expires', '300')
      return res.status(200).json({ url: (await signer.sign(url, { method: 'GET', aws: { signQuery: true } })).url })
    }
    if (job.status === 'uploaded') return res.status(200).json({ uploaded: true, parts: [], partBytes: PART_BYTES })
    let uploadId = job.upload_id
    if (!uploadId) {
      if (operation !== 'start') return res.status(409).json({ error: 'Start this upload first.' })
      const xml = await (await call('POST', { uploads: '' })).text()
      uploadId = decode(xml.match(/<UploadId>([^<]+)<\/UploadId>/)?.[1] || '')
      if (!uploadId) throw new Error('R2 did not return an upload ID.')
      await save({ upload_id: uploadId })
    }
    if (operation === 'part') {
      const count = Math.ceil(job.size / PART_BYTES)
      if (!Number.isInteger(part) || part < 1 || part > count) return res.status(400).json({ error: 'Invalid part number.' })
      const url = new URL(base)
      url.searchParams.set('uploadId', uploadId); url.searchParams.set('partNumber', String(part)); url.searchParams.set('X-Amz-Expires', '900')
      const size = Math.min(PART_BYTES, job.size - (part - 1) * PART_BYTES)
      const signed = await signer.sign(url, { method: 'PUT', headers: { 'Content-Length': String(size) }, aws: { signQuery: true, allHeaders: true } })
      return res.status(200).json({ url: signed.url })
    }
    // A completion response may have been lost. HEAD recovers without re-uploading.
    const head = await signer.fetch(base, { method: 'HEAD' })
    if (head.ok && Number(head.headers.get('content-length')) === job.size) {
      await save({ status: 'uploaded' }); return res.status(200).json({ uploaded: true, partBytes: PART_BYTES, parts: [] })
    }
    const xml = await (await call('GET', { uploadId })).text()
    const parts = [...xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)].map(([, body]) => ({
      number: Number(body.match(/<PartNumber>(\d+)<\/PartNumber>/)?.[1]),
      size: Number(body.match(/<Size>(\d+)<\/Size>/)?.[1]),
      etag: decode(body.match(/<ETag>([^<]+)<\/ETag>/)?.[1] || ''),
    })).sort((a, b) => a.number - b.number)
    if (operation === 'start') return res.status(200).json({ parts, partBytes: PART_BYTES })
    if (parts.length !== Math.ceil(job.size / PART_BYTES) || parts.some((p, i) => p.number !== i + 1 || p.size !== Math.min(PART_BYTES, job.size - i * PART_BYTES) || !p.etag)) return res.status(409).json({ error: 'Some parts are incomplete. Resume the upload.' })
    const result = await (await call('POST', { uploadId }, '<CompleteMultipartUpload>' + parts.map(p => `<Part><PartNumber>${p.number}</PartNumber><ETag>${escape(p.etag)}</ETag></Part>`).join('') + '</CompleteMultipartUpload>')).text()
    if (/<Error>/.test(result)) throw new Error('R2 could not complete the archive. Resume to retry.')
    await save({ status: 'uploaded' })
    return res.status(200).json({ uploaded: true })
  } catch (error) { return res.status(502).json({ error: error.message || 'Upload failed. Retry to resume.' }) }
}
