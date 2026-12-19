import { AwsClient } from 'aws4fetch'
import { createClient } from '@supabase/supabase-js'

const MB = 1024 * 1024
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const pathPattern = new RegExp('^(' + uuid + ')/' + uuid + '\\.([a-z]+)$')
const images = new Map([['png', 'image/png'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp'], ['gif', 'image/gif']])
const imageBuckets = new Set(['blackmed-qbank-media', 'blackmed-flashcard-media', 'blackmed-library-media'])

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Use POST.' })
  }
  const authorization = req.headers.authorization
  if (!/^Bearer [\w.-]+$/.test(authorization ?? '')) {
    return res.status(401).json({ error: 'Sign in to open private files.' })
  }

  const { operation, bucket, path, size } = req.body ?? {}
  const match = typeof path === 'string' && path.match(pathPattern)
  const pdf = ['blackmed-resources', 'blackmed-qbank-sources'].includes(bucket)
  const type = match && (pdf && match[2] === 'pdf' ? 'application/pdf' :
    imageBuckets.has(bucket) ? images.get(match[2]) : null)
  if (!type || !['upload', 'download'].includes(operation)) {
    return res.status(400).json({ error: 'Invalid media request.' })
  }
  const uploading = operation === 'upload'
  if (uploading && (!Number.isSafeInteger(size) || size < 1 || size > (bucket === 'blackmed-qbank-sources' ? 100 : pdf ? 40 : 4) * MB)) {
    return res.status(400).json({ error: 'File size exceeds the permitted limit.' })
  }

  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY } = process.env
  if (!/^[a-f0-9]{32}$/i.test(R2_ACCOUNT_ID ?? '') || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY ||
    !VITE_SUPABASE_URL || !VITE_SUPABASE_PUBLISHABLE_KEY) {
    return res.status(503).json({ error: 'Private media storage is not configured.' })
  }

  try {
    const supabase = createClient(VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: authorization } },
    })
    const { data: auth, error: authError } = await supabase.auth.getUser(authorization.slice(7))
    if (authError || !auth.user) return res.status(401).json({ error: 'Sign in to open private files.' })

    if (uploading) {
      const { data: profile, error } = await supabase.from('profiles').select('role').eq('id', auth.user.id).maybeSingle()
      if (error) throw error
      if (profile?.role !== 'admin' || match[1] !== auth.user.id) {
        return res.status(403).json({ error: 'Only admins can upload files.' })
      }
    } else {
      const { data: allowed, error } = await supabase.rpc('blackmed_can_read_r2', { media_kind: bucket, object_path: path })
      if (error) throw error
      if (!allowed) return res.status(403).json({ error: 'This file is unavailable to your account.' })
    }

    const signer = new AwsClient({
      accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, region: 'auto', service: 's3',
    })
    const url = new URL('https://' + R2_ACCOUNT_ID + '.r2.cloudflarestorage.com/blackmed-media/' + bucket + '/' + path)
    url.searchParams.set('X-Amz-Expires', uploading ? '300' : '60')
    const headers = uploading ? { 'Content-Type': type, 'If-None-Match': '*' } : undefined
    const signed = await signer.sign(url, {
      method: uploading ? 'PUT' : 'GET',
      headers: uploading ? { ...headers, 'Content-Length': String(size) } : undefined,
      aws: { signQuery: true, allHeaders: true },
    })
    return res.status(200).json({ url: signed.url, ...(headers && { headers }) })
  } catch {
    return res.status(502).json({ error: 'Could not prepare the private file. Try again.' })
  }
}
