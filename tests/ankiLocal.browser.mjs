// Optional read-only QA against an owner's local APKG. Never uploads its contents.
import { chromium } from 'playwright-core'
if (!process.env.APKG_FILE) throw new Error('Set APKG_FILE to a local deck path.')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true, args: ['--no-sandbox'] })
try {
 const page = await browser.newPage()
 await page.goto(process.env.SMOKE_URL || 'http://127.0.0.1:5178')
 await page.evaluate(() => { const input=document.createElement('input'); input.type='file'; input.id='anki-local-qa'; document.body.append(input) })
 await page.locator('#anki-local-qa').setInputFiles(process.env.APKG_FILE)
 const result = await page.evaluate(async () => {
  const {ankiReader}=await import('/src/lib/ankiClient.js')
  const {ankiContent}=await import('/src/lib/ankiContent.js')
  const reader=ankiReader(), stats={sampled:0,cloze:0,basic:0,errors:{},decodedImages:0}
  try {
   const info=await reader.call('open',{file:document.querySelector('#anki-local-qa').files[0]})
   const names=new Set()
   for(let offset=0;offset<Math.min(250,info.total);offset+=25) {
    for(const card of await reader.call('batch',{offset})) {
     stats.sampled++
     try {
      if(card.error)throw new Error(card.error)
      stats[card.kind]++
      for(const name of [...ankiContent(card.front).media,...ankiContent(card.back).media]) names.add(name)
     }catch(e){stats.errors[e.message]=(stats.errors[e.message]||0)+1}
    }
   }
   for(const name of [...names].slice(0,5)) {
    try {
     const bytes=await reader.call('media',{name})
     const bitmap=await createImageBitmap(new Blob([bytes])); bitmap.close(); stats.decodedImages++
    }catch(e){stats.errors[e.message]=(stats.errors[e.message]||0)+1}
   }
   return {...info,...stats}
  }finally{reader.close()}
 })
 console.log(JSON.stringify(result))
} finally { await browser.close() }
