import test from 'node:test'
import assert from 'node:assert/strict'
import {csv, emptyBook, day, validate, parseNumber, lineCost, money, qty, readBackup, readBackupBytes, recipeCost, decimal} from '../core.mjs'
import {sample} from '../demo.mjs'
const date=day()
const item={date,type:'item',name:'原料',category:'食材',unit:'千克',opening:1000,low:100,cost:1200,price:1500,edit:0}
const dish={date,type:'dish',name:'套餐',recipe:[{itemId:1,amount:125}],price:2000,edit:0}
const line={ref:'d2',amount:2000,price:2200}
const sale={date,type:'sale',note:'',lines:[line,{ref:'i1',amount:250,price:1500}]}
const make=(...events)=>({...emptyBook(),events})
test('精确解析、按行四舍五入、大数乘法',()=>{
  assert.equal(parseNumber('0.29',2),29)
  assert.equal(parseNumber('0.001'),1)
  assert.equal(qty(0),'0')
  assert.equal(qty(-12030),'-12.03')
  assert.equal(money(100005),'1,000.05')
  assert.equal(lineCost(1,500),1)
  assert.equal(lineCost(1,499),0)
  assert.equal(lineCost(99999999,999999999),99999998900000)
  assert.equal(money(Number.MAX_SAFE_INTEGER),'90,071,992,547,409.91')
})
test('拒绝非法数字、过多小数与过大值',()=>{
  for(const n of ['',' ','-0','-1','1e2','Inf','NaN','1.2.','0.0001','1000000','1,000','１２'])assert.throws(()=>parseNumber(n))
  assert.throws(()=>parseNumber('1.005',2))
})
test('菜品与直售共用库存，合并扣料和预警',()=>{
  const s=validate(make({...item,low:500},dish,sale))
  assert.equal(s.stock.get(1),500)
  assert.equal(s.value,600)
  assert.equal(s.alerts.length,1)
  assert.equal(s.bills[0].total,4775)
  assert.equal(s.bills[0].cost,600)
  assert.equal(s.ledger.length,2)
})
test('合并后超卖、非整份、重复配方、缺失引用都拒绝',()=>{
  const tx=(...lines)=>validate(make(item,dish,{...sale,lines}))
  assert.throws(()=>tx(line,{ref:'i1',price:1,amount:751}),/不足/)
  assert.throws(()=>tx({...line,amount:1500}),/整份/)
  assert.throws(()=>tx({...line,ref:'i99'}))
  assert.throws(()=>validate(make(item,{...dish,recipe:[...dish.recipe,...dish.recipe]})))
  assert.throws(()=>validate(make(item,{...dish,recipe:[]})))
})
test('资料变更不回写历史，单位和期初锁定',()=>{
  const s=validate(make(item,dish,sale,{...item,edit:1,cost:100,name:'新原料'},
    {...dish,edit:2,recipe:[{itemId:1,amount:100}]},sale))
  assert.equal(s.stock.get(1),50)
  assert.deepEqual(s.bills.map(b=>b.cost),[600,45])
  assert.deepEqual(s.bills.map(b=>b.lines[1].name),['原料','新原料'])
  for(const patch of [{unit:'克'},{opening:1001}])assert.throws(()=>validate(make(item,{...item,edit:1,...patch})))
})
test('盘点可清零，损耗不能为零，补录按录入顺序',()=>{
  const count={date:day(-1),type:'count',itemId:1,note:'',amount:0}
  const waste={...count,type:'waste'}
  assert.equal(validate(make(item,count)).stock.get(1),0)
  assert.throws(()=>validate(make(item,waste)))
  assert.throws(()=>validate(make(item,count,{...waste,amount:1})),/不足/)
  assert.equal(validate(make(item,count,{...count,amount:1500})).ledger.at(-1).delta,1500)
})
test('采购关联、价格、库存上限',()=>{
  const p={date,type:'purchase',supplierId:0,note:'',lines:[{ref:'i1',amount:1,price:501}]}
  assert.equal(validate(make(item,p)).bills[0].total,1)
  assert.throws(()=>validate(make(item,{...p,supplierId:99})))
  assert.throws(()=>validate(make({...item,opening:999999999},p)))
  assert.throws(()=>validate(make(item,dish,{...p,lines:[line]})))
})
test('备份往返，拒绝伪造结存、未知字段、错误格式及无效日期',()=>{
  const book=sample()
  assert.deepEqual(readBackup(JSON.stringify(book)),book)
  assert.throws(()=>readBackup('bad json'))
  const tampered=[null,{},[],{...book,version:2},{...book,stock:{}},make(item,item),make(null)]
  for(const patch of [{date:'2023-02-29'},{date:day(1)},{type:'bogus'},{name:'  '},
    {cost:'1'},{price:1.1},{low:-3},{balance:500},{edit:1}])tampered.push(make({...item,...patch}))
  for(const bad of tampered)assert.throws(()=>readBackup(JSON.stringify(bad)))
})
test('备份严格解码 UTF-8，保留合法文字和 BOM，拒绝非法字节及截断序列',()=>{
  const book=make({...item,name:'合成🍜\uFFFD'})
  const raw=JSON.stringify(book)
  assert.deepEqual(readBackupBytes(Buffer.from(raw)),book)
  assert.deepEqual(readBackupBytes(Buffer.from('\uFEFF'+raw)),book)
  const [start,end]=raw.split('🍜')
  for(const invalid of [[255],[0xe4,0xb8],[0xc0,0xaf],[0xed,0xa0,0x80]]){
    const bad=Buffer.concat([Buffer.from(start),Buffer.from(invalid),Buffer.from(end)])
    // Lossy decoding would still result in syntactically valid JSON.
    assert.doesNotThrow(()=>readBackup(bad.toString()))
    assert.throws(()=>readBackupBytes(bad),/UTF-8/)
  }
})
test('合法百行配方成本保留到分，超出安全整数仍能显示，调价后重新计算',()=>{
  const items=Array.from({length:100},(_,i)=>({...item,name:'食材'+i,opening:0,cost:i===99?1:99999999}))
  const recipe=items.map((_,i)=>({itemId:i+1,amount:i===99?500:999999999}))
  const book=make(...items,{...dish,recipe})
  const state=validate(readBackup(JSON.stringify(book)))
  const total=recipeCost(state.items,state.dishes.get(101).recipe)
  assert.equal(total,9899999891100001n)
  assert.equal(decimal(total,2),'98999998911000.01')
  assert.equal(money(total),'98,999,998,911,000.01')
  book.events.push({...items[99],edit:100,cost:0})
  assert.equal(recipeCost(validate(book).items,recipe),total-1n)
})
test('CSV 带 BOM，转义双引号，抑制公式前缀，保留负数',()=>{
  assert.equal(csv([['=1','a"b','-0.125','@a']]),'\uFEFF"\'=1","a""b","-0.125","\'@a"')
})
