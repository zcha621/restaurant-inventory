import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
const files = ['index.html','app.mjs','demo.mjs','core.mjs','store.mjs','icons.mjs','sheets.mjs','cloud.mjs','style.css','noodles.svg','crate.svg','logo.svg','sw.js']
const types={html:'text/html',css:'text/css',mjs:'text/javascript',js:'text/javascript',svg:'image/svg+xml'}
export function serve(port=0,base='/restaurant-inventory/'){
  const server=createServer(async(req,res)=>{
    const path=req.url.split('?')[0]
    if(base!=='/'&&(path==='/'||path===base.slice(0,-1)))return res.writeHead(302,{Location:base}).end()
    const name=path.slice(base.length)||'index.html'
    if(!path.startsWith(base)||!files.includes(name))return res.writeHead(404).end()
    try{
      const buf=await readFile(new URL(name,import.meta.url))
      res.writeHead(200,{'Content-Type':types[name.split('.').pop()]+'; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}).end(buf)
    }catch{res.writeHead(500).end()}
  })
  return new Promise((resolve,reject)=>{
    server.once('error',reject)
    server.listen(port,'127.0.0.1',()=>resolve({server,url:'http://127.0.0.1:'+server.address().port+base}))
  })
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  serve(Number(process.argv[2]||8080)).then(({url})=>console.log(url))
}
