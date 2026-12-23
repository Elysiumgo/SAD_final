// Unified demo only. Keep workspace IDs, membership and storage owned by the shell.
const D=(()=>{
 const states=['待处理','进行中','已完成']
 const views=['讨论','任务列表','任务看板']
 const day=offset=>{
  const d=new Date()
  d.setDate(d.getDate()+offset)
  return d.toLocaleDateString('sv-SE')
 }
 const button=(key,text,cls='',glyph)=>btn('d:'+key,text,cls,glyph)
 const link=(key,text,glyph)=>button(key,text,'textlink',glyph)
 const options=(items,value)=>items.map(([id,title])=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(title)}</option>`).join('')
 const people=()=>space().m.map(i=>[i,names[i]])
 const available=()=>!space().arch
 const add=()=>available()?button('edit','新建任务','primary','plus'):'<small>已归档 · 只读</small>'
 const uid=()=>Date.now()*1000+Math.floor(Math.random()*1000)
 const drafts=new Map()
 let view=0,scope='',query='',who='',status='',limit=30
 function seed(k,stamp){
  if(k==='chat')return [
   {id:1,uid:1,text:'周会前请补充本周的测试结果。',date:stamp},
   {id:2,uid:0,text:'我来整理评审反馈，周会上一起确认优先级。',date:stamp},
   {id:3,uid:2,text:'新版原型已更新，麻烦大家再看一下移动端的布局。',date:stamp}]
  return [
   ['整理产品评审反馈',0,1,0,'doc:1'],['确认发布清单',1,1,0,'doc:2'],
   ['补充移动端适配说明',0,0,-1,'doc:2'],['准备周会演示材料',0,0,0,'meet:weekly'],
   ['核对新版本验收标准',0,0,2,'doc:2'],['汇总本周测试结果',1,0,1,'meet:weekly'],
   ['更新交互原型',2,2,0,'doc:1'],['发布周会议程',0,2,-1,'meet:weekly']
  ].map(([title,who,status,n,src],i)=>({id:i+1,title,who,status,src,dueDate:day(n),version:1,createdAt:stamp,updatedAt:stamp,createdBy:0}))
 }
 // Normalize legacy message-only sources without rewriting stored records on load.
 function tasks(){
  return data('tasks').map(t=>t.src?.startsWith('msg:')?{...t,messageId:Number(t.src.slice(4)),src:''}:t)
 }
 function update(t,fields){
  return {...t,...fields,version:(t.version||0)+1,updatedAt:new Date().toISOString()}
 }
 function store(old,fields){
  const ctx=bridge(),list=tasks()
  if(old&&JSON.stringify(list.find(t=>t.id===old.id))!==JSON.stringify(old))return '任务已变更，请重新打开'
  if(!space().m.includes(fields.who??old?.who))return '请选择当前空间的成员'
  const next=update(old||{id:uid(),createdAt:new Date().toISOString(),createdBy:user()},fields)
  ctx.write('tasks',old?list.map(t=>t.id===old.id?next:t):[next,...list])
 }
 function depart(id,confirmRemoval){
  const pending=()=>tasks().filter(t=>t.who===id&&t.status!==2)
  const before=pending(),ctx=bridge()
  function proceed(target){
   confirmRemoval(()=>{
    if(JSON.stringify(before)!==JSON.stringify(pending()))return error('待移交任务已变化，请取消后重试')
    if(before.length){
     if(!space().m.includes(target)||target===id)return error('请选择其他成员')
     ctx.write('tasks',tasks().map(t=>t.who===id&&t.status!==2?update(t,{who:target}):t))
    }
    return true
   })
   if(before.length)modal.querySelector('p').prepend(`确认后将 ${before.length} 项未完成任务移交给${names[target]}。`)
  }
  if(!before.length)return proceed()
  dialog('先移交未完成任务',`<p>${names[id]} 还有 ${before.length} 项未完成任务。退出或移除前需全部移交。</p>
   <ul>${before.map(t=>'<li>'+esc(t.title)+'</li>').join('')}</ul>
   <label>接收人<select required name="target"><option value="">请选择成员</option>${options(people().filter(([i])=>i!==id))}</select></label>`,'下一步',f=>proceed(+f.get('target')))
 }
 function github(url){
  const m=/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(issues|pull)\/([1-9]\d*)\/?(?:[?#].*)?$/i.exec(url)
  return m&&m[1]!=='.'&&m[1]!=='..'&&m[2]!=='.'&&m[2]!=='..'?`${m[1]}/${m[2]} #${m[4]}`:''
 }
 function taskForm(id,msg){
  const old=tasks().find(t=>t.id===id)
  if(id&&!old)return notify('任务不存在')
  const messageId=old?.messageId||msg
  const origin=data('chat').find(m=>m.id===messageId)
  const sources=[['','无'],...data('docs').map(d=>['doc:'+d.id,'文档 · '+d.title]),...data('meet').filter(m=>m.status==='active'||old?.src==='meet:'+m.id).map(m=>['meet:'+m.id,'会议 · '+m.title])]
  dialog(old?'编辑任务':'新建任务',`
   ${origin?'<p class="d-quote">'+names[origin.uid]+' · '+esc(origin.text)+'</p>':''}
   <label>任务名称<input name="title" required maxlength="100" value="${esc(old?.title||origin?.text.slice(0,80)||'')}"></label>
   <div class="d-fields"><label>负责人<select name="who">${options(people(),old?.who??user())}</select></label>
   <label>状态<select name="status">${options([...states.entries()],old?.status??0)}</select></label></div>
   <label>截止日期<input type="date" required name="dueDate" value="${esc(old?.dueDate||today())}"></label>
   <label>关联来源<select name="src">${options(sources,old?.src)}</select></label>
   <label>任务说明<textarea rows="2" maxlength="2000" name="description">${esc(old?.description||'')}</textarea></label>
   <label>GitHub Issue 或 PR 链接<input type="url" placeholder="https://github.com/…" name="externalUrl" value="${esc(old?.externalUrl||'')}"></label><small id="d-github"></small>`,'保存',form=>{
    const t=Object.fromEntries(form)
    t.title=t.title.trim();t.who=+t.who;t.status=+t.status;t.messageId=messageId||null
    if(!t.title)return error('请输入任务名称')
    if(t.externalUrl&&!github(t.externalUrl))return error('请输入有效的 GitHub Issue 或 PR 链接')
    if(t.src&&!['docs','meet'].some(k=>data(k).some(x=>(k==='docs'?'doc:':'meet:')+x.id===t.src)))return error('来源已失效')
    const problem=store(old,t)
    if(problem)return error(problem)
    modal.close();refresh();notify('任务已保存')
   })
  const input=modal.querySelector('[name=externalUrl]')
  input.oninput=()=>$('#d-github').textContent=github(input.value)
  input.oninput()
 }

 function preview(id){
  const doc=bridge().read('docs').find(d=>d.id===id)
  if(!doc)return notify('文档不存在')
  dialog('文档预览 · 只读',`<h3>${esc(doc.title)}</h3>
   <small>${doc.checkout?esc(doc.checkout.holder)+' 正在编辑 · '+new Date(doc.checkout.opened).toLocaleString('zh-CN'):'已保存内容'}</small>
   <pre class="d-body">${esc(doc.body)}</pre><b>评论</b>
   ${doc.comments.map(c=>'<p class="d-body">'+esc(c.author)+' · '+esc(c.content)+'</p>').join('')||'<p>暂无评论</p>'}
   ${button('open-'+id,'打开文档','primary')}`)
 }
 function sources(t){
  const [type,id]=(t.src||'').split(':')
  let html=''
  if(type==='doc')html=link('doc-'+id,esc(data('docs').find(d=>d.id===+id)?.title||'文档'),'docs')
  if(type==='meet'){
   const m=data('meet').find(m=>m.id==id)
   if(m)html=btn(t.src,esc(m.title)+(m.status==='active'?'':' · 已取消'),'textlink','meet')
  }
  if(t.messageId)html+=link('msg-'+t.messageId,'原消息','chat')
  if(github(t.externalUrl))html+=`<a href="${esc(t.externalUrl)}" target="_blank" rel="noopener noreferrer">${esc(github(t.externalUrl))} ↗</a>`
  return html
 }
 const overdue=t=>t.status!==2&&t.dueDate&&t.dueDate<today()
 function row(t){
  const due=t.dueDate,done=t.status===2
  const label=!due?'未设日期':due===today()?'今天':due===day(1)?'明天':due.slice(5).replace('-','/')
  const name=esc(t.title)
  return `<article class="d-task" data-id="${t.id}" data-version="${t.version||0}" draggable="${available()&&view===2&&page==='chat'}">
    <div class="d-line">${available()?`<button type="button" data-a="d:done-${t.id}" aria-label="${done?'重新打开':'完成'}任务 · ${name}" class="d-tick ${done?'checked':''}">${done?'✓':''}</button>` : ''}
    ${available()?button('edit-'+t.id,name,'d-name'):'<b>'+name+'</b>'}
    <span class="d-state s${t.status}">${states[t.status]}</span></div>
    ${t.description?'<div class="d-desc">'+esc(t.description)+'</div>':''}
    <div class="d-meta">${avatar(t.who)} ${names[t.who]}${space().m.includes(t.who)?'':' · 已退出'}
     <span class="${overdue(t)?'d-late':''}">${icon('meet')} ${overdue(t)?'逾期 · ':''}${label}</span>
     ${sources(t)}</div></article>`
 }
 function overview(){
  const docs=data('docs').sort((a,b)=>b.updated.localeCompare(a.updated))
  const meetings=data('meet').filter(m=>m.status==='active'&&new Date(m.end)>=new Date()&&(m.organizer===names[user()]||['pending','accepted'].includes(m.participants[names[user()]]))).sort((a,b)=>a.start.localeCompare(b.start))
  const mine=tasks().filter(t=>t.who===user()),pending=mine.filter(t=>t.status!==2).sort((a,b)=>(a.dueDate||'z').localeCompare(b.dueDate||'z'))
  const groups=[['已逾期',pending.filter(overdue)],['今天',pending.filter(t=>t.dueDate===today())],['之后',pending.filter(t=>t.dueDate>today())],['未设日期',pending.filter(t=>!t.dueDate)]]
  const metrics=[['今日待办',groups[1][1].length],['已逾期',groups[0][1].length],['进行中',pending.filter(t=>t.status===1).length],['已完成',mine.length-pending.length]]
  return `<div class="d-root">
   <div class="hero">${art}<section><h1>${names[user()]}，${new Date().getHours()<12?'早上好':new Date().getHours()<18?'下午好':'晚上好'}</h1>
    <p>${new Date().toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})}　·　${esc(space().name)}${available()?'':' · 已归档，只读'}</p>
    <div class="d-metrics">${metrics.map(([title,n],i)=>`<div><strong class="${i===1&&n?'d-late':''}">${n}</strong>${title}</div>`).join('')}</div></section></div>
   <div class="d-grid"><div class="card"><div class="between"><h2>我的待办</h2>${add()}</div>
   ${groups.filter(([,list])=>list.length).map(([title,list])=>`<h3>${title} · ${list.length}</h3>${list.map(row).join('')}`).join('')||empty('暂无待办')}
   ${link('mine','查看我的全部任务 ›')}</div>
   <div><div class="card"><div class="between"><h2>近期会议</h2>${btn('go:meet','全部 ›','textlink')}</div>
    ${meetings.map(m=>`<div class="d-event"><small>${m.start.replace('T',' ')} · ${m.organizer===names[user()]?'组织者':m.participants[names[user()]]==='pending'?'待回复':'已接受'}</small>
    ${btn('meet:'+m.id,esc(m.title),'d-name')}${m.notes?link('doc-'+m.notes,'查看纪要','docs'):''}</div>`).join('')||empty('暂无近期会议')}</div>
    <div class="card"><div class="between"><h2>最近文档</h2>${btn('go:docs','全部 ›','textlink')}</div>
    ${docs.slice(0,4).map(d=>`<div class="item">${btn('doc:'+d.id,esc(d.title),'textlink','docs')}<br><small>${esc(d.author)} · ${d.mode==='SHARED'?'共同编辑':'独占编辑'}</small></div>`).join('')||empty('暂无文档')}</div></div></div></div>`
 }
 function messages(){
  const all=data('chat')
  return (limit<all.length?link('more','加载更早的消息'):'')+ (all.slice(-limit).map(m=>`
   <div id="m${m.id}" class="d-message">${avatar(m.uid)}<div><b>${names[m.uid]}</b> <small>${new Date(m.date).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</small>
   <div class="d-body">${esc(m.text)}</div>${available()?link('convert-'+m.id,'转为任务','plus'):''}</div></div>`).join('')||empty('还没有消息'))
 }
 function listing(){
  const list=tasks().filter(t=>(!who||t.who===+who)&&(!status||t.status===+status)&&[t.title,t.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  if(view===2)return '<div class="d-board">'+states.map((s,i)=>{
   const rows=list.filter(t=>t.status===i)
   return `<section data-lane="${i}"><h3><span class="d-state s${i}">${s}</span>　${rows.length}</h3>${rows.map(row).join('')||empty('暂无任务')}</section>`
  }).join('')+'</div>'
  return list.map(row).join('')||empty('暂无匹配的任务')
 }
 function chat(){
  if(scope!==prefix()+user()){
   scope=prefix()+user();view=0;query=who=status='';limit=30
  }
  if(who&&!space().m.includes(+who))who=''
  return `<div class="d-root"><div class="between d-top"><div class="d-tabs">${views.map((v,i)=>button('view-'+i,v,i===view?'primary':'')).join('')}</div>${add()}</div>
  <div class="${view===0?'d-grid discussion':''}">
  ${view===0?`<div class="card"><h2>空间讨论</h2><div id="messages">${messages()}</div>
   ${available()?`<form id="send"><textarea rows="2" required maxlength="1200" aria-label="消息" placeholder="发消息给空间成员">${esc(drafts.get(scope)||'')}</textarea><button class="primary">发送消息</button></form>`:''}</div>`:''}
  <div class="${view===2?'':'card'}"><div class="between"><h2>团队任务</h2>${link('filter',who===String(user())?'显示全部':'只看我的')}</div>
  <div class="d-filters"><input type="search" aria-label="搜索任务" id="d-query" placeholder="搜索任务" value="${esc(query)}">
  <select aria-label="负责人" id="d-who">${options([['','全部成员'],...people().map(([i,n])=>[String(i),n])],who)}</select>
  <select aria-label="任务状态" id="d-status">${options([['','全部状态'],...states.map((s,i)=>[String(i),s])],status)}</select></div>
  <div id="taskList">${listing()}</div></div></div></div>`
 }

 function bottom(){
  const list=$('#messages')
  if(list)list.scrollTop=list.scrollHeight
 }
 function refresh(){
  if(page==='overview')$('.wrap').innerHTML=overview()
  if($('#taskList'))$('#taskList').innerHTML=listing()
 }
 function change(id,version,next){
  const t=tasks().find(t=>t.id===id)
  if(!t||(t.version||0)!==version){refresh();return notify('任务已更新，请重试')}
  const problem=store(t,{status:next??(t.status===2?0:2)})
  refresh();notify(problem||'状态已更新')
 }
 function action(arg){
  const [op,value]=arg.split('-'),id=+value
  if(op==='doc')return preview(id)
  if(op==='open'){modal.close();return go('docs',id)}
  if(op==='view'){view=id;return render()}
  if(op==='mine'||op==='msg'){
   scope=prefix()+user()
   view=op==='mine'?1:0;who=view?String(user()):'';query=status=''
   limit=view?30:Infinity
   go('chat')
   if(!view){
    const m=$('#m'+id)
    if(!m)return notify('未找到原消息')
    m.scrollIntoView({block:'center'});m.classList.add('purple')
   }
   return
  }
  if(op==='more'){
   const list=$('#messages'),before=list.scrollHeight
   limit+=30;list.innerHTML=messages();list.scrollTop=list.scrollHeight-before;return
  }
  if(op==='filter'){who=who===String(user())?'':String(user());return render()}
  if(!available())return
  if(op==='edit'||op==='convert')return taskForm(op==='edit'?id:0,op==='convert'?id:null)
  if(op==='done')change(id,+$('[data-id="'+id+'"]').dataset.version)
 }
 document.addEventListener('input',e=>{
  if(e.target.matches('#send textarea'))drafts.set(scope,e.target.value)
  if(!e.target.matches('.d-filters>*'))return
  query=$('#d-query').value;who=$('#d-who').value;status=$('#d-status').value
  refresh()
  $('[data-a="d:filter"]').textContent=who===String(user())?'显示全部':'只看我的'
 })
 document.addEventListener('submit',e=>{
  if(e.target.id!=='send')return
  e.preventDefault()
  const input=$('#send textarea'),text=input.value.trim()
  if(!text)return notify('请输入消息')
  bridge().write('chat',[...data('chat'),{uid:user(),text,id:uid(),date:new Date().toISOString()}])
  drafts.delete(scope);input.value='';$('#messages').innerHTML=messages();bottom()
 })
 let dragging
 document.addEventListener('dragstart',e=>{
  const item=e.target.closest('.d-board article[draggable=true]')
  if(!item)return
  dragging={...item.dataset};e.dataTransfer.setData('text/plain',dragging.id)
 })
 document.addEventListener('dragend',()=>dragging=null)
 document.addEventListener('dragover',e=>{
  if(dragging&&e.target.closest('[data-lane]'))e.preventDefault()
 })
 document.addEventListener('drop',e=>{
  const lane=e.target.closest('[data-lane]')
  if(!lane||!dragging||!available())return
  e.preventDefault()
  change(+dragging.id,+dragging.version,+lane.dataset.lane);dragging=null
 })
 window.addEventListener('storage',e=>{
  if(!e.key?.startsWith(prefix())||!joined(space()))return
  if(e.key===prefix()+'chat'&&$('#messages')){$('#messages').innerHTML=messages();bottom()}
  refresh()
 })
 return {seed,depart,overview,chat,bottom,action}
})()
