import assert from 'node:assert/strict'
import {fakeSheets} from './fake-sheets.mjs'
export async function exerciseCloud({js,wait,go,act,click,save,newRow,screenFits,capture,json}) {

  // No Google network requests. Replace the SDK and Sheets transport in this document only.
  await js(`(()=>{
    const proof=crypto.randomUUID()
    const mock=window.mock=(${fakeSheets.toString()})('synthetic_table_ID',proof)
    const append=document.head.append.bind(document.head)
    const fetchLocal=window.fetch.bind(window)
    const actualTimeout=window.setTimeout.bind(window)
    window.setTimeout=(fn,ms,...args)=>{
      const timer=actualTimeout(fn,ms===90000?250:ms,...args)
      // Capture the current one-hour mock grant's expiry timer. Fire it while
      // the server has applied a write but the browser is still awaiting it.
      if(ms>3500000&&ms<=3600000)mock.expire=()=>{
        clearTimeout(timer)
        mock.expire=null
        fn(...args)
      }
      return timer
    }
    window.confirm=()=>mock.confirm
    mock.confirm=false
    mock.loads=0
    mock.auth='denied'
    document.head.append=tag=>{
      if(tag.src!=='https://accounts.google.com/gsi/client')return append(tag)
      mock.loads++
      window.google={accounts:{oauth2:{initTokenClient(options){
        if(options.include_granted_scopes!==false||options.scope!=='https://www.googleapis.com/auth/spreadsheets'||
          options.client_id!=='123-test.apps.googleusercontent.com')throw Error('Invalid OAuth config')
        return {requestAccessToken(){
          if(mock.auth==='denied')options.callback({error:'access_denied'})
          else options.callback({access_token:proof,scope:options.scope,expires_in:3600})
        }}
      }}}}
      tag.onload()
    }
    window.fetch=(uri,options)=>String(uri).startsWith('https://sheets.googleapis.com/')?
      mock.request(uri,options):fetchLocal(uri,options)
    mock.noLeak=async()=>{
      const {openDB,read}=await import('./store.mjs')
      const db=await openDB(),data=await read(db)
      db.close()
      return !JSON.stringify([data,localStorage,sessionStorage,document.body.innerHTML,mock.tab]).includes(proof)
    }
    mock.network=online=>{
      Object.defineProperty(navigator,'onLine',{configurable:true,value:online})
      dispatchEvent(new Event(online?'online':'offline'))
    }
  })()`)
  const cloud=key=>click(`[data-cloud="${key}"]`)
  const status=text=>wait(`document.querySelector('.cloudResult')?.innerText.includes(${JSON.stringify(text)})`)
  const delay=()=>js('new Promise(resolve=>setTimeout(resolve,450))')
  const url='https://docs.google.com/spreadsheets/d/synthetic_table_ID/edit#gid=99'
  const client='123-test.apps.googleusercontent.com'
  const inputs=()=>js(`['sheetId','clientId'].map(id=>document.getElementById(id).value)`)
  for(const [target,oauth,error] of [[url,'incomplete','客户端 ID'],['invalid',client,'表格原始网址']]){
    await js(`mock.oldInput=document.querySelector('#sheetId')
      mock.oldInput.value=${JSON.stringify(target)}
      document.querySelector('#clientId').value=${JSON.stringify(oauth)}`)
    await cloud('configure')
    await status(error)
    assert.equal(await js('mock.oldInput.isConnected'),false)
    assert.deepEqual(await inputs(),[target,oauth])
    assert.equal(await js('mock.loads+mock.requests'),0)
    assert.equal(await js(`Object.keys(localStorage).some(k=>k.startsWith('xiaoman:sheets:'))`),false)
  }
  await js(`delete mock.oldInput
    document.querySelector('#sheetId').value=${JSON.stringify(url)}
    mock.network(false)
    mock.network(true)`)
  assert.deepEqual(await inputs(),[url,client])
  console.log('PASS both configuration fields survive validation redraws and network changes without persistence')
  await cloud('configure')
  assert.equal(await js('mock.loads+mock.requests'),0)
  await cloud('load')
  await status('请登录')
  await cloud('login')
  await status('未获得')
  assert.equal(await js('mock.requests'),0)
  await js(`mock.auth='ok'`)
  await cloud('login')
  await status('首次保存')
  await screenFits()
  await cloud('upload')
  assert.equal(await js('mock.writes'),0)
  await js('mock.confirm=true')
  await cloud('upload')
  await status('回读核对第 1 版')
  assert.equal(await js('mock.writes'),3)
  assert.equal(await js('mock.noLeak()'),true)
  await cloud('auto')
  await js('mock.network(false)')
  await go('supplier')
  await newRow('supplier',{name:'离线合成一'})
  await newRow('supplier',{name:'离线合成二'})
  await go('backup')
  await delay()
  assert.equal(await js('mock.writes'),3)
  assert.ok(await js('document.querySelector("#cloudPanel").innerText.includes("等待本页联网")'))
  await js('mock.network(true)')
  await status('回读核对第 2 版')
  assert.equal(await js('mock.writes'),5)
  await screenFits()
  await cloud('off')
  await go('supplier')
  await newRow('supplier',{name:'只写本地'})
  await go('backup')
  await delay()
  assert.equal(await js('mock.writes'),5)
  // Simulate a foreign writer that has started but has not committed.
  await js(`mock.tab.rows.push(['part','e'.repeat(32),'0','AAAA'])`)
  await cloud('upload')
  await status('远端版本发生变化')
  assert.equal(await js('mock.writes'),5)
  await cloud('inspect')
  await status('本机有新记录')
  await js('mock.fail=401')
  await cloud('upload')
  await status('授权过期')
  assert.equal(await js('mock.writes'),5)
  await js('mock.fail=0')
  await cloud('login')
  await status('本机有新记录')
  // A late response to a completed write must not become a success receipt
  // after expiry. Reconnect and read the server before deciding to retry.
  const receipt=()=>js(`JSON.parse(localStorage.getItem('xiaoman:sheets:'+new URL('./',location.href).pathname)).receipt`)
  const previous=await receipt()
  const localBook=await capture('backup')
  await js(`(()=>{
    const request=mock.request
    mock.request=async(uri,options)=>{
      const result=await request(uri,options)
      if(uri.endsWith(':batchUpdate')&&mock.batches.at(-1)[0]==='done'){
        mock.request=request
        mock.pendingSignal=options.signal
        await new Promise(resolve=>{mock.release=resolve})
        mock.returned=true
      }
      return result
    }
  })()`)
  await cloud('upload')
  await wait('typeof mock.release==="function"')
  assert.equal(await js('mock.writes'),7)
  assert.equal(await js(`mock.tab.rows.filter(r=>r[0]==='done').length`),3)
  assert.equal(await js('document.querySelector("#cloudBadge").innerText'),'表格 · 正在上传')
  const requests=await js('mock.requests')
  await js('mock.expire()')
  await status('授权已过期')
  await status('未确认的写入可能已完成')
  await status('重新连接并检查版本')
  assert.ok(await js(`mock.pendingSignal.aborted && document.querySelector('[data-cloud="login"]') &&
    !document.querySelector('[data-cloud="upload"],[data-cloud="auto"],[data-cloud="off"]')`))
  await js('mock.release()')
  await wait('mock.returned')
  await delay()
  assert.equal(await js('mock.requests'),requests)
  assert.deepEqual(await receipt(),previous)
  assert.equal(await capture('backup'),localBook)
  assert.equal(await js('document.querySelector("#cloudBadge").innerText'),'表格 · 需核对')
  await status('未确认的写入可能已完成')
  assert.match(await js('document.querySelector("#cloudPanel").innerText'),/当前版本未确认上传/)
  assert.equal(await js('mock.noLeak()'),true)
  // Another client commits a new version after the head was listed but
  // before its payload finishes downloading. Do not acknowledge the old head.
  await js(`(()=>{
    const request=mock.request
    mock.request=async(uri,options)=>{
      const result=await request(uri,options)
      if(uri.endsWith('batchGetByDataFilter')&&JSON.parse(options.body).dataFilters[0].gridRange.startColumnIndex===3){
        mock.request=request
        const [part,done]=structuredClone(mock.tab.rows.slice(-2))
        const parent=done[1]
        part[1]=done[1]=crypto.randomUUID().replaceAll('-','')
        done[2]=JSON.stringify({...JSON.parse(done[2]),parent})
        mock.tab.rows.push(part,done)
        mock.tab.properties.gridProperties.rowCount=Math.max(mock.tab.properties.gridProperties.rowCount,mock.tab.rows.length)
      }
      return result
    }
  })()`)
  await cloud('login')
  await status('远端版本发生变化')
  assert.deepEqual(await receipt(),previous)
  assert.ok(await js(`document.querySelector('[data-cloud="upload"]').disabled &&
    document.querySelector('[data-cloud="auto"]').disabled`))
  assert.equal(await js('mock.writes'),7)
  await cloud('inspect')
  await status('当前账本与远端最新版一致')
  assert.equal((await receipt()).id,await js('mock.tab.rows.at(-1)[1]'))
  assert.notEqual((await receipt()).id,previous.id)
  assert.equal(await js('mock.writes'),7)
  assert.ok(await js(`document.querySelector('[data-cloud="upload"]').disabled`))
  console.log('PASS expiry during final write, unknown outcome, ignored late response and read-only reconciliation')
  console.log('PASS concurrent change during comparison blocks receipt and auto-upload until rechecked')
  await js(`document.querySelector('#cloudVersion').selectedIndex=3`)
  await cloud('restore')
  await wait('document.querySelector("dialog").open')
  await click('dialog [type=submit]')
  assert.ok(await js('document.querySelector("dialog").open'))
  await act('close')
  await wait('!document.querySelector("#entry")')
  assert.equal(JSON.parse(await capture('backup')).events.length,11)
  await cloud('restore')
  await wait('document.querySelector("dialog").open')
  await click('[name=confirm]')
  await save()
  assert.equal(await capture('backup'),json)
  assert.equal(await js('mock.noLeak()'),true)
  assert.equal(await js('mock.bad'),0)
  await cloud('login')
  await status('分叉')
  assert.ok(await js(`document.querySelector('[data-cloud="upload"]').disabled`))
  await cloud('disconnect')
  await act('demo')
  await go('backup')
  assert.equal(await js('document.querySelector("#cloudPanel")'),null)
  await act('menu')
  await act('demo')
  await wait('document.querySelector("#cloudBadge")!==null')
  await go('backup')
  assert.equal(await js('mock.loads'),1)
  assert.equal(await js('mock.writes'),7)
  console.log('PASS mocked OAuth, upload, offline queue, throttle, opt-out, conflict, 401, confirmed historical restore, isolated demo and memory-only credential')
}
