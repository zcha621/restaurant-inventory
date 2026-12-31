import test from 'node:test'
import assert from 'node:assert/strict'
import {emptyBook,day,MAX_BYTES,validate} from '../core.mjs'
import {sample} from '../demo.mjs'
import {TITLE,configOf,sheetsApi,checkedRead,readSnapshot,compareBook,upload} from '../sheets.mjs'
import {fakeSheets} from './fake-sheets.mjs'
const id='synthetic_table_ID'
const client='123-test.apps.googleusercontent.com'
function setup(){
  const proof=crypto.randomUUID()
  const mock=fakeSheets(id,proof)
  const api=sheetsApi(id,proof,Date.now()+60000,mock.request)
  return {api,mock}
}
const change=(book,name='更多')=>({...book,events:[...book.events,{date:day(),type:'supplier',edit:0,name,phone:'',contact:''}]})
test('只接受 ID 或标准 Google 表格链接，拒绝注入和公开发布链接',()=>{
  for(const input of [id,'https://docs.google.com/spreadsheets/d/'+id+'/edit?usp=sharing#gid=0',
    'https://docs.google.com/spreadsheets/u/0/d/'+id+'/'])assert.deepEqual(configOf(client,input),{client,id})
  for(const input of ['http://docs.google.com/spreadsheets/d/'+id,'https://docs.google.com.evil.test/spreadsheets/d/'+id,
    'https://docs.google.com/spreadsheets/d/e/published/pubhtml',id+'?gid=1','../'+id,id+'/junk','GOCSPX-invalid-secret'])
    assert.throws(()=>configOf(client,input))
  assert.throws(()=>configOf('bad',id))
  assert.throws(()=>sheetsApi(id+'/other','',1))
})
test('空表只读检查，首次创建独立区域，原始文本与历史快照往返',async()=>{
  const {api,mock}=setup()
  const start=await api.inspect()
  assert.equal(mock.writes,0)
  const empty=await upload(api,start,emptyBook())
  const book=change(sample(),'=1+1 🍜')
  const index=await upload(api,empty,book)
  assert.equal(index.entries.length,2)
  assert.equal(await compareBook(api,index,book),'equal')
  assert.deepEqual(await checkedRead(api,index,index.entries[0].id),emptyBook())
  assert.deepEqual(await checkedRead(api,index,index.entries[1].id),book)
  assert.equal(mock.bad,0)
  assert.deepEqual(mock.external.rows,[['synthetic untouched']])
  await assert.rejects(upload(api,index,book),/无需重复/)
  assert.equal(mock.writes,5)
})
test('原 5100 条样本占 36 片，单批可放下，UTF-8 完整且无公式求值',async t=>{
  const {api,mock}=setup()
  const book=emptyBook()
  for(let i=0;i<5100;i++)book.events.push({type:'supplier',edit:0,date:day(),name:'🍜'+i,contact:'甲'.repeat(40),phone:''})
  const index=await upload(api,await api.inspect(),book)
  t.diagnostic(JSON.stringify({writes:mock.writes,bytes:mock.writeBytes,completion:mock.writeBytes.at(-1)}))
  assert.equal(mock.writes,3)
  assert.deepEqual(mock.batches.map(b=>b.length),[1,36,1])
  assert.ok(mock.largest<1500000)
  assert.equal(mock.bad,0)
  assert.deepEqual(await checkedRead(api,index,index.entries[0].id),book)
})
test('同名空白或非本应用工作表、未来版本和结构变化均拒绝',async()=>{
  for(const title of [TITLE,'XM_Snapshots_v2']){
    const {api,mock}=setup()
    mock.tab={properties:{sheetId:7,title,sheetType:'GRID',gridProperties:{rowCount:100,columnCount:4}},rows:[]}
    await assert.rejects(api.inspect())
    mock.tab.rows=[['fake','a'.repeat(32),'Base64']]
    await assert.rejects(api.inspect())
    assert.equal(mock.writes,0)
  }
})
test('分片写入中断无完成标记，旧版本仍能恢复，检查后可手动重试',async()=>{
  const {api,mock}=setup()
  const saved=await upload(api,await api.inspect(),sample())
  mock.afterWrite=()=>{throw Error('lost response')}
  await assert.rejects(upload(api,saved,change(sample())),/网络/)
  const partial=await api.inspect()
  assert.equal(partial.partial,1)
  assert.equal(partial.entries.length,1)
  assert.deepEqual(await checkedRead(api,partial,partial.entries[0].id),sample())
  mock.afterWrite=null
  await assert.rejects(upload(api,saved,change(sample())),/远端/)
  const final=await upload(api,partial,change(sample()))
  assert.equal(final.entries.length,2)
})
test('回读被篡改、清单伪造、非法账本均拦截',async()=>{
  const {api,mock}=setup()
  const base=await upload(api,await api.inspect(),sample())
  const row=mock.tab.rows[1]
  row[3]='AAAA'
  await assert.rejects(readSnapshot(api,base,base.entries[0].id))
  await assert.rejects(upload(api,base,change(sample())))
  const bytes=new TextEncoder().encode('{"format":"invalid","events":[]}')
  const hash=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex')
  row[3]=Buffer.from(bytes).toString('base64')
  const done=mock.tab.rows[2]
  done[2]=JSON.stringify({...JSON.parse(done[2]),bytes:bytes.length,hash})
  await assert.rejects(readSnapshot(api,await api.inspect(),base.entries[0].id),/业务数据/)
  done[2]='{"v":2}'
  assert.ok((await api.inspect()).problem)
  assert.equal(mock.writes,3)
})
test('未提交的分片损坏不会被标为完成',async()=>{
  const {api,mock}=setup()
  mock.afterWrite=()=>{if(mock.writes===2)mock.tab.rows[1][3]='=formula()'}
  await assert.rejects(upload(api,await api.inspect(),sample()))
  assert.equal((await api.inspect()).entries.length,0)
})
test('阻止旧版本、不同本机历史、已知目标被替换和并发提交',async()=>{
  const {api,mock}=setup()
  const blank=await api.inspect()
  const base=await upload(api,blank,sample())
  await assert.rejects(upload(api,blank,change(sample())),/远端/)
  await assert.rejects(upload(api,base,change(emptyBook())),/分叉/)
  await assert.rejects(compareBook(api,base,sample(),{key:'foreign'}),/远端/)
  assert.equal(mock.writes,3)
  mock.beforeWrite=body=>{
    if(body.requests[0].appendCells.rows[0].values[0].userEnteredValue.stringValue==='done'){
      const other=structuredClone(mock.tab.rows.slice(1,3))
      other[0][1]=other[1][1]='f'.repeat(32)
      other[1][2]=JSON.stringify({...JSON.parse(other[1][2]),parent:base.entries[0].id})
      mock.tab.rows.push(...other)
    }
  }
  await assert.rejects(upload(api,base,change(sample())),/远端/)
  const fork=await api.inspect()
  assert.match(fork.problem,/分叉/)
  await assert.rejects(upload(api,fork,change(sample())),/分叉/)
  assert.deepEqual(await checkedRead(api,fork,fork.entries[0].id),sample())
})

test('忽略嵌套对象字段顺序，保留事件、配方和明细的顺序及字段值',async()=>{
  const {api,mock}=setup()
  const original=change(change(sample(),'合成甲'),'合成乙')
  const base=await upload(api,await api.inspect(),original)
  const reordered=JSON.parse(JSON.stringify(original,(_,value)=>
    value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).reverse()):value))
  validate(reordered)
  assert.equal(await compareBook(api,base,reordered),'equal')
  assert.equal(await compareBook(api,base,change(reordered)),'ahead')
  for(const mutate of [
    events=>events.push(...events.splice(-2).reverse()),
    events=>events.find(e=>e.recipe).recipe.reverse(),
    events=>events.find(e=>e.lines).lines.reverse(),
    events=>{events.find(e=>e.lines).lines[0].price++}
  ]){
    const different=structuredClone(reordered)
    mutate(different.events)
    validate(different)
    await assert.rejects(compareBook(api,base,different),/分叉/)
  }
  assert.equal(mock.writes,3)
})
test('比较读取分片期间远端追加新版本，拒绝旧的一致或领先结论',async()=>{
  for(const ahead of [false,true]){
    const {api,mock}=setup()
    const book=sample()
    const base=await upload(api,await api.inspect(),book)
    const competing={...api,chunks:async(...args)=>{
      const rows=await api.chunks(...args)
      await upload(api,base,change(book,'其他设备'))
      return rows
    }}
    const local=ahead?change(book,'本机新增'):book
    await assert.rejects(compareBook(competing,base,local),/远端版本发生变化/)
    await assert.rejects(upload(api,base,local),/远端版本发生变化/)
    assert.equal((await api.inspect()).entries.length,2)
    assert.equal(mock.writes,5)
  }
})
test('空表检查过程中出现专用工作表时拒绝过时结论',async()=>{
  const {api,mock}=setup()
  const blank=await api.inspect()
  await api.create()
  await assert.rejects(compareBook(api,blank,sample()),/远端版本发生变化/)
  assert.equal(mock.writes,1)
})

// Exercise the exact UTF-8 boundary entirely in memory, with no backup files.
function sizedBook(target){
  const book=emptyBook()
  const edit={type:'supplier',date:day(),edit:1,name:'测'.repeat(40),contact:'试'.repeat(40),phone:'例'.repeat(32)}
  const size=x=>Buffer.byteLength(JSON.stringify(x),'utf8')
  book.events.push({...edit,edit:0})
  const unit=size(edit)+1
  const count=Math.floor((target-size(book))/unit)-5
  book.events.push(...Array(count).fill(edit))
  const stub={...edit,contact:'',phone:''}
  const n=6
  let remaining=target-size(book)-n*(size(stub)+1)
  for(let i=0;i<n;i++){
    const bytes=Math.min(213,remaining)
    const value='字'.repeat(Math.floor(bytes/3))+'a'.repeat(bytes%3)
    book.events.push({...stub,contact:value.slice(0,40),phone:value.slice(40)})
    remaining-=bytes
  }
  assert.equal(remaining,0)
  assert.equal(size(book),target)
  return book
}
test('整批边界与多一字节分别产生 40 片和 40+1 片，完成标记独立写入',async t=>{
  for(const extra of [0,1]){
    const {api,mock}=setup()
    const book=sizedBook(1200000+extra)
    const saved=await upload(api,await api.inspect(),book)
    t.diagnostic(JSON.stringify({extra,writes:mock.writes,bytes:mock.writeBytes,completion:mock.writeBytes.at(-1)}))
    assert.equal(mock.writes,3+extra)
    assert.deepEqual(mock.batches,[['XIAOMAN/1'],Array(40).fill('part'),...(extra?[['part']]:[]),['done']])
    assert.ok(mock.writeBytes[1]>1600000&&mock.writeBytes.every(n=>n<1650000))
    assert.ok(mock.writeBytes.at(-1)<1024)
    assert.deepEqual(await checkedRead(api,saved,saved.entries[0].id),book)
  }
})
test('包含 JSON 开销的多字节请求超过单次限制时不发送',async()=>{
  const {api,mock}=setup()
  await assert.rejects(api.append(42,Array.from({length:15},()=>['字'.repeat(40000)])),/170 万/)
  assert.equal(mock.requests,0)
})
test('单次请求恰好 170 万 UTF-8 字节可发，多 1 字节不发送',async()=>{
  const {mock,api}=setup()
  mock.tab={properties:{sheetId:42,gridProperties:{rowCount:20}},rows:[]}
  const rows=Array.from({length:15},()=>[''])
  await api.append(42,rows)
  // Measure the actual JSON envelope separately, then add multibyte cell values.
  let left=1700000-mock.writeBytes[0]
  for(const row of rows){
    const n=Math.min(left,119997)
    row[0]='字'.repeat(Math.floor(n/3))+'a'.repeat(n%3)
    left-=n
  }
  assert.equal(left,0)
  await api.append(42,rows)
  assert.equal(mock.writeBytes[1],1700000)
  rows.at(-1)[0]+='a'
  await assert.rejects(api.append(42,rows),/170 万/)
  assert.equal(mock.requests,2)
  assert.equal(mock.writes,2)
})
test('两批之间发现外部并发写入，停止余下分片和完成标记',async()=>{
  const {api,mock}=setup()
  mock.afterWrite=()=>{
    if(mock.writes===2){
      mock.tab.rows.push(['part','f'.repeat(32),'0','AAAA'])
      mock.tab.properties.gridProperties.rowCount=mock.tab.rows.length
    }
  }
  await assert.rejects(upload(api,await api.inspect(),sizedBook(1200001)),/远端/)
  assert.equal(mock.writes,2)
  assert.equal((await api.inspect()).entries.length,0)
})
test('恰好 12 MiB 可写入并通过分片回读，超出 1 字节在任何请求前拒绝',async t=>{
  const {api,mock}=setup()
  const tooLarge=sizedBook(MAX_BYTES+1)
  assert.throws(()=>validate(tooLarge),/12 MB/)
  await assert.rejects(upload(api,null,tooLarge),/12 MB/)
  assert.equal(mock.requests,0)
  assert.equal(mock.writes,0)
  const exact=sizedBook(MAX_BYTES)
  validate(exact)
  const saved=await upload(api,await api.inspect(),exact)
  assert.equal(saved.entries[0].bytes,MAX_BYTES)
  assert.equal(saved.entries[0].positions.length,420)
  t.diagnostic(JSON.stringify({writes:mock.writes,largest:mock.largest,completion:mock.writeBytes.at(-1)}))
  assert.equal(mock.writes,13)
  assert.ok(mock.writeBytes.every(n=>n<1650000))
  assert.deepEqual(mock.batches.slice(1,-1).map(b=>b.length),[...Array(10).fill(40),20])
  assert.equal(mock.bad,0)
})
test('断开或超时后即使迟到的成功响应返回，也不会追加完成标记',async()=>{
  for(const reason of ['disconnect','timeout','suspended','expired']){
    const proof=crypto.randomUUID()
    const mock=fakeSheets(id,proof)
    const now=Date.now()
    const original=Date.now,originalTimeout=globalThis.setTimeout
    let expire
    const api=sheetsApi(id,proof,now+(reason==='expired'?10000:60000),async(url,options)=>{
      const result=await mock.request(url,options)
      if(mock.writes===2){
        if(reason==='disconnect')api.close()
        if(reason==='timeout')expire()
        if(reason==='suspended')Date.now=()=>now+40000
        if(reason==='expired')Date.now=()=>now+11000
      }
      return result
    })
    globalThis.setTimeout=(fn,ms,...args)=>{
      if(ms===35000)expire=fn
      return originalTimeout(fn,ms,...args)
    }
    try{
      await assert.rejects(upload(api,await api.inspect(),sample()),/中断|过期/)
      assert.equal(mock.writes,2)
      assert.ok(mock.tab.rows.every(r=>r[0]!=='done'))
    }finally{
      Date.now=original
      globalThis.setTimeout=originalTimeout
    }
  }
})

test('拒绝过期授权，受限错误消息不包含令牌和远端内容',async()=>{
  for(const code of [401,403,404,429,503]){
    const {api,mock}=setup()
    mock.fail=code
    await assert.rejects(api.inspect(),e=>e.name==='Error'&&e.code===(code===401?'auth':code===429?'quota':'invalid'))
    api.close()
    await assert.rejects(api.inspect(),/授权/)
    assert.equal(mock.requests,1)
  }
  const api=sheetsApi(id,crypto.randomUUID(),0,()=>assert.fail())
  await assert.rejects(api.inspect(),/授权/)
})
