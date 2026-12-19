import test from 'node:test'
import assert from 'node:assert/strict'
import handler, { PART_BYTES } from '../api/apkg-upload.js'

test('signs bounded 3 GiB multipart uploads and verifies every part before completing', async t => {
  const config = { R2_ACCOUNT_ID: 'a'.repeat(32), R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test', VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'test' }
  const previous = Object.fromEntries(Object.keys(config).map(k => [k, process.env[k]]))
  Object.assign(process.env, config)
  t.after(() => { for (const k of Object.keys(config)) previous[k] === undefined ? delete process.env[k] : process.env[k] = previous[k] })
  const owner = '00000000-0000-0000-0000-000000000001', id = '00000000-0000-0000-0000-000000000002'
  const job = { id, created_by: owner, size: 3 * 1024 ** 3, status: 'pending', upload_id: null }
  let role = 'admin', completeParts = false, completed = false
  t.mock.method(globalThis, 'fetch', async (input, opts) => {
    const request = input instanceof Request ? input : new Request(input, opts)
    const url = new URL(request.url)
    if (url.pathname === '/auth/v1/user') return Response.json({ id: owner })
    if (url.pathname === '/rest/v1/profiles') return Response.json({ role })
    if (url.pathname === '/rest/v1/apkg_uploads') {
      if (request.method === 'PATCH') Object.assign(job, await request.json())
      return Response.json(job)
    }
    assert.equal(url.hostname, config.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com')
    assert.ok(url.pathname.endsWith(`/blackmed-apkg/${owner}/${id}.apkg`))
    if (request.method === 'HEAD') return new Response(null, { status: completed ? 200 : 404, headers: { 'content-length': String(job.size) } })
    if (request.method === 'POST' && url.searchParams.has('uploads')) return new Response('<InitiateMultipartUploadResult><UploadId>test-upload</UploadId></InitiateMultipartUploadResult>')
    if (request.method === 'GET') return new Response('<ListPartsResult>' + Array.from({ length: completeParts ? 96 : 1 }, (_, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>&quot;part-${i}&quot;</ETag><Size>${PART_BYTES}</Size></Part>`).join('') + '</ListPartsResult>')
    if (request.method === 'POST') { completed = true; assert.ok((await request.text()).includes('<PartNumber>96</PartNumber>')); return new Response('<CompleteMultipartUploadResult/>') }
    assert.fail('Unexpected request')
  })
  async function call(operation, part, authorization = 'Bearer test-token') {
    const res = { setHeader() {}, status(code) { this.code = code; return this }, json(value) { this.body = value } }
    await handler({ method: 'POST', headers: { authorization }, body: { id, operation, part } }, res)
    return res
  }
  assert.equal((await call('start', null, '')).code, 401)
  role = 'student'; assert.equal((await call('start')).code, 403); role = 'admin'
  assert.equal((await call('start')).body.parts.length, 1)
  assert.equal(job.upload_id, 'test-upload')
  assert.equal((await call('part', 97)).code, 400)
  const part = new URL((await call('part', 96)).body.url)
  assert.equal(part.searchParams.get('partNumber'), '96')
  assert.equal(part.searchParams.get('X-Amz-SignedHeaders'), 'content-length;host')
  assert.equal((await call('complete')).code, 409)
  completeParts = true
  assert.equal((await call('complete')).body.uploaded, true)
  assert.equal(job.status, 'uploaded')
  assert.equal((await call('download')).code, 200)
})
