export function ankiReader() {
  const worker = new Worker(new URL('./anki.worker.js', import.meta.url), { type: 'module' })
  let next = 0
  const pending = new Map()
  worker.onmessage = ({ data }) => {
    const promise = pending.get(data.id); pending.delete(data.id)
    if (data.error) promise?.reject(new Error(data.error)); else promise?.resolve(data.value)
  }
  worker.onerror = error => { for (const p of pending.values()) p.reject(new Error(error.message)); pending.clear() }
  return {
    call(action, args = {}) { return new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); worker.postMessage({ id, action, ...args }) }) },
    close() { worker.terminate(); for (const p of pending.values()) p.reject(new Error('Anki reader closed.')); pending.clear() },
  }
}
