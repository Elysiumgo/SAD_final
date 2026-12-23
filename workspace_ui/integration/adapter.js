import * as Y from 'yjs'
import MarkdownIt from 'markdown-it'
const md=new MarkdownIt({html:false,breaks:true})
md.disable('image')
md.validateLink=u=>/^https?:\/\//i.test(u)
const encode=bytes=>btoa(Array.from(bytes,v=>String.fromCharCode(v)).join(''))
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
const fail=(status,msg)=>{throw Object.assign(Error(msg),{status})}
const now=()=>new Date().toISOString()
const ctx=parent.bridge()
function view(d){
 return {...d,html:md.render(d.body),checkout:d.checkout?{...d.checkout,mine:d.checkout.uid===ctx.uid}:null}
}
function transact(path,p){
 const [id,op]=path.split('/')
 const rows=ctx.read('docs')
 const store=()=>ctx.write('docs',rows)
 if(id==='preview'||op==='preview')return {html:md.render(p.body)}
 if(!id){
  if(!p)return {documents:rows.sort((a,b)=>b.updated.localeCompare(a.updated))}
  if(!p.title.trim())fail(400,'请输入文档标题')
  const d={id:Date.now(),title:p.title.trim(),body:p.body||'',mode:p.mode,author:ctx.name,updated:now(),revision:1,comments:[]}
  rows.push(d);store();return d
 }
 const d=rows.find(x=>x.id===+id)
 if(!d)fail(404,'文档不存在')
 if(!op)return view(d)
 if(op==='comments'){
  if(p&&!d.comments.some(c=>c.submission_id===p.submission_id)){
   d.comments.push({...p,author:ctx.name,created:now()});store()
  }
  return {comments:d.comments}
 }
 if(op.startsWith('sync')){
  if(d.mode!=='SHARED')fail(409,'非共编文档')
  if(!p&&op==='sync?after='+(d.seq||0))return null
  const y=new Y.Doc(),text=y.getText('body')
  if(d.state)Y.applyUpdate(y,decode(d.state))
  else text.insert(0,d.body)
  if(p){
   Y.applyUpdate(y,decode(p.update));d.body=text.toString();d.seq=(d.seq||0)+1
   d.author=ctx.name;d.updated=now()
  }
  if(!d.state||p){d.state=encode(Y.encodeStateAsUpdate(y));store()}
  y.destroy()
  return {state:d.state,sync_seq:d.seq||0,request_id:p?.request_id}
 }
 if(op==='receipts')return {current:view(d),result:d.receipts?.[path.split('/')[2]]}
 if(d.mode!=='EXCLUSIVE')fail(409,'非独占文档')
 if(d.receipts?.[p.request_id])return {current:view(d),result:d.receipts[p.request_id]}
 if(op==='checkout'){
  if(d.checkout)fail(423,'编辑权已被占用')
  d.checkout={id:crypto.randomUUID(),uid:ctx.uid,holder:ctx.name,opened:now()}
 }else{
  if(!d.checkout||p.checkout_id!==d.checkout.id)fail(409,'编辑权已失效')
  if(op==='revoke'?!parent.bridge().owner:d.checkout.uid!==ctx.uid)fail(403,'无权操作')
  if(op==='checkin'){
   if(!p.title.trim()||p.base_revision!==d.revision)fail(409,'请检查标题与版本')
   Object.assign(d,{title:p.title.trim(),body:p.body,author:ctx.name,updated:now(),revision:d.revision+1})
  }
  d.checkout=null
 }
 const result={checkout_id:d.checkout?.id,revision:d.revision}
 d.receipts??={};d.receipts[p.request_id]=result
 store();return {current:view(d),result}
}
export async function localApi(path,p){
 try{
  const run=()=>transact(path,p)
  return navigator.locks?await navigator.locks.request(ctx.prefix+'docs',run):run()
 }catch(e){if(e.name==='QuotaExceededError')fail(507,'本机存储已满');throw e}
}
