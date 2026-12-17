'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions}=require('./browser_runtime');
(async()=>{
 const browser=await playwright.chromium.launch(launchOptions);
 try{
  const p=await browser.newPage({viewport:{width:1450,height:910}}),errors=[];
  p.setDefaultTimeout(5000);p.on('pageerror',e=>errors.push(e.message));
  const el=s=>p.locator(s),click=s=>el(s).click(),press=s=>p.keyboard.press(s);
  await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
  await p.waitForSelector('#home-new');
  await p.evaluate(async()=>{
   const block=(id,x,y,blockNumber)=>({id,title:id,blockNumber,type:'block',x,y,w:130,h:60,relativeLock:true,materials:[],icons:[]});
   const line=(source,target)=>({id:source+target,source,target,sourcePort:'right',targetPort:'left',arrow:true});
   const sheet={...Studio.Core.createPage('Основная схема'),layoutOptions:{autoSpace:false},nodes:[
    block('start',100,270,137),block('status',350,100,154),block('decision',350,270,157),block('end',600,270,158)
   ],edges:[line('start','status'),line('start','decision'),line('decision','end')]};
   await Studio.activateDocument({id:'membership',format:'pipeline-studio',schemaVersion:6,title:'Пример',materials:[],
    pages:[sheet,...Array.from({length:7},(_,i)=>Studio.Core.createPage('Этап '+i))]},{name:'groups.html'});
   const s=Studio.state;s.tool='select';s.compact=false;s.view={x:0,y:0,z:1};Studio.render();
  });
  const start='#nodes [data-node=start]',status='#nodes [data-node=status]';
  const open=async()=>{await el(start).click({button:'right'});await click('[data-context=block-members]')};
  const get=()=>p.evaluate(()=>Studio.state.project.pages[0].nodes);
  const old=await get();
  await open();await click('[data-clear]');await click('[data-member-hit=status]');
  await press('Escape');await click('#draft-discard');assert.deepEqual(await get(),old);
  await open();await click('[data-clear]');await click('[data-member-hit=status]');
  await click('[data-members-tab=moveMembers]');await click('[data-clear]');
  await el('.members-side input[type=search]').fill('157');
  assert.equal(await el('.member-row:visible').count(),1);
  await click('[data-member-id=decision]');await click('[data-save-members]');
  const owner=(await get())[0];assert.deepEqual(owner.collapseMembers,['status']);assert.deepEqual(owner.moveMembers,['decision']);
  await press('Control+z');assert.deepEqual(await get(),old);await press('Control+y');
  const fold='[data-collapse-node=start]';await click(fold);
  assert.equal(await el(status).count(),0);assert(await el('#nodes [data-node=decision]').isVisible());
  await open();assert(await el('[data-member-hit=status]').isVisible());await press('Escape');await click(fold);
  assert(await el(status).isVisible());
  await el(start).click();await press('ArrowRight');
  const moved=await get(),dx=n=>n.x-old.find(o=>o.id===n.id).x;
  assert(dx(moved[0])>0);assert.equal(dx(moved[0]),dx(moved[2]));assert.equal(dx(moved[1]),0);assert.equal(dx(moved[3]),0);
  const saved=await p.evaluate(async()=>Studio.parseDocumentText(await Studio.buildDocumentHTML(await Studio.portableProject(false))));
  assert.deepEqual(saved.pages[0].nodes[0].collapseMembers,['status']);assert.deepEqual(saved.pages[0].nodes[0].moveMembers,['decision']);
  await click('[data-sheet-scroll="1"]');assert(await el('#canvas-page-tabs').evaluate(t=>t.scrollLeft>0));
  await click('[data-sheet-scroll="-1"]');assert(await el('#canvas-page-tabs').evaluate(t=>t.scrollLeft<1));
  assert.deepEqual(errors,[]);
  console.log('PASS Visual membership, search, discard, undo/redo, editing folded blocks, keyboard move, HTML and sheet arrows');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
