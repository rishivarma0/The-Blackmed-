import initSqlJs from 'sql.js'
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import { openCollection } from './ankiCollection.js'
let collection
self.onmessage = async ({ data: { id, action, file, offset, name } }) => {
  try {
    let value
    if (action === 'open') {
      await collection?.close()
      collection = await openCollection(file, await initSqlJs({ locateFile: () => wasmUrl }))
      value = { total: collection.total, modelNames: collection.modelNames, mediaCount: collection.mediaCount }
    } else if (action === 'batch') value = collection.batch(offset)
    else if (action === 'media') value = await collection.media(name)
    else if (action === 'close') { await collection?.close(); collection = null }
    self.postMessage({ id, value })
  } catch (error) { self.postMessage({ id, error: error.message }) }
}
