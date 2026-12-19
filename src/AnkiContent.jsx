import { createElement } from 'react'
import { QuestionImage } from './QuestionContent'
import { FLASHCARD_MEDIA_BUCKET } from './lib/flashcards'
const tags = new Set(['div','span','p','br','b','strong','i','em','u','s','sub','sup','mark','ul','ol','li','table','thead','tbody','tr','td','th','hr','section','details','summary','blockquote','h1','h2','h3','h4'])

export default function AnkiContent({ nodes, assets = {}, files }) {
  let count = 0
  function render(node, index, depth = 0) {
    if (++count > 3000 || depth > 40) return null
    if (typeof node?.text === 'string') return node.text
    if (node?.image) {
      const image = assets[node.image]
      return image ? <QuestionImage key={index} image={image} bucket={FLASHCARD_MEDIA_BUCKET} localFile={files?.get(node.image)} /> : <span key={index}>[Missing image: {node.image}]</span>
    }
    if (!tags.has(node?.tag)) return null
    return createElement(node.tag, { key: index }, ...(['br','hr'].includes(node.tag) ? [] : (node.children || []).map((child, i) => render(child, i, depth + 1))))
  }
  return <div className="anki-content">{Array.isArray(nodes) ? nodes.map((node, i) => render(node, i)) : null}</div>
}
