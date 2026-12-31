import {day, qty, money, decimal, parseNumber, lineCost, recipeCost, sum, types, replay, validate, readBackupBytes, csv, MAX_BYTES, previewStock} from './core.mjs'
import { openDB, read, commit } from './store.mjs'
import { icon } from './icons.mjs'
import { sample } from './demo.mjs'
import { createCloud } from './cloud.mjs'

const $ = (s,root=document)=>root.querySelector(s)
const all = (s,root=document)=>[...root.querySelectorAll(s)]
const modal = $('#modal')
const esc = v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const pages = {home:'首页',sale:'销售记录',purchase:'采购记录',stock:'库存管理',ledger:'库存流水',item:'食材商品',dish:'菜品配方',supplier:'供应商',report:'经营分析',backup:'备份与恢复'}
const titles = {sale:'销售开单',purchase:'采购入库',count:'库存盘点',waste:'损耗登记',item:'新增商品',dish:'新增菜品',supplier:'新增供应商'}
const values = map=>[...map.values()]
let db, book, revision, state, example=false, page='home', collapsed=false, range=7
const cloud=createCloud({local:()=>({book,revision,example}),current:()=>read(db),offerRestore,esc,notify})
let query='', filter='', start='', end='', csvData=[], pending, busy=false, toastTimer, pageIndex=0, renderedDay
const yuan = n=>'¥'+money(n)
const button = (action,text,symbol,cls='',extra='')=>`<button type="button" class="${cls}" data-action="${action}" ${extra}>${symbol?icon(symbol,17):''}${text}</button>`
const link = (dest,text='查看全部')=>button('go:'+dest,text+icon('right',14),'','link')
const primary = name=>button('new:'+name,titles[name],'plus','primary')
const option = (key,text,selected)=>`<option value="${esc(key)}" ${String(key)===String(selected)?'selected':''}>${esc(text)}</option>`
const badge = (text,cls='')=>`<span class="badge ${cls}">${esc(text)}</span>`
function notify(text) {
  clearTimeout(toastTimer)
  $('#toast').textContent=text
  toastTimer=setTimeout(()=>$('#toast').textContent='',3200)
}
function nav() {
  const section = keys=>keys.map(key=>button('go:'+key,pages[key],key,page===key?'selected':'')).join('')
  return `<aside><div class="brand"><img width="37" src="./logo.svg" alt="">小满食账</div>
    <nav>${section(['home'])}<small>日常经营</small>${section(['sale','purchase','stock','ledger'])}
    <small>基础资料</small>${section(['item','dish','supplier'])}
    <small>数据管理</small>${section(['report','backup'])}</nav>
    <div class="try">${button('demo',example?'退出示例':'体验示例账本','demo')}</div></aside>`
}
function render() {
  renderedDay=day()
  const now=new Date()
  $('#app').className=collapsed?'collapsed':''
  $('#app').innerHTML=`${nav()}<div class="shade" data-action="menu"></div><div class="shell">
    <header><div>${button('menu','','menu','bare','aria-label="切换导航"')}<b>${pages[page]}</b></div>
    <div class="tools"><span>${icon('calendar',17)}${now.toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric',weekday:'long'})}</span>
    ${button('go:backup',example?'示例模式':'<b id="cloudBadge">本机存储</b>','local','bare')}<i>店</i></div></header>
    <main>${example?`<div class="notice">示例账本 · 改动仅供试用，退出或刷新即丢弃${button('demo','退出示例','','link')}</div>`:''}
    ${page==='home'?dashboard():page==='backup'?backups():listPage()}</main></div>`
  if($('#results')) updateTable()
  cloud.paint()
  document.title=pages[page]+' · 小满食账'
}
function navigate(key,selection='') {
  page=key; query=''; filter=selection; pageIndex=0
  start=key==='report'?day(-6):''
  end=key==='report'?day():''
  render()
  window.scrollTo(0,0)
}
function metrics(data) {
  return `<div class="metrics">${data.map(([title,value,symbol,color,to])=>`<button class="card metric" data-action="go:${to}">
    <span><i class="${color}">${icon(symbol,20)}</i>${title}${icon('right',15)}</span><strong>${value}</strong></button>`).join('')}</div>`
}
function dashboard() {
  const h=new Date().getHours()
  const today=state.bills.filter(b=>b.date===day())
  const amount=type=>sum(today.filter(b=>b.type===type),b=>b.total)
  const n=state.alerts.length
  return `<section class="hero"><h1>${h<6?'夜深了':h<12?'上午好':h<14?'中午好':h<18?'下午好':'晚上好'}，店长！</h1>
    <p>${example?'当前使用虚构的练习数据。':`账本保存在当前浏览器，请定期备份。 ${button('go:backup','立即备份'+icon('up',15),'','link')}`}</p>
    <div class="actions">${button('new:sale','销售开单','plus','primary')}${['purchase','count','waste'].map(k=>button('new:'+k,titles[k],k)).join('')}</div></section>
    ${metrics([['今日销售额',yuan(amount('sale')),'coin','orange','sale'],['今日采购额',yuan(amount('purchase')),'purchase','green','purchase'],
      ['库存参考价值',yuan(state.value),'item','blue','stock'],['库存预警',`${n} <small>种</small>`,'alert','red','low']])}
    <div class="overview"><section class="card chart"><div class="row"><h2>经营趋势</h2><div class="switch">${[7,30].map(n=>button('range:'+n,'近'+n+'天','',range===n?'on':'')).join('')}</div></div>
    ${chart()}</section>
    <section class="card warnings"><div class="row"><h2>库存预警 ${n?badge(n,'red'):''}</h2>${link('low')}</div>
    ${n?state.alerts.slice(0,4).map(i=>`<div class="warn"><i class="orange">${icon('item')}</i><div><b>${esc(i.name)}</b><small>预警线 ${qty(i.low)} ${esc(i.unit)}</small></div><strong>${qty(state.stock.get(i.id))} ${esc(i.unit)}</strong></div>`).join(''):
      `<div class="empty"><img width="124" src="./crate.svg" alt=""><b>${state.items.size?'库存充足':'暂无库存预警'}</b>${state.items.size?'全部商品高于预警线':`添加商品并设置预警线后显示${button('new:item','新增商品','plus','link')}`}</div>`}</section></div>
    <section class="card recent"><div class="row"><h2>最近库存流水</h2>${link('ledger')}</div>
    ${ledgerTable(state.ledger.slice(-5).reverse(),false)}</section>`
}
function chart() {
  const data=Array.from({length:range},(_,i)=>[day(i-range+1),0,0])
  const days=new Map(data.map(row=>[row[0],row]))
  for(const b of state.bills) if(days.has(b.date)) days.get(b.date)[b.type==='sale'?1:2]+=b.total
  const max=Math.max(...data.map(r=>Math.max(r[1],r[2])))
  const step=max?Math.ceil(max/400)*100:10000
  const points=k=>data.map((r,i)=>[1000*i/(range-1),200-50*r[k]/step])
  const series=(k,color)=>{
    const pts=points(k)
    return `<svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="c${k}" x2="0" y2="1">
      <stop stop-color="${color}" stop-opacity=".18"/><stop offset="1" stop-color="${color}" stop-opacity=".01"/></linearGradient></defs>
      <polygon points="0,200 ${pts.join(' ')} 1000,200" fill="url(#c${k})"/><polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>
      ${range===7?pts.map(([x,y])=>`<i style="left:${x/10}%;top:${y/2}%;border-color:${color}"></i>`).join(''):''}`
  }
  return `<div class="legend"><span>销售额</span><span>采购额</span>单位：元</div>
    <div class="plot">${[0,1,2,3,4].map(n=>`<div style="bottom:${n*25}%"><em>${n*step/100}</em></div>`).join('')}
    ${series(2,'#21ad90')}${series(1,'#fa6829')}
    ${data.map(([d,s,p],i)=>`<span tabindex="0" style="left:${100*i/(range-1)}%;width:${100/range}%">
      ${range===7||i%6===0||i===29?`<em>${d.slice(5).replace('-','/')}</em>`:''}<small>${d}<br>销售 ${yuan(s)}<br>采购 ${yuan(p)}</small></span>`).join('')}</div>`
}
let offlineStatus='正在检查离线缓存…'
function setOfflineStatus(text,warn=false) {
  offlineStatus=text
  const el=$('#offlineStatus')
  if(el)el.textContent=text
  if(warn)notify('离线缓存不可用，详情见「备份与恢复」')
}
async function setupOffline() {
  if(!window.isSecureContext)return setOfflineStatus('离线功能需要 HTTPS 或本机回环地址。')
  if(!('serviceWorker' in navigator))return setOfflineStatus('此浏览器未提供 Service Worker，请检查浏览器设置。')
  const sw=navigator.serviceWorker
  const scope=new URL('./',location.href).href
  const script=new URL('./sw.js',scope).href
  let failure=''
  sw.addEventListener('message',event=>{
    if(event.source?.scriptURL!==script||event.data?.type!=='xiaoman-install-error')return
    failure='静态资源缓存失败，检查文件、响应类型与存储空间。'+event.data.detail
    setOfflineStatus(failure,true)
  })
  let registration
  try {
    registration=await sw.register(script,{scope,updateViaCache:'none'})
  } catch(err) {
    console.warn('Service Worker 注册失败',err)
    let detail=err.message
    try {
      const res=await fetch(script,{cache:'no-store'})
      detail='sw.js · HTTP '+res.status+' · '+(res.headers.get('content-type')||'缺少 Content-Type')+'。'+detail
    } catch { /* Keep the original registration error when the server is unreachable. */ }
    setOfflineStatus('离线注册失败，请检查 sw.js 的 JavaScript MIME、网络和浏览器权限。'+detail,true)
    return
  }
  function verify() {
    const worker=sw.controller
    if(worker?.scriptURL!==script||worker.state!=='activated')return
    const channel=new MessageChannel()
    const timeout=setTimeout(()=>{
      channel.port1.close()
      if(!failure)setOfflineStatus('未能确认缓存完整性，请联网关闭全部旧页面后重开。')
    },5000)
    channel.port1.onmessage=event=>{
      clearTimeout(timeout)
      channel.port1.close()
      if(worker!==sw.controller||failure)return
      const {missing}=event.data
      if(missing.length)setOfflineStatus('离线缓存缺少 '+missing.join('、')+'，请联网检查静态文件。',true)
      else setOfflineStatus('离线缓存已就绪，可在此浏览器离线刷新当前地址。缓存不含账本，仍需另行备份。')
    }
    worker.postMessage('xiaoman-check',[channel.port2])
  }
  sw.addEventListener('controllerchange',verify)
  function watch(worker) {
    if(!worker)return
    function update() {
      if(worker.state==='activated')verify()
      if(worker.state==='redundant'&&!failure&&!registration.active)
        setOfflineStatus('离线安装失败，请检查静态资源与存储空间。',true)
      if(worker.state==='installed'&&registration.active)
        setOfflineStatus('新版已缓存，请关闭全部旧页面后联网重开。')
    }
    worker.addEventListener('statechange',update)
    update()
  }
  registration.addEventListener('updatefound',()=>watch(registration.installing))
  watch(registration.installing||registration.waiting||registration.active)
  if(!registration.active&&!registration.installing&&!registration.waiting&&!failure)
    setOfflineStatus('未发现可用的离线缓存，请检查静态资源与存储权限。',true)
}
function backups() {
  return `<section class="card info"><h1>本机账本</h1><p>日常记账保存在当前浏览器。Google 表格快照可选，默认关闭。清除网站数据、更换浏览器或设备可能导致数据丢失。</p>
    <p>共 ${book.events.length} 条记录 · ${state.items.size} 种商品 · ${state.bills.length} 张购销单据</p>
    <p id="offlineStatus" role="status">${esc(offlineStatus)}</p>
    <h2>导出备份</h2><p>建议每天收档后、迁移或恢复前下载完整 JSON，妥善保管到其他安全位置。备份含供应商等明文信息。各列表的 CSV 仅供查看。</p>
    ${example?'示例模式下停用备份和恢复。':button('backup','下载完整 JSON','export','primary')+
    `<h2>从备份恢复</h2><p>恢复将替换整个当前账本，无法撤销。仅选择可信的小满食账 JSON 备份（上限 12 MB）。校验后需再次确认。</p>
    <input type="file" id="restore" accept=".json,application/json" aria-label="选择 JSON 备份"><p id="fileError" role="alert"></p>`}
    ${example?'':'<section id="cloudPanel" aria-label="Google 表格备份"></section>'}
    <h2>记账口径</h2><p>${caveat} 库存按录入顺序即时变动，补录日期只影响报表归期。仅支持单店单机，请固定一个浏览器使用。</p></section>`
}
const caveat='参考成本按销售时的商品参考进价和实际扣料量估算。采购不会自动修改参考价。未扣除人工、房租、损耗及税费，不代表利润。'
const placeholders={item:'搜索商品、分类或单位',dish:'搜索菜名或食材',supplier:'搜索供应商或联系人',ledger:'搜索商品、单号或备注',stock:'搜索商品或分类',sale:'搜索单号、商品或备注',purchase:'搜索单号、商品或供应商'}
function listPage() {
  const stock=page==='stock',dated=['sale','purchase','ledger','report'].includes(page)
  const filters=page==='ledger'?Object.entries(types):stock?[['low','库存预警'],['ok','库存充足']]:
    page==='item'?[...new Set(values(state.items).map(i=>i.category))].map(x=>[x,x]):
    page==='purchase'?values(state.suppliers).map(s=>[s.id,s.name]):[]
  return `<div class="row heading"><h1>${page==='report'?'经营汇总':pages[page]}</h1><div class="actions">${button('csv','导出 CSV','export')}
    ${stock?button('new:waste','损耗登记','waste')+primary('count'):titles[page]?primary(page):''}</div></div>
    <section class="card list"><div class="filters">
    ${page!=='report'?`<label class="search">${icon('search',17)}<input id="query" type="search" placeholder="${placeholders[page]}" value="${esc(query)}"></label>`:''}
    ${filters.length?`<select aria-label="筛选" id="filter">${option('','全部'+(page==='item'?'分类':page==='purchase'?'供应商':stock?'状态':'类型'))}${filters.map(([k,v])=>option(k,v,filter)).join('')}</select>`:''}
    ${dated?`<label>从<input type="date" id="start" value="${start}" max="${day()}"></label><label>至<input type="date" id="end" value="${end}" max="${day()}"></label>`:''}
    ${button('reset','重置','','link')}</div><div id="results"></div></section>
    <p class="hint">${page==='report'?caveat:dated?'默认按录入顺序倒序显示。库存按录入顺序结算，日期仅用于业务归期。':
      stock?'库存小于或等于预警线时提醒。参考价值按当前参考进价估算。':'请固定使用同一浏览器，定期导出完整备份。'}</p>`
}
function table(headers,rows,save=true) {
  if(save) csvData=[headers.filter(Boolean),...rows.map(row=>row.filter((_,i)=>headers[i]).map(cell=>cell?.text??cell))]
  if(!rows.length) return `<div class="empty">${icon('ledger',34)}${save&&(query||filter||start||end)?'没有符合条件的记录':'暂无记录'}${save&&titles[page]?button('new:'+page,titles[page],'plus','link'):''}</div>`
  let pager=''
  if(save && rows.length>50) {
    const last=Math.ceil(rows.length/50)-1
    pageIndex=Math.min(pageIndex,last)
    pager=`<div class="pager">${button('prev','上一页','','',pageIndex===0?'disabled':'')} ${pageIndex+1} / ${last+1} · 共 ${rows.length} 条 ${button('next','下一页','','',pageIndex===last?'disabled':'')}</div>`
    rows=rows.slice(pageIndex*50,(pageIndex+1)*50)
  }
  return `<div class="scroll"><table><thead><tr>${headers.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(cell=>`<td>${cell?.html??esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${pager}`
}
const rich=(html,text='')=>({html,text})
const match=(...fields)=>fields.join(' ').toLowerCase().includes(query.trim().toLowerCase())
const inRange=r=>(!start||r.date>=start)&&(!end||r.date<=end)
const no=id=>'#'+String(id).padStart(5,'0')
function ledgerTable(rows,save=true) {
  return table(['日期','单号','类型','商品','库存变动','结存','单位','备注'],rows.map(r=>[
    r.date,no(r.id),rich(badge(types[r.type],r.delta<0?'orange':'green'),types[r.type]),r.name,
    rich(`<b class="${r.delta<0?'minus':'positive'}">${r.delta>0?'+':''}${qty(r.delta)}</b>`,qty(r.delta)),
    qty(r.balance),r.unit,r.note]),save)
}
function report() {
  const dates=new Map()
  function row(date) {
    if(!dates.has(date)) dates.set(date,[0,0,0,0,0])
    return dates.get(date)
  }
  for(const b of state.bills.filter(inRange)) {
    const r=row(b.date)
    if(b.type==='sale'){r[0]++;r[1]+=b.total;r[2]+=b.cost}
    else r[3]+=b.total
  }
  for(const l of state.ledger.filter(inRange)) if(l.type==='waste') row(l.date)[4]+=l.value
  const data=[...dates].sort(([a],[b])=>b.localeCompare(a))
  data.unshift(['合计',Array.from({length:5},(_,i)=>sum(data,r=>r[1][i]))])
  return table(['业务日期','销售单数','销售额（元）','销售参考成本','采购额（元）','损耗参考成本'],
    data.map(([d,[n,...amounts]])=>[d,n,...amounts.map(v=>decimal(v,2))]))
}
function updateTable() {
  const edit = r=>rich(button('edit:'+r.type+':'+r.id,'编辑','edit','link'))
  let html=''
  if(start&&end&&start>end) {csvData=[];html='<p role="alert">开始日期不能晚于结束日期</p>'}
  else if(page==='report') html=report()
  else if(page==='ledger') html=ledgerTable(state.ledger.filter(r=>inRange(r)&&(!filter||r.type===filter)&&match(no(r.id),r.name,r.note)).reverse())
  else if(page==='supplier') html=table(['供应商名称','联系人','联系电话',''],values(state.suppliers).filter(r=>match(r.name,r.contact,r.phone)).map(r=>[r.name,r.contact,r.phone,edit(r)]))
  else if(page==='dish') {
    const rows=[]
    for(const d of values(state.dishes)) {
      const recipe=d.recipe.map(r=>{const i=state.items.get(r.itemId);return i.name+' '+qty(r.amount)+i.unit}).join('、')
      if(match(d.name,recipe)) rows.push([d.name,decimal(d.price,2),recipe,decimal(recipeCost(state.items,d.recipe),2),edit(d)])
    }
    html=table(['菜品名称','售价（元/份）','每份用料','参考成本（元）',''],rows)
  } else if(page==='item'||page==='stock') {
    const stock=page==='stock', rows=[]
    for(const i of values(state.items)) {
      const n=state.stock.get(i.id),low=n<=i.low
      if(!match(i.name,i.category,i.unit)||filter&&(stock?(low?'low':'ok'):i.category)!==filter)continue
      const status=low?'库存预警':'充足'
      rows.push([i.name,i.category,i.unit,...(stock?[qty(n),qty(i.low),decimal(lineCost(i.cost,n),2),rich(badge(status,low?'red':'green'),status),
        rich(button('new:purchase:'+i.id,'进货','','link')+button('new:count:'+i.id,'盘点','','link'))]:
        [decimal(i.cost,2),decimal(i.price,2),qty(i.opening),qty(i.low),edit(i)])])
    }
    html=table(['商品名称','分类','单位',...(stock?['当前库存','预警线','参考价值（元）','状态','']:['参考进价（元）','零售价（元）','期初库存','预警线',''])],rows)
  } else {
    const buying=page==='purchase'
    const bills=state.bills.filter(b=>b.type===page&&inRange(b)&&(!filter||String(book.events[b.id-1].supplierId)===filter)&&match(no(b.id),b.note,b.supplier,...b.lines.map(l=>l.name))).reverse()
    html=`<p class="summary">共 ${bills.length} 单　合计 <b>${yuan(sum(bills,b=>b.total))}</b></p>`+
      table(['日期','单号',...(buying?['供应商']:[]),'明细（数量 × 单价）','总额（元）','备注',''],bills.map(b=>[b.date,no(b.id),...(buying?[b.supplier]:[]),
        b.lines.map(l=>l.name+' '+qty(l.amount)+l.unit+' × '+yuan(l.price)).join('、'),decimal(b.total,2),b.note,rich(button('detail:'+b.id,'详情','','link'))]))
  }
  $('#results').innerHTML=html
}

function show(title,body,submit='',type='',wide=false) {
  modal.className=wide?'wide':''
  modal.innerHTML=`<form id="entry" data-type="${type}"><div class="row"><h2 id="dialogTitle">${esc(title)}</h2>${button('close','','close','bare','aria-label="关闭"')}</div>
    ${body}<p role="alert" id="error"></p>${submit?`<footer>${button('close','取消')}<button class="primary" type="submit">${submit}</button></footer>`:''}</form>`
  modal.setAttribute('aria-labelledby','dialogTitle')
  if(!modal.open)modal.showModal()
}
function input(key,title,value='',attrs='maxlength="40" required') {
  return `<label>${title}<input name="${key}" value="${esc(value)}" ${attrs}></label>`
}
const num=(key,title,value='',lock=false)=>input(key,title,value,'inputmode="decimal" maxlength="12" required placeholder="0"'+(lock?' readonly':''))
const select=(key,title,choices)=>`<label>${title}<select name="${key}" required>${choices}</select></label>`
function itemOptions(selected,sale=false) {
  const items=values(state.items).map(i=>option('i'+i.id,i.name+'（'+i.unit+'）',selected)).join('')
  if(!sale)return items
  return `<optgroup label="菜品">${values(state.dishes).map(d=>option('d'+d.id,d.name+'（份）',selected)).join('')}</optgroup><optgroup label="直售商品">${items}</optgroup>`
}
function product(ref) {
  return (ref[0]==='d'?state.dishes:state.items).get(Number(ref.slice(1)))
}
function detailRow(kind,ref,amount='') {
  const recipe=kind==='dish'
  return `<div class="line ${recipe?'recipe':''}">${select('ref',recipe?'食材':kind==='sale'?'菜品 / 直售商品':'采购商品',itemOptions(ref,kind==='sale'))}
    ${num('amount',recipe?'每份用量':'数量',amount)}${recipe?'':num('price','单价（元）')}
    ${button('remove','','close','bare','aria-label="移除明细"')}</div>`
}
function setPrice(row,type) {
  const item=product($('select',row).value)
  const price=$('[name=price]',row)
  if(price)price.value=decimal(type==='purchase'?item.cost:item.price,2)
}
function editor(type,id=0) {
  if(!['item','supplier'].includes(type)&&!state.items.size) {
    show(titles[type],`<p>请先建立食材或商品档案，填写单位、参考进价与期初库存。</p>${primary('item')}`)
    return
  }
  const editing=['item','dish','supplier'].includes(type)&&id
  const current=editing?({item:state.items,dish:state.dishes,supplier:state.suppliers})[type].get(id):{}
  const name=input('name',({item:'商品名称',dish:'菜品名称',supplier:'供应商名称'})[type],current.name)
  const date=input('date','业务日期',day(),`type="date" min="1900-01-01" max="${day()}" required`)
  const note=input('note','备注（选填）','','maxlength="100"')
  let body=''
  if(type==='item') {
    body=`<div class="fields">${name}${input('category','分类',current.category??'食材','required maxlength="20" list="categories"')}
      <datalist id="categories">${['食材','果蔬','饮品','调料','主食'].map(x=>option(x,x)).join('')}</datalist>
      ${input('unit','库存单位',current.unit??'千克',`required maxlength="8" ${editing?'readonly':''}`)}
      ${num('opening','期初库存',qty(current.opening??0),editing)}
      ${num('cost','参考进价（元）',decimal(current.cost??0,2))}
      ${num('price','直售单价（元）',decimal(current.price??0,2))}
      ${num('low','低库存预警线',qty(current.low??0))}</div>
      <p>单位和期初库存建档后锁定。数量最多三位小数，金额最多两位。请统一使用同一单位进货和扣料。</p>`
  } else if(type==='supplier') body=`${name}<div class="fields">${input('contact','联系人（选填）',current.contact,'maxlength="40"')}${input('phone','电话（选填）',current.phone,'maxlength="32" type="tel"')}</div>`
  else if(['dish','sale','purchase'].includes(type)) {
    const recipe=type==='dish',buying=type==='purchase'
    const lines=editing?current.recipe.map(r=>detailRow(type,'i'+r.itemId,qty(r.amount))).join(''):detailRow(type,id?'i'+id:'',recipe?'':'1')
    body=`<div class="fields">${recipe?name+num('price','每份售价（元）',editing?decimal(current.price,2):''):date+(buying?
      select('supplierId','供应商',option(0,'临时采购 / 未指定')+values(state.suppliers).map(s=>option(s.id,s.name)).join('')):note)}</div>
      <div id="lines">${lines}</div>${button('line',recipe?'添加食材':'添加明细','plus','link')}
      ${buying?note:''}<div id="preview"></div><p>${recipe?'用量按商品库存单位填写，修改仅影响以后的销售。':buying?'入库按实付单价记录，不自动改写商品参考进价。':'菜品按整份销售，直售商品可录入三位小数。保存后立即扣减库存。'}</p>`
  } else {
    body=`<div class="fields">${date}${select('ref','库存商品',itemOptions('i'+id))}${num('amount',type==='count'?'盘点实存数量':'损耗数量')}${note}</div>
      <div id="preview"></div><p>${type==='count'?'填写当前实际库存，保存后按差额调整。':'损耗会直接扣减库存。'}补录日期不改变库存结算顺序。</p>`
  }
  show(editing?'编辑'+({item:'商品',supplier:'供应商',dish:'菜品'})[type]:titles[type],body,
    ['sale','purchase','count','waste'].includes(type)?'确认'+titles[type]:'保存',type,body.includes('id="lines"'))
  $('#entry').dataset.edit=editing||0
  all('.line').forEach(row=>setPrice(row,type))
  preview()
}
const val=(field,root=modal)=>$(`[name="${field}"]`,root).value.trim()
const amount=(name,root)=>parseNumber(val(name,root))
const price=(name,root)=>parseNumber(val(name,root),2)
function makeEvent() {
  const type=$('#entry').dataset.type,edit=Number($('#entry').dataset.edit)
  const base={type,date:day(),edit,name:$('[name=name]',modal)?.value.trim()}
  if(type==='item')return {...base,unit:val('unit'),category:val('category'),opening:amount('opening'),low:amount('low'),price:price('price'),cost:price('cost')}
  if(type==='supplier')return {...base,contact:val('contact'),phone:val('phone')}
  if(type==='dish')return {...base,price:price('price'),recipe:all('.line').map(r=>({itemId:product(val('ref',r)).id,amount:amount('amount',r)}))}
  const tx={type,date:val('date'),note:val('note')}
  if(type==='count'||type==='waste')return {...tx,itemId:product(val('ref')).id,amount:amount('amount')}
  if(type==='purchase')tx.supplierId=Number(val('supplierId'))
  return {...tx,lines:all('.line').map(r=>({ref:val('ref',r),amount:amount('amount',r),price:price('price',r)}))}
}
const append=e=>({...book,events:[...book.events,e]})
function preview() {
  const out=$('#preview')
  if(!out)return
  const type=$('#entry').dataset.type
  let text=''
  try {
    if(type==='count'||type==='waste') {
      const i=product(val('ref')),current=state.stock.get(i.id)
      text='当前库存 '+qty(current)+' '+esc(i.unit)
      if(!val('amount')) {out.innerHTML=text;return}
    }
    if(type==='dish' && all('.line [name=amount]').some(el=>!el.value)){
      out.textContent='填完用量后显示每份参考成本'
      return
    }
    const e=makeEvent()
    if(type==='dish') {
      text='每份参考成本 '+yuan(recipeCost(state.items,e.recipe))
    } else {
      if(e.lines)text='<b>合计 '+yuan(sum(e.lines,r=>lineCost(r.price,r.amount)))+'</b>'
      if(e.lines?.some(r=>r.price===0))text+='<div role="alert">含零单价明细，请核实金额</div>'
      text+=previewStock(state,e).map(r=>`<div>${esc(r.name)}　${qty(r.balance-r.delta)} → ${qty(r.balance)} ${esc(r.unit)}（${r.delta>0?'+':''}${qty(r.delta)}）</div>`).join('')
    }
    out.innerHTML=text
  } catch(err) {out.innerHTML=text+'<div role="alert">'+esc(err.message)+'</div>'}
}
async function save(next,replacing) {
  const updated=validate(next)
  if(!example) revision=await commit(db,revision,next)
  state=updated
  book=next
  if(!example)cloud.changed(replacing)
  modal.close()
  render()
}
function download(filename,content,mime) {
  const url=URL.createObjectURL(new Blob([content],{type:mime}))
  const a=document.createElement('a')
  a.href=url
  a.download=filename
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
async function restore(file) {
  try {
    if(file.size>MAX_BYTES)throw new Error('备份超过 12 MB')
    const restored=readBackupBytes(new Uint8Array(await file.arrayBuffer()))
    if(example||page!=='backup')return
    offerRestore(restored,file.name)
  } catch(err) { if($('#fileError'))$('#fileError').textContent='未恢复：'+err.message }
}
function offerRestore(restored,source) {
  const s=replay(restored)
  pending=restored
  show('替换整个账本？',`<p>将移除当前 ${book.events.length} 条记录，改为「${esc(source)}」中的 ${restored.events.length} 条记录，包含 ${s.items.size} 种商品、${s.dishes.size} 道菜和 ${s.bills.length} 张购销单据。</p>
      <p role="alert">此操作不可撤销，请先备份当前账本。</p>
      <label class="confirm"><input type="checkbox" required name="confirm">我确认用此备份替换全部本机数据</label>`,'确认替换','restore')
}
function details(id) {
  const b=state.bills.find(r=>r.id===id)
  show(titles[b.type]+' '+no(id),`<p>${b.date}　${esc(b.supplier)}　${esc(b.note)}</p>
    ${table(['明细','数量','单价','小计'],b.lines.map(l=>[l.name,qty(l.amount)+l.unit,yuan(l.price),yuan(l.total)]),false)}
    <p>合计 ${yuan(b.total)}</p><h2>实际库存变动</h2>${ledgerTable(state.ledger.filter(r=>r.id===id),false)}`,'','',true)
}

document.addEventListener('click',async ev=>{
  const sheetAction=ev.target.closest('[data-cloud]')
  if(sheetAction&&!busy)return cloud.act(sheetAction.dataset.cloud)
  const btn=ev.target.closest('[data-action]')
  if(!btn||busy)return
  const [action,key,arg]=btn.dataset.action.split(':')
  if(action==='menu'){
    if(matchMedia('(max-width: 900px)').matches)$('#app').classList.toggle('open')
    else {collapsed=!collapsed;$('#app').classList.toggle('collapsed',collapsed)}
  }
  if(action==='go')key==='low'?navigate('stock','low'):navigate(key)
  if(action==='reset')navigate(page)
  if(action==='prev'||action==='next'){
    pageIndex+=action==='next'?1:-1
    updateTable()
    $('.list').scrollIntoView({block:'start'})
  }
  if(action==='range'){range=Number(key);render()}
  if(action==='new'||action==='edit')editor(key,Number(arg)||0)
  if(action==='detail')details(Number(key))
  if(action==='close')modal.close()
  if(action==='line') {
    if(all('.line').length>=100)return notify('最多 100 行')
    const type=$('#entry').dataset.type
    $('#lines').insertAdjacentHTML('beforeend',detailRow(type,'',type==='dish'?'':'1'))
    const row=$('.line:last-child')
    setPrice(row,type)
    $('select',row).focus()
    preview()
  }
  if(action==='remove') {
    if(all('.line').length>1)btn.closest('.line').remove()
    else $('#error').textContent='至少需要一行明细'
    preview()
  }
  if(action==='demo'){
    if(!example) {cloud.disconnect();book=sample();example=true}
    else {
      try {const latest=await read(db);validate(latest.book);book=latest.book;revision=latest.revision;example=false}
      catch(err){notify(err.message);return}
    }
    state=replay(book)
    navigate('home')
  }
  if(action==='csv') {
    if(csvData.length<2)return notify('没有可导出的记录')
    download((example?'示例-':'')+pages[page]+'-'+day()+'.csv',csv(csvData),'text/csv;charset=utf-8')
  }
  if(action==='backup'&&!example) {
    try {
      const latest=await read(db)
      validate(latest.book)
      download('小满食账-'+day()+'.json',JSON.stringify(latest.book),'application/json')
      notify('已请求下载，请检查并妥善保存文件')
    } catch(err){notify(err.message)}
  }
})
document.addEventListener('input',ev=>{
  const el=ev.target
  if(el.id==='query')query=el.value
  else if(el.id==='filter')filter=el.value
  else if(el.id==='start')start=el.value
  else if(el.id==='end')end=el.value
  else if(modal.contains(el)){
    if(el.name==='ref'&&el.closest('.line'))setPrice(el.closest('.line'),$('#entry').dataset.type)
    $('#error').textContent=''
    preview()
    return
  } else return
  pageIndex=0
  updateTable()
})
document.addEventListener('change',ev=>{
  if(ev.target.id==='restore'&&ev.target.files.length){
    const file=ev.target.files[0]
    ev.target.value=''
    $('#fileError').textContent=''
    restore(file)
  }
})
modal.addEventListener('cancel',ev=>{if(busy)ev.preventDefault()})
modal.addEventListener('close',()=>{pending=null;modal.innerHTML=''})
modal.addEventListener('submit',async ev=>{
  ev.preventDefault()
  if(busy)return
  busy=true
  const submit=$('[type=submit]',modal)
  submit.disabled=true
  try {
    const replacing=ev.target.dataset.type==='restore'
    await save(replacing?pending:append(makeEvent()),replacing)
    notify(replacing?'已恢复完整账本':example?'已保存到临时示例':'已保存到本机')
  } catch(err){$('#error').textContent=err.message}
  finally {busy=false;submit.disabled=false}
})
try {
  db=await openDB()
  ;({book,revision}=await read(db))
  state=validate(book)
  render()
  setInterval(()=>{if(!modal.open && renderedDay!==day())render()},30000)
  setupOffline().catch(err=>setOfflineStatus('离线检查失败。'+err.message,true))
} catch(err) {
  $('#app').textContent='无法读取本机账本，请勿清除数据。请检查浏览器存储权限和设备日期。'+err.message
}
