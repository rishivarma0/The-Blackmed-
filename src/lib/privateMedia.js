import { supabase } from './supabase'
import { uploadLargePdf } from './resumableUpload'

const r2Enabled = import.meta.env.VITE_R2_ENABLED === 'true'
const standardLimit = 6 * 1024 * 1024

async function prepareR2(operation, bucket, path, size) {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Sign in to open private files.')
  const reply = await fetch('/api/private-media', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ operation, bucket, path, size }),
  })
  if (!reply.ok) throw new Error('Could not prepare private storage.')
  const result = await reply.json()
  if (!result.url) throw new Error('Private file URL unavailable.')
  return result
}

export async function uploadPrivateMedia(bucket, path, file, { contentType = file.type, onProgress, allowExisting, forceR2 = false } = {}) {
  if (!r2Enabled && !forceR2 && bucket !== 'blackmed-qbank-sources') {
    if (bucket === 'blackmed-resources' && file.size > standardLimit) {
      await uploadLargePdf(file, bucket, path, onProgress)
    } else {
      const storage = supabase.storage.from(bucket)
      const { error } = await storage.upload(path, file, { contentType, cacheControl: '0', upsert: false })
      if (error) {
        if (!allowExisting || (await storage.info(path)).error) throw error
      }
    }
    return null
  }

  const { url, headers } = await prepareR2('upload', bucket, path, file.size)
  await new Promise((resolve, reject) => {
    const upload = new XMLHttpRequest()
    upload.open('PUT', url)
    upload.timeout = 300000
    for (const [name, value] of Object.entries(headers)) upload.setRequestHeader(name, value)
    if (onProgress) upload.upload.onprogress = event => onProgress(event.loaded, event.total)
    const fail = () => reject(new Error('Could not upload the file to private storage.'))
    upload.onload = () => {
      if ((upload.status >= 200 && upload.status < 300) || (allowExisting && upload.status === 412)) resolve()
      else fail()
    }
    upload.onerror = upload.ontimeout = upload.onabort = fail
    upload.send(file)
  })
  return 'r2'
}

export async function privateFileUrl(bucket, path, backend) {
  if (backend === 'r2') return (await prepareR2('download', bucket, path)).url
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 60)
  if (error || !data?.signedUrl) throw error ?? new Error('Private file link unavailable.')
  return data.signedUrl
}

export async function downloadPrivateImage(bucket, image) {
  if (image.backend === 'r2') {
    const response = await fetch(await privateFileUrl(bucket, image.path, image.backend))
    if (!response.ok) throw new Error('Could not load the private image.')
    return response.blob()
  }
  const { data, error } = await supabase.storage.from(bucket).download(image.path)
  if (error) throw error
  return data
}
