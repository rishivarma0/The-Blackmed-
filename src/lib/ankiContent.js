import DOMPurify from 'dompurify'

export const ANKI_TAGS = ['div','span','p','br','b','strong','i','em','u','s','sub','sup','mark','ul','ol','li','table','thead','tbody','tr','td','th','hr','section','details','summary','blockquote','h1','h2','h3','h4','img']
export function ankiContent(html) {
  if (html.length > 150000) throw new Error('Card markup exceeds 150,000 characters.')
  const fragment = DOMPurify.sanitize(html, { ALLOWED_TAGS: ANKI_TAGS, ALLOWED_ATTR: ['src','alt'], RETURN_DOM_FRAGMENT: true, ALLOW_DATA_ATTR: false })
  const media = new Set(); let count = 0
  function parse(node) {
    if (++count > 3000) throw new Error('Card layout is too complex.')
    if (node.nodeType === 3) return { text: node.textContent.replace(/\[sound:[^\]]+\]/g, '[audio omitted]') }
    if (node.nodeType !== 1) return null
    const tag = node.tagName.toLowerCase()
    if (tag === 'img') {
      let name = node.getAttribute('src') || ''
      try { name = decodeURIComponent(name) } catch { /* literal filenames remain valid */ }
      if (!name || /[\\/\u0000]/.test(name) || /^(?:https?:|data:|javascript:)/i.test(name)) throw new Error('Card references a remote or unsupported image.')
      media.add(name.normalize('NFC'))
      return { image: name.normalize('NFC') }
    }
    return { tag, children: [...node.childNodes].map(parse).filter(Boolean) }
  }
  const nodes = [...fragment.childNodes].map(parse).filter(Boolean)
  if (JSON.stringify(nodes).length > 150000) throw new Error('Card content exceeds the storage limit.')
  return { nodes, media: [...media], text: fragment.textContent.trim() }
}
