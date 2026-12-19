import initSqlJs from 'sql.js'
import { zipSync, strToU8 } from 'fflate'
import { zstdCompressSync } from 'node:zlib'
const varint = value => { const out=[]; do { out.push((value & 127) | (value > 127 ? 128 : 0)); value=Math.floor(value/128) } while(value); return out }
const field = (number, value) => { const bytes=typeof value==='string' ? strToU8(value) : value; return [...varint(number*8+2),...varint(bytes.length),...bytes] }
const image = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2AAAAABJRU5ErkJggg==','base64'))
export async function ankiFixture(modern = false) {
 const SQL=await initSqlJs(); const db=new SQL.Database()
 db.run('create table notes(id integer,mid integer,guid text,flds text,tags text); create table cards(id integer,nid integer,ord integer)')
 const qfmt='{{cloze:Text}}', afmt='{{cloze:Text}}<hr>{{Back Extra}}'
 if(modern) {
  db.run('create table notetypes(id integer,name text,config blob);create table fields(ntid integer,ord integer,name text);create table templates(ntid integer,ord integer,config blob)')
 db.run('insert into notetypes values(1,?,?)',['Sample Cloze',Uint8Array.from([8,1])])
  db.run("insert into fields values(1,0,'Text'),(1,1,'Back Extra')")
  db.run('insert into templates values(1,0,?)',[Uint8Array.from([...field(1,qfmt),...field(2,afmt)])])
 } else {
  db.run('create table col(models text)')
 db.run('insert into col values(?)',[JSON.stringify({1:{name:'Sample Cloze',type:1,flds:[{name:'Text'},{name:'Back Extra'}],tmpls:[{qfmt,afmt}]}})])
 }
 db.run('insert into notes values(101,1,?,?,?)',['note-guid','Sample {{c1::hidden answer::hint}} and {{c2::other answer}} <img src="diagram.png">\x1fExtra explanation <img src="answer.png"><script>window.ankiPwned=true</script>',' Imported::Example '])
 db.run('insert into cards values(201,101,0),(202,101,1)')
 const bytes=db.export(); db.close()
 let media=strToU8(JSON.stringify({0:'diagram.png',1:'answer.png'}))
 if(modern) media=Uint8Array.from([...field(1,Uint8Array.from(field(1,'diagram.png'))),...field(1,Uint8Array.from(field(1,'answer.png')))])
 return zipSync({ [modern?'collection.anki21b':'collection.anki2']: modern?zstdCompressSync(bytes):bytes,
  media: modern?zstdCompressSync(media):media, '0':modern?zstdCompressSync(image):image, '1':modern?zstdCompressSync(image):image })
}
