let openedDoc=0,meetingId=''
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
 if(k==='chat'||k==='tasks')return D.seed(k,stamp)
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
 page=dest;openedDoc=dest==='docs'?id:0;meetingId=dest==='meet'?id:'';tab=0;render()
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
function pageBody(title){
 if(page==='overview')return D.overview()
 if(page==='chat')return D.chat()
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
