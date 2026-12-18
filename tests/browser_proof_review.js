'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions,launchTestDesktop}=require('./browser_runtime');

(async()=>{
 const desktop=process.argv.includes('--desktop');
 const profile=desktop&&await fs.mkdtemp(path.join(os.tmpdir(),'studio-proof-review-'));
 const browser=desktop?await launchTestDesktop(profile):await playwright.chromium.launch(launchOptions);
 try{
  const p=desktop?await browser.firstWindow():await browser.newPage({offline:true});
  const errors=[];
  p.setDefaultTimeout(12000);
  p.on('pageerror',err=>errors.push(err.message));
  await p.setViewportSize({width:1320,height:840});
  if(!desktop)await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
  await p.waitForSelector('#home-new');
  await p.evaluate(async()=>{
   const pages=['Маршрут','Результат'].map(title=>Studio.Core.createPage(title));
   const block=(id,title,x,y,extra={})=>({id,title,x,y,type:'block',w:320,h:110,fontSize:18,...extra});
   pages[0].nodes=[
    block('start','Там где нужно  уточнение',100,140,{html:'Там <a data-open-material="doc"><strong>где</strong></a> нужно  уточнение'}),
    block('form','Форма',4000,2000,{type:'table',w:550,h:160,
     table:{cells:[[{text:'Срок,дата'},{text:'слово слово'}]],widths:[260,290]}}),
    block('word','Проектт',5400,2500,{html:'<a data-open-material="doc">Проектт</a>'}),
    block('local','СловоТест',5600,2800),
    block('other','СловоТест',5600,3000),
    block('locked','Даннные',5600,3200,{editLocked:true}),
    block('hidden','Скрытыыый',5600,3400,{canvasHidden:true}),
    block('demo','Демо',5600,3600)
   ];
   pages[1].nodes=[block('second','Другооой',0,0)];
   await Studio.activateDocument({id:'review-demo',title:'Проверка текста',schemaVersion:6,format:'pipeline-studio',
    pages,materials:[{id:'doc',kind:'document',title:'Пример',path:'Пример.docx'}],viewState:{compact:false}},
    {name:'Текст.html'});
  });
  const click=name=>p.click('[data-review="'+name+'"]');
  const current=()=>p.evaluate(()=>[...CSS.highlights.get('studio-current-issue')||[]][0]?.toString());
  const model=id=>p.evaluate(id=>Studio.state.project.pages[0].nodes.find(n=>n.id===id),id);
  const state=()=>p.evaluate(()=>Studio.state.project.pages[0].nodes);
  const before=await state();
  const open=async()=>{
   if(!await p.isVisible('#visibility-proofreading'))await p.click('[data-action=visibility-menu]');
   if(!await p.isChecked('#visibility-proofreading'))await p.click('#visibility-proofreading');
   await p.click('#proof-show-blocks:enabled');
  };
  await open();
  assert.equal(await p.evaluate(()=>Studio.state.selected.size),6);
  assert.ok(await p.evaluate(()=>Studio.state.view.z<.3));
  assert.equal(await p.innerText('[data-proof-counter]'),'Замечаний · 8');
  await click('previous');
  assert.equal(await current(),'Даннные');
  assert.ok(await p.isDisabled('[data-review=apply]'));
  await p.keyboard.press('ArrowRight');
  assert.equal(await current(),' где');
  assert.ok(await p.evaluate(()=>{
   const r=[...CSS.highlights.get('studio-current-issue')][0].getBoundingClientRect();
   const s=document.querySelector('#stage').getBoundingClientRect();
   return Math.abs(r.x+r.width/2-s.x-s.width/2)<1&&Math.abs(r.y+r.height/2-s.y-s.height/2)<1
    &&Studio.state.view.z>=1&&Studio.state.selected.size===1;
  }));
  assert.deepEqual(await state(),before);
  await click('apply');
  assert.equal((await model('start')).title,'Там, где нужно  уточнение');
  assert.equal(await p.innerText('[data-node=start] a[data-open-material=doc]'),'где');
  assert.equal(await p.locator('[data-node=start] a[data-open-material=doc]').evaluate(el=>
   getComputedStyle(el.querySelector('span,strong,b')||el).fontWeight),'700');
  assert.equal(await current(),'  ');
  await click('apply');
  assert.equal((await model('start')).title,'Там, где нужно уточнение');
  assert.equal(await current(),',');
  await click('apply');
  assert.equal((await model('form')).table.cells[0][0].text,'Срок, дата');
  assert.equal(await current(),'слово');
  await click('apply');
  assert.equal((await model('form')).table.cells[0][1].text,'слово');
  assert.equal(await current(),'Проектт');
  await click('apply');
  assert.equal(await p.innerText('[data-node=word] a[data-open-material=doc]'),'Проект');
  assert.equal(await current(),'СловоТест');
  await click('add');
  await p.click('#proof-add-menu [data-proof-add=local]');
  assert.equal(await current(),'Даннные');
  assert.equal(await p.innerText('[data-proof-counter]'),'№6 · 1 из 1');
  assert.equal((await model('local')).title,'СловоТест');
  assert.equal((await model('locked')).title,'Даннные');
  await click('overview');
  assert.equal(await current(),undefined);
  await p.keyboard.press('Control+z');
  await p.waitForFunction(()=>document.querySelector('[data-proof-counter]')?.innerText==='Замечаний · 2');
  assert.equal((await model('word')).title,'Проектт');
  await click('next');
  await p.click('[data-footer-page="1"]');
  assert.equal(await p.locator('#proof-review').count(),0);
  assert.equal(await current(),undefined);
  await p.waitForFunction(()=>[...CSS.highlights.get('studio-spelling')].some(r=>r.toString()==='Другооой'));
  await open();
  await click('next');await click('add');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#proof-add-menu').count(),0);
  assert.ok(await p.isVisible('#proof-review'));
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#proof-review').count(),0);
  await open();
  await p.click('[data-action=visibility-menu]');
  await p.click('#visibility-proofreading');
  assert.equal(await p.locator('#proof-review').count(),0);
  assert.equal(await current(),undefined);
  if(!desktop){
   await open();
   await click('next');
   assert.equal(await current(),'Другооой');
   await p.evaluate(()=>{Studio.preparePrint('visible',{tiles:false})});
   await p.emulateMedia({media:'print'});
   assert.match(await p.innerText('.print-area'),/Другооой/);
   assert.equal(await p.locator('#proof-review:visible,.proof-waves:visible').count(),0);
   await p.emulateMedia({media:'screen'});
   await p.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
   await p.evaluate(()=>Studio.action('preview'));
   await p.waitForFunction(()=>Studio.state.readOnly&&
    !['studio-spelling','studio-typography','studio-current-issue'].some(key=>CSS.highlights.has(key)));
   assert.equal(await p.locator('#proof-review,.proof-waves').count(),0);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS '+(desktop?'desktop':'browser')+' text review, precise zoom, correction, formatting, locks, dictionaries, undo, sheet change');
 }finally{
  await browser.close();
  if(profile)await fs.rm(profile,{recursive:true,force:true,maxRetries:3});
 }
})().catch(err=>{console.error(err);process.exitCode=1});
