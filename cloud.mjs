import {SCOPE,TITLE,configOf,sheetsApi,SheetError,compareBook,upload,checkedRead} from './sheets.mjs'

const $=s=>document.querySelector(s)
const storageKey='xiaoman:sheets:'+new URL('./',location.href).pathname
const refreshDelay=90000
const gis=()=>window.google?.accounts?.oauth2
function loadGoogle(){
  if(gis())return Promise.resolve()
  return new Promise((resolve,reject)=>{
    const tag=document.createElement('script')
    function fail(){
      clearTimeout(timer)
      tag.remove()
      reject(new SheetError('Google 登录组件加载失败，请检查网络或浏览器限制。本机记账仍可使用。'))
    }
    const timer=setTimeout(fail,15000)
    tag.src='https://accounts.google.com/gsi/client'
    tag.async=true
    tag.onload=()=>{clearTimeout(timer);if(gis())resolve();else fail()}
    tag.onerror=fail
    document.head.append(tag)
  })
}
function authorize(client){
  // A second user click keeps popup activation separate from loading the SDK.
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>fail('授权超时，请重新登录。'),120000)
    function fail(msg){clearTimeout(timer);reject(new SheetError(msg,'auth'))}
    try{
      gis().initTokenClient({client_id:client,scope:SCOPE,include_granted_scopes:false,
        prompt:'select_account',error_callback:()=>fail('授权窗口已关闭或被拦截，请允许弹窗后重试。'),
        callback:result=>{
          clearTimeout(timer)
          if(result?.error||!result?.access_token||!result.scope?.split(' ').includes(SCOPE))
            return fail('未获得 Google 表格读写授权。')
          const seconds=Number(result.expires_in)
          if(!Number.isFinite(seconds)||seconds<=30)return fail('Google 授权无效，请重试。')
          resolve({access:result.access_token,expires:Date.now()+(Math.min(seconds,86400)-20)*1000})
        }}).requestAccessToken()
    }catch{fail('无法打开授权窗口。请检查客户端 ID、站点来源和浏览器权限。')}
  })
}
function stored(){
  try{
    const data=JSON.parse(localStorage.getItem(storageKey))
    if(!data)return {}
    const config=configOf(data.client,data.id)
    const r=data.receipt
    const receipt=r&&typeof r.key==='string'&&typeof r.id==='string'&&typeof r.hash==='string'&&Number.isSafeInteger(r.revision)
      ?{key:r.key,id:r.id,hash:r.hash,revision:r.revision}:null
    return {config,receipt}
  }catch{return {}}
}

export function createCloud({local,current,offerRestore,esc,notify}){

  let {config,receipt}=stored()
  let api,index,relation='',auto=false,timer,expiry,operation='',generation=0
  let message='',warning=false,queued=false,expiresAt=0
  const online=()=>navigator.onLine!==false
  const action=(id,label,primary=false,disabled=false)=>`<button type="button" data-cloud="${id}" ${disabled?'disabled':''} class="${primary?'primary':''}">${label}</button>`
  function status(){
    if(!config)return '本机存储'
    if(operation==='上传')return '正在上传'
    if(warning)return '需核对'
    if(!receipt||local().revision!==receipt.revision)return '未上传'
    return api?(relation==='equal'?'已核对':'待核对'):'未连接'
  }
  function remember(){
    try{
      if(config)localStorage.setItem(storageKey,JSON.stringify({id:config.id,client:config.client,receipt}))
      else localStorage.removeItem(storageKey)
    }catch{throw new SheetError('浏览器无法保存配置或回执，请检查站点存储权限。')}
  }
  function panel(){
    const disabled=!!operation
    const dirty=!receipt||local().revision!==receipt.revision
    const top=index?.entries.at(-1)
    const controls=!config?`<div class="fields">
      <label>Google 表格网址或 ID<input id="sheetId" maxlength="512" autocomplete="off" placeholder="https://docs.google.com/spreadsheets/d/…"></label>
      <label>OAuth Web 客户端 ID<input id="clientId" maxlength="250" autocomplete="off" placeholder="…apps.googleusercontent.com"></label>
    </div>${action('configure','保存本机配置',true)}`:
      `<p class="destination">目标表格　<b>${esc(config.id)}</b><br>客户端　${esc(config.client)}</p>
      <div class="actions">${!api?gis()?action('login','登录 Google 并授权',true,disabled):action('load','加载 Google 登录组件',true,disabled):
        action('inspect','检查远端版本',false,disabled)+action('upload','追加完整快照',true,disabled||!index||!['empty','ahead'].includes(relation))}
      ${api||disabled?action('disconnect','断开连接'):''}${!api&&!disabled?action('forget','清除配置'):''}</div>`
    const entries=index?.entries||[]
    const history=entries.length?`<div class="history"><label>远端版本 · 按写入顺序，从新到旧
      <select id="cloudVersion" ${disabled?'disabled':''}>${entries.slice().reverse().map((m,i)=>`<option value="${m.id}">第 ${entries.length-i} 版 · ${new Date(m.at).toLocaleString('zh-CN')} · ${m.events} 条 · ${m.id.slice(0,8)}</option>`).join('')}</select>
      </label>${action('restore','读取并预览恢复',false,disabled)}</div>`:''
    const session=api?`<p>${auto?'本页自动上传已开启，约 90 秒合并一次。':'自动上传已关闭。手动保存或检查版本，核对一致后可开启。'} 仅当前页面有效，断开、刷新、恢复或授权过期即停止。离线改动留在本机。${action(auto?'off':'auto',auto?'关闭自动上传':'开启本页自动上传',false,!auto&&(disabled||relation!=='equal'||dirty||!top))}</p>`:''
    return `<div class="row"><h2>Google 表格</h2><span class="badge ${api?'green':'orange'}">${api?'已连接 · 本页授权':'未连接'}</span></div>
      <p>可选 · ${config?`本机版本 ${local().revision}，${dirty?'当前版本未确认上传':`本机版本上次已核对（${esc(receipt.id.slice(0,8))}）`}`:'默认只在本机记账'}。${!online()?'网络离线。':''}${queued?'等待本页联网并节流上传。':''}无后台同步，不会自动恢复。</p>
      <p><b>可选的完整快照，不支持多设备实时同步。</b>仅使用合成数据模拟测试，尚未用真实账号验证。中国大陆访问 Google 无法保证。WPS 表格尚未接入。</p>
      <p>请使用私有表格。授权范围 spreadsheets 可查看、编辑、创建和删除账号有权操作的全部 Google 表格。应用只向指定表格的 ${TITLE} 工作表追加快照，不改共享权限。表格读者可还原全部账本。</p>
      <p>访问令牌只在本页内存中。自动上传默认关闭，须先授权、核对一致并手动开启。新记录约 90 秒合并一次，离线时等待联网。冲突、失败或授权过期会停止上传。关页后不再上传。</p>
      ${controls}
      <div class="cloudResult" role="status">${operation?'正在'+operation+'…'+(operation==='上传'?'大账本可能需要等待配额。':''):`<span ${warning?'role="alert"':''}>${esc(message)}</span>`}</div>
      ${index?`<p>已登记 ${entries.length} 个版本。${index.partial?'发现 '+index.partial+' 组未完成分片，不参与恢复。':''}${esc(index.problem)}</p>`:''}
      ${history}${session}
      <details><summary>配置说明、授权和使用限制</summary>
      <p>在 Google Cloud 启用 Sheets API，设置 Google Auth Platform 的受众、测试用户与数据访问范围。创建“Web 应用”OAuth 客户端。已获授权的 JavaScript 来源填写 <code>${esc(location.origin)}</code>，不带路径。目标表格需有编辑权限才能保存。</p>
      <p>仅填公开客户端 ID，不填密钥。配置和版本回执留在此浏览器。点击加载才会访问 Google，令牌只在本页内存，断开不会撤销账号侧授权。Google 在中国大陆可能无法访问。</p>
      <p>请每天另存 JSON，不要编辑专用工作表。每次追加完整账本，历史版本持续占用空间。每版上限 12 MiB，专用区共限 12,000 行。多次请求无法保证强一致性，请只用一台设备写入。遇到配额限制、中断或超时，已发出的请求仍可能完成。先检查版本，遇到冲突先备份各端，再选版本恢复或改用新表。</p></details>`
  }
  function paint(){
    const badge=$('#cloudBadge')
    if(badge&&!local().example)badge.textContent=(config?'表格 · ':'')+status()
    const el=$('#cloudPanel')
    if(el&&!local().example){
      const selected=$('#cloudVersion')?.value
      const fields=[$('#sheetId')?.value,$('#clientId')?.value]
      el.innerHTML=panel()
      if(!config&&fields[0]!==undefined){
        $('#sheetId').value=fields[0]
        $('#clientId').value=fields[1]
      }
      if(selected&&$('#cloudVersion')&&index.entries.some(m=>m.id===selected))$('#cloudVersion').value=selected
    }
  }
  function say(text,bad=false){
    message=text;warning=bad;paint()
    if(bad&&!$('#cloudPanel'))notify('表格未确认保存，请查看备份与恢复')
  }
  function pause(){
    clearTimeout(timer)
    auto=false
    queued=false
  }
  function disconnect(text='',bad=false){
    generation++
    pause()
    clearTimeout(expiry)
    api?.close()
    api=null;index=null;relation='';operation=''
    say(text,bad)
  }
  function guard(){
    if(local().example||!api||Date.now()>=expiresAt)throw new SheetError('授权已过期，请重新登录。','auth')
    if(!online())throw new SheetError('当前离线，尚未上传。')
  }
  function confirmVersion(revision){
    const top=index.entries.at(-1)
    receipt={key:index.key,id:top.id,hash:top.hash,revision}
    remember()
  }
  async function execute(kind,fn){
    if(operation)return
    const session=generation
    operation=kind
    paint()
    const active=()=>{
      if(session!==generation)throw new SheetError('本次操作已取消。')
    }
    try{
      await fn(active)
    }catch(err){
      if(session!==generation)return
      pause()
      relation=''
      const text=(kind==='上传'?'保存未确认，请先检查远端版本。':'')+
        (err instanceof SheetError?err.message:'操作未完成，请检查网络、权限和本机账本。')
      if(err.code==='auth')disconnect(text,true)
      else say(text,true)
    }finally{
      if(session===generation){
        operation=''
        paint()
        if(auto&&queued)schedule()
      }
    }
  }

  function checkLocal(rev,active){
    active()
    guard()
    if(local().revision!==rev)throw new SheetError('本机账本已修改，请刷新并重新核对版本。')
  }
  async function ensureCurrent(rev,active){
    checkLocal(rev,active)
    const latest=await current()
    checkLocal(rev,active)
    if(latest.revision!==rev)
      throw new SheetError('本机账本已修改，请刷新并重新核对版本。')
  }
  async function inspect(active){
    pause()
    guard()
    const {revision,book}=local()
    index=null
    const next=await api.inspect()
    active()
    index=next
    const state=await compareBook(api,next,book,receipt,()=>ensureCurrent(revision,active))
    checkLocal(revision,active)
    relation=state
    if(state==='equal'){
      confirmVersion(revision)
      say('已核对，当前账本与远端最新版一致。')
    }else say(state==='empty'?'未发现完整快照。首次保存会创建或使用应用专用区。':'本机有新记录，可追加完整快照。')
  }
  function send(automatic){
    if(!index||operation)return
    const {book,revision}=local()
    if(!automatic&&!confirm(`向表格 ${config.id} 追加 ${book.events.length} 条记录的完整快照？\n包括供应商资料，能查看该表的人可读取。不会覆盖旧版本。`))return
    clearTimeout(timer)
    queued=false
    execute('上传',async active=>{
      const verify=async()=>{
        await ensureCurrent(revision,active)
        if(automatic&&!auto)throw new SheetError('本页自动上传已关闭。')
      }
      await verify()
      const result=await upload(api,index,book,verify)
      active()
      guard()
      index=result
      confirmVersion(revision)
      relation=revision===local().revision?'equal':'ahead'
      say(`已保存并回读核对第 ${index.entries.length} 版（本机版本 ${revision}）。`)
    })
  }
  function schedule(){
    clearTimeout(timer)
    if(!auto||!api||!queued||!online()||operation)return
    timer=setTimeout(()=>{
      if(auto&&queued&&online()&&!local().example)send(true)
    },refreshDelay)
  }
  function changed(replacing){
    if(replacing){
      if(api||operation)disconnect('本机已恢复，请重新连接并核对版本。')
      return
    }
    if(!config||local().example)return
    if(relation==='equal')relation='ahead'
    if(auto&&!queued){queued=true;schedule()}
    if(!warning)say('本机有新增记录，尚未上传。')
  }
  function act(key){
    if(local().example)return
    if(key==='disconnect'){
      disconnect(operation==='上传'?'已断开，写入结果未知，请重新连接检查。':'已断开，本页不再上传。')
      return
    }
    if(key==='off'){
      pause()
      say('已关闭自动上传。已发出的请求可能完成，请检查版本。')
      return
    }
    if(operation)return
    if(key==='configure'||key==='forget'){
      try{
        if(key==='forget'){
          if(!confirm('仅移除此浏览器中的表格配置和回执？不会删除本机或远端账本。'))return
          config=null;receipt=null
        }else config=configOf($('#clientId').value,$('#sheetId').value)
        remember()
        say(config?'配置已保存在当前浏览器。下一步加载 Google 官方组件。':'配置已清除。')
      }catch(err){say(err.message,true)}
      return
    }
    if(!config)return
    if(key==='load')execute('加载 Google 组件',async active=>{
      if(!window.isSecureContext||!crypto.subtle)throw new SheetError('请通过 HTTPS 或本机回环地址连接。')
      if(!online())throw new SheetError('当前离线，请联网后重试。')
      await loadGoogle()
      active()
      say('请登录并确认表格权限。登录只读取和检查版本。')
    })
    if(key==='login'&&!api)execute('授权并检查表格',async active=>{
      const session=await authorize(config.client)
      active()
      expiresAt=session.expires
      api=sheetsApi(config.id,session.access,expiresAt)
      expiry=setTimeout(()=>disconnect('授权已过期，未确认的写入可能已完成。请重新连接并检查版本。',true),expiresAt-Date.now())
      await inspect(active)
    })
    if(key==='inspect'&&api)execute('检查版本',inspect)
    if(key==='upload'&&api&&['empty','ahead'].includes(relation))send(false)
    if(key==='auto'&&api&&relation==='equal'&&receipt?.revision===local().revision){
      if(!confirm(`仅本页开启自动上传？新记录会合并为完整账本，约 90 秒后追加到 ${config.id}。离线等待，关闭本页后不会上传。`))return
      auto=true
      say('已开启本页自动上传。')
    }
    if(key==='restore'&&api&&index){
      const id=$('#cloudVersion').value
      const version=index.entries.find(m=>m.id===id)
      const revision=local().revision
      pause()
      execute('读取并校验快照',async active=>{
        await ensureCurrent(revision,active)
        const restored=await checkedRead(api,index,id)
        await ensureCurrent(revision,active)
        if(!$('#cloudPanel')||$('dialog[open]'))throw new SheetError('页面已切换，请重新选择快照。')
        say('已验证快照，确认替换前不会修改本机。')
        offerRestore(restored,'Google 表格 '+config.id+' · '+new Date(version.at).toLocaleString('zh-CN')+' · '+id.slice(0,8))
      })
    }
  }
  window.addEventListener('offline',()=>{clearTimeout(timer);if(config)paint()})
  window.addEventListener('online',()=>{if(config){schedule();paint()}})
  window.addEventListener('pagehide',()=>disconnect())
  window.addEventListener('storage',e=>{
    if(e.key!==storageKey&&e.key!==null)return
    ;({config,receipt}=stored())
    disconnect('其他页面修改了表格配置或保存回执，请刷新并重新核对。',true)
  })
  return {act,paint,changed,disconnect}
}
