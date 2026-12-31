// Every stored number is an integer: thousandths of a stock unit, or CNY cents.
export const emptyBook = () => ({ format: 'xiaoman-local', version: 1, events: [] })
export const MAX_BYTES = 12 * 1024 * 1024
const QMAX = 999999999, PMAX = 99999999

function check(ok, message = '数据格式不正确') {
  if (!ok) throw new Error(message)
}
export function day(offset = 0) {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
}
export function parseNumber(raw, decimals = 3) {
  const s = String(raw).trim()
  const [whole, fraction = ''] = s.split('.')
  check(/^\d+(\.\d+)?$/.test(s) && fraction.length <= decimals,
    '请输入非负数字' + (decimals ? '，最多 ' + decimals + ' 位小数' : '，份数须为整数'))
  const n = Number(whole + fraction.padEnd(decimals, '0'))
  check(n <= (decimals === 2 ? PMAX : decimals === 0 ? 999999 : QMAX), '数值超出范围，整数部分最多 6 位')
  return n
}
export function decimal(n, places = 3) {
  const raw = String(n < 0 ? -n : n).padStart(places+1,'0')
  const fraction = raw.slice(-places)
  return (n < 0 ? '-' : '') + raw.slice(0,-places) + '.' + fraction
}
export const qty = n => decimal(n).replace(/\.?0+$/, '')
export function money(n) {
  const [a,b] = decimal(n,2).split('.')
  return a.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + b
}
function safe(n) {
  check(Number.isSafeInteger(n),'金额或数量合计超出范围')
  return n
}
export const lineCost = (price, amount) => safe(Number((BigInt(price)*BigInt(amount)+500n)/1000n))
// Reference costs can exceed the safe integer range even for a valid book
// with zero stock. Keep the sum in cents as BigInt through display and CSV.
export const recipeCost = (items,recipe) => recipe.reduce(
  (total,r) => total+BigInt(lineCost(items.get(r.itemId).cost,r.amount)),0n)
export const sum = (rows, fn) => rows.reduce((v,r) => safe(v+fn(r)),0)

function shape(obj, keys) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).sort().join('|') === keys.split(' ').sort().join('|') &&
    keys.split(' ').every(k => Object.hasOwn(obj,k)), '记录字段缺失或不兼容')
}
function label(s, max = 40, optional = false) {
  check(typeof s === 'string' && s === s.trim() && (optional || s.length) &&
    s.length <= max && !/[\u0000-\u001F\u007F]/.test(s),'文字为空、过长或含控制字符')
}
function number(n, max = QMAX, min = 0) {
  check(Number.isSafeInteger(n) && n >= min && n <= max,
    min ? '数量必须大于零且在允许范围内' : '金额或数量不在允许范围内')
}
function rows(list) {
  check(Array.isArray(list) && list.length > 0 && list.length <= 100, '请填写 1 至 100 行明细')
}
function lookup(map,id) {
  check(map.has(id), '找不到关联的商品、菜品或供应商')
  return map.get(id)
}
export const types = { item:'期初入库', purchase:'采购入库', sale:'销售出库', count:'库存盘点', waste:'损耗出库' }
function apply(state, e, id, today) {
  const { items, suppliers, dishes, stock, ledger, bills, names } = state
  check(e && typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) &&
    e.date >= '1900-01-01' && e.date <= today && Number.isFinite(Date.parse(e.date)) &&
    new Date(e.date).toISOString().slice(0,10) === e.date, '日期无效或晚于今天')
  const { type, date } = e
  function move(itemId, delta, note) {
    const item = lookup(items,itemId)
    const balance = stock.get(itemId) + delta
    check(balance >= 0, item.name + ' 库存不足，现有 ' + qty(stock.get(itemId)) + item.unit +
      '，需要 ' + qty(-delta) + item.unit)
    number(balance)
    stock.set(itemId,balance)
    check(ledger.length < 150000,'库存流水超过 15 万行')
    ledger.push({id, date, type, itemId, name:item.name, unit:item.unit, delta, balance, note,
      value:lineCost(item.cost, Math.abs(delta))})
  }
  if (type === 'item' || type === 'supplier' || type === 'dish') {
    const map = type === 'item' ? items : type === 'dish' ? dishes : suppliers
    const target = e.edit === 0 ? id : e.edit
    const previous = e.edit === 0 ? null : lookup(map,target)
    label(e.name)
    const key = type + ':' + e.name.toLowerCase()
    check(!names.has(key) || names.get(key) === target, '名称重复，请使用其他名称')
    if (previous) names.delete(type + ':' + previous.name.toLowerCase())
    names.set(key,target)
    const base = 'type date name edit '
    if (type === 'item') {
      shape(e, base+'category unit cost price opening low')
      label(e.category,20)
      label(e.unit,8)
      number(e.cost,PMAX)
      number(e.price,PMAX)
      number(e.opening)
      number(e.low)
      check(!previous || (previous.unit === e.unit && previous.opening === e.opening),'不能更改单位或期初库存')
    } else if (type === 'supplier') {
      shape(e, base+'contact phone')
      label(e.contact,40,true)
      label(e.phone,32,true)
    } else {
      shape(e, base+'price recipe')
      number(e.price,PMAX)
      rows(e.recipe)
      const seen = new Set()
      for (const r of e.recipe) {
        shape(r,'itemId amount')
        lookup(items,r.itemId)
        number(r.amount,QMAX,1)
        check(!seen.has(r.itemId),'配方中食材重复，请合并用量')
        seen.add(r.itemId)
      }
    }
    map.set(target,{...e,id:target})
    if (type === 'item' && !previous) {
      stock.set(id,0)
      if (e.opening) move(id,e.opening,'建档')
    }
    return
  }
  const base = 'type date note '
  label(e.note,100,true)
  if (type === 'count' || type === 'waste') {
    shape(e,base+'itemId amount')
    lookup(items,e.itemId)
    number(e.amount,QMAX,type === 'count' ? 0 : 1)
    const delta = type === 'count' ? e.amount - stock.get(e.itemId) : -e.amount
    move(e.itemId,delta,e.note)
    return
  }
  check(type === 'sale' || type === 'purchase','未知业务类型')
  const buying = type === 'purchase'
  shape(e,base+(buying ? 'lines supplierId' : 'lines'))
  const supplier = buying && e.supplierId !== 0 ? lookup(suppliers,e.supplierId).name : ''
  rows(e.lines)
  const changes = new Map()
  function add(itemId,n) {
    number(n,QMAX,1)
    const total = (changes.get(itemId) || 0)+n
    number(total)
    changes.set(itemId,total)
  }
  const lines = e.lines.map(r => {
    shape(r,'ref amount price')
    check(typeof r.ref === 'string' && /^[id][1-9]\d*$/.test(r.ref),'明细引用错误')
    const isDish = r.ref[0] === 'd'
    check(!buying || !isDish,'只能采购库存商品')
    const product = lookup(isDish ? dishes : items,Number(r.ref.slice(1)))
    number(r.amount,QMAX,1)
    number(r.price,PMAX)
    if (isDish) {
      check(r.amount % 1000 === 0,'菜品按整份销售')
      for (const ing of product.recipe) add(ing.itemId,ing.amount*(r.amount/1000))
    } else add(product.id,r.amount)
    return {...r,name:product.name,unit:isDish ? '份' : product.unit,total:lineCost(r.price,r.amount)}
  })
  const total = sum(lines,r => r.total)
  let cost = 0
  for (const [itemId,n] of changes) {
    move(itemId,buying ? n : -n,[supplier,e.note].filter(Boolean).join(' · '))
    cost = safe(cost+lineCost(items.get(itemId).cost,n))
  }
  bills.push({id,type,date,lines,supplier,total,cost,note:e.note})
}

// A preview uses a private balance map. It cannot change the last committed state.
export function previewStock(state, event) {
  check(['sale','purchase','count','waste'].includes(event.type))
  const next = {...state, stock:new Map(state.stock), ledger:[], bills:[]}
  apply(next,event,0,day())
  return next.ledger
}

// Rebuild derived data from the journal in entry order. A failed replay is discarded.
export function replay(book, today = day()) {
  shape(book,'format version events')
  check(book.format === 'xiaoman-local' && book.version === 1 && Array.isArray(book.events),
    '请选择小满食账 v1 完整备份')
  check(book.events.length <= 50000,'记录超过 5 万条')
  const state = {items:new Map(), suppliers:new Map(), dishes:new Map(), stock:new Map(),
    names:new Map(), ledger:[], bills:[]}
  book.events.forEach((e,i) => {
    try { apply(state,e,i+1,today) }
    catch (err) { throw new Error('第 '+(i+1)+' 条记录：'+err.message) }
  })
  state.value = sum([...state.items.values()], i=>lineCost(i.cost,state.stock.get(i.id)))
  state.alerts = [...state.items.values()].filter(i=>state.stock.get(i.id)<=i.low)
  sum(state.bills,b=>b.total)
  sum(state.bills,b=>b.cost)
  sum(state.ledger,r=>r.value)
  return state
}
export function validate(book) {
  check(new TextEncoder().encode(JSON.stringify(book)).length <= MAX_BYTES, '账本超过 12 MB 限制')
  return replay(book)
}
export function readBackupBytes(bytes) {
  check(bytes instanceof Uint8Array && bytes.byteLength <= MAX_BYTES,'备份无效或超过 12 MB')
  let text
  try { text = new TextDecoder('utf-8',{fatal:true}).decode(bytes) }
  catch { throw new Error('备份含无效的 UTF-8 编码，请使用未损坏的原始文件') }
  return readBackup(text)
}
export function readBackup(raw) {
  check(new TextEncoder().encode(raw).length <= MAX_BYTES,'备份超过 12 MB')
  let book
  try { book = JSON.parse(raw) } catch { throw new Error('无法读取 JSON，请检查备份文件') }
  validate(book)
  return book
}
export function csv(rows) {
  return '\uFEFF'+rows.map(row=>row.map(value=>{
    let s = String(value)
    if (typeof value === 'string' && /^[\s\uFEFF]*[=+@\-＝＋＠－]/.test(s) && !/^-\d+(\.\d+)?$/.test(s)) s = "'"+s
    return '"'+s.replaceAll('"','""')+'"'
  }).join(',')).join('\r\n')
}
