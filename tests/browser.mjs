import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import assert from 'node:assert/strict'
import {serve} from '../server.mjs'
import {exerciseCloud} from './cloud-browser.mjs'

const chrome=[process.env.CHROME,'C:/Program Files/Google/Chrome/Application/chrome.exe',
 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(p=>p&&existsSync(p))
if(!chrome)throw Error('请设置 CHROME 指向已安装的 Chromium 浏览器')
async function startPreview(){
  if(!process.argv.includes('--python')){
    const {server,url}=await serve()
    return {url,stop(){server.close();server.closeAllConnections()}}
  }
  const python=spawn(process.env.PYTHON||'python',['-I','-B','preview.py','0',...(process.argv.includes('--root')?['--root']:[])],{windowsHide:true})
  const url=await new Promise((resolve,reject)=>{
    python.on('error',reject)
    python.once('exit',()=>reject(Error('Python preview failed')))
    python.stdout.once('data',line=>resolve(String(line).trim()))
    python.stderr.on('data',()=>{})
  })
  return {url,stop(){python.kill()}}
}
const {stop,url}=await startPreview()
const child=spawn(chrome,['--headless','--no-first-run','--disable-background-networking','--disable-sync',
 '--disable-extensions','--disable-gpu','--disable-default-apps','--no-default-browser-check',
 '--remote-debugging-port=0','--window-size=1440,1040','about:blank'],{windowsHide:true})
const sleep=t=>new Promise(resolve=>setTimeout(resolve,t))
const timer=setTimeout(()=>{child.kill();process.exit(1)},60000)
let ws, send
try{
  const endpoint=await new Promise((resolve,reject)=>{
    let out=''
    child.stderr.on('data',buf=>{
      out+=buf
      const match=out.match(/DevTools listening on ws:\/\/127.0.0.1:(\d+)/)
      if(match)resolve('http://127.0.0.1:'+match[1])
    })
    child.on('exit',()=>reject(Error(out)))
    setTimeout(()=>reject(Error(out||'Chrome 启动超时')),9000).unref()
  })
  const targets=await (await fetch(endpoint+'/json/list')).json()
  ws=new WebSocket(targets.find(i=>i.type==='page').webSocketDebuggerUrl)
  await once(ws,'open')
  let seq=0
  const requests=new Map(),errors=[]
  ws.onmessage=e=>{
    const {id,result,error,method,params}=JSON.parse(e.data)
    if(method==='Runtime.exceptionThrown')errors.push(params.exceptionDetails.exception?.description)
    if(id){
      const {resolve,reject}=requests.get(id)
      requests.delete(id)
      if(error)reject(Error(error.message))
      else resolve(result)
    }
  }
  send=(method,params={})=>new Promise((resolve,reject)=>{
    requests.set(++seq,{resolve,reject})
    ws.send(JSON.stringify({id:seq,method,params}))
  })
  const js=async expression=>{
    const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text)
    return r.result.value
  }
  const wait=async expression=>{
    for(let i=0;i<300;i++){if(await js(expression))return;await sleep(45)}
    throw Error('等待失败 '+expression+' '+errors.join()+' '+await js('document.body.innerText.slice(-750)'))
  }
  const viewport=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,mobile:width<700,deviceScaleFactor:1})
  const click=selector=>js(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const act=action=>click(`[data-action="${action}"]`)
  const fill=(data,idx=0)=>js(`for(const [name,value] of Object.entries(${JSON.stringify(data)})){
    const el=document.querySelectorAll('dialog [name="'+name+'"]')[${idx}]
    el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}))
  }`)
  const save=async()=>{
    await click('dialog [type=submit]')
    await wait('!document.querySelector("dialog").open && !document.querySelector("#entry")')
  }
  const body=()=>js('document.body.innerText')
  const ready=()=>wait('document.querySelector(".hero")!==null')
  const shot=async()=>{
    await sleep(250)
    const {data}=await send('Page.captureScreenshot',{format:'jpeg',quality:83})
    console.log('IMAGE'+data)
  }
  await send('Runtime.enable')
  await send('Network.enable')
  await send('Network.setBlockedURLs',{urls:['https://*','http://*.google.com/*','http://*.googleapis.com/*']})
  await viewport(1440,1000)
  const cached=()=>wait('document.querySelector("#offlineStatus")?.textContent.includes("离线缓存已就绪")')
  const assets=['index.html','app.mjs','core.mjs','store.mjs','demo.mjs','icons.mjs','sheets.mjs','cloud.mjs','style.css','logo.svg','noodles.svg','crate.svg']
  // Run only with the fixture or preview stopped. No network fallback can mask stale files.
  async function checkOfflineFiles(){
    const content=await js(`Promise.all(${JSON.stringify(assets)}.map(async name=>{
      const response=await fetch('./'+name+'?check=offline')
      if(!response.ok)throw Error(name+' '+response.status)
      return response.text()
    }))`)
    for(const [i,name] of assets.entries()){
      const current=await readFile(new URL('../'+name,import.meta.url),'utf8')
      assert.ok(content[i]===current,'Outdated offline asset: '+name)
    }
  }
  // Use a separate loopback origin. Only the response bodies of the simulated old build change.
  let previous=true
  const fixture=createServer(async(req,res)=>{
    if(req.url==='/outside')return res.writeHead(200,{'Content-Type':'text/html'}).end('<title>Outside scope</title>')
    const [,mode,name]=req.url.split('?')[0].split('/')
    if(!['module','worker','asset','upgrade'].includes(mode))return res.writeHead(404).end()
    const response=await fetch(url+(name||'index.html'))
    const wrong=mode==='module'&&name==='app.mjs'||mode==='worker'&&name==='sw.js'
    const missing=mode==='asset'&&name==='crate.svg'
    let body=await response.text()
    if(mode==='upgrade'&&previous){
      if(name==='sw.js')body=body.replace(/const cacheName = prefix .*/, "const cacheName = prefix + 'previous'")
      else if(!name||name==='index.html')body=body.replace('<html ','<html data-previous="yes" ')
      else body+=name.endsWith('.svg')?'\n<!-- previous -->':'\n/* previous */'
    }
    // Exercise install concurrency even when the HTTP cache cannot buffer responses.
    res.writeHead(missing?404:response.status,{
      'Content-Type':wrong?'text/plain':response.headers.get('content-type')||'text/plain',
      'Cache-Control':'no-store','Content-Length':Buffer.byteLength(body)
    })
    res.end(body)
  })
  let upgrade
  try {
    fixture.listen(0,'127.0.0.1')
    await once(fixture,'listening')
    const origin='http://127.0.0.1:'+fixture.address().port
    for(const mode of ['module','worker','asset']){
      const target=origin+'/'+mode+'/'
      await send('Page.navigate',{url:target})
      await wait('location.href==='+JSON.stringify(target)+' && document.readyState==="complete"')
      if(mode==='module'){
        await wait('document.querySelector("#loadError")?.hidden===false')
        assert.match(await body(),/text\/plain/)
      }else{
        await ready()
        await act('go:backup')
        const expected=mode==='worker'?'text/plain':'crate.svg'
        await wait('document.querySelector("#offlineStatus").textContent.includes('+JSON.stringify(expected)+')')
        assert.equal(await js('navigator.serviceWorker.controller'),null)
      }
    }
    console.log('PASS rejected module MIME, rejected worker MIME and missing precache asset')
    upgrade=origin+'/upgrade/'
    await send('Page.navigate',{url:upgrade})
    await wait('location.pathname==="/upgrade/" && document.documentElement.dataset.previous==="yes"')
    await ready()
    await act('go:backup')
    await cached()
    await act('go:supplier')
    await act('new:supplier')
    await fill({name:'升级测试供应商'})
    await save()
    const oldKey='xiaoman:'+upgrade+':previous'
    const sibling='xiaoman:'+origin+'/sibling/:test'
    assert.ok(await js(`caches.has('${oldKey}')`))
    await js(`caches.open('${sibling}').then(()=>true)`)
    previous=false
    await js('navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)')
    await wait('navigator.serviceWorker.getRegistration().then(r=>r.waiting?.state==="installed")')
    assert.ok(await js('fetch("./app.mjs").then(r=>r.text()).then(t=>t.includes("/* previous */"))'))
    // Release the old client as a user would by closing the last tab.
    await send('Page.navigate',{url:origin+'/outside'})
    await wait('location.pathname==="/outside" && document.readyState==="complete"')
    await wait(`navigator.serviceWorker.getRegistration('${upgrade}').then(r=>!r.waiting && r.active?.state==="activated")`)
    const keys=await js('caches.keys()')
    assert.ok(!keys.includes(oldKey)&&keys.includes(sibling))
    assert.equal(keys.filter(k=>k.startsWith('xiaoman:'+upgrade+':')).length,1)
  }finally{
    fixture.close()
    fixture.closeAllConnections()
  }
  await send('Network.setCacheDisabled',{cacheDisabled:true})
  await send('Page.navigate',{url:upgrade})
  await ready()
  assert.equal(await js('document.documentElement.hasAttribute("data-previous")'),false)
  await act('go:backup')
  await cached()
  await checkOfflineFiles()
  await act('go:supplier')
  assert.match(await body(),/升级测试供应商/)
  console.log('PASS update waiting, activation, scoped cleanup, 12 current assets offline and retained data',upgrade)
  await send('Network.setCacheDisabled',{cacheDisabled:false})
  for(const name of ['app.mjs','core.mjs','store.mjs','demo.mjs','icons.mjs','sheets.mjs','cloud.mjs','sw.js']){
    const res=await fetch(url+name,{method:'HEAD'})
    assert.equal(res.status,200)
    assert.match(res.headers.get('content-type'),/^text\/javascript\b/)
  }
  assert.equal((await fetch(url+'README.md')).status,404)
  const firstURL=url.endsWith('/restaurant-inventory/')?url.slice(0,-1):url
  if(firstURL!==url){
    const redirect=await fetch(firstURL,{redirect:'manual'})
    assert.equal(redirect.status,302)
    assert.equal(new URL(redirect.headers.get('location'),url).href,url)
  }
  await send('Page.navigate',{url:firstURL})
  await ready()
  assert.equal(await js('location.href'),url)
  assert.equal(await js('performance.getEntriesByType("navigation")[0].workerStart'),0)
  await act('go:backup')
  await cached()
  assert.equal(await js('navigator.serviceWorker.getRegistration().then(r=>r.scope)'),url)
  await act('go:home')
  console.log('PASS cold navigation, canonical URL, JavaScript headers, cache integrity and scope',url)
  if(process.argv.includes('--view')){
    await shot()
    await act('demo')
    await shot()
    await viewport(390,844)
    await shot()
    await act('new:sale')
    await shot()
  }else{

    const screenFits=async()=>{
      assert.ok(await js('document.documentElement.scrollWidth<=innerWidth && (!document.querySelector("dialog[open]") || document.querySelector("dialog").scrollWidth<=document.querySelector("dialog").clientWidth+1)'))
    }
    const go=async key=>{
      if(await js('innerWidth<=900'))await act('menu')
      await act('go:'+key)
      await screenFits()
    }
    const newRow=async (type,data)=>{
      await act('new:'+type)
      await fill(data)
      await screenFits()
      await save()
    }
    const stock=async()=>{
      await go('stock')
      return js('[...document.querySelectorAll("tbody tr")].map(row=>row.cells[3].innerText)')
    }
    assert.match(await body(),/暂无库存预警/)
    await act('demo')
    await wait('document.body.innerText.includes("¥480.00")')
    await newRow('sale',{ref:'d7',amount:'1'})
    assert.deepEqual((await stock()).slice(0,3),['2.65','31','3.2'])
    await go('purchase')
    await newRow('purchase',{ref:'i2',amount:'1'})
    assert.equal((await stock())[0],'3.65')
    await act('demo')
    await wait('document.body.innerText.includes("暂无库存预警")')
    await go('supplier')
    await newRow('supplier',{name:'测试菜行',contact:'模拟联系人'})
    await go('item')
    await newRow('item',{name:'面条',unit:'千克',cost:'7.20',price:'10',opening:'0.1',low:'0.5'})
    await newRow('item',{name:'蛋',unit:'个',cost:'0.85',price:'1',opening:'5',low:'2'})
    await go('purchase')
    await newRow('purchase',{ref:'i2',amount:'1.235',price:'8.10',supplierId:'1'})
    assert.match(await body(),/测试菜行/)
    assert.match(await body(),/10\.00/)
    assert.deepEqual(await stock(),['1.335','5'])
    await viewport(390,844)
    await go('dish')
    await act('new:dish')
    await fill({name:'测试蛋面',price:'15.55',ref:'i2',amount:'0.125'})
    await act('line')
    await fill({ref:'i3',amount:'1'},1)
    await screenFits()
    await save()
    await go('sale')
    await act('new:sale')
    await fill({ref:'d5',amount:'2'})
    await act('line')
    await fill({ref:'i3',amount:'4'},1)
    await click('dialog [type=submit]')
    assert.match(await js('document.querySelector("#error").innerText'),/库存不足/)
    await fill({amount:'-1'},1)
    await click('dialog [type=submit]')
    assert.match(await js('document.querySelector("#error").innerText'),/非负/)
    await fill({amount:'1'},1)
    await screenFits()
    await save()
    assert.match(await body(),/32\.10/)
    await act('detail:6')
    assert.match(await body(),/1\.085/)
    await act('close')
    await wait('!document.querySelector("#entry")')
    assert.deepEqual(await stock(),['1.085','2'])
    await newRow('waste',{ref:'i2',amount:'0.085'})
    await newRow('count',{ref:'i3',amount:'3'})
    assert.deepEqual(await stock(),['1','3'])
    console.log('PASS purchase, recipe + direct sale, rejected inputs, waste and count')
    await go('report')
    assert.match(await body(),/32\.10\s+4\.35\s+10\.00\s+0\.61/)
    await go('ledger')
    await js(`document.querySelector('#query').value='面条';document.querySelector('#query').dispatchEvent(new Event('input',{bubbles:true}))`)
    assert.equal(await js('document.querySelectorAll("tbody tr").length'),4)
    // Capture generated download blobs without writing files into the user's Downloads directory.
    const capture=async action=>{
      await js(`window.captured=null;HTMLAnchorElement.prototype.click=async function(){window.captured=await (await fetch(this.href)).text()}`)
      await act(action)
      await wait('window.captured!==null')
      return js('window.captured')
    }
    assert.match(await capture('csv'),/销售出库.*-0.25/)
    await go('backup')
    const json=await capture('backup')
    assert.equal(JSON.parse(json).events.length,8)
    const upload=async data=>js(`{
      const picker=document.querySelector('#restore'),transfer=new DataTransfer()
      const data=${JSON.stringify(data)}
      transfer.items.add(new File([Array.isArray(data)?new Uint8Array(data):data],'test.json',{type:'application/json'}))
      picker.files=transfer.files;picker.dispatchEvent(new Event('change',{bubbles:true}))
    }`)
    await upload(json.replace('"amount":1235','"amount":-1'))
    await wait('document.querySelector("#fileError").innerText.includes("未恢复")')
    await upload('{')
    await wait('document.querySelector("#fileError").innerText.includes("JSON")')
    const corrupted=Buffer.from(json)
    const nameOffset=corrupted.indexOf('测试菜行')
    assert.ok(nameOffset>0)
    corrupted[nameOffset]=0xff
    await upload([...corrupted])
    await wait('document.querySelector("#fileError").innerText.includes("UTF-8")')
    assert.equal(await js('document.querySelector("dialog").open'),false)
    assert.equal(await capture('backup'),json)
    console.log('PASS damaged UTF-8 rejected before confirmation, original book retained')
    await go('stock')
    await newRow('count',{ref:'i2',amount:'0'})
    await go('backup')
    await upload(json)
    await wait('document.querySelector("dialog").open')
    await click('[type=submit]')
    assert.ok(await js('document.querySelector("dialog").open'))
    await act('close')
    await wait('!document.querySelector("#entry")')
    assert.deepEqual(await stock(),['0','3'])
    await go('backup')
    await upload(json)
    await wait('document.querySelector("dialog").open')
    await click('[name=confirm]')
    await save()
    assert.equal(await capture('backup'),json)
    console.log('PASS report, search, CSV, JSON validation, cancel and replace')
    await exerciseCloud({js,wait,go,act,click,save,newRow,screenFits,capture,json})
    await wait('navigator.serviceWorker.controller!==null')
    const beforeReload=await js('performance.timeOrigin')
    stop()
    await send('Network.setCacheDisabled',{cacheDisabled:true})
    await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0})
    await send('Page.reload')
    await wait('performance.timeOrigin!=='+beforeReload)
    await ready()
    assert.ok(await js('performance.getEntriesByType("navigation")[0].workerStart>0'))
    assert.match(await body(),/32\.10/)
    await go('backup')
    await cached()
    assert.equal(await js('document.querySelector("#cloudBadge").textContent'), '表格 · 未上传')
    assert.ok(await js(`document.querySelector('[data-cloud="load"]') && !window.google &&
      !document.querySelector('script[src^="https:"]') && document.querySelector('#cloudPanel').innerText.includes('未连接')`))
    await send('Page.navigate',{url:url+'index.html?offline=1'})
    await wait('location.search==="?offline=1" && document.querySelector(".hero")!==null')
    await checkOfflineFiles()
    assert.deepEqual(await stock(),['1','3'])
    await viewport(360,800)
    for(const k of ['home','item','ledger','stock','purchase','sale','dish','supplier','report','backup'])await go(k)
    console.log('PASS offline reload, persisted balances, mobile screens')
    await go('dish')
    await act('edit:dish:5')
    await fill({name:'改良蛋面',amount:'0.25'})
    await save()
    await go('sale')
    await act('detail:6')
    assert.match(await body(),/测试蛋面/)
    assert.match(await body(),/1\.085/)
    await act('close')
    await wait('!document.querySelector("#entry")')
    await newRow('sale',{ref:'d5',amount:'1'})
    assert.deepEqual(await stock(),['0.75','2'])
    console.log('PASS offline editing, historical and updated recipe')
    await go('backup')
    const big=JSON.parse(json)
    for(let i=0;i<52;i++)big.events.push({...big.events.at(-1),amount:i*1000})
    await upload(JSON.stringify(big))
    await wait('document.querySelector("dialog").open')
    await click('[name=confirm]')
    await save()
    await go('ledger')
    await act('next')
    assert.equal(await js('document.querySelectorAll("tbody tr").length'),9)
    assert.equal((await capture('csv')).split('\r\n').length,60)
    console.log('PASS pagination and full export')
    // Reproduce the safe-integer overflow in the offline mobile dish list.
    const extreme=JSON.parse(json)
    const ingredient=extreme.events.find(e=>e.type==='item')
    const dish=extreme.events.find(e=>e.type==='dish')
    extreme.events=Array.from({length:100},(_,i)=>({...ingredient,name:'模拟原料'+i,
      opening:0,cost:i===99?1:99999999}))
    const recipe=extreme.events.map((_,i)=>({itemId:i+1,amount:i===99?500:999999999}))
    extreme.events.push({...dish,recipe})
    await go('backup')
    await upload(JSON.stringify(extreme))
    await wait('document.querySelector("dialog").open')
    await click('[name=confirm]')
    await save()
    await go('dish')
    assert.equal(await js('document.querySelector("tbody tr").cells[3].textContent'),'98999998911000.01')
    assert.ok((await capture('csv')).includes('"98999998911000.01"'))
    await act('edit:dish:101')
    await wait('document.querySelector("#preview")?.innerText.includes("98,999,998,911,000.01")')
    await screenFits()
    await act('close')
    await wait('!document.querySelector("#entry")')
    console.log('PASS offline maximum recipe cost with exact cents in list, CSV and editor')
    const concurrent=await js(`(async()=>{
      const {openDB,read,commit}=await import('./store.mjs')
      const db=await openDB()
      const current=await read(db)
      const both=await Promise.allSettled([commit(db,current.revision,current.book),commit(db,current.revision,current.book)])
      db.close()
      return both.map(r=>r.status).sort()
    })()`)
    assert.deepEqual(concurrent,['fulfilled','rejected'])
    console.log('PASS stale writer conflict')
  }
  assert.deepEqual(errors,[])
  console.log('PASS')
}finally{
  if(send&&ws.readyState===1){send('Browser.close').catch(()=>{});await sleep(500);ws.close()}
  if(child.exitCode===null)child.kill()
  stop()
  clearTimeout(timer)
}
