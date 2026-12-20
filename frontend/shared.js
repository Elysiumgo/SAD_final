import * as Y from 'yjs'
import {yCollab,yUndoManagerKeymap} from 'y-codemirror.next'
import {keymap} from '@codemirror/view'

function decode(value){return Uint8Array.from(atob(value),c=>c.charCodeAt(0))}
function encode(bytes){
  let s=''
  for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return btoa(s)
}

export async function connect({call,startEditor,show,stop,changeSeq}){
  const ydoc=new Y.Doc(), text=ydoc.getText('body')
  const initial=await call('sync')
  Y.applyUpdate(ydoc,decode(initial.state),'remote')
  let cursor=initial.sync_seq
  let queue=[], batch=null, sending=false, reading=false, disconnected=false, halted=false
  const dirty=()=>Boolean(batch||queue.length)
  const status=()=>{
    if(halted)return
    show(disconnected?(dirty()?'连接中断，仍有修改未保存':'连接中断，正在重连'):dirty()?'同步中…':'已保存',disconnected)
  }
  function fail(error){
    if(error.status===0||error.status>=500){disconnected=true;status();return}
    halted=true;show('同步已暂停',true)
    stop(error.message+'。请复制本页内容后重新载入。')
  }
  const history=new Y.UndoManager(text)
  startEditor(text.toString(),[yCollab(text,null,{undoManager:history}),keymap.of(yUndoManagerKeymap)],history)
  ydoc.on('update',(delta,origin)=>{
    if(origin==='remote')return
    queue.push(delta);status()
  })
  async function send(){
    if(sending||halted||disconnected||!dirty())return
    if(!batch){
      batch={request_id:crypto.randomUUID(),update:encode(Y.mergeUpdates(queue))}
      queue=[]
    }
    sending=true
    try{
      const ack=await call('sync',batch)
      if(ack.request_id!==batch.request_id)throw Error('批次回执不匹配')
      // Acknowledgement is not a read cursor. Other authors may have committed first.
      batch=null;status()
    }catch(e){fail(e)}
    finally{sending=false}
  }
  async function pull(){
    if(reading||halted||(document.hidden&&!disconnected))return
    reading=true
    try{
      const update=await call('sync?after='+cursor)
      if(update&&update.sync_seq>cursor){
        Y.applyUpdate(ydoc,decode(update.state),'remote')
        cursor=update.sync_seq
        changeSeq(cursor)
      }
      if(disconnected){disconnected=false;status();send()}
    }catch(e){fail(e)}
    finally{reading=false}
  }
  setInterval(send,250)
  setInterval(pull,500)
  window.addEventListener('online',pull)
  window.addEventListener('focus',pull)
  document.addEventListener('visibilitychange',()=>document.hidden?send():pull())
  changeSeq(cursor);status()
  return {dirty,send}
}
