import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {build} from 'esbuild'
process.chdir(fileURLToPath(new URL('../../',import.meta.url)))
const read=f=>fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'').replaceAll('\r\n','\n')
const require=createRequire(import.meta.url)
const base='workspace_ui/integration/'
const quote=v=>JSON.stringify(v).replaceAll('<','\\u003c')
let app=read('frontend/app.js')
 .replace(/async function api[\s\S]+?const starKey/,"import {localApi as api} from './workspace_ui/integration/adapter.js'\nconst starKey")
 .replace("from './document'","from './frontend/document'")
 .replace(/const token=.*\n/,'')
 .replace(/const starred=.*/,'const starred=window.isStarred')
 .replace('location.href=url(d)','parent.docNav(url(d))')
 .replace('writeText(location.href)','writeText(parent.docURL(doc))')
 .replace('teamflow:${space}', '${parent.bridge().prefix}')
app+=`
document.addEventListener('click',e=>{
 const a=e.target.closest('a')
 if(!a)return
 e.preventDefault()
 if(a.getAttribute('href').startsWith('/'))parent.docNav(a.getAttribute('href'))
 else if(/^https?:/.test(a.href))window.open(a.href,'_blank','noopener,noreferrer')
})
window.addEventListener('storage',e=>{if(e.key===parent.bridge().prefix+'docs')refreshList()})
document.querySelector('.profile form').onsubmit=e=>{e.preventDefault();parent.act('logout')}
`
const result=await build({stdin:{contents:app,resolveDir:process.cwd()},nodePaths:[process.cwd()+"/"+base+"node_modules"],bundle:true,minify:true,write:false,plugins:[{name:'draft',setup(b){
 b.onLoad({filter:/frontend[\\/]document\.js$/},a=>({contents:read(a.path).replace("window.addEventListener('beforeunload'", "window.pendingDraft=()=>changed||pending||shared?.dirty()||$('#addComment textarea').value.trim();window.addEventListener('beforeunload'").replaceAll(',5000)',',1800)')}))
}}]})
const css=read(require.resolve('bootstrap/dist/css/bootstrap-reboot.min.css'))+read('static/app.css')
function template(edit){
 let h=read('templates/app.html').split('<script')[0].replace(/^.*\n/,'')
 .replace(/{% if member.owner %}.*?{% endif %}/,'空间成员')
 .replace(/{% if did %}([\s\S]*?){% else %}([\s\S]*?){% endif %}/,edit?'$1':'$2')
 .replace(/{% if not did %}([\s\S]*?){% else %}([\s\S]*?){% endif %}/,edit?'$2':'$1')
 .replace('{% csrf_token %}','').replace('/static/mark.svg','data:image/svg+xml,'+encodeURIComponent(read('static/mark.svg')))
 return '<!doctype html><meta charset="utf-8"><style>'+css+'.rail .brand,.profile{display:none!important} @media(min-width:961px){.rail{width:190px}}</style>'+h
}
const calendar=read('meeting_ui/index.html')
 .replace(/const KEY=.*\nconst seed=.*\n/,"const ctx=parent.bridge(),KEY=ctx.prefix+'meet',CURRENT=ctx.name,members=ctx.members;\n")
 .replace(/function load\(\).*\nfunction persist\(\).*/, "function load(){return ctx.read('meet')}\nfunction persist(){ctx.write('meet',data)}")
 .replace('selected=data[0]', 'selected=ctx.selected||data[0]')
 .replace('const rows=[...data]', 'if(!data.some(m=>m.id===selected))selected=data[0]?.id;const rows=[...data]')
 .replace(/<select id="notes">.*?<\/select>/,'<select id="notes"></select>')
 .replace('function openForm(id=null){',`function openForm(id=null){
 $('notes').replaceChildren(new Option('无',''),...ctx.read('docs').map(d=>new Option(d.title,d.id)))
 `)
 .replace("safe(m.notes||'无')","m.notes?'<button class=\"secondary\" onclick=\"parent.go(\\'docs\\','+Number(m.notes)+')\">'+safe(ctx.read('docs').find(d=>d.id==m.notes)?.title||'查看纪要')+'</button>':'无'")
 .replace("if(!v.title||","if(v.url&&!/^https?:\\/\\//i.test(v.url))return error('请填写 HTTP 或 HTTPS 链接');if(!v.title||")
 .replace("window.addEventListener('storage',()=>{","window.pendingDraft=()=>!$('editor').hidden;window.addEventListener('storage',e=>{if(e.key!==KEY&&e.key!==ctx.prefix+'docs')return;")
 .replace('</head>',`<style>header,.layout>aside,.footer,.eyebrow{display:none!important}.layout{display:block;min-height:0}.area{padding:22px}.columns{grid-template-columns:minmax(210px,32%) minmax(0,1fr)}@media(max-width:780px){.columns{grid-template-columns:1fr}.area{padding:10px}}</style></head>`)
const bundle='const library='+quote(template(false))+',editor='+quote(template(true))+',calendar='+quote(calendar)+',docCode='+quote(result.outputFiles[0].text)+';\n'
let a=read(base+'base.html')
 .replace('TeamFlow · 空间与成员','TeamFlow · 团队工作台')
 .replace("const key='teamflow.workspace.v1'","const key='teamflow.integrated.v1'")
 .replace("w<0?'inbox':'members'","w<0?'inbox':'overview'")
 .replace("page!=='members'||!joined(space())||space().arch","!modules[page]||!joined(space())||space().arch")
 .replace("if(page==='members'&&!joined(space()))","if(modules[page]&&!joined(space()))")
 .replace("const title={members:","const title={...modules,members:")
 .replace('<aside>${brand}', '<aside>${brand}${nav()}')
 .replace('</header><div class="wrap">','</header>${joined(space())?compactNav():""}<div class="wrap">')

 .replace('工作空间　 / ', '${joined(space())?esc(space().name):"工作空间"}　 / ')
 .replace("btn('switch','切换账号'", "btn('switch',names[user()]+' · 切换账号'")
 .replace("${page==='members'?members():other(title)}</div></main>`","${pageBody(title)}</div></main>`\nmount();bottom()")
 .replace("w=i;page='members'", "w=i;page='overview'")
 .replace("return openLink()", "openLink();return openHash()")
 .replace('db=seed();setIdentity','db=seed();db.epoch=crypto.randomUUID();setIdentity')
 .replace('s.m=s.m.filter','cleanup(w,j);s.m=s.m.filter')
 .replace('s.arch=true','cleanup(w,null);s.arch=true')
 .replace("if(page==='members'){","if(modules[page]){")
 .replace('const before=space(),','const before=space(),')
 .replace(' db=next\n',` const previousEpoch=db.epoch;const same=JSON.stringify(before)===JSON.stringify(next.spaces[w])&&next.epoch===db.epoch
 db=next
 if((same||(page==='docs'&&joined(space())&&!space().arch&&wasOwner===owner(space())&&before.name===space().name&&next.epoch===previousEpoch))&&$('#module')){if(invited)notify('收到新的空间邀请');return}
 `)
 .replace("if(a==='close')",`if(a==='go')return go(arg)
 if(['space','switch','logout','arch','inbox','new','rights','reset'].includes(a)&&!canLeave())return
 if(joined(s)){
  if(a==='doc')return go('docs',i)
  if(a==='meet')return go('meet',arg)
  if(a==='msg'){go('chat');const m=$('#m'+i);m?.scrollIntoView({block:'center'});m?.classList.add('purple');return}
  if(a==='filter'){filterMine=!filterMine;return render()}
  if(!s.arch&&['task','convert'].includes(a))return taskForm(a==='task'?i:0,a==='convert'?i:null)
 }
 if(a==='close')`)
 .replace('</style>',()=>read(base+'ui.css')+'</style>')
 .replace('home();remember();persist();render();openLink()',()=>bundle+read(base+'shell.js')+'\nhome();remember();persist();render();openLink();openHash()')
fs.writeFileSync('workspace_ui/index.html',a)
