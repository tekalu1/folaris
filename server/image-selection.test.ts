import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AppError } from './lib/errors'
import { pageImages, sourceUrls } from './providers/page-images'

vi.mock('node:dns/promises',()=>({default:{lookup:async()=>[{address:'93.184.216.34'}]}}))
const generated = vi.hoisted(()=>vi.fn())
const media = vi.hoisted(()=>vi.fn())
const browsed = vi.hoisted(()=>vi.fn())
vi.mock('./lib/media-command',()=>({mediaCommand:(command:string,args:string[])=>media(command,args)}))
const plan = vi.hoisted(()=>({way:'generate',asked:undefined as {theme?:string;facts?:number}|undefined,ids:[] as string[][]}))
const storyboard = vi.hoisted(()=>vi.fn())
vi.mock('./providers/index',()=>({getImage:()=>({name:'mock',generate:generated}),getBrowse:()=>({available:async()=>true,fetchImage:browsed}),getLlm:()=>({name:'mock',storyboard,imageWays:async(items:{id:string}[],_signal?:AbortSignal,about?:{theme?:string;facts?:number})=>{plan.asked=about;plan.ids.push(items.map(i=>i.id));return Object.fromEntries(items.map(i=>[i.id,{way:plan.way,en:'Ministry of Health Japan'}]))}})}))
// The MCP test below calls from inside a turn of the owner's, as the agent always does.
vi.mock('./chat/turn',()=>({runningTurns:()=>[{userId:'u-owner',projectId:'chat-photos',chatId:'c-photos',startedAt:1,signal:new AbortController().signal}]}))
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'shorts-select-'))
process.env.FOLARIS_DATA_DIR=dir
const {createProjectDir,saveArtifact,readArtifact}=await import('./artifacts/index')
const {normalizeBeatSpec}=await import('./artifacts/compose')
const {scenesToRemake}=await import('./artifacts/remake')
const {selectImage,generateImage,findImage}=await import('./tools/images')
const {splitBeats}=await import('./tools/beats')
const {searchMedia}=await import('./providers/media')
const {projectFile}=await import('./lib/paths')
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7X0AAAAASUVORK5CYII=','base64')
function madePng(width:number,height:number):Buffer{
 const chunk=(type:string,body:Buffer)=>{const head=Buffer.alloc(8);head.writeUInt32BE(body.length,0);head.write(type,4,'ascii')
  const crc=Buffer.alloc(4);crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4),body]))>>>0,0);return Buffer.concat([head,body,crc])}
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2
 return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',ihdr),
  chunk('IDAT',zlib.deflateSync(Buffer.alloc(height*(1+width*3)))),chunk('IEND',Buffer.alloc(0))])}
const photo=madePng(1400,2100)
const thumbnail=madePng(246,438)
beforeEach(()=>{media.mockImplementation(async(command:string,args:string[])=>{
  if(args.includes('--dump-single-json')) return JSON.stringify({entries:[{id:'kR8bT2xQw1z',title:'\u9d8f\u8089\u306e\u6e6f\u5f15\u304d・\u9d8f\u305f\u305f\u304d\u306e\u4f5c\u308a\u65b9',duration:300}]})
  if(command!=='yt-dlp') await fs.writeFile(args.at(-1)!,Buffer.from('mp4'))
  return ''
 })})
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();generated.mockReset();browsed.mockReset();media.mockReset();plan.way='generate';plan.asked=undefined;plan.ids=[]})
afterAll(async()=>{await fs.rm(dir,{recursive:true,force:true})})
async function project(id:string,theme='https://example.com/shop'){
 await createProjectDir(id,'u-owner')
 await saveArtifact(id,{kind:'brief',producedBy:{tool:'test'},body:{theme,title:'\u5e97',targetSec:30,voice:{provider:'mock'}}})
 await saveArtifact(id,{kind:'beats',producedBy:{tool:'test'},body:{beats:['b1','b2'].map(id=>normalizeBeatSpec({id,narration:'\u5e97\u5185\u306e\u7d39\u4ecb',asset:{query:'\u5e97\u5185'}}))}})
}
function network(){
 const fetch=vi.fn(async(url:string|URL)=>String(url).includes('/shop')?new Response('<img src="/interior.jpg" alt="\u5e97\u5185" width="800" height="600">'):new Response(png,{headers:{'Content-Type':'image/png'}}))
 vi.stubGlobal('fetch',fetch);return fetch
}

it('extracts full-sized source-page pictures and excludes icons, thumbnails, and duplicate sizes',()=>{
 const html='<img src="/logo.png" width="300"><img data-src="/a.jpg?a=1&amp;b=2" width="800" alt="\u5e97\u5185"><img src="/small.jpg" width="60"><img src="/a.jpg?a=1&amp;b=2" width="800"><meta property="og:image" content="/b.jpg">'
 expect(pageImages(html,'https://example.com/shop').map(x=>x.url)).toEqual(['https://example.com/a.jpg?a=1&b=2','https://example.com/b.jpg'])
 expect(sourceUrls('\u304a\u5e97 https://example.com/shop\n\u7d39\u4ecb')).toEqual(['https://example.com/shop'])
})
it('allows a page or exact image URL, and keeps selected pictures across query edits',async()=>{
 await project('manual');network()
 const [candidate]=await searchMedia('manual','https://example.com/shop','image')
 await selectImage({projectId:'manual'},{beatIds:['b1','b2'],candidateId:candidate.id})
 const assets=(await readArtifact('manual','assets'))!.body
 expect(assets.items.b1).toMatchObject({sourceUrl:'https://example.com/shop',selectedByUser:true,status:'ready'})
 expect(await fs.readFile(projectFile('manual',assets.items.b1.file))).toEqual(png)
 expect(assets.items.b1.file).not.toBe(assets.items.b2.file)
 const beats=(await readArtifact('manual','beats'))!.body.beats.map(b=>({...b,asset:{query:'\u5225\u306e\u6307\u793a'}}))
 expect(scenesToRemake({beats:{body:{beats}},assets:{body:assets}} as never).filter(s=>s.picture)).toEqual([])
 await expect(selectImage({projectId:'manual'},{beatIds:['missing'],candidateId:candidate.id})).rejects.toThrow()
 await project('other')
 await expect(selectImage({projectId:'other'},{beatIds:['b1'],candidateId:candidate.id})).rejects.toThrow()
 await selectImage({projectId:'manual'},{beatIds:['b1'],url:'https://example.com/exact.png'})
 expect((await readArtifact('manual','assets'))!.body.items.b1.sourceUrl).toBe('https://example.com/exact.png')
 // Replacing one of two selected pictures must not break the other scene.
 expect(await fs.readFile(projectFile('manual',assets.items.b2.file))).toEqual(png)
})
it('prefers supplied page photos for automatic scenes, without stock-search or generated substitutes',async()=>{
 await project('auto');const fetch=network()
 await generateImage({projectId:'auto'},{})
 expect(Object.values((await readArtifact('auto','assets'))!.body.items)).toHaveLength(2)
 expect(fetch.mock.calls.map(x=>String(x[0]))).toEqual(['https://example.com/shop','https://example.com/interior.jpg','https://example.com/interior.jpg'])
 expect(generated).not.toHaveBeenCalled()
})
it('honors an explicit AI generation request',async()=>{
 await project('draw','\u304a\u5e97')
 generated.mockImplementation(async(_req:{query:string},file:string)=>{await fs.writeFile(file,png);return{model:'mock'}})
 await generateImage({projectId:'draw'},{beatIds:['b1'],way:'generate'})
 expect(generated).toHaveBeenCalledOnce()
 const drawn=(await readArtifact('draw','assets'))!.body.items.b1
 expect(drawn.source).toBe('generated')
 // The whole question that produced this file, so a picture that missed its
 // scene can be told apart from an instruction that was never going to work.
 expect(drawn.promptUsed).toContain('\u5e97\u5185')
 expect(drawn.promptUsed).toContain('\u304a\u5e97')
 expect(drawn.promptUsed).toContain('\u5e97\u5185\u306e\u7d39\u4ecb')
})
it('does not replace an inaccessible named page with unrelated photos',async()=>{
 await project('missing-page');vi.stubGlobal('fetch',vi.fn(async()=>new Response('<html>No images</html>')))
 await generateImage({projectId:'missing-page'},{beatIds:['b1']})
 expect((await readArtifact('missing-page','assets'))!.body.items.b1.status).toBe('error')
 expect(generated).not.toHaveBeenCalled()
})
it('draws one picture per sentence and shows it in every scene of that sentence',async()=>{
 await createProjectDir('per-sentence','u-owner')
 await saveArtifact('per-sentence',{kind:'brief',producedBy:{tool:'test'},body:{theme:'\u9ce5\u523a\u3057\u304c\u5371\u967a\u306a\u7406\u7531',title:'\u9ce5\u523a\u3057',targetSec:30,voice:{provider:'mock'}}})
 const spec=(id:string,narration:string,query:string,sentenceId?:string)=>normalizeBeatSpec({id,narration,asset:{query},sentenceId})
 await saveArtifact('per-sentence',{kind:'beats',producedBy:{tool:'test'},body:{beats:[
  spec('b1','\u9ce5\u523a\u3057\u3067\u98df\u4e2d\u6bd2\u306b\u306a\u308b\u3068','\u751f\u306e\u9d8f\u3080\u306d\u8089\u3092\u5927\u304d\u304f\u5199\u3057\u305f\u5199\u771f','s1'),
  spec('b2','\u6570\u9031\u9593\u5f8c\u306b\u624b\u8db3\u304c\u52d5\u304b\u306a\u304f\u306a\u308b\u3053\u3068\u3082','','s1'),
  spec('b3','\u6b63\u4f53\u306f\u9d8f\u8089\u306b\u6f5c\u3080\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc','\u3089\u305b\u3093\u72b6\u306e\u83cc\u306e\u9855\u5fae\u93e1\u5199\u771f','s2'),
  spec('b4','\u624b\u3067\u8db3\u3057\u305f\u5834\u9762\u3067\u3059','\u624b\u3067\u66f8\u3044\u305f\u6307\u793a'),
 ]}})
 generated.mockImplementation(async(_req:{query:string},file:string)=>{await fs.writeFile(file,png);return{model:'mock'}})
 const made=await generateImage({projectId:'per-sentence'},{})
 expect(generated).toHaveBeenCalledTimes(3)
 expect(made.summary).toBe('3/3 images')
 const items=(await readArtifact('per-sentence','assets'))!.body.items
 expect(items.b1.file).toBe(items.b2.file)
 expect(items.b1.file).not.toBe(items.b3.file)
 expect(new Set(Object.values(items).map(x=>x.file)).size).toBe(3)
 expect(items.b1.promptUsed).toContain('\u751f\u306e\u9d8f\u3080\u306d\u8089\u3092\u5927\u304d\u304f\u5199\u3057\u305f\u5199\u771f')
 expect(items.b1.promptUsed).toContain('\u9ce5\u523a\u3057\u3067\u98df\u4e2d\u6bd2\u306b\u306a\u308b\u3068\u6570\u9031\u9593\u5f8c\u306b\u624b\u8db3\u304c\u52d5\u304b\u306a\u304f\u306a\u308b\u3053\u3068\u3082')
 generated.mockClear()
 expect((await generateImage({projectId:'per-sentence'},{})).summary).toBe('3 images up to date')
 expect(generated).not.toHaveBeenCalled()
 await generateImage({projectId:'per-sentence'},{beatIds:['b2']})
 expect(generated).toHaveBeenCalledTimes(1)
 const after=(await readArtifact('per-sentence','assets'))!.body.items
 expect(after.b1.file).toBe(after.b2.file)
 expect(after.b1.file).not.toBe(items.b1.file)
 await fs.access(projectFile('per-sentence',items.b1.file))
 await generateImage({projectId:'per-sentence'},{beatIds:['b2']})
 await fs.access(projectFile('per-sentence',items.b1.file))
})

async function needsAPhotograph(id:string){
 await createProjectDir(id,'u-owner')
 await saveArtifact(id,{kind:'brief',producedBy:{tool:'test'},body:{theme:'\u539a\u751f\u52b4\u50cd\u7701\u306e\u767a\u8868',title:'\u767a\u8868',targetSec:30,voice:{provider:'mock'}}})
 await saveArtifact(id,{kind:'beats',producedBy:{tool:'test'},body:{beats:[normalizeBeatSpec({id:'b1',narration:'\u539a\u751f\u52b4\u50cd\u7701\u304c\u767a\u8868\u3057\u307e\u3057\u305f',asset:{query:'\u539a\u751f\u52b4\u50cd\u7701\u306e\u770b\u677f'}})]}})
 plan.way='web'
 browsed.mockRejectedValue(new AppError('no_result','No matching images.',404))
 const bing=hits([['https://example.com/small.jpg','Ministry of Health Japan signboard (small)'],['https://example.com/photo.jpg','Ministry of Health Japan signboard']])
 const seen:string[]=[]
 vi.stubGlobal('fetch',vi.fn(async(url:string|URL)=>{
  const at=String(url); seen.push(at)
  if(at.includes('bing.com')) return new Response(bing)
  return new Response(new Uint8Array(at.includes('small')?thumbnail:photo),{headers:{'Content-Type':'image/png'}})
 }))
 return seen
}
function hits(list:[string,string][],page='https://example.com/page'):string{
 return list.map(([url,title])=>`<a m="{&quot;murl&quot;:&quot;${url}&quot;,&quot;purl&quot;:&quot;${page}&quot;,&quot;t&quot;:&quot;${title}&quot;}">`).join('')
}
it('falls back to a general image search, and says the licence is unchecked',async()=>{
 const seen=await needsAPhotograph('unverified')
 vi.stubEnv('IMAGE_WEB_FALLBACK','1')
 await generateImage({projectId:'unverified'},{})
 const item=(await readArtifact('unverified','assets'))!.body.items.b1
 expect(item).toMatchObject({source:'web',status:'ready',unverified:true,sourceUrl:'https://example.com/page'})
 expect(item.credit).toContain('Terms unverified')
 expect(item.credit).toContain('Ministry of Health Japan signboard')
 expect(browsed).toHaveBeenCalledOnce()
 expect(generated).not.toHaveBeenCalled()
 expect(seen[0]).toContain(encodeURIComponent('Ministry of Health Japan'))
 expect(seen.some(x=>x.includes('small'))).toBe(true)
 expect(item.file.startsWith('assets/')).toBe(true)
 expect(item.pick).toMatchObject({from:'bing',searched:'Ministry of Health Japan',step:1,rank:2,amongst:2})
 expect(item.pick?.missed).toContain('No matching images.')
})
it('draws the scene instead of taking a collage the search words never matched',async()=>{
 await createProjectDir('collage','u-owner')
 await saveArtifact('collage',{kind:'brief',producedBy:{tool:'test'},body:{theme:'\u9ce5\u523a\u3057\u304c\u5371\u967a\u306a\u7406\u7531',title:'\u9ce5\u523a\u3057',targetSec:30,voice:{provider:'mock'}}})
 await saveArtifact('collage',{kind:'beats',producedBy:{tool:'test'},body:{beats:[normalizeBeatSpec({id:'b1',narration:'2023\u5e74\u306b\u9ad8\u77e5\u770c\u3067\u60a3\u8005\u304c\u96c6\u4e2d\u3057\u307e\u3057\u305f',asset:{query:'\u9ad8\u77e5\u770c\u306e\u8857\u4e26\u307f\u3084\u75c5\u9662\u306e\u5916\u89b3\u5199\u771f'}})]}})
 plan.way='web'
 vi.stubEnv('IMAGE_WEB_FALLBACK','1')
 browsed.mockRejectedValue(new AppError('no_result','No matching images.',404))
 const bing=hits([['https://www.good-trip-ex.com/wp/uploads/kouchi.jpg','\u9ad8\u77e5\u89b3\u5149\u30ea\u30ab\u30d0\u30ea\u30fc\u30ad\u30e3\u30f3\u30da\u30fc\u30f3｜GOOD TRIP EXPRESS']],'https://www.good-trip-ex.com/kouchi-recovery/')
 const seen:string[]=[]
 vi.stubGlobal('fetch',vi.fn(async(url:string|URL)=>{
  const at=String(url); seen.push(at)
  if(at.includes('bing.com')) return new Response(bing)
  return new Response(new Uint8Array(photo),{headers:{'Content-Type':'image/png'}})
 }))
 generated.mockImplementation(async(_req:{query:string},file:string)=>{await fs.writeFile(file,png);return{model:'mock'}})
 await generateImage({projectId:'collage'},{})
 const item=(await readArtifact('collage','assets'))!.body.items.b1
 expect(item.source).toBe('generated')
 expect(item.unverified).toBeUndefined()
 expect(item.pick?.from).toBe('generated')
 expect(item.pick?.missed).toContain('Web media: ')
 expect(item.pick?.missed).toContain('No licensed media available')
 expect(item.pick?.missed).toContain('Match score 0')
 expect(item.pick?.missed).toContain('GOOD TRIP EXPRESS')
 expect(seen.some(x=>x.includes('good-trip-ex'))).toBe(false)
})
it('tells the user nothing matched instead of drawing, when they asked the web themselves',async()=>{
 await createProjectDir('asked-web','u-owner')
 await saveArtifact('asked-web',{kind:'brief',producedBy:{tool:'test'},body:{theme:'\u9ce5\u523a\u3057\u304c\u5371\u967a\u306a\u7406\u7531',title:'\u9ce5\u523a\u3057',targetSec:30,voice:{provider:'mock'}}})
 await saveArtifact('asked-web',{kind:'beats',producedBy:{tool:'test'},body:{beats:[normalizeBeatSpec({id:'b1',narration:'2023\u5e74\u306b\u9ad8\u77e5\u770c\u3067\u60a3\u8005\u304c\u96c6\u4e2d\u3057\u307e\u3057\u305f',asset:{query:'\u9ad8\u77e5\u770c\u306e\u8857\u4e26\u307f\u3084\u75c5\u9662\u306e\u5916\u89b3\u5199\u771f'}})]}})
 vi.stubEnv('IMAGE_WEB_FALLBACK','1')
 browsed.mockRejectedValue(new AppError('no_result','No matching images.',404))
 const bing=hits([['https://www.good-trip-ex.com/wp/uploads/kouchi.jpg','\u9ad8\u77e5\u89b3\u5149\u30ea\u30ab\u30d0\u30ea\u30fc\u30ad\u30e3\u30f3\u30da\u30fc\u30f3｜GOOD TRIP EXPRESS']],'https://www.good-trip-ex.com/kouchi-recovery/')
 vi.stubGlobal('fetch',vi.fn(async(url:string|URL)=>String(url).includes('bing.com')
  ?new Response(bing)
  :new Response(new Uint8Array(photo),{headers:{'Content-Type':'image/png'}})))
 generated.mockImplementation(async(_req:{query:string},file:string)=>{await fs.writeFile(file,png);return{model:'mock'}})
 await findImage({projectId:'asked-web'},{beatId:'b1'})
 const item=(await readArtifact('asked-web','assets'))!.body.items.b1
 expect(item.status).toBe('error')
 expect(item.error).toContain('Match score')
 expect(item.pick).toMatchObject({from:'bing',amongst:1})
 expect(item.pick!.score).toBeLessThan(0.2)
 expect(generated).not.toHaveBeenCalled()
})
it('tells the picture plan what the video is about',async()=>{
 await createProjectDir('plan-theme','u-owner')
 await saveArtifact('plan-theme',{kind:'brief',producedBy:{tool:'test'},body:{theme:'\u9ce5\u523a\u3057\u304c\u5371\u967a\u306a\u7406\u7531',title:'\u9ce5\u523a\u3057',targetSec:30,voice:{provider:'mock'}}})
 await saveArtifact('plan-theme',{kind:'research',producedBy:{tool:'test'},body:{queries:['\u9ce5\u523a\u3057 \u98df\u4e2d\u6bd2'],sources:[],facts:[{id:'f1',text:'\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u306f\u9d8f\u306e\u8178\u306b\u3044\u308b。',sourceIds:[]}]}})
 await saveArtifact('plan-theme',{kind:'beats',producedBy:{tool:'test'},body:{beats:[normalizeBeatSpec({id:'b1',narration:'\u9ad8\u77e5\u770c\u3067\u60a3\u8005\u304c\u96c6\u4e2d\u3057\u307e\u3057\u305f',asset:{query:'\u9ad8\u77e5\u770c\u306e\u8857\u4e26\u307f'}})]}})
 generated.mockImplementation(async(_req:{query:string},file:string)=>{await fs.writeFile(file,png);return{model:'mock'}})
 await generateImage({projectId:'plan-theme'},{})
 expect(plan.asked).toMatchObject({theme:'\u9ce5\u523a\u3057\u304c\u5371\u967a\u306a\u7406\u7531',facts:1})
 const {wayPrompt}=await import('./providers/llm/shared')
 expect(wayPrompt([{id:'b1',query:'\u9ad8\u77e5\u770c\u306e\u8857\u4e26\u307f'}],plan.asked)).toContain('Video topic: \u9ce5\u523a\u3057\u304c\u5371\u967a\u306a\u7406\u7531')
 expect(wayPrompt([{id:'b1',query:'\u9ad8\u77e5\u770c\u306e\u8857\u4e26\u307f'}],plan.asked)).toContain('Sourced facts: 1')
})
it('does not reach for the general image search unless the installation asked for it',async()=>{
 const seen=await needsAPhotograph('no-fallback')
 generated.mockImplementation(async(_req:{query:string},file:string)=>{await fs.writeFile(file,png);return{model:'mock'}})
 await generateImage({projectId:'no-fallback'},{})
 const item=(await readArtifact('no-fallback','assets'))!.body.items.b1
 expect(item.source).toBe('generated')
 expect(item.unverified).toBeUndefined()
 expect(seen.some(x=>x.includes('bing.com'))).toBe(false)
 expect(item.pick?.missed).toContain('No matching images.')
})

it('takes a real video for a scene that needs motion, cut to the scene, licence unchecked',async()=>{
 await createProjectDir('motion','u-owner')
 await saveArtifact('motion',{kind:'brief',producedBy:{tool:'test'},body:{theme:'\u9ce5\u523a\u3057\u304c\u5371\u967a\u306a\u7406\u7531',title:'\u9ce5\u523a\u3057',targetSec:30,voice:{provider:'mock'}}})
 await saveArtifact('motion',{kind:'beats',producedBy:{tool:'test'},body:{beats:[normalizeBeatSpec({id:'b1',narration:'\u9d8f\u8089\u306e\u6e6f\u5f15\u304d\u3084\u305f\u305f\u304d\u3092\u8abf\u7406\u3057\u307e\u3059',asset:{query:'\u9d8f\u8089\u306e\u6e6f\u5f15\u304d\u3084\u305f\u305f\u304d\u3092\u8abf\u7406\u3057\u3066\u3044\u308b\u624b\u5143\u306e\u5199\u771f'}})]}})
 plan.way='video'
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('',{status:404})))
 await generateImage({projectId:'motion'},{})
 const item=(await readArtifact('motion','assets'))!.body.items.b1
 expect(item).toMatchObject({mediaType:'video',source:'web',status:'ready',unverified:true})
 expect(item.credit).toContain('Terms unverified')
 expect(item.file.endsWith('.mp4')).toBe(true)
 expect(item.pick).toMatchObject({from:'youtube',title:'\u9d8f\u8089\u306e\u6e6f\u5f15\u304d・\u9d8f\u305f\u305f\u304d\u306e\u4f5c\u308a\u65b9'})
 expect(generated).not.toHaveBeenCalled()
 const searched=media.mock.calls.find(([,args])=>args.includes('--dump-single-json'))!
 expect(searched[1].at(-1)).toBe('ytsearch10:\u9d8f\u8089 \u6e6f\u5f15 \u8abf\u7406')
 const fetched=media.mock.calls.find(([cmd,args])=>cmd==='yt-dlp'&&args.includes('--download-sections'))!
 expect(fetched[1][fetched[1].indexOf('--download-sections')+1]).toBe('*0-4')
 expect(fetched[1]).toContain('--max-filesize')
})
it('keeps the way and the search words the storyboard wrote when it saves the scenes',async()=>{
 await createProjectDir('kept','u-owner')
 await saveArtifact('kept',{kind:'brief',producedBy:{tool:'test'},body:{theme:'\u9ce5\u523a\u3057\u304c\u5371\u967a\u306a\u7406\u7531',title:'\u9ce5\u523a\u3057',targetSec:30,voice:{provider:'mock'}}})
 await saveArtifact('kept',{kind:'script',producedBy:{tool:'test'},body:{sentences:[{id:'s1',text:'\u9d8f\u8089\u3092\u713c\u304d\u307e\u3059。',factIds:[]}]}})
 const {normalizeBeat}=await import('./lib/beats')
 storyboard.mockResolvedValue([normalizeBeat({kind:'main',narration:'\u9d8f\u8089\u3092\u713c\u304d\u307e\u3059。',caption:[{text:'\u9d8f\u8089\u3092\u713c\u304f',color:'white'}],
  asset:{query:'\u30d5\u30e9\u30a4\u30d1\u30f3\u3067\u9d8f\u8089\u3092\u52a0\u71b1\u8abf\u7406\u3057\u3066\u3044\u308b\u5199\u771f',way:'video',en:'chicken pan',ja:'\u9d8f\u8089 \u30d5\u30e9\u30a4\u30d1\u30f3 \u8abf\u7406',source:'none',status:'missing'}},{provider:'mock'})])
 await splitBeats({projectId:'kept'})
 const [beat]=(await readArtifact('kept','beats'))!.body.beats
 expect(beat.asset).toMatchObject({way:'video',en:'chicken pan',ja:'\u9d8f\u8089 \u30d5\u30e9\u30a4\u30d1\u30f3 \u8abf\u7406'})
})
it('uses the way and the search words the storyboard wrote, and only asks about the gaps',async()=>{
 await createProjectDir('planned','u-owner')
 await saveArtifact('planned',{kind:'brief',producedBy:{tool:'test'},body:{theme:'\u9ce5\u523a\u3057\u304c\u5371\u967a\u306a\u7406\u7531',title:'\u9ce5\u523a\u3057',targetSec:30,voice:{provider:'mock'}}})
 await saveArtifact('planned',{kind:'beats',producedBy:{tool:'test'},body:{beats:[
  normalizeBeatSpec({id:'b1',narration:'\u9d8f\u8089\u306e\u6e6f\u5f15\u304d\u3084\u305f\u305f\u304d\u3092\u8abf\u7406\u3057\u307e\u3059',asset:{query:'\u9d8f\u8089\u306e\u6e6f\u5f15\u304d\u3084\u305f\u305f\u304d\u3092\u8abf\u7406\u3057\u3066\u3044\u308b\u624b\u5143\u306e\u5199\u771f',way:'video',en:'chicken sashimi',ja:'\u9d8f\u305f\u305f\u304d \u4f5c\u308a\u65b9'}}),
  normalizeBeatSpec({id:'b2',narration:'\u5473\u306f\u3055\u3063\u3071\u308a\u3057\u3066\u3044\u307e\u3059',asset:{query:'\u3055\u3063\u3071\u308a\u3057\u305f\u98df\u5353\u306e\u96f0\u56f2\u6c17'}}),
 ]}})
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('',{status:404})))
 generated.mockImplementation(async(_req:{query:string},file:string)=>{await fs.writeFile(file,png);return{model:'mock'}})
 await generateImage({projectId:'planned'},{})
 const items=(await readArtifact('planned','assets'))!.body.items
 expect(items.b1).toMatchObject({mediaType:'video',source:'web',status:'ready'})
 const searched=media.mock.calls.find(([,args])=>args.includes('--dump-single-json'))!
 expect(searched[1].at(-1)).toBe('ytsearch10:\u9d8f\u305f\u305f\u304d \u4f5c\u308a\u65b9')
 expect(plan.ids).toEqual([['b2']])
 expect(items.b2.source).toBe('generated')
})
it('falls through from video to a drawn picture when nothing can be downloaded',async()=>{
 await createProjectDir('no-video','u-owner')
 await saveArtifact('no-video',{kind:'brief',producedBy:{tool:'test'},body:{theme:'\u9ce5\u523a\u3057\u304c\u5371\u967a\u306a\u7406\u7531',title:'\u9ce5\u523a\u3057',targetSec:30,voice:{provider:'mock'}}})
 await saveArtifact('no-video',{kind:'beats',producedBy:{tool:'test'},body:{beats:[normalizeBeatSpec({id:'b1',narration:'\u9d8f\u8089\u3092\u6e6f\u5f15\u304d\u3057\u307e\u3059',asset:{query:'\u9d8f\u8089\u306e\u6e6f\u5f15\u304d\u3092\u8abf\u7406\u3057\u3066\u3044\u308b\u624b\u5143\u306e\u6620\u50cf'}})]}})
 plan.way='video'
 media.mockRejectedValue(new AppError('media_command','yt-dlp \u3092\u5b9f\u884c\u3067\u304d\u307e\u305b\u3093。\u30a4\u30f3\u30b9\u30c8\u30fc\u30eb\u3092\u78ba\u8a8d\u3057\u3066\u304f\u3060\u3055\u3044。',502))
 browsed.mockRejectedValue(new AppError('no_result','No matching images.',404))
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('',{status:404})))
 generated.mockImplementation(async(_req:{query:string},file:string)=>{await fs.writeFile(file,png);return{model:'mock'}})
 await generateImage({projectId:'no-video'},{})
 const item=(await readArtifact('no-video','assets'))!.body.items.b1
 expect(item).toMatchObject({status:'ready',source:'generated'})
 expect(generated).toHaveBeenCalledOnce()
})
