import {createIcons, Layers,Search,Files,Star,Plus,LogOut,PanelLeft,ChevronRight,Link,MessageSquare,History,Users,Lock,X,FileText,UserRound,Check,BookOpen,Unlock,Undo2,Redo2,Heading2,Bold,Italic,List,ListOrdered,Quote,Code,Copy,Send,RefreshCw,ArrowRight,Clock3,FilePlus,CheckCheck,PenLine} from 'lucide'
import {openDocument} from './document'

const icons={Layers,Search,Files,Star,Plus,LogOut,PanelLeft,ChevronRight,Link,MessageSquare,History,Users,Lock,X,FileText,UserRound,Check,BookOpen,Unlock,Undo2,Redo2,Heading2,Bold,Italic,List,ListOrdered,Quote,Code,Copy,Send,RefreshCw,ArrowRight,Clock3,FilePlus,CheckCheck,PenLine}
const $=s=>document.querySelector(s)
const all=s=>document.querySelectorAll(s)
const app=$('#app'), {space,user,doc,owner}=app.dataset
const base=`/workspaces/${space}/documents/`
const url=d=>`/w/${space}/${d.id}/`
const token=$('[name=csrfmiddlewaretoken]').value
const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icon=s=>`<i data-lucide="${s}"></i>`
const draw=()=>createIcons({icons,attrs:{'stroke-width':1.8}})
const time=s=>new Date(s).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const badge=d=>d.mode==='SHARED'?`<span class="badge shared">${icon('users')}共同编辑</span>`:`<span class="badge">${icon('lock')}独占编辑</span>`
const problem=s=>{$('#problem').hidden=!s;$('#problem').textContent=s}
let timer
function toast(s){
  const t=$('#toast')
  t.textContent=s;t.hidden=false
  clearTimeout(timer);timer=setTimeout(()=>t.hidden=true,3000)
}
async function api(path,data){
  let res, result
  try{
    res=await fetch(base+path,{method:data?'POST':'GET',credentials:'same-origin',
      headers:{'X-TeamFlow-Actor':user,...(data?{'Content-Type':'application/json','X-CSRFToken':token}:{})},
      body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(8500)})
    if(res.status===204)return null
    result=await res.json()
  }catch{
    throw Object.assign(new Error('连接中断或响应超时，请检查网络'),{status:0})
  }
  if(!res.ok)throw Object.assign(new Error(result.error||'操作未完成'),{status:res.status})
  return result
}
const starKey=`teamflow:${space}:${user}:stars`
const stars=new Set(JSON.parse(localStorage.getItem(starKey)||'[]'))
const starred=new URLSearchParams(location.search).has('star')
let list=[], mode=''
function toggleStar(id){
  if(stars.has(id))stars.delete(id);else stars.add(id)
  localStorage.setItem(starKey,JSON.stringify([...stars]))
  paint()
}
function treeItem(d){
  return `<a href="${url(d)}" class="${d.id===Number(doc)?'active':''}">${icon('file-text')}<span class="truncate">${escapeHTML(d.title)}</span></a>`
}
function paint(){
  $('#tree').innerHTML=list.map(treeItem).join('')
  if(doc){
    $('#favorite').classList.toggle('gold',stars.has(Number(doc)))
    draw()
    return
  }
  $(starred?'#starred':'#all').classList.add('active')
  $('#crumb').textContent=$('#category').textContent=starred?'我的收藏':'全部文档'
  $('#recent').hidden=starred||!list.length
  $('#highlights').innerHTML=list.slice(0,3).map(d=>`<a class="tile" href="${url(d)}"><div class="cover"><div class="sheet">${icon(d.mode==='SHARED'?'users':'lock')}<i></i><i></i><i></i></div></div><div class="tileText"><strong class="truncate">${escapeHTML(d.title)}</strong><small>${escapeHTML(d.author)} · ${time(d.updated)}</small></div></a>`).join('')
  const shown=list.filter(d=>(!starred||stars.has(d.id))&&(!mode||d.mode===mode))
  $('#total').textContent=shown.length
  $('#rows').innerHTML=shown.map(d=>`<div class="docrow"><a href="${url(d)}"><span class="file">${icon('file-text')}</span><b class="truncate">${escapeHTML(d.title)}</b>${d.checkout?'<small>占用中</small>':''}</a><div>${badge(d)}</div><span class="author"><span class="avatar">${escapeHTML(d.author.slice(-1))}</span>${escapeHTML(d.author)}</span><span>${time(d.updated)}</span><button class="icon ${stars.has(d.id)?'gold':''}" aria-label="切换收藏" data-id="${d.id}">${icon('star')}</button></div>`).join('')||'<p class="empty">这里还没有文档</p>'
  draw()
}
async function refreshList(){
  list=(await api('')).documents
  paint()
}
all('.close').forEach(b=>b.onclick=()=>b.closest('dialog').close())
$('#menu').onclick=()=>app.classList.toggle('collapsed')
matchMedia('(max-width: 960px)').addEventListener('change',()=>app.classList.remove('collapsed'))
$('#shade').onclick=()=>app.classList.remove('collapsed')
$('#rows')?.addEventListener('click',e=>{
  const button=e.target.closest('[data-id]')
  if(button)toggleStar(Number(button.dataset.id))
})
all('#filters button').forEach(b=>b.onclick=()=>{
  $('#filters .on').classList.remove('on');b.classList.add('on')
  mode=b.dataset.mode;paint()
})
$('#search').onclick=()=>{
  $('#finder').showModal();$('#query').value='';$('#query').oninput()
}
$('#query').oninput=()=>{
  const matches=list.filter(d=>d.title.toLowerCase().includes($('#query').value.trim().toLowerCase()))
  $('#matches').innerHTML=matches.map(treeItem).join('')||'<p class="empty">没有匹配的文档</p>';draw()
}
$('#query').onkeydown=e=>{if(e.key==='Enter')$('#matches a')?.click()}
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!$('dialog[open]')){
    e.preventDefault();$('#search').click()
  }
})
all('.new').forEach(b=>b.onclick=()=>$('#create').showModal())
const form=$('#newForm')
$('#newPreview').onclick=async()=>{
  const out=$('#newForm article'),input=form.elements.body
  try{
    if(out.hidden)out.innerHTML=(await api('preview',{body:input.value})).html||'暂无正文'
    out.hidden=!out.hidden;input.hidden=!out.hidden
    $('#newPreview').textContent=out.hidden?'预览':'继续编辑'
  }catch(e){$('#newForm .warn').textContent=e.message}
}
form.onsubmit=async e=>{
  e.preventDefault()
  const button=$('#newForm .primary');button.disabled=true
  try{
    const d=await api('',Object.fromEntries(new FormData(form)))
    form.reset();$('#create').close();location.href=url(d)
  }catch(e){$('#newForm .warn').textContent=e.message}
  finally{button.disabled=false}
}
draw()
async function start(){
  await refreshList()
  if(doc){
    $('#favorite').onclick=()=>toggleStar(Number(doc))
    $('#link').onclick=async()=>{
      try{await navigator.clipboard.writeText(location.href);toast('已复制文档链接')}catch{toast('请复制浏览器地址栏链接')}
    }
    await openDocument({$,all,app,api,doc,owner:owner==='1',badge,icon,draw,escapeHTML,time,problem,toast,refreshList})
  }else{
    window.addEventListener('focus',()=>refreshList().catch(e=>problem(e.message)))
  }
}
start().catch(e=>{problem(e.message);console.error(e)})
