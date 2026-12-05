import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app.js';
import { readDemoGuests } from './front-desk.js';
async function fixture(t, otp = false) {
 const directory=mkdtempSync(join(tmpdir(),'auri-flows-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 let channel=0, mail, modelDown=false;const bindings=new Map(), llm=[], labels=[];
 const bridge={ready:true,async request(op,stream,data){
  if(op==='finish')return{status:'accepted',channel,identity:{authenticated:bindings.has(`${stream}:${channel}`)}};
  if(op==='label')labels.push(data);
  if(op==='audio')return{channel};if(op==='bind')bindings.set(`${stream}:${data.channel}`,data);if(op==='unbind')bindings.delete(`${stream}:${data.channel}`);return{};
 }};
 const app=createApp({AURI_SESSION_MODE:'1',OTP_REQUIRED:otp?'1':'0',AURI_DATA_DIR:directory,LLM_NAME:'test',LLM_BASE_URL:'https://test.invalid',LLM_API_KEY:'test',BREVO_API_KEY:'test',BREVO_SENDER_EMAIL:'hotel@example.com'},async(url,init)=>{
  const body=JSON.parse(init.body);
  if(url.includes('brevo.com')){mail=body;return Response.json({messageId:'test'},{status:201});}
  if(modelDown)return Response.json({error:'offline'},{status:503});
  llm.push(body);const last=body.messages.at(-1).content;
  return Response.json({choices:[{message:{content:last.startsWith('Approved question: ')?last.slice(19):'Breakfast is served from 06:30 to 10:00 in the Rhine Room.'}}]});
 },undefined,bridge);
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const base=`http://127.0.0.1:${server.address().port}/api/`;
 const post=async(route,data,status=200)=>{const response=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});assert.equal(response.status,status,await response.clone().text());return response.json();};
 const {sessionToken}=await post('session/open',{});
 const proof=async text=>{const {captureToken}=await post('session/begin',{sessionToken});await fetch(base+'session/audio',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Capture-Token':captureToken,'X-Audio-Sequence':'0'},body:Buffer.alloc(6400)});return(await post('session/finish',{captureToken,text})).voiceTurnToken;};
 const turn=async text=>post('chat',{messages:[{role:'user',content:text}],voiceTurnToken:await proof(text)});
 const scan=(text,owner,document,status=200)=>post('chat',{messages:[{role:'user',content:text}],scanContextToken:owner,documentData:document},status);
 const state=()=>JSON.parse(readFileSync(join(directory,'hotel-state.json'),'utf8'));
 return{turn,scan,post,proof,state,llm,labels,failModel:()=>{modelDown=true;},mail:()=>mail,channel:c=>{channel=c;}};
}
test('check-in can pause for social turns, explain, answer a side question, switch, and cancel',async t=>{
 const f=await fixture(t);await f.turn('Hello my name is Demo Guest');const before=f.state();
 const start=await f.turn('I want to check in');assert.equal(start.stage,'passport');
 for(const text of ['hello','thank you','yes','Why do you need my passport?',"I can't find my passport"]){const next=await f.turn(text);assert.equal(next.stage,'passport',text);assert.equal(next.verifying,true);assert.equal(next.completed,null);}
 const breakfast=await f.turn('What time is breakfast?');assert.match(breakfast.text,/06:30.*passport/);assert.equal(breakfast.stage,'passport');
 const repeat=await f.turn('Please repeat');assert.match(repeat.text,/passport/);assert.ok(!repeat.text.includes('Breakfast'));
 const switched=await f.turn("I don't want to check in anymore, I want to check out");assert.equal(switched.stage,'identity');assert.match(switched.text,/cancelled.*check-in/);
 await f.scan('SCAN12345',start.scanContextToken,{number:'SCAN12345',name:'Demo Guest'},409);
 const cancelled=await f.turn('I would like to cancel my request, please');assert.equal(cancelled.verifying,false);assert.equal(cancelled.stage,null);
 assert.deepEqual(f.state(),before);
});
test('name, spelling and email stages never consume greetings or explanations as data',async t=>{
 const f=await fixture(t,true);await f.turn('My name is Demo Guest');const start=await f.turn('Check in');
 const full=await f.scan('FLOW12345',start.scanContextToken,{number:'FLOW12345',name:'Demo Guest'});assert.equal(full.stage,'full_name');
 for(const text of ['thank you','Why do you need that?','What time is breakfast?'])assert.equal((await f.turn(text)).stage,'full_name');
 assert.equal((await f.turn('Different')).stage,'spelling');assert.equal((await f.turn('hello')).stage,'spelling');
 assert.equal((await f.turn('Guest')).stage,'email');const explained=await f.turn('Why do you need my email?');assert.equal(explained.stage,'email');assert.match(explained.text,/verification codes/);
 const cancelled=await f.turn("Actually I'll check in later");assert.equal(cancelled.verifying,false);assert.equal(Object.keys(f.state()).some(key=>key.startsWith('session-')),false);
 const fresh=await f.turn('I want to check out instead');assert.equal(fresh.stage,'identity');
});
test('backup flows switch without carrying passport or card proofs and recover malformed answers',async t=>{
 const f=await fixture(t),guest=readDemoGuests().find(g=>g.status==='checked_in');await f.turn('My name is Demo Guest');
 await f.turn('I lost my keycard');const passport=await f.turn(`Room ${guest.room_number}, last name ${guest.last_name}`);assert.equal(passport.stage,'passport');
 for(const text of ['hello','ABC','Please repeat','Why do you need my passport?'])assert.equal((await f.turn(text)).stage,'passport');
 assert.equal((await f.turn(guest.passport_number)).stage,'card');assert.equal((await f.turn('I lost my keycard')).stage,'card');
 assert.equal((await f.turn('zero one')).stage,'card');
 const switched=await f.turn('Change my request to check out');assert.equal(switched.stage,'identity');
 assert.equal((await f.turn(guest.credit_card_last4)).completed,null);
 await f.turn(`Room ${guest.room_number}, last name ${guest.last_name}`);
 const wrong=await f.turn('WRONG1234');assert.equal(wrong.stage,'identity');assert.equal(wrong.verifying,true);assert.match(wrong.text,/try.*again/);
 const fresh=await f.turn(`Room ${guest.room_number}, last name ${guest.last_name}`);assert.equal(fresh.stage,'passport');
 await f.turn('Cancel that please');assert.equal(f.state()[guest.guest_id].status,'checked_in');
});
test('OTP allows clarification and cancellation and a cancelled code never completes an action',async t=>{
 const f=await fixture(t,true);await f.turn('My name is Demo Guest');const start=await f.turn('Check in');
 await f.scan('OTPTEST123',start.scanContextToken,{number:'OTPTEST123',name:'Demo Guest'});const email=await f.turn('Demo Guest');
 const stay=await f.scan('guest@example.com',email.scanContextToken);assert.ok(stay.completed);
 assert.match((await f.turn('I want to check in')).text,/already checked in/);
 const pending=await f.turn('I want to check out');assert.equal(pending.stage,'otp');const code=f.mail().textContent.match(/code is (\d{6})/)[1];
 const explanation=await f.turn('Why do I need this code?');assert.equal(explanation.otp.id,pending.otp.id);assert.equal(explanation.stage,'otp');
 const info=await f.turn('What time is breakfast?');assert.equal(info.otp.id,pending.otp.id);
 const replacement=await f.turn('Actually replace my lost card instead');assert.equal(replacement.stage,'otp_wait');assert.equal(replacement.otp.status,'waiting');assert.match(replacement.text,/request is open/);
 assert.equal((await f.turn('try again')).stage,'otp_wait');
 assert.equal((await f.turn('Could we cancel that please?')).verifying,false);
 const switched=await f.turn('I want to check in instead');assert.match(switched.text,/already checked in/);assert.equal(switched.otp,null);
 await f.post('otp/voice',{id:pending.otp.id,text:code,voiceTurnToken:await f.proof(code)},409);
 assert.equal(f.state()[Object.keys(f.state()).find(key=>key.startsWith('session-'))].status,'checked_in');
 assert.ok(f.llm.every(body=>!JSON.stringify(body).includes(code)));
});

test('Apertus failure falls back to the approved step and never traps cancellation or switching',async t=>{
 const f=await fixture(t);f.failModel();await f.turn('My name is Demo Guest');
 const start=await f.turn('Check in');assert.equal(start.stage,'passport');assert.match(start.text,/passport/);
 const aside=await f.turn('What time is breakfast?');assert.equal(aside.stage,'passport');assert.match(aside.text,/still open/);
 const switched=await f.turn('I want to check out instead');assert.equal(switched.stage,'identity');
 assert.equal((await f.turn('I want to cancel')).verifying,false);
});

test('spoken corrections leave every check-in stage without making a booking',async t=>{
 const cases=[
  ['passport','Sorry, I accidentally said check-in, but I meant check-out.'],
  ['full_name',"I don't want to check in anymore. My card is lost."],
  ['spelling','No, I said check-in by mistake. I need a replacement card.'],
  ['email',"I'd rather check out instead of checking in."],
 ];
 for(const [stage,correction] of cases) await t.test(stage,async sub=>{
  const f=await fixture(sub,true);await f.turn('My name is Sagnik Das');const start=await f.turn('Check in');
  if(stage!=='passport')await f.scan('SWITCH123',start.scanContextToken,{number:'SWITCH123',name:'Different Guest'});
  if(['spelling','email'].includes(stage))assert.equal((await f.turn('Sagnik')).stage,'spelling');
  if(stage==='email')assert.equal((await f.turn('S-A-G-N-I-K Sagnik. D-A-S Das.')).stage,'email');
  const before=f.state(),switched=await f.turn(correction);
  assert.equal(switched.stage,'identity',correction);assert.match(switched.text,/cancelled the unfinished check-in/);assert.equal(switched.completed,null);assert.deepEqual(f.state(),before);
  await f.scan('SWITCH123',start.scanContextToken,{number:'SWITCH123',name:'Sagnik Das'},409);
  assert.equal((await f.turn('I entered check-in by mistake. Can we cancel it?')).verifying,false);
 });
});
test('questions about another service offer a switch and honor yes or no',async t=>{
 const f=await fixture(t);await f.turn('My name is Sagnik Das');await f.turn('Check in');
 const offer=await f.turn('Could I ask about my card getting lost?');assert.equal(offer.stage,'passport');assert.match(offer.text,/Would you like.*switch/);
 const declined=await f.turn('No thank you');assert.equal(declined.stage,'passport');assert.match(declined.text,/continue check-in/);
 const time=await f.turn('What time is checkout?');assert.equal(time.stage,'passport');assert.match(time.text,/11:00/);assert.ok(!time.text.includes('switch'));
 await f.turn('How do I check out?');const switched=await f.turn('Yes please');assert.equal(switched.stage,'identity');assert.match(switched.text,/cancelled.*check-in/);
 const lost=await f.turn('My card is lost');assert.equal(lost.stage,'identity');assert.match(lost.text,/cancelled.*checkout/);
});
test('correcting an accidental check-in before giving a name replaces the pending task',async t=>{
 const f=await fixture(t);assert.equal((await f.turn('Check in')).stage,'passport');
 assert.equal((await f.turn('I said check-in by mistake. I meant check-out.')).stage,'introduction');
 assert.equal((await f.turn('My name is Sagnik Das')).stage,'identity');
 const out=await f.turn('Stop the check-out process please');assert.equal(out.verifying,false);assert.equal(out.completed,null);
});
test('spelling from the recorded conversation reaches the voice index as Sagnik Das',async t=>{
 const f=await fixture(t,true);await f.turn('My name is Sagnik Das');const start=await f.turn('Check in');
 await f.scan('SAGNIK123',start.scanContextToken,{number:'SAGNIK123',name:'Other Name'});await f.turn('no');
 const email=await f.turn('Um the first name s- is spelled as S-A-G-N-I-K. The second name is spelled as D-A-S.');assert.equal(email.stage,'email');
 const done=await f.scan('guest@example.com',email.scanContextToken);assert.match(done.text,/Welcome, Sagnik Das\./);assert.equal(done.displayName,'Sagnik Das');
 assert.ok(!done.text.includes('S-A-G'));assert.ok(!done.text.includes('spelled as'));
 const returned=await f.turn('I lost my keycard');assert.equal(returned.displayName,'Sagnik Das');assert.equal(returned.otp.status,'pending');
});

test('casual conversation stays anonymous; check-in labels the voice only after ID-name confirmation',async t=>{
 const f=await fixture(t,true);
 const hello=await f.turn('Hello');assert.match(hello.text,/How can I help/);assert.equal(hello.task,null);assert.equal(hello.displayName,'');assert.equal(f.labels.length,0);
 await f.turn('What time is breakfast?');assert.equal(f.labels.length,0);
 const volunteered=await f.turn('My name is Alex Demo');assert.equal(volunteered.displayName,'');assert.equal(f.labels.length,0);
 const start=await f.turn('I want to check in');assert.equal(start.stage,'passport');assert.equal(start.displayName,'');assert.equal(f.labels.length,0);
 const confirm=await f.scan('CONFIRM123',start.scanContextToken,{number:'CONFIRM123',name:'Alex Demo'});assert.match(confirm.text,/Alex Demo.*May I use that name/);assert.equal(f.labels.length,0);
 const email=await f.turn('Yes, that is correct');assert.equal(email.stage,'email');assert.equal(email.displayName,'Alex Demo');assert.equal(f.labels.at(-1).name,'Alex Demo');
 const stay=await f.scan('guest@example.com',email.scanContextToken);assert.match(stay.text,/Welcome, Alex Demo/);
 const out=await f.turn('I want to check out');assert.equal(out.stage,'otp');assert.equal(out.displayName,'Alex Demo');assert.ok(!/full name|recognize your voice/.test(out.text));
});
test('unknown checkout guests are asked for their booking name only once the task starts',async t=>{
 const f=await fixture(t);const welcome=await f.turn('Hello');assert.equal(welcome.stage,null);assert.equal(f.labels.length,0);
 const start=await f.turn('I want to check out');assert.equal(start.stage,'introduction');assert.equal(start.task,'check_out');assert.match(start.text,/full name on your booking/);assert.ok(!start.text.includes('recognize'));
 const name=await f.turn('Ana Maria');assert.equal(name.stage,'identity');assert.equal(name.displayName,'Ana Maria');assert.equal(f.labels.at(-1).name,'Ana Maria');assert.ok(!name.text.includes('last name'));
 f.channel(1);const other=await f.turn('Hello');assert.equal(other.displayName,'');assert.equal(f.labels.length,1);
});

test('new-visitor descriptions answer the hotel question without inventing a guest name',async t=>{
 const f=await fixture(t);
 for(const text of ['I am new here tell me more about the hotel', 'I am new here. Tell me more about the hotel.', "Hi, I'm new here"]){
  const response=await f.turn(text);assert.ok(!/hello,? new|hi,? new/i.test(response.text));assert.equal(f.labels.length,0);
  const prompt=f.llm.at(-1);assert.ok(prompt);assert.ok(!prompt.messages[0].content.includes('CURRENT SPEAKER\'S SELF-REPORTED NAME'));if(text.includes('hotel'))assert.equal(prompt.messages.at(-1).content,text);else assert.match(response.text,/Welcome/);
 }
 const checkout=await f.turn('I want to check out');assert.equal(checkout.stage,'introduction');assert.match(checkout.text,/full name on your booking/);
 const nonAnswer=await f.turn('I am new here');assert.equal(nonAnswer.stage,'introduction');assert.equal(f.labels.length,0);
 const actualName=await f.turn('I am Alex Demo');assert.equal(actualName.stage,'identity');assert.equal(actualName.displayName,'Alex Demo');
});
