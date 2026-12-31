// Only used by local tests. Runs in Node and in the isolated Chromium page.
export function fakeSheets(id,credential) {
  const external={properties:{title:'Other',sheetId:0},rows:[['synthetic untouched']]}
  const state={external,tab:null,reads:0,writes:0,requests:0,fail:0,bad:0,largest:0,writeBytes:[],batches:[]}
  function requireMock(ok){
    if(!ok){state.bad++;throw Error('Unexpected request shape')}
  }
  const root='https://sheets.googleapis.com/v4/spreadsheets/'+id
  state.request=async(url,options)=>{
    state.requests++
    requireMock(url.startsWith(root)&&!url.includes(credential)&&options.headers.Authorization==='Bearer '+credential)
    requireMock(options.redirect==='error'&&options.credentials==='omit'&&options.cache==='no-store'&&options.referrerPolicy==='no-referrer')
    const path=url.slice(root.length)
    const body=options.body?JSON.parse(options.body):null
    requireMock(!options.body?.includes(credential))
    if(state.fail)return {ok:false,status:state.fail,json:async()=>{throw Error('Never read error bodies')}}
    const reply=result=>({ok:true,json:async()=>({spreadsheetId:id,...result})})
    if(path.startsWith('?fields=')){
      requireMock(options.method==='GET'&&!body)
      state.reads++
      return reply({sheets:[external,state.tab].filter(Boolean).map(t=>({properties:structuredClone(t.properties)}))})
    }
    requireMock(options.method==='POST'&&options.headers['Content-Type']==='application/json')
    if(path==='/values:batchGetByDataFilter'){
      state.reads++
      const g=body.dataFilters[0].gridRange
      requireMock(g.sheetId===state.tab.properties.sheetId&&body.dataFilters.length===1&&body.valueRenderOption==='FORMULA')
      const values=state.tab.rows.slice(g.startRowIndex,g.endRowIndex).map(row=>row.slice(g.startColumnIndex,g.endColumnIndex))
      return reply({valueRanges:[{valueRange:{values}}]})
    }
    requireMock(path===':batchUpdate')
    state.writes++
    const size=new TextEncoder().encode(options.body).byteLength
    state.writeBytes.push(size)
    state.batches.push(body.requests.flatMap(r=>r.appendCells?.rows||[]).map(row=>row.values[0].userEnteredValue.stringValue))
    state.largest=Math.max(state.largest,size)
    state.beforeWrite?.(body)
    for(const req of body.requests){
      requireMock(Object.keys(req).length===1)
      if(req.addSheet){
        const p=req.addSheet.properties
        requireMock(!state.tab&&p.title==='XM_Snapshots_v1'&&p.sheetId>0&&p.gridProperties.columnCount===4)
        state.tab={properties:{...p,sheetType:'GRID'},rows:[]}
      }else{
        const a=req.appendCells
        requireMock(a&&a.sheetId===state.tab.properties.sheetId&&a.fields==='userEnteredValue')
        for(const row of a.rows){
          state.tab.rows.push(row.values.map(c=>{
            const value=c.userEnteredValue.stringValue
            requireMock(typeof value==='string'&&value.length<=40000&&Object.keys(c.userEnteredValue).length===1)
            return value
          }))
        }
        state.tab.properties.gridProperties.rowCount=Math.max(state.tab.rows.length,state.tab.properties.gridProperties.rowCount)
      }
    }
    state.afterWrite?.(body)
    return reply({replies:body.requests.map(()=>({}))})
  }
  return state
}
