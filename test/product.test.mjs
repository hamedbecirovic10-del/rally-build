import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {application} from '../service/http.mjs'

async function harness(t,options={}){
  const directory=mkdtempSync(join(tmpdir(),'rally-http-'))
  let app,base
  async function restart(){
    if(app)await app.close()
    app=application({directory,env:{RALLY_CHROME_PATH:process.env.RALLY_CHROME_PATH},...options})
    base=await app.listen()
  }
  await restart()
  t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true})})
  async function client(name){
    let cookie,actor,room
    async function request(path,data,status=200){
      const response=await fetch(base+'/api/'+path,{method:data?'POST':'GET',headers:{cookie:cookie||'',origin:base,'content-type':'application/json'},
        body:data?JSON.stringify({actor,room,...data}):undefined})
      if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0]
      const obj=await response.json()
      assert.equal(response.status,status,path+' '+JSON.stringify(obj.error))
      return obj
    }
    const identity={name,email:name+'@example.test',password:randomUUID()}
    await request('signup',identity)
    actor=(await request('state')).me.id
    return {request,actor,identity,select:id=>{room=id},read:async()=>(await request('state?room='+room)).room,
      write:(text,priv=false,nonce=randomUUID())=>request('send',{text,nonce,private:priv})}
  }
  const h=await client('Hamed'),m=await client('Mate')
  const room=(await h.request('create',{name:'Friday crew'})).room
  const other=(await h.request('create',{name:'Second'})).room
  h.select(room)
  const invite=await h.request('invite',{})
  await m.request('join',invite)
  await m.request('join',invite,400)
  m.select(room)
  return {h,m,other,room,base,restart}
}
test('room and account boundaries, limited consent and replay protection',async t=>{
  const {h,m,other,room,restart,base}=await harness(t)
  assert.equal((await fetch(base+'/api/booking')).status,404)
  assert.equal((await fetch(base+'/api/state',{headers:{origin:'https://foreign.invalid'}})).status,403)
  await m.request('pair',{platform:'telegram'},403)
  const channel=await h.request('pair',{platform:'telegram'})
  await m.request('join',channel,400)
  await m.request('state?room='+other,undefined,403)
  await m.request('send',{room:other,text:'hey',private:false,nonce:'n'},403)
  await h.request('send',{actor:m.actor,text:'bad',private:false,nonce:'n'},409)
  for(const s of ['hello','mail@rally.example','@Rallying now','@everyone'])await h.write(s)
  await h.write('first',false,'duplicate')
  await h.write('first',false,'duplicate')
  assert.equal((await m.read()).messages.length,5)
  await h.write('Maybe share I can make 7?',true)
  const pending=(await h.read()).share
  assert.ok(pending)
  await m.request('share',{id:pending.id,yes:true},409)
  await h.write('Never share that.',true)
  await h.request('share',{id:pending.id,yes:true},409)
  await h.write('Tell everyone I can make 7',true)
  assert.equal((await m.read()).messages.at(-1).text,'I can make 7')
  assert.deepEqual((await m.read()).private,[])
  assert.equal((await m.read()).share,undefined)
  await h.write('@Rally remember Hamed handles sound')
  await h.write('@Rally add task Check projector')
  const job=(await m.read()).tasks[0]
  assert.equal(job.source.author,'Hamed')
  await m.request('task',{id:job.id,done:true})
  await h.request('task',{room:other,id:job.id,done:false},404)
  await m.write('show decisions',true)
  assert.match((await m.read()).private.at(-1).text,/handles sound/)
  await restart()
  await h.write('first',false,'duplicate')
  assert.equal((await m.read()).messages.filter(m=>m.text==='first').length,1)
  assert.ok((await h.read()).tasks[0].done)
  assert.equal((await h.request('state?room='+other)).room.messages.length,0)
  await m.request('logout',{})
  assert.equal((await m.request('state')).me,null)
  await m.request('login',m.identity)
  assert.equal((await m.read()).id,room)
})
test('real Chrome, private negotiation, agreement, invalidation and conflict',async t=>{
  const {h,m,other,restart}=await harness(t)
  const sample=step=>h.request('sample',{step})
  const plan=async()=>{await h.write('@Rally plan dinner');return (await h.read()).plan}
  await sample('link');await sample('budget')
  assert.equal((await h.read()).messages.length,2)
  const a=await plan()
  assert.equal(a.start,'18:00')
  assert.equal(a.price,18)
  assert.equal(a.sources.length,2)
  assert.equal(a.verified,true)
  assert.ok((await h.read()).activity.some(x=>x.image?.startsWith('data:image/jpeg;base64,')))
  await m.write('My max is €16. Don’t tell anyone my private-canary.',true)
  assert.equal((await h.read()).messages.length,4)
  assert.equal((await h.read()).plan.status,'stale')
  await h.request('vote',{id:a.id,yes:true},409)
  const b=await plan()
  assert.equal(b.price,15)
  assert.equal(b.budget,20)
  await sample('later')
  const c=await plan()
  assert.equal(c.start,'18:30')
  assert.match(c.reason,/18:00.*18:30/)
  assert.doesNotMatch(JSON.stringify(await h.read()),/€16|private-canary/)
  await h.request('vote',{id:c.id,yes:true})
  await h.request('vote',{id:c.id,yes:true},409)
  assert.deepEqual((await m.read()).plan.waiting,['Mate'])
  await m.request('vote',{id:c.id,yes:true})
  assert.equal((await h.read()).plan.status,'approved')
  await restart()
  assert.equal((await h.read()).plan.status,'approved')
  assert.equal((await h.request('state?room='+other)).room.plan,undefined)
  await sample('conflict')
  assert.deepEqual((await h.read()).plan.votes,[])
  const d=await plan()
  assert.equal(d.status,'conflict')
  assert.match(d.reason,/19:30.*20:00/)
  await h.request('vote',{id:d.id,yes:true},409)
  await h.request('book',{id:d.id},404)
  assert.match((await m.read()).messages.at(-1).text,/Not booked/)
})
test('private limits stay out of provider calls, even on a new scheduling topic',async t=>{
  const calls=[]
  const {h,m}=await harness(t,{env:{OPENAI_API_KEY:'fake'},provider:async(url,params)=>{
    calls.push(params.body)
    return Response.json({choices:[{message:{content:'Generated reply'}}]})
  }})
  await m.write('I am unavailable before 18:25, keep this private. secret-canary',true)
  await h.write('@Rally find 30 minutes tomorrow for a pitch rehearsal')
  assert.match((await m.read()).messages.at(-1).text,/18:30–19:00/)
  await m.write('Please recap this conversation',true)
  await h.write('@Rally help write a pitch')
  assert.equal(calls.length,2)
  assert.doesNotMatch(calls.join('\n'),/18:25|secret-canary/)
  assert.doesNotMatch(JSON.stringify(await h.read()),/secret-canary|18:25|recap this/)
})
