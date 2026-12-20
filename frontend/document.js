import {EditorView, keymap, highlightActiveLine, placeholder} from '@codemirror/view'
import {Compartment,EditorState} from '@codemirror/state'
import {markdown} from '@codemirror/lang-markdown'
import {syntaxHighlighting,defaultHighlightStyle} from '@codemirror/language'
import {defaultKeymap,history,historyKeymap,undo,redo} from '@codemirror/commands'

export async function openDocument(ui){
  const {$,all,app,api,doc,owner,badge,icon,draw,escapeHTML:esc,time,problem,toast,refreshList}=ui
  const call=(path='',payload)=>api(doc+'/'+path,payload)
  let current=await call(), editor=null, historyManager=null, shared=null
  const isShared=current.mode==='SHARED', title=$('#title')
  let layout=matchMedia('(max-width: 1100px)').matches?'write':'split'
  let pending=null, busy=false, frozen=false, changed=false, lost=false, previewTimer, generation=0
  let compareRequired=false, checking=false, epoch=0
  const mine=()=>current.checkout?.mine
  const permission=new Compartment()
  function access(){
    if(!editor)return
    const allowed=writable()
    title.readOnly=isShared||!allowed
    editor.dispatch({effects:permission.reconfigure([
      EditorState.readOnly.of(!allowed),EditorView.editable.of(allowed)
    ])})
  }
  const writable=()=>!frozen&&!compareRequired&&!lost&&(isShared||mine())
  const snapshot=()=>({title:title.value,body:editor?.state.doc.toString()??current.body})
  const show=(s,warn=false)=>{
    $('#saveStatus').textContent=s;$('#saveStatus').classList.toggle('danger',warn)
  }
  function updateMeta(){
    document.title=current.title+' · TeamFlow'
    $('#crumb').textContent=current.title
    $('#mode').innerHTML=badge(current)
    $('#revision').textContent=isShared?'实时协作':'版本 r'+current.revision
    $('#updated').textContent=current.author+' 更新于 '+time(current.updated)
    const lock=current.checkout
    $('#context').textContent=isShared?'所有空间成员均可共同撰写':
      lock?`${lock.mine?'你':lock.holder} 已获取编辑权 · ${time(lock.opened)}`:'只读 · 获取编辑权后可修改'
    if(!editor)title.value=current.title
    draw()
  }
  function stats(){
    const source=editor?editor.state.doc.toString():current.body
    $('#stats').textContent=`${Array.from(source).length.toLocaleString()} 字符  ·  Markdown`
  }
  function preview(){
    clearTimeout(previewTimer)
    const stamp=++generation
    if(layout==='write'||!editor||!writable())return
    previewTimer=setTimeout(async()=>{
      try{
        const r=await call('preview',{body:snapshot().body,checkout_id:current.checkout?.id})
        if(stamp===generation)$('#preview').innerHTML=r.html||'<p class="sub">暂无正文</p>'
      }catch(e){if(stamp===generation)$('#preview').textContent=e.message}
    },280)
  }
  function mark(){
    if(!isShared){
      changed=true
      if(!pending&&!lost)show('草稿未提交')
    }
    stats();preview()
  }
  function arrange(value){
    layout=value
    $('#panes').className=value
    $('#edit').hidden=value==='read'
    $('#preview').hidden=value==='write'
    all('#layouts button').forEach(b=>b.classList.toggle('on',b.dataset.layout===value))
    editor?.requestMeasure();preview()
  }
  all('#layouts button').forEach(b=>b.onclick=()=>arrange(b.dataset.layout))
  title.addEventListener('input',mark)
  function startEditor(source,extensions=[],manager=null){
    editor?.destroy()
    historyManager=manager
    $('#tools').hidden=false
    title.readOnly=isShared
    editor=new EditorView({parent:$('#edit'),state:EditorState.create({doc:source,extensions:[
      permission.of([]),...extensions,...(isShared?[]:[history(),keymap.of(historyKeymap)]),
      markdown(),syntaxHighlighting(defaultHighlightStyle),keymap.of(defaultKeymap),
      EditorView.lineWrapping,highlightActiveLine(),placeholder('从这里开始写作…'),
      EditorView.contentAttributes.of({'aria-label':'Markdown 正文',spellcheck:'false'}),
      EditorView.updateListener.of(update=>{if(update.docChanged)mark()})
    ]})})
    access();arrange(layout);stats()
  }
  function read(){
    generation++;clearTimeout(previewTimer)
    editor?.destroy();editor=null
    $('#tools').hidden=true;$('#edit').hidden=true;$('#preview').hidden=false
    $('#panes').className='read'
    $('#preview').innerHTML=current.html||'<p class="sub">暂无正文</p>'
    title.value=current.title;title.readOnly=true
    changed=lost=compareRequired=false
    show('')
    stats()
  }
  const formats=[
    ['undo-2','撤销'],['redo-2','重做'],['heading-2','标题','## '],
    ['bold','加粗','**','**'],['italic','斜体','*','*'],['list','无序列表','- '],
    ['list-ordered','有序列表','1. '],['quote','引用','> '],['code','代码','`','`'],
    ['link','链接','[','](https://)']
  ]
  formats.forEach(([glyph,label,before,after=''],i)=>{
    const b=document.createElement('button')
    b.className='icon';b.title=label;b.setAttribute('aria-label',label);b.innerHTML=icon(glyph)
    b.onmousedown=e=>e.preventDefault()
    b.onclick=()=>{
      if(!editor||!writable())return
      if(layout==='read')arrange('write')
      if(i<2){
        if(historyManager)i?historyManager.redo():historyManager.undo()
        else (i?redo:undo)(editor)
      }else{
        const {from,to}=editor.state.selection.main
        const start=after?from:editor.state.doc.lineAt(from).from
        const value=editor.state.sliceDoc(start,to)
        editor.dispatch({changes:{from:start,to,insert:before+value+after},
          selection:{anchor:from+before.length,head:to+before.length}})
      }
      editor.focus()
    }
    $('#format').append(b)
  })
  function ask(heading,description,button,extra=''){
    const modal=$('#modal')
    $('#question h2').textContent=heading;$('#question p').textContent=description
    $('#extra').innerHTML=extra;$('#yes').textContent=button
    modal.showModal()
    return new Promise(resolve=>{
      $('#question').onsubmit=e=>{e.preventDefault();resolve($('#reason')?.value??true);modal.close()}
      modal.onclose=()=>resolve(false)
    })
  }
  function actions(){
    access()
    const area=$('#actions');area.replaceChildren()
    function button(label,glyph,fn,primary=false){
      const b=document.createElement('button')
      b.innerHTML=icon(glyph)+label;b.onclick=fn;b.disabled=busy
      if(primary)b.className='primary'
      area.append(b)
    }
    if(pending&&!frozen){
      button('查询结果','refresh-cw',()=>request(true))
      button('原样重试','redo-2',()=>request(false),true)
    }else if(!isShared&&!frozen){
      if(lost||compareRequired){
        button('比较与恢复','book-open',compare,true)
        if(!mine()&&!current.checkout)button('重新申请','pen-line',()=>issue('checkout'),true)
        if(mine())button('放弃并释放','unlock',revert)
      }else if(mine()){
        button('放弃编辑','undo-2',revert)
        button('提交并释放','check-check',()=>issue('checkin'),true)
      }else if(!current.checkout)button('获取编辑权','pen-line',()=>issue('checkout'),true)
      else if(owner)button('回收编辑权','unlock',async()=>{
        const id=current.checkout.id
        const reason=await ask('回收编辑权','不会发布持有人的草稿。回收后仍须申请编辑权。','确认回收',
          '<label>回收理由<input id="reason" required maxlength="500" autofocus></label>')
        if(reason!==false)issue('revoke',{reason,checkout_id:id})
      })
    }
    if(lost&&!mine()&&!pending&&!frozen)button('丢弃本页草稿','x',async()=>{
      if(await ask('丢弃本页草稿？','保留服务器的最新版本，未提交的文字将从本页清除。','确认丢弃')){
        read();actions();poll()
      }
    })
    if((lost||frozen||pending)&&editor)button('复制草稿','copy',async()=>{
      try{const s=snapshot();await navigator.clipboard.writeText(s.title+'\n\n'+s.body);toast('草稿已复制')}
      catch{toast('请选中并复制正文')}
    })
    draw()
  }
  async function compare(){
    const before=current
    const saved=await ask('核对最新版本',mine()?'已重新获取编辑权。对比后可继续修改本页草稿。':'保留本页文字。请先重新获取编辑权，再确认最新基准。',
      mine()?'以此版本为基准继续':'返回',
      `<div class="comparison"><div>已提交 r${current.revision}<pre>${esc(current.title+'\n\n'+current.body)}</pre></div><div>本页草稿<pre>${esc(title.value+'\n\n'+snapshot().body)}</pre></div></div>`)
    if(saved&&mine()&&before.checkout?.id===current.checkout.id&&before.revision===current.revision){
      lost=compareRequired=false;changed=true;problem('');show('草稿未提交');actions();preview()
    }
  }
  async function revert(){
    const id=current.checkout.id, draft=snapshot()
    if(await ask('放弃这次编辑？','服务器确认释放后，将丢弃当前草稿。已发布版本不会改变。','放弃并释放'))
      issue('revert',{checkout_id:id},draft)
  }
  function issue(op,custom={},draft=snapshot()){
    if(pending||busy||frozen)return
    const payload={request_id:crypto.randomUUID(),...custom}
    if(op==='checkin')Object.assign(payload,draft,{checkout_id:current.checkout.id,base_revision:current.revision})
    pending={op,payload,draft}
    request(false)
  }
  function stop(reason){
    frozen=true;generation++;problem(reason);actions()
    if(editor)arrange('write')
    $('#threads').replaceChildren()
    $('#tree').replaceChildren()
    $('#addComment button').disabled=true
    if(!editor){$('#preview').replaceChildren();title.value=''}
  }
  async function request(query){
    if(busy||!pending)return
    busy=true;epoch++;actions();show('处理中…')
    const {op,payload,draft}=pending
    try{
      const reply=await (query?call('receipts/'+payload.request_id):call(op,payload))
      if(!reply.result){show('尚无回执，请稍后再查',true);return}
      const now=snapshot()
      const more=editor&&(now.body!==draft.body||now.title!==draft.title)
      current=reply.current
      pending=null;problem('')
      if(op==='checkout'&&mine()&&current.checkout.id===reply.result.checkout_id){
        if(editor){compareRequired=true;lost=true;arrange('write');show('请比较并确认最新版本',true)}
        else{title.value=current.title;startEditor(current.body);changed=false;show('草稿仅本页可见')}
      }else if(more||op==='checkout'&&editor){
        lost=changed=true;arrange('write');show('仍有未提交内容，请重新申请',true)
      }else{
        read()
        toast({checkin:'已提交 r'+reply.result.revision,revert:'已放弃编辑',revoke:'已回收编辑权',checkout:'原占用已关闭'}[op])
      }
      updateMeta()
      refreshList().catch(()=>{})
    }catch(e){
      if(e.status===0||e.status>=500){show('结果未知，草稿已保留',true)}
      else{
        pending=null;show(e.message,true)
        if(e.status===401||e.status===403)stop(e.message)
        if(e.status===409||e.status===423)setTimeout(poll,0)
      }
    }finally{busy=false;actions()}
  }
  async function poll(){
    if(checking||pending||busy||frozen||document.hidden||isShared)return
    checking=true
    const start=epoch
    try{
      const latest=await call()
      if(start!==epoch||pending)return
      if(editor&&(current.checkout?.id!==latest.checkout?.id||!latest.checkout?.mine)&&!lost){
        lost=changed=true;arrange('write');show('编辑权已失效，本页草稿仍保留',true)
      }
      const was=current
      current=latest
      if(!editor&&mine()){title.value=current.title;startEditor(current.body);show('已恢复编辑权，正文来自服务器')}
      else if(!editor&&was.revision!==latest.revision)read()
      updateMeta();actions()
    }catch(e){if([401,403,404].includes(e.status))stop(e.message)}
    finally{checking=false}
  }
  window.addEventListener('beforeunload',e=>{
    if(changed||pending||shared?.dirty()||$('#addComment textarea').value.trim()){
      e.preventDefault();e.returnValue=true
    }
  })
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
      e.preventDefault()
      if(isShared)shared?.send()
      else toast('独占文档请使用“提交并释放”')
    }
  })
  const narrow=matchMedia('(max-width: 1250px)')
  app.classList.toggle('noComments',narrow.matches)
  narrow.addEventListener('change',e=>app.classList.toggle('noComments',e.matches))
  matchMedia('(max-width: 700px)').addEventListener('change',e=>{
    if(e.matches&&editor&&layout==='split')arrange('write')
  })
  $('#discussion').onclick=()=>app.classList.toggle('noComments')
  $('#closeComments').onclick=()=>app.classList.add('noComments')
  let commentDraft, lastList='', commentBusy=false
  async function loadComments(send=false){
    if(frozen)return
    if(commentBusy){if(send)toast('正在刷新评论，请稍后重试');return}
    const input=$('#addComment textarea'), button=$('#addComment button')
    commentBusy=true
    if(send){
      if(commentDraft?.content!==input.value)commentDraft={submission_id:crypto.randomUUID(),content:input.value}
      button.disabled=true
    }
    try{
      const rows=(await call('comments',send?commentDraft:undefined)).comments
      if(send){
        if(input.value===commentDraft.content)input.value=''
        commentDraft=null
      }
      const stamp=JSON.stringify(rows)
      if(stamp!==lastList){
        const area=$('#threads')
        area.innerHTML=rows.map(c=>`<div class="comment"><span class="avatar">${esc(c.author.slice(-1))}</span><div><b>${esc(c.author)}</b><small>${time(c.created)}</small><p>${esc(c.content)}</p></div></div>`).join('')||'<p class="empty">还没有评论<br>写下第一条想法吧</p>'
        $('#count').textContent=rows.length;lastList=stamp
        if(send)area.scrollTop=area.scrollHeight
      }
    }catch(e){
      if(send)toast(e.message)
      if([401,403,404].includes(e.status))stop(e.message)
    }finally{commentBusy=false;button.disabled=frozen}
  }
  $('#addComment').onsubmit=e=>{e.preventDefault();loadComments(true)}
  $('#addComment textarea').onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter')$('#addComment').requestSubmit()}
  updateMeta()
  if(isShared){
    show('正在载入…')
    const {connect}=await import('./shared')
    shared=await connect({call,startEditor,show,stop,changeSeq:n=>{$('#updated').textContent='同步序号 '+n}})
  }else{
    if(mine()){startEditor(current.body);show('草稿仅本页可见')}
    else read()
    setInterval(poll,5000)
    window.addEventListener('focus',poll)
    document.addEventListener('visibilitychange',poll)
  }
  actions();loadComments()
  setInterval(()=>{if(!document.hidden)loadComments()},5000)
}
