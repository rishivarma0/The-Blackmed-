import { ZipReader, BlobReader } from '@zip.js/zip.js'
import { Decompress } from 'fzstd'
import { decodeMedia, protobuf, protoText, convertNote } from './ankiFormat.js'

export async function readEntry(entry, limit) {
  if (!entry || entry.encrypted || entry.uncompressedSize > limit) throw new Error('Missing, encrypted or oversized Anki archive entry.')
  const chunks = []; let size = 0
  await entry.getData(new WritableStream({ write(chunk) { size += chunk.length; if (size > limit) throw new Error('Anki entry exceeds the memory limit.'); chunks.push(chunk) } }))
  const bytes = new Uint8Array(size); let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  // Modern Anki uses zstd inside ordinary ZIP entries.
  if (bytes[0] !== 0x28 || bytes[1] !== 0xb5 || bytes[2] !== 0x2f || bytes[3] !== 0xfd) return bytes
  const decoded = []; let total = 0
  const decoder = new Decompress(chunk => { total += chunk.length; if (total > limit) throw new Error('Expanded Anki entry exceeds the memory limit.'); decoded.push(chunk) })
  for (let start = 0; start < bytes.length; start += 65536) decoder.push(bytes.subarray(start, start + 65536), start + 65536 >= bytes.length)
  const result = new Uint8Array(total); offset = 0
  for (const chunk of decoded) { result.set(chunk, offset); offset += chunk.length }
  return result
}

const rows = (db, sql, params = []) => {
  const stmt = db.prepare(sql); stmt.bind(params); const output = []
  try { while (stmt.step()) output.push(stmt.getAsObject()) } finally { stmt.free() }
  return output
}

export async function openCollection(file, SQL) {
  const zip = new ZipReader(new BlobReader(file), { useWebWorkers: false })
  let db
  try {
    const entries = new Map((await zip.getEntries()).map(e => [e.filename, e]))
    const name = ['collection.anki21b', 'collection.anki21', 'collection.anki2'].find(n => entries.has(n))
    const bytes = await readEntry(entries.get(name), 256 * 1024 ** 2)
    if (new TextDecoder().decode(bytes.subarray(0, 15)) !== 'SQLite format 3') throw new Error('Invalid Anki SQLite collection.')
    db = new SQL.Database(bytes)
    const schema = rows(db, "select name from sqlite_master where type='table'").map(r => r.name)
    if (!['notes', 'cards'].every(t => schema.includes(t))) throw new Error('Missing Anki notes or cards table.')
    const models = new Map()
    if (schema.includes('notetypes')) {
      for (const model of rows(db, 'select id,name,config from notetypes')) {
        const config = protobuf(model.config)
        models.set(String(model.id), { name: model.name, type: config.get(1)?.[0] || 0, stockKind: config.get(9)?.[0],
          fields: rows(db, 'select name from fields where ntid=? order by ord', [model.id]).map(f => f.name),
          templates: rows(db, 'select config from templates where ntid=? order by ord', [model.id]).map(t => {
            const fields = protobuf(t.config); return { qfmt: protoText(fields, 1), afmt: protoText(fields, 2) }
          }) })
      }
    } else {
      const legacy = JSON.parse(rows(db, 'select models from col')[0]?.models || '{}')
      for (const [id, m] of Object.entries(legacy)) models.set(id, { name: m.name, type: m.type, fields: m.flds.map(f => f.name), templates: m.tmpls })
    }
    const media = decodeMedia(await readEntry(entries.get('media'), 32 * 1024 ** 2), name === 'collection.anki21b')
    const total = rows(db, 'select count(*) as count from cards')[0].count
    if (total > 250000) throw new Error('This import exceeds 250,000 cards. Export a smaller deck.')
    return {
      total, modelNames: [...models.values()].map(m => m.name), mediaCount: media.size,
      batch(offset, count = 25) {
        return rows(db, 'select c.id,c.ord,n.flds,n.tags,n.mid,n.guid from cards c join notes n on c.nid=n.id order by c.id limit ? offset ?', [count, offset]).map(note => {
          try {
            const model = models.get(String(note.mid)); if (!model) throw new Error('Unknown note type.')
            return { id: String(note.id), tags: note.tags, model: model.name, ...convertNote(note, model, note.ord) }
          } catch (e) { return { id: String(note.id), error: e.message } }
        })
      },
      async media(name) {
        const key = media.get(name.normalize('NFC'))
        if (key == null) throw new Error(`Missing image: ${name}`)
        return readEntry(entries.get(key), 4 * 1024 ** 2)
      },
      async close() { db.close(); await zip.close() },
    }
  } catch (error) { db?.close(); await zip.close(); throw error }
}
