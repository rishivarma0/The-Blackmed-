// Minimal protobuf wire reader for Anki's documented storage metadata.
export function protobuf(bytes) {
  const fields = new Map(); let offset = 0
  function variable() {
    let value = 0, shift = 0
    for (let i = 0; i < 10; i++) {
      if (offset >= bytes.length) throw new Error('Truncated Anki metadata.')
      const byte = bytes[offset++]; value += (byte & 127) * 2 ** shift
      if (!(byte & 128)) return value
      shift += 7
    }
    throw new Error('Invalid Anki metadata.')
  }
  while (offset < bytes.length) {
    const key = variable(), number = Math.floor(key / 8), wire = key % 8
    let value
    if (wire === 0) value = variable()
    else if (wire === 2) { const length = variable(); if (offset + length > bytes.length) throw new Error('Truncated metadata.'); value = bytes.subarray(offset, offset += length) }
    else if (wire === 1 || wire === 5) { offset += wire === 1 ? 8 : 4; if (offset > bytes.length) throw new Error('Truncated metadata.'); continue }
    else throw new Error('Unsupported Anki metadata wire format.')
    fields.set(number, [...(fields.get(number) || []), value])
  }
  return fields
}
export const protoText = (fields, number) => new TextDecoder().decode(fields.get(number)?.[0] || new Uint8Array())

export function decodeMedia(bytes, modern) {
  const map = new Map()
  const add = (name, key) => {
    if (!name || /[\\/\u0000]/.test(name) || !/^\d+$/.test(String(key)) || map.has(name.normalize('NFC'))) throw new Error('Invalid or duplicate Anki media filename.')
    map.set(name.normalize('NFC'), String(key))
  }
  if (modern) {
    for (const [index, entry] of (protobuf(bytes).get(1) || []).entries()) {
      const fields = protobuf(entry)
      add(protoText(fields, 1), fields.get(255)?.[0] ?? index)
    }
  } else {
    const object = JSON.parse(new TextDecoder().decode(bytes))
    for (const [key, name] of Object.entries(object)) { if (typeof name !== 'string') throw new Error('Invalid media map.'); add(name, key) }
  }
  return map
}

export function clozeNumbers(text) {
  return [...new Set([...text.matchAll(/\{\{c(\d+)::/gi)].map(m => Number(m[1])))].filter(n => n > 0).sort((a, b) => a - b)
}

// Parse balanced clozes, including nested deletions and repeated cN occurrences.
export function renderClozes(text, active, revealed, depth = 0) {
  if (depth > 30) throw new Error('Cloze nesting is too deep.')
  let output = '', cursor = 0
  const start = /\{\{c(\d+)::/gi
  let match
  while ((match = start.exec(text))) {
    output += text.slice(cursor, match.index)
    let end = start.lastIndex, level = 1
    for (; end < text.length && level; end++) {
      if (text.slice(end, end + 2) === '{{') { level++; end++ }
      else if (text.slice(end, end + 2) === '}}') { level--; if (level) end++ }
    }
    if (level) throw new Error('Unclosed cloze deletion.')
    const body = text.slice(start.lastIndex, end - 1)
    // Split hint only at the current nesting level.
    let split = -1, nesting = 0
    for (let i = 0; i < body.length - 1; i++) {
      if (body.slice(i, i + 2) === '{{') { nesting++; i++ }
      else if (body.slice(i, i + 2) === '}}') { nesting--; i++ }
      else if (!nesting && body.slice(i, i + 2) === '::') { split = i; break }
    }
    const answer = split < 0 ? body : body.slice(0, split), hint = split < 0 ? '…' : body.slice(split + 2)
    const content = Number(match[1]) === active && !revealed ? `[${hint}]` : renderClozes(answer, active, revealed, depth + 1)
    output += Number(match[1]) === active ? `<mark>${content}</mark>` : content
    cursor = end + 1; start.lastIndex = cursor
  }
  return output + text.slice(cursor)
}

export function renderTemplate(template, fields, front = '') {
  let result = template
  // Resolve innermost positive/negative field conditionals without executing template scripts.
  for (let pass = 0; pass < 30; pass++) {
    const next = result.replace(/\{\{([#^])([^{}]+)\}\}((?:(?!\{\{[#^])[\s\S])*?)\{\{\/\2\}\}/g,
      (_, kind, name, body) => (Boolean(fields[name]?.replace(/<[^>]*>/g, '').trim() || /<img\b/i.test(fields[name] || '')) === (kind === '#')) ? body : '')
    if (next === result) break
    result = next
  }
  return result.replace(/\{\{([^{}]+)\}\}/g, (_, expression) => {
    if (expression === 'FrontSide') return front
    const pieces = expression.split(':'); const name = pieces.pop()
    if (!Object.hasOwn(fields, name)) return ''
    if (pieces.some(p => !['text', 'cloze', 'type', 'hint'].includes(p))) throw new Error(`Unsupported template filter: ${expression}`)
    return pieces.includes('text') ? fields[name].replace(/<[^>]*>/g, '') : fields[name]
  })
}

export function convertNote(note, model, ordinal) {
  if (/image.?occlusion|^io(?:\b|[-_])/i.test(model.name) || model.stockKind === 6) throw new Error('Image occlusion masks require a dedicated renderer.')
  const values = note.flds.split('\x1f')
  const fields = Object.fromEntries(model.fields.map((field, i) => [field, values[i] || '']))
  const cloze = model.type === 1
  if (cloze) {
    const names = [...(model.templates[0]?.qfmt || '').matchAll(/\{\{cloze:([^{}]+)\}\}/g)].map(m => m[1])
    const primary = names.length ? names : model.fields.filter(f => clozeNumbers(fields[f]).length)
    if (!primary.length) throw new Error('No cloze field found.')
    const text = primary.map(f => fields[f] || '').join('<br>')
    if (!clozeNumbers(text).includes(ordinal + 1)) throw new Error('This card has no matching cloze deletion.')
    const extra = model.fields.filter(f => !primary.includes(f) && !/^(one by one|tags|ankihub.*|note id)$/i.test(f) && fields[f].trim())
      .map(f => `<section><strong>${f.replace(/[<>&]/g, '')}</strong><div>${fields[f]}</div></section>`).join('')
    return { front: renderClozes(text, ordinal + 1, false), back: renderClozes(text, ordinal + 1, true) + extra, kind: 'cloze', cloze: ordinal + 1 }
  }
  const template = model.templates[ordinal]
  if (!template) throw new Error('Missing card template.')
  const front = renderTemplate(template.qfmt, fields)
  return { front, back: renderTemplate(template.afmt, fields, front), kind: 'basic', cloze: null }
}
