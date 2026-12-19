import { Upload } from 'tus-js-client'
import { supabase } from './supabase'

export async function uploadLargePdf(file, bucket, path, onProgress) {
  const { data, error } = await supabase.auth.getSession()
  if (error || !data.session) throw new Error('Sign in again before uploading.')

  const endpoint = new URL(import.meta.env.VITE_SUPABASE_URL)
  const hostedProject = endpoint.hostname.match(/^([a-z0-9]+)\.supabase\.co$/)
  if (hostedProject) endpoint.hostname = hostedProject[1] + '.storage.supabase.co'
  endpoint.pathname = '/storage/v1/upload/resumable'
  endpoint.search = ''
  endpoint.hash = ''

  await new Promise((resolve, reject) => {
    const upload = new Upload(file, {
      endpoint: endpoint.href,
      headers: {
        authorization: 'Bearer ' + data.session.access_token,
        apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      },
      metadata: { bucketName: bucket, objectName: path, contentType: 'application/pdf', cacheControl: '0' },
      chunkSize: 6 * 1024 * 1024,
      retryDelays: [0, 1000, 3000, 5000, 10000],
      uploadDataDuringCreation: true,
      storeFingerprintForResuming: false,
      onProgress,
      onError: reject,
      onSuccess: resolve,
    })
    upload.start()
  })
}
