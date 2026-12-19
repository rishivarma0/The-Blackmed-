import test from 'node:test'
import assert from 'node:assert/strict'
import initSqlJs from 'sql.js'
import { ankiFixture } from './ankiFixtures.mjs'
import { openCollection } from '../src/lib/ankiCollection.js'
import { renderClozes, renderTemplate, convertNote, decodeMedia } from '../src/lib/ankiFormat.js'

test('renders individual, repeated, hinted and nested clozes without revealing the active answer', () => {
 const text='{{c1::answer::hint}} {{c1::again}} {{c2::other}}'
 assert.equal(renderClozes(text,1,false),'<mark>[hint]</mark> <mark>[…]</mark> other')
 assert.equal(renderClozes(text,2,false),'answer again <mark>[…]</mark>')
 assert.equal(renderClozes('{{c1::outer {{c2::inner}}}}',1,true),'<mark>outer inner</mark>')
 assert.throws(()=>renderClozes('{{c1::broken',1,false))
})
test('handles basic templates and rejects image-occlusion masks', () => {
 assert.equal(renderTemplate('{{#Front}}<b>{{Front}}</b>{{/Front}}{{^Back}}Empty{{/Back}}',{Front:'Yes',Back:''}),'<b>Yes</b>Empty')
 assert.throws(()=>convertNote({flds:'x'},{name:'Image Occlusion Enhanced',type:1},0),/occlusion/)
 assert.throws(()=>convertNote({flds:'x'},{name:'IO-one by one (sample)',type:1},0),/occlusion/)
 assert.throws(()=>decodeMedia(new TextEncoder().encode('{"0":"../evil.png"}'),false))
})
for(const modern of [false,true]) test(`reads ${modern?'modern zstd/schema18/protobuf':'legacy SQLite/JSON'} APKG and images`,async()=>{
 const collection=await openCollection(new Blob([await ankiFixture(modern)]),await initSqlJs())
 try {
  assert.equal(collection.total,2); assert.equal(collection.mediaCount,2)
  const [first,second]=collection.batch(0)
  assert.equal(first.id,'201'); assert.equal(first.cloze,1); assert.equal(second.cloze,2)
  assert.ok(!first.front.includes('hidden answer')); assert.ok(first.back.includes('hidden answer'))
  assert.ok(!second.front.includes('other answer'))
  assert.equal((await collection.media('diagram.png'))[0],137)
  await assert.rejects(collection.media('missing.png'),/Missing image/)
 } finally { await collection.close() }
})
