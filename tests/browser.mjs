// Runs against an isolated database. No data is written to the demo workspace.
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright'

const out=resolve('test-results','run-'+Date.now())
mkdirSync(out,{recursive:true})
const env={...process.env,TEAMFLOW_DB:resolve(out,'browser.sqlite3'),PYTHONIOENCODING:'utf-8'}
const py=process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python'
const port=Number(process.env.TEST_PORT||8776),root='http://127.0.0.1:'+port
const manage=(...args)=>execFileSync(py,['manage.py',...args],{env})
const errors=[], browsers=[], evidence={runtime:process.version}
let server,a,b
function record(){writeFileSync(resolve(out,'results.json'),JSON.stringify(evidence,null,2))}
async function boot(){
  server=spawn(py,['manage.py','runserver','127.0.0.1:'+port,'--noreload'],{env,windowsHide:true,stdio:['ignore','ignore','pipe']})
  server.stderr.on('data',d=>{if(/Traceback|Internal Server Error/.test(String(d)))console.error(String(d))})
  for(let i=0;i<100;i++){
    if(server.exitCode!=null)throw Error('测试服务器未启动')
    try{if((await fetch(root+'/login/')).ok)return}catch{}
    await sleep(120)
  }
  throw Error('测试服务器超时')
}
async function stop(){
  if(server&&server.exitCode===null){const ended=once(server,'exit');server.kill();await ended}
}
async function login(user,channel){
  const browser=await chromium.launch({channel,headless:true})
  browsers.push(browser)
  evidence[user]=channel+' '+browser.version()
  const p=await browser.newPage({viewport:{width:1440,height:900}})
  p.setDefaultTimeout(8500)
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  p.on('dialog',d=>d.accept())
  await p.goto(root+'/login/')
  await p.fill('[name=username]',user)
  await p.fill('[name=password]','teamflow-demo')
  await p.click('button.primary')
  await p.waitForSelector('#rows a')
  return p
}
const click=(p,t)=>p.getByRole('button',{name:t,exact:true}).click()
async function create(mode,title,body){
  await a.goto(root+'/w/1/')
  await a.waitForSelector('#rows a')
  await a.click('header .new')
  await a.fill('#newForm input[name=title]',title)
  await a.check('#newForm input[value='+mode+']')
  await a.fill('#newForm textarea',body)
  await a.click('#newPreview')
  await a.waitForSelector('#newForm article')
  await a.click('#newForm .primary')
  await a.waitForURL(/\/w\/1\/\d+\/$/)
  await a.waitForSelector('#mode .badge')
  await b.goto(a.url())
  await b.waitForSelector('#mode .badge')
  return a.url()
}
const editor='.cm-content'
const saved=p=>p.waitForFunction(()=>document.querySelector('#saveStatus')?.textContent==='已保存')
const text=p=>p.locator(editor).innerText()
const includes=(p,s)=>p.waitForFunction(s=>document.querySelector('.cm-content')?.innerText.includes(s),s,{timeout:5000})
async function type(p,s,home=false){
  await p.locator(editor).focus()
  await p.keyboard.press(home?'Control+Home':'Control+End')
  await p.keyboard.insertText(s)
}
async function same(){
  await Promise.all([saved(a),saved(b)])
  await a.waitForFunction(seq=>document.querySelector('#updated').innerText===seq,await b.innerText('#updated'),{timeout:1000}).catch(()=>{})
  assert.equal(await text(a),await text(b))
}
async function exclusive(){
  await create('EXCLUSIVE','交接','基准文字')
  await click(b,'获取编辑权')
  await type(b,'私稿')
  await a.reload()
  await a.waitForSelector('#actions button')
  assert.equal((await a.innerText('#preview')).trim(),'基准文字')
  await a.fill('#addComment textarea','审阅意见 <b>字面量</b>')
  await click(a,'发送')
  await a.getByText('审阅意见 <b>字面量</b>').waitFor()
  await click(a,'回收编辑权')
  await a.fill('#reason','演练回收')
  await click(a,'确认回收')
  await b.getByText('重新申请',{exact:true}).waitFor()
  assert.ok((await text(b)).includes('私稿'))
  await click(b,'重新申请')
  await b.getByText('放弃并释放',{exact:true}).waitFor()
  await click(b,'比较与恢复');await click(b,'以此版本为基准继续')
  await b.route('**/checkin',async r=>{await r.fetch();await r.abort()},{times:1})
  await click(b,'提交并释放')
  await b.getByText('查询结果',{exact:true}).waitFor()
  await type(b,'后续')
  await click(b,'查询结果')
  await b.getByText('重新申请',{exact:true}).waitFor()
  assert.ok((await text(b)).includes('私稿后续'))
  await a.reload()
  await a.getByText('版本 r2',{exact:true}).waitFor()
  assert.equal((await a.innerText('#preview')).trim(),'基准文字私稿')
  await click(a,'获取编辑权')
  await type(a,'丢弃')
  await click(a,'放弃编辑');await click(a,'放弃并释放')
  await a.getByText('获取编辑权',{exact:true}).waitFor()
  assert.equal((await a.innerText('#preview')).trim(),'基准文字私稿')
  evidence.exclusive='passed';record()
}
async function shared(){
  await create('SHARED','共同编辑','初始 🌱')
  await Promise.all([saved(a),saved(b)])
  for(let i=0;i<(process.argv.includes('--full')?20:2);i++){
    const x='甲'+i+'🟣', y='乙'+i+'🟢'
    await Promise.all([type(a,x,i%2===0),type(b,y)])
    await Promise.all([includes(b,x),includes(a,y)])
    await same()
    assert.equal((await text(a)).split(x).length,2)
    assert.equal((await text(b)).split(y).length,2)
    evidence.concurrentRounds=i+1
  }
  await b.context().setOffline(true)
  await type(b,'断线修改')
  await b.waitForFunction(()=>document.querySelector('#saveStatus').textContent.includes('未保存'))
  await type(a,'连接正常')
  await saved(a)
  await b.context().setOffline(false)
  await Promise.all([includes(b,'连接正常'),includes(a,'断线修改')])
  await a.route('**/sync',async r=>{await r.fetch();await r.abort()},{times:1})
  await type(a,'确认丢失')
  await includes(b,'确认丢失');await saved(a)
  await same()
  const expected=await text(a)
  assert.equal(expected.split('确认丢失').length,2)
  await stop()
  await boot()
  await Promise.all([a.reload(),b.reload()])
  await Promise.all([saved(a),saved(b)])
  assert.equal(await text(a),expected);assert.equal(await text(b),expected)
  evidence.restart=evidence.offline=evidence.retry='passed';record()
}
async function latency(){
  await create('SHARED','延迟','测'.repeat(1000))
  await Promise.all([saved(a),saved(b)])
  const results=[[],[]]
  for(let i=0;i<110;i++){
    const [from,to]=i%2?[b,a]:[a,b]
    await sleep(Math.random()*160)
    const m='|'+i+'|'
    await from.locator(editor).focus()
    await from.keyboard.press('Control+End')
    const t=performance.now()
    await from.keyboard.insertText(m)
    await includes(to,m)
    if(i>=10)results[i%2].push(Math.round(performance.now()-t))
  }
  evidence.latency=results.map(samples=>{
    const sorted=samples.slice().sort((a,b)=>a-b)
    return {p50:sorted[24],p95:sorted[47],max:sorted[49],samples}
  })
  record()
  console.log('P95',evidence.latency.map(r=>r.p95))
}
async function pressure(){
  evidence.pressure=[]
  for(let round=0;round<3;round++){
    await create('SHARED','持续写入'+round,'中心')
    await Promise.all([saved(a),saved(b)])
    const stamps=[]
    const start=performance.now()
    for(let i=0;i<60;i++){
      const x='A-'+String(i).padStart(3,'0'),y='B-'+String(i).padStart(3,'0')
      stamps.push(x,y)
      await Promise.all([type(a,x+' ',true),type(b,' '+y)])
      await sleep(Math.max(0,start+1000*(i+1)-performance.now()))
    }
    await same()
    await b.reload();await saved(b)
    const final=await text(b)
    for(const m of stamps)assert.equal(final.split(m).length,2)
    evidence.pressure.push(stamps.length);record()
    console.log('round',round,'ok')
  }
}

try{
  manage('migrate','--noinput');manage('seed_demo')
  await boot()
  a=await login('owner',process.env.BROWSER_A||'msedge')
  b=await login('member',process.env.BROWSER_B||'chrome')
  if(!process.argv.includes('--pressure')){
    await exclusive();console.log('exclusive OK')
    await shared();console.log('shared OK')
    if(process.argv.includes('--full'))await latency()
  }
  if(process.argv.includes('--pressure')||process.argv.includes('--full'))await pressure()
  assert.deepEqual(errors,[])
  console.log('PASS',out)
}catch(e){
  console.error(e);process.exitCode=1
  for(const [idx,p] of [a,b].entries())if(p){
    console.error((await p.locator('body').innerText()).slice(-350))
    await p.screenshot({path:resolve(out,idx+'.png')})
  }
}finally{
  evidence.pageErrors=errors;record()
  await Promise.all(browsers.map(b=>b.close()))
  await stop()
}
