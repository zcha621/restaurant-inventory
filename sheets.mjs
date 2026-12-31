import {MAX_BYTES,readBackupBytes,validate} from './core.mjs'

export const TITLE='XM_Snapshots_v1'
export const SCOPE='https://www.googleapis.com/auth/spreadsheets'
const MAGIC='XIAOMAN/1'
const PART_BYTES=30000, BATCH=40, MAX_ROWS=12000
const MAX_REQUEST_BYTES=1700000
const ID=/^[a-f0-9]{32}$/
const hex=bytes=>Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')
const randomId=()=>hex(crypto.getRandomValues(new Uint8Array(16)))
const encode=text=>new TextEncoder().encode(text)
const digest=async bytes=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))
export class SheetError extends Error {
  constructor(message,code='invalid'){super(message);this.code=code}
}
function check(ok,message='快照损坏或格式不兼容，已停止操作。'){
  if(!ok)throw new SheetError(message)
}
export function configOf(client,source){
  client=client.trim()
  const input=source.trim()
  check(/^\d+(?:-[A-Za-z0-9_-]+)?\.apps\.googleusercontent\.com$/.test(client)&&client.length<=250,
    '请填写 Google Web 客户端 ID。')
  const match=input.match(/^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)(?:\/(?:edit|view|preview|copy)?)?(?:[?#][^\s]*)?$/)
  const id=match?match[1]:input
  check(/^[A-Za-z0-9_-]{10,160}$/.test(id)&&!/^GOCSPX-/i.test(id),'请填写 Google 表格原始网址或 ID，不接受发布链接或其他域名。')
  return {client,id}
}
function failStatus(status){
  if(status===401)throw new SheetError('Google 授权过期或已撤销，请重新登录。','auth')
  if(status===403)throw new SheetError('访问被拒绝。请检查表格读写权限、Sheets API 开通状态及配额。')
  if(status===404)throw new SheetError('表格不存在或当前账号无权访问。')
  if(status===429)throw new SheetError('请求过于频繁。请至少等一分钟后重新检查版本。','quota')
  throw new SheetError('表格请求失败（HTTP '+status+'），请重新检查版本。')
}

// Tokens are confined to this session. Never follow redirects or expose error bodies.
export function sheetsApi(id,access,expires,request=fetch){
  check(/^[A-Za-z0-9_-]{10,160}$/.test(id))
  const base='https://sheets.googleapis.com/v4/spreadsheets/'+id
  let closed=false
  const abort=new AbortController()
  const reads=[]
  // Keep some headroom under the per-user read quota on large snapshots.
  async function pace(){
    while(!closed){
      while(reads.length&&reads[0]<=Date.now()-61000)reads.shift()
      if(reads.length<56){reads.push(Date.now());return}
      await new Promise(resolve=>{
        const timer=setTimeout(resume,Math.max(1,reads[0]+61000-Date.now()))
        function resume(){
          clearTimeout(timer)
          abort.signal.removeEventListener('abort',resume)
          resolve()
        }
        abort.signal.addEventListener('abort',resume)
      })
    }
  }
  async function call(path,body){
    const payload=body?JSON.stringify(body):undefined
    if(payload)check(encode(payload).byteLength<=MAX_REQUEST_BYTES,'单次表格请求超过 170 万字节，已停止。')
    if(path!==':batchUpdate')await pace()
    if(closed||!(Date.now()<expires)||!access)throw new SheetError('授权已结束，请重新登录。','auth')
    const signal=new AbortController()
    const cancel=()=>signal.abort()
    const deadline=Date.now()+35000
    const timer=setTimeout(cancel,35000)
    abort.signal.addEventListener('abort',cancel)
    try{
      const headers={Authorization:'Bearer '+access}
      if(body)headers['Content-Type']='application/json'
      const res=await request(base+path,{method:body?'POST':'GET',headers,signal:signal.signal,
        body:payload,redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'})
      if(!res.ok)failStatus(res.status)
      const data=await res.json()
      if(signal.signal.aborted||Date.now()>=deadline)throw new SheetError('请求中断或超时，结果未知。请重新检查版本。','network')
      if(!(Date.now()<expires))throw new SheetError('授权已过期，请重新登录。','auth')
      check(!closed&&data?.spreadsheetId===id,'表格返回的标识与目标不符。')
      return data
    }catch(error){
      if(error instanceof SheetError)throw error
      throw new SheetError('网络中断、超时或响应无效。请联网后检查版本，勿直接重复上传。','network')
    }finally{
      clearTimeout(timer)
      abort.signal.removeEventListener('abort',cancel)
    }
  }
  async function grid(sheetId,r0,r1,c0,c1){
    const gridRange={sheetId,startRowIndex:r0,endRowIndex:r1,startColumnIndex:c0,endColumnIndex:c1}
    const data=await call('/values:batchGetByDataFilter',{dataFilters:[{gridRange}],majorDimension:'ROWS',valueRenderOption:'FORMULA'})
    const rows=data.valueRanges?.[0]?.valueRange?.values
    check(data.valueRanges?.length===1&&Array.isArray(rows)&&rows.length<=r1-r0,
      '应用专用区为空或不完整，已停止读写。请检查原表或换一份新表。')
    return rows
  }
  // AppendCells with stringValue is a literal (RAW) write by numeric sheetId.
  const append=(sheetId,rows)=>({appendCells:{sheetId,fields:'userEnteredValue',
    rows:rows.map(row=>({values:row.map(stringValue=>({userEnteredValue:{stringValue}}))}))}})
  const batch=async requests=>{
    const data=await call(':batchUpdate',{requests})
    check(data.replies?.length===requests.length,'写入回执不完整，请检查远端版本。')
  }
  return {
    close(){closed=true;access='';abort.abort()},
    async inspect(){
      const data=await call('?fields=spreadsheetId,sheets(properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount)))')
      check(Array.isArray(data.sheets)&&data.sheets.length>0&&data.sheets.every(s=>typeof s?.properties?.title==='string'))
      const props=data.sheets.map(s=>s.properties)
      const owned=props.filter(p=>p.title.toLowerCase().startsWith('xm_snapshots_'))
      if(!owned.length)return {key:'',stamp:'',entries:[],partial:0,problem:'',rows:[]}
      const p=owned[0],g=p.gridProperties
      check(owned.length===1&&p.title===TITLE&&Number.isInteger(p.sheetId)&&p.sheetId>=0&&p.sheetType==='GRID'&&
        g?.columnCount===4&&Number.isInteger(g.rowCount)&&g.rowCount>0,
        '同名、未知版本或结构异常的工作表，拒绝写入。请使用新表。')
      const rows=await grid(p.sheetId,0,Math.min(g.rowCount,MAX_ROWS+1),0,3)
      return catalog(p.sheetId,rows)
    },
    async create(){
      const sheetId=crypto.getRandomValues(new Uint32Array(1))[0]%2147483646+1
      const uid=randomId()
      const properties={sheetId,title:TITLE,gridProperties:{rowCount:20,columnCount:4}}
      await batch([{addSheet:{properties}},append(sheetId,[[MAGIC,uid,'Base64']])])
      return sheetId+':'+uid
    },
    append:(sheetId,rows)=>batch([append(sheetId,rows)]),
    chunks:(sheetId,from,to)=>grid(sheetId,from,to,3,4)
  }
}

export const conflict='远端版本发生变化或与本机分叉。请先导出 JSON，再检查版本、选择恢复或改用新表。'
async function catalog(sheetId,rows){
  const header=rows[0]
  check(header?.length===3&&header[0]===MAGIC&&typeof header[1]==='string'&&ID.test(header[1])&&header[2]==='Base64',
    '工作表缺少小满食账标识或版本不符，拒绝读写。请改用新表。')
  const key=sheetId+':'+header[1]
  const entries=[],groups=new Map(),seen=new Set()
  let problem=rows.length>MAX_ROWS?'专用区已满，请使用新表。':''
  for(let i=1;i<rows.length;i++){
    const row=rows[i]
    try{
      check(Array.isArray(row)&&row.length===3&&row.every(x=>typeof x==='string')&&ID.test(row[1]))
      const [kind,id,data]=row
      check(!seen.has(id))
      if(kind==='part'){
        if(!groups.has(id))groups.set(id,[])
        const positions=groups.get(id)
        check(data===String(positions.length))
        positions.push(i)
        continue
      }
      check(kind==='done'&&data.length<500)
      const meta=JSON.parse(data)
      const positions=groups.get(id)
      check(positions&&meta.v===1&&Object.keys(meta).sort().join(',')==='at,bytes,events,hash,parent,v')
      check(Number.isSafeInteger(meta.bytes)&&meta.bytes>0&&meta.bytes<=MAX_BYTES&&positions.length===Math.ceil(meta.bytes/PART_BYTES))
      check(Number.isSafeInteger(meta.events)&&meta.events>=0&&meta.events<=50000&&typeof meta.hash==='string'&&/^[a-f0-9]{64}$/.test(meta.hash))
      check(typeof meta.at==='string'&&new Date(meta.at).toISOString()===meta.at&&typeof meta.parent==='string'&&(meta.parent===''||ID.test(meta.parent)))
      if(meta.parent!==(entries.at(-1)?.id||''))problem=conflict
      entries.push({...meta,id,positions})
      groups.delete(id)
      seen.add(id)
    }catch{problem='发现未知记录、损坏的索引或不支持的版本。仅可尝试读取完整历史版本，请另用新表保存。'}
  }
  return {key,sheetId,entries,partial:groups.size,problem,rows,stamp:await digest(encode(JSON.stringify(rows)))}
}
export async function readSnapshot(api,index,id){
  const meta=index.entries.find(m=>m.id===id)
  check(meta,'找不到指定版本。')
  const bytes=new Uint8Array(meta.bytes)
  let offset=0
  for(let i=0;i<meta.positions.length;){
    const start=meta.positions[i]
    let n=1
    while(n<BATCH&&meta.positions[i+n]===start+n)n++
    const rows=await api.chunks(index.sheetId,start,start+n)
    check(rows.length===n)
    for(const row of rows){
      check(row.length===1&&typeof row[0]==='string'&&row[0].length<=40000&&/^[A-Za-z0-9+/]+={0,2}$/.test(row[0]))
      let binary
      try{binary=atob(row[0])}catch{throw new SheetError('快照分片编码损坏。')}
      check(binary.length===Math.min(PART_BYTES,meta.bytes-offset))
      for(let k=0;k<binary.length;k++)bytes[offset++]=binary.charCodeAt(k)
    }
    i+=n
  }
  check(offset===meta.bytes&&await digest(bytes)===meta.hash,'快照校验失败，请选择其他完整版本。')
  let book
  try{book=readBackupBytes(bytes)}
  catch{throw new SheetError('远端账本格式、版本、日期或业务数据无效，无法恢复。')}
  check(meta.events===book.events.length)
  return book
}

// A local book can extend an existing snapshot, but cannot silently replace a
// different history. The index stamp also covers unfinished or competing writes.
export function sameIndex(expected,current){
  check(expected&&current.key===expected.key&&current.stamp===expected.stamp,conflict)
}
// Only compare validated journal entries. Object member order has no meaning,
// but the order of events, ingredients and bill lines must match exactly.
function sameValue(a,b){
  if(a===b)return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object')return false
  if(Array.isArray(a))return Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>sameValue(v,b[i]))
  const keys=Object.keys(a)
  return !Array.isArray(b)&&keys.length===Object.keys(b).length&&
    keys.every(k=>Object.hasOwn(b,k)&&sameValue(a[k],b[k]))
}
export async function compareBook(api,index,book,receipt,beforeRecheck){
  check(!index.problem,index.problem)
  const head=index.entries.at(-1)
  if(receipt)check(index.key===receipt.key&&index.entries.some(m=>m.id===receipt.id&&m.hash===receipt.hash),conflict)
  let relation='empty'
  if(head){
    const remote=await readSnapshot(api,index,head.id)
    check(book.events.length>=remote.events.length&&remote.events.every((e,i)=>sameValue(e,book.events[i])),conflict)
    relation=book.events.length===remote.events.length?'equal':'ahead'
  }
  if(beforeRecheck)await beforeRecheck()
  // Detect changes during the download and local revision check. This does
  // not lock the remote sheet against a writer after the final read.
  sameIndex(index,await api.inspect())
  return relation
}
export async function checkedRead(api,index,id){
  sameIndex(index,await api.inspect())
  const book=await readSnapshot(api,index,id)
  sameIndex(index,await api.inspect())
  return book
}
export async function upload(api,expected,book,guard=async()=>{}){
  validate(book)
  const bytes=encode(JSON.stringify(book))
  // Bound the actual payload before any API call, including creating a sheet.
  check(bytes.byteLength<=MAX_BYTES,'账本超过 12 MiB，已取消上传。')
  const hash=await digest(bytes)
  let base=await api.inspect()
  sameIndex(expected,base)
  const relation=await compareBook(api,base,book)
  check(relation!=='equal','与远端最新版本一致，无需重复上传。')
  const count=Math.ceil(bytes.length/PART_BYTES)
  check((base.rows.length||1)+count+1<=MAX_ROWS,'专用区已满，请使用新表。')
  if(!base.key){
    await guard()
    const key=await api.create()
    base=await api.inspect()
    check(base.key===key&&base.rows.length===1,conflict)
  }
  const id=randomId()
  const meta={v:1,parent:base.entries.at(-1)?.id||'',at:new Date().toISOString(),hash,events:book.events.length,bytes:bytes.length}
  const expectedRows=base.rows.slice()
  async function verify(){
    const fresh=await api.inspect()
    check(fresh.key===base.key&&!fresh.problem&&JSON.stringify(expectedRows)===JSON.stringify(fresh.rows),conflict)
    return fresh
  }
  // Separate immutable part rows from the final commit marker. An interruption
  // can leave unused parts, never a marker for an unverified download.
  const positions=[]
  for(let i=0;i<count;){
    // compareBook or create already rechecked the index before the first batch.
    if(i>0)await verify()
    const rows=[]
    while(i<count&&rows.length<BATCH){
      const binary=String.fromCharCode(...bytes.subarray(i*PART_BYTES,(i+1)*PART_BYTES))
      const row=['part',id,String(i++),btoa(binary)]
      rows.push(row)
      positions.push(expectedRows.length)
      expectedRows.push(row.slice(0,3))
    }
    await guard()
    await api.append(base.sheetId,rows)
  }
  await verify()
  await readSnapshot(api,{sheetId:base.sheetId,entries:[{...meta,id,positions}]},id)
  await verify()
  await guard()
  const done=['done',id,JSON.stringify(meta)]
  await api.append(base.sheetId,[done])
  expectedRows.push(done)
  const final=await verify()
  await readSnapshot(api,final,id)
  return verify()
}
