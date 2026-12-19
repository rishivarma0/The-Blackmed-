import assert from 'node:assert/strict'
import { test } from 'node:test'
import handler from '../api/private-media.js'

const userId = '00000000-0000-0000-0000-000000000001'
const otherId = '00000000-0000-0000-0000-000000000002'
const filename = '87654321-1234-4567-8910-000000000001.pdf'
const media = { bucket: 'blackmed-resources', path: userId + '/' + filename, size: 1024 }

test('issues constrained, short-lived R2 URLs after checking auth and file access', async context => {
  const fakeConfig = {
    R2_ACCOUNT_ID: 'a'.repeat(32),
    R2_ACCESS_KEY_ID: 'test-access',
    R2_SECRET_ACCESS_KEY: 'test-secret',
    VITE_SUPABASE_URL: 'https://example.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  }
  const prior = Object.fromEntries(Object.keys(fakeConfig).map(key => [key, process.env[key]]))
  Object.assign(process.env, fakeConfig)
  context.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  let role = 'admin'
  let allowed = false
  context.mock.method(globalThis, 'fetch', async (input, options) => {
    const path = new URL(typeof input === 'string' ? input : input.url).pathname
    if (path === '/auth/v1/user') return Response.json({ id: userId, aud: 'authenticated', role: 'authenticated' })
    if (path === '/rest/v1/profiles') return Response.json([{ role }])
    if (path === '/rest/v1/rpc/blackmed_can_read_r2') {
      assert.deepEqual(JSON.parse(options.body), { media_kind: media.bucket, object_path: media.path })
      return Response.json(allowed)
    }
    assert.fail('Unexpected fetch to ' + path)
  })

  async function request(body, headers = { authorization: 'Bearer test-token' }) {
    const response = {
      headers: {},
      setHeader(key, value) { this.headers[key] = value },
      status(code) { this.code = code; return this },
      json(value) { this.body = value },
    }
    await handler({ method: 'POST', body, headers }, response)
    assert.equal(response.headers['Cache-Control'], 'private, no-store')
    return response
  }

  assert.equal((await request({ ...media, operation: 'download' }, {})).code, 401)
  assert.equal((await request({ ...media, operation: 'upload', size: 41 * 1024 * 1024 })).code, 400)
  assert.equal((await request({ ...media, operation: 'upload', path: otherId + '/' + filename })).code, 403)
  const upload = await request({ ...media, operation: 'upload' })
  assert.equal(upload.code, 200)
  assert.deepEqual(upload.body.headers, { 'Content-Type': 'application/pdf', 'If-None-Match': '*' })
  const signed = new URL(upload.body.url)
  assert.equal(signed.hostname, fakeConfig.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com')
  assert.equal(signed.pathname, '/blackmed-media/' + media.bucket + '/' + media.path)
  assert.equal(signed.searchParams.get('X-Amz-Expires'), '300')
  assert.equal(signed.searchParams.get('X-Amz-SignedHeaders'), 'content-length;content-type;host;if-none-match')
  assert.ok(signed.searchParams.has('X-Amz-Signature'))
  assert.equal((await request({ ...media, bucket: 'blackmed-qbank-sources', operation: 'upload', size: 100 * 1024 * 1024 })).code, 200)
  assert.equal((await request({ ...media, bucket: 'blackmed-qbank-sources', operation: 'upload', size: 101 * 1024 * 1024 })).code, 400)

  role = 'student'
  assert.equal((await request({ ...media, operation: 'upload' })).code, 403)
  assert.equal((await request({ ...media, operation: 'download' })).code, 403)
  allowed = true
  const download = await request({ ...media, operation: 'download' })
  assert.equal(download.code, 200)
  assert.equal(new URL(download.body.url).searchParams.get('X-Amz-Expires'), '60')
  assert.equal(download.body.headers, undefined)
})
