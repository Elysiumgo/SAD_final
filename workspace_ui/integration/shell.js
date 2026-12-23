let openedDoc=0,meetingId='',filterMine=false
const modules={overview:'工作概览',docs:'文档协作',meet:'会议与日程',chat:'聊天与任务',members:'成员管理'}
const paths=['M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z','M5 3h10l5 5v13H5z M14 3v6h6 M9 13h7M9 17h5','M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4','M3 4h18v13H9l-6 4z M7 9h10 M7 13h6',icons.people]
Object.keys(modules).forEach((k,i)=>icons[k]=paths[i])
function compactNav(){
 return '<nav class="compact">'+Object.entries(modules).map(([k,t])=>btn('go:'+k,t,page===k?'active':'')).join('')+'</nav>'
}
function nav(){
 if(!joined(space()))return ''
 return '<div class="current ellipsis">'+esc(space().name)+'</div>'+Object.entries(modules).map(([k,t])=>btn('go:'+k,t,page===k?'active':'',k)).join('')+'<hr>'
}
function prefix(index=w){return 'flow.demo.'+(db.epoch||'base')+'.'+index+'.'}
function initial(k,index){
 if(index!==0)return []
 const stamp=new Date().toISOString()
 if(k==='docs')return ['项目周会记录','产品发布计划'].map((title,j)=>({title,id:j+1,author:names[j],updated:stamp,mode:j?'EXCLUSIVE':'SHARED',body:j?'## 发布目标\n\n完成空间邀请、会议与文档的联调。':'## 本周进展\n\n- 评审产品原型\n- 确认发布计划\n\n## 行动项\n\n整理演示反馈。',revision:1,comments:[]}))
 if(k==='meet'){
  const date=new Date(Date.now()+86400000).toLocaleDateString('sv-SE')
  return [{id:'weekly',title:'产品设计周会',organizer:names[0],participants:{[names[1]]:'pending',[names[2]]:'accepted'},start:date+'T10:00',end:date+'T11:00',location:'302 会议室',description:'同步版本进展，确认交付时间。',notes:'1',url:'',version:1,status:'active'}]
 }
 if(k==='chat')return [{id:1,uid:1,text:'周会前请补充本周的测试结果。',date:stamp}]
 if(k==='tasks')return [{id:1,title:'整理产品评审反馈',who:0,status:0,src:'doc:1'},{id:2,title:'确认发布清单',who:1,status:1,src:'doc:2'}]
 return []
}
function data(k,index=w){
 const key=prefix(index)+k
 if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(initial(k,index)))
 return JSON.parse(localStorage.getItem(key))
}
function bridge(){
 const idx=w,uid=user(),s=space(),keyspace=prefix()
 function check(){
  const live=JSON.parse(localStorage.getItem(key))||db
  if(idx!==w||uid!==user()||!live.spaces[idx]?.m.includes(uid)||live.epoch!==db.epoch)
   throw Object.assign(Error('空间不可访问'),{status:403})
  return live.spaces[idx]
 }
 check()
 return {uid,name:names[uid],owner:owner(s),members:s.m.map(i=>names[i]),prefix:keyspace,selected:meetingId,
 read:k=>{check();return data(k,idx)},
 write:(k,items)=>{
  if(check().arch)throw Object.assign(Error('归档空间只读'),{status:403})
  localStorage.setItem(keyspace+k,JSON.stringify(items))
 }}
}
function go(dest,id=''){
 if(!joined(space())||!Object.hasOwn(modules,dest))return
 if(!canLeave())return
 page=dest;openedDoc=dest==='docs'?id:0;meetingId=dest==='meet'?id:'';tab=0;filterMine=false;render()
}
function canLeave(){
 const frame=$('#module')
 return !frame?.contentWindow?.pendingDraft?.()||confirm('还有未保存的内容，确定离开吗？')
}
function docNav(url){
 const hit=url.match(/\/w\/\d+\/(\d+)/)
 go('docs',hit?Number(hit[1]):url.includes('?star')?'star':0)
}
function openHash(){
 const match=location.hash.match(/^#doc=(\d+)-(\d+)$/)
 if(!match||user()===null)return
 history.replaceState(null,'',location.href.split('#')[0])
 if(!joined(db.spaces[+match[1]]))return notify('你不在此空间中')
 w=+match[1];go('docs',+match[2])
}
window.addEventListener('hashchange',openHash)
function docURL(id){return location.href.split('#')[0]+'#doc='+w+'-'+id}
function mount(){
 const frame=$('#module')
 if(!frame)return
 if(page==='meet'){frame.srcdoc=calendar;return}
 const d=Number(openedDoc)||0
 let html=(d?editor:library).replaceAll('{{ member.workspace_id }}',w).replaceAll('{{ user.pk }}',user()).replaceAll("{{ did|default:'' }}",d||'').replaceAll("{{ member.owner|yesno:'1,0' }}",owner(space())?'1':'0').replaceAll('{{ display|last }}',names[user()].slice(-1)).replaceAll('{{ display }}',names[user()]).replaceAll('{{ member.workspace.name }}',()=>esc(space().name))
 frame.srcdoc=html+'<script>window.isStarred='+(openedDoc==='star')+';'+docCode.replace(/<\/script/gi,'<\\/script')+'<\/script>'
}
const states=['待处理','进行中','已完成']
const titleById=id=>data('docs').find(d=>d.id===Number(id))?.title||'文档'
const noteButton=id=>btn('doc:'+id,esc(titleById(id)),'textlink','docs')
function fromSource(src){
 if(!src)return ''
 const [k,id]=src.split(':')
 if(k==='doc')return noteButton(id)
 if(k==='meet')return btn(src,esc(data('meet').find(m=>m.id===id)?.title||'会议'),'textlink','meet')
 return btn('msg:'+id,'查看原消息','textlink','chat')
}
function taskList(list){
 return list.map(t=>`<div class="item"><div class="between"><b>${esc(t.title)}</b>${badge(states[t.status],['orange','purple','green'][t.status])}</div><div class="between"><small>${names[t.who]} ${!space().m.includes(t.who)?'· 已退出，待转交':''}</small>${fromSource(t.src)}${!space().arch?btn('task:'+t.id,'更新','outline'):''}</div></div>`).join('')||empty('暂无任务')
}
function overview(){
 const docs=data('docs').sort((a,b)=>b.updated.localeCompare(a.updated)),tasks=data('tasks').filter(t=>t.who===user()&&t.status!==2)
 const meetings=data('meet').filter(m=>m.status==='active'&&new Date(m.end)>=new Date()&&(m.organizer===names[user()]||['pending','accepted'].includes(m.participants[names[user()]]))).sort((a,b)=>a.start.localeCompare(b.start))
 return `<div class="hero">${art}<section><h1>${esc(space().name)}</h1><p>${esc(space().desc||'团队工作空间')}</p><div class="row">${space().arch?'已归档 · 只读':names[user()]+'，你有 '+tasks.length+' 项待办，'+meetings.length+' 场近期会议'}</div></section></div>
 <div class="panels"><div class="card"><div class="between"><h2>我的待办</h2>${btn('go:chat','全部任务 ›')}</div>${taskList(tasks)}</div>
 <div class="card"><div class="between"><h2>近期会议</h2>${btn('go:meet','全部会议 ›')}</div>${meetings.map(m=>`<div class="item"><small>${esc(m.start.replace('T',' '))} · ${m.organizer===names[user()]?'组织者':m.participants[names[user()]]==='pending'?'待回复':'已接受'}</small><br>${btn('meet:'+m.id,esc(m.title),'textlink','meet')}${m.notes?noteButton(m.notes):''}</div>`).join('')||empty('没有即将参加的会议')}</div></div>
 <div class="card"><div class="between"><h2>最近文档</h2>${btn('go:docs','全部文档 ›')}</div>${docs.slice(0,4).map(d=>`<div class="between item">${noteButton(d.id)}<small>${esc(d.author)} · ${d.mode==='SHARED'?'共同编辑':'独占编辑'}</small></div>`).join('')||empty('暂时没有文档')}</div>`
}
function chat(){
 const ro=space().arch
 return `<div class="panels"><div class="card"><h2>空间讨论</h2><div id="messages">${messages()}</div>${ro?'':`<form id="send"><textarea required rows="3" maxlength="1200" placeholder="发消息给空间成员" aria-label="消息"></textarea><button class="primary">发送消息</button></form>`}</div>
 <div class="card"><div class="between"><h2>团队任务</h2>${ro?'':btn('task:0','新建任务','primary','plus')}</div>${btn('filter',filterMine?'显示全部':'只看我的','textlink')}<div id="taskList">${filtered()}</div></div></div>`
}
function filtered(){return taskList(data('tasks').filter(t=>!filterMine||t.who===user()))}
function messages(){return data('chat').map(m=>`<div id="m${m.id}" class="item"><div class="between"><b>${names[m.uid]}</b><small>${new Date(m.date).toLocaleString('zh-CN')}</small></div><div style="white-space:pre-wrap">${esc(m.text)}</div>${space().arch?'':btn('convert:'+m.id,'转为任务','textlink')}</div>`).join('')||empty('还没有消息')}
function bottom(){const list=$('#messages');if(list)list.scrollTop=list.scrollHeight}
document.addEventListener('submit',e=>{
 if(e.target.id!=='send')return
 e.preventDefault()
 const input=$('#send textarea'),text=input.value.trim()
 if(!text)return
 bridge().write('chat',[...data('chat'),{uid:user(),text,id:Date.now(),date:new Date().toISOString()}])
 input.value='';$('#messages').innerHTML=messages();bottom()
})
function taskForm(id,msg){
 const old=data('tasks').find(t=>t.id===id)
 const source=old?.src||(msg?'msg:'+msg:'')
 const options=(v,t)=>`<option value="${v}" ${v===source?'selected':''}>${esc(t)}</option>`
 const title=old?.title||data('chat').find(m=>m.id===msg)?.text.slice(0,80)||''
 dialog(old?'更新任务':'新建任务',`<label>任务名称<input name="title" required maxlength="100" value="${esc(title)}"></label>
 <label>负责人<select name="who">${space().m.map(i=>`<option value="${i}" ${i===(old?.who??user())?'selected':''}>${names[i]}</option>`).join('')}</select></label>
 <label>状态<select name="status">${states.map((t,i)=>`<option value="${i}" ${i===old?.status?'selected':''}>${t}</option>`).join('')}</select></label>
 <label>来源<select name="src"><option value="">无</option>${source.startsWith('msg:')?options(source,'原始聊天消息'):''}${data('docs').map(d=>options('doc:'+d.id,'文档 · '+d.title)).join('')}${data('meet').map(m=>options('meet:'+m.id,'会议 · '+m.title)).join('')}</select></label>`,'保存',f=>{
 const t=Object.fromEntries(f);t.title=t.title.trim();if(!t.title)return error('请输入任务名称')
 t.id=id||Date.now();t.who=+t.who;t.status=+t.status
 const list=data('tasks')
 if(old&&JSON.stringify(list.find(x=>x.id===id))!==JSON.stringify(old))return error('任务已变更，请重新打开')
 bridge().write('tasks',old?list.map(x=>x.id===id?t:x):[t,...list])
 modal.close();render();notify('任务已保存')
 })
}


function pageBody(title){
 if(page==='overview')return overview()
 if(page==='chat')return chat()
 if(page==='docs'||page==='meet'){
  if(space().arch){
   const list=data(page)
   return '<div class="card"><h2>'+title+' · 归档只读</h2>'+list.map(x=>'<details class="item"><summary>'+esc(x.title)+'</summary><pre style="white-space:pre-wrap">'+esc(x.body??(x.start+' · '+x.location+'\n'+x.description))+'</pre></details>').join('')+'</div>'
  }
  return '<iframe id="module" title="'+title+'"></iframe>'
 }
 return page==='members'?members():other(title)
}
function cleanup(index,uid){
 const rows=data('docs',index)
 for(const d of rows)if(d.checkout&&(uid==null||d.checkout.uid===uid))d.checkout=null
 localStorage.setItem(prefix(index)+'docs',JSON.stringify(rows))
}
window.addEventListener('storage',e=>{
 if(!e.key?.startsWith(prefix())||!joined(space()))return
 if(page==='overview')$('.wrap').innerHTML=overview()
 if(page==='chat'){
  if(e.key===prefix()+'chat'){$('#messages').innerHTML=messages();bottom()}
  $('#taskList').innerHTML=filtered()
 }
})
