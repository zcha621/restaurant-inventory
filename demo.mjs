import { emptyBook,day } from './core.mjs'
// Ephemeral training book. IDs refer to the 1-based event positions.
export function sample() {
  const book = emptyBook()
  const add = (e,offset=-7)=>book.events.push({date:day(offset),...e})
  add({type:'supplier',edit:0,name:'示例蔬菜行',contact:'',phone:''})
  for(const [name,unit,cost,price,opening,low,category] of [
    ['番茄','千克',600,0,18000,5000,'果蔬'], ['鸡蛋','个',80,0,130000,30000,'蛋奶'],
    ['鲜面条','千克',800,0,23000,6000,'主食'], ['柠檬茶','瓶',300,600,96000,12000,'饮品'],
    ['小葱','千克',1200,0,800,1000,'果蔬']]) {
    add({type:'item',edit:0,name,unit,cost,price,opening,low,category})
  }
  add({type:'dish',edit:0,name:'番茄鸡蛋面',price:1800,recipe:[
    {itemId:2,amount:150},{itemId:3,amount:1000},{itemId:4,amount:200}]})
  ;[18,24,17,32,28,36,23].forEach((n,i)=>{
    const lines = [{ref:'i3',amount:20000,price:80},{ref:'i2',amount:3000,price:600},
      {ref:'i4',amount:4000,price:800}]
    if(i%2===0) add({type:'purchase',supplierId:1,lines,note:'示例采购'},i-6)
    add({type:'sale',lines:[{ref:'d7',amount:n*1000,price:1800},
      {ref:'i5',amount:Math.floor(n/2)*1000,price:600}],note:'示例销售'},i-6)
  })
  add({type:'waste',itemId:2,amount:500,note:'示例破损'},0)
  return book
}
