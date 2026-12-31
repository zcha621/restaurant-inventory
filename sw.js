const prefix = 'xiaoman:' + self.registration.scope + ':'
const cacheName = prefix + '5'
const files = ['index.html','app.mjs','demo.mjs','core.mjs','store.mjs','icons.mjs','sheets.mjs','cloud.mjs','logo.svg','noodles.svg','crate.svg','style.css']
const types = {html:['text/html'],mjs:['text/javascript','application/javascript'],css:['text/css'],svg:['image/svg+xml']}
const assetURL = name=>new URL(name,self.registration.scope).href

async function install() {
  const assets = await Promise.all(files.map(async name=>{
    const url=assetURL(name)
    const response=await fetch(url,{cache:'reload'})
    const mime=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if(!response.ok || !types[name.split('.').pop()].includes(mime)){
      throw Error(name+' · HTTP '+response.status+' · '+(mime||'缺少 Content-Type'))
    }
    // Drain each download immediately. With no-store, waiting for every header
    // before consuming any body can exhaust Chrome's install fetch slots.
    // Keep the original response (including its URL and headers) for Cache.put.
    await response.clone().arrayBuffer()
    return [url,response]
  }))
  const cache=await caches.open(cacheName)
  await Promise.all(assets.map(([url,response])=>cache.put(url,response)))
}
self.addEventListener('install',e=>e.waitUntil(install().catch(async err=>{
  const pages=await self.clients.matchAll({includeUncontrolled:true,type:'window'})
  for(const page of pages)if(page.url.startsWith(self.registration.scope)){
    page.postMessage({type:'xiaoman-install-error',detail:err.message})
  }
  throw err
})))
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const k of await caches.keys()) if(k.startsWith(prefix)&&k!==cacheName) await caches.delete(k)
  await self.clients.claim()
})()))
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||!e.request.url.startsWith(self.registration.scope))return
  const path=e.request.url.split('?')[0].slice(self.registration.scope.length)
  const name=path||'index.html'
  if(!files.includes(name))return
  e.respondWith(caches.open(cacheName).then(async c=>(await c.match(assetURL(name)))||fetch(e.request)))
})
self.addEventListener('message',e=>{
  if(e.data!=='xiaoman-check' || !e.ports[0])return
  e.waitUntil((async()=>{
    const cache=await caches.open(cacheName)
    const results=await Promise.all(files.map(name=>cache.match(assetURL(name))))
    e.ports[0].postMessage({missing:files.filter((_,i)=>!results[i])})
  })())
})
