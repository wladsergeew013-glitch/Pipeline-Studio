'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
const {playwright,launchOptions}=require('./browser_runtime');
const title='Консолидированная анкета направления';
const block=(id,y)=>({id,type:'block',title:id,x:75,y,w:160,h:90,icons:[],materials:['a','b'],
 materialBadgeMode:'full',materialBadgePosition:{x:220,y:18},materialBadgeSize:{w:325,h:42}});
const project={format:'pipeline-studio',schemaVersion:6,id:'check-labels',title:'Привязки',viewState:{compact:false},
 materials:[title,'Сверка заявки МТР'].map((title,i)=>({kind:'link',id:i?'b':'a',title,url:'https://example.invalid/'+i})),
 pages:[{id:'one',title:'Схема',nodes:[block('first',150),block('other',390)],edges:[],buses:[],groups:[],drawings:[]}]};
(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-labels-'));
 const browser=await playwright.chromium.launch(launchOptions),p=await browser.newPage({viewport:{width:1480,height:920}});
 const errors=[];p.setDefaultTimeout(5000);p.on('pageerror',e=>errors.push(e.message));
 const badge=p.locator('#nodes [data-source-owner=first]'),item=badge.locator('[data-material-id=a]'),grip=item.locator('[data-item-resize]');
 const labels=()=>p.evaluate(()=>Studio.state.project.pages[0].nodes[0].sourceLabels);
 const command=async cmd=>{
  await badge.locator('.source-caption').click({button:'right'});
  await p.click('[data-badge-command="'+cmd+'"]');
 };
 async function stretch(dx,cancel=false){
  const r=await grip.boundingBox(),x=r.x+r.width/2,y=r.y+r.height/2;
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+dx,y,{steps:7});
  if(cancel)await p.keyboard.press('Escape');
  await p.mouse.up();
  assert.equal(await p.locator('.modal:visible').count(),0);
 }
 const unclipped=async()=>assert(await badge.locator('.source-title,.source-tag').evaluateAll(nodes=>nodes.length>0&&nodes.every(n=>n.scrollWidth<=n.clientWidth+1)));
 try{
  await p.goto(pathToFileURL(path.resolve('Pipeline-Studio.html')).href);
  await p.waitForSelector('#home-new');
  await p.evaluate(async doc=>{
   await Studio.activateDocument(doc,{name:'Привязки.html'});
   Studio.state.view={x:100,y:40,z:1.25};Studio.render();
  },project);
  await command('fit-names');await unclipped();
  await command('labels');
  await p.locator('[data-label-tag]').first().fill('Шаблон');
  await p.locator('[data-label-tag]').last().fill('Пример');
  await p.locator('[data-label-title]').last().fill('МТР');
  await p.locator('[data-label-width]').last().fill('140');
  assert.equal(await p.locator('.source-label-sample .source-title').last().innerText(),'МТР');
  await p.click('#source-label-apply');
  await unclipped();
  assert.deepEqual(await labels(),[{id:'a',tag:'Шаблон'},{id:'b',tag:'Пример',title:'МТР',width:140}]);
  assert.equal(await p.locator('#nodes [data-source-owner=other] .source-title').last().innerText(),'Сверка заявки МТР');
  assert.equal(await p.locator('#nodes [data-source-owner=other] .source-tag').count(),0);
  const old=await item.evaluate(el=>el.offsetWidth);
  await stretch(65,true);assert.equal((await labels())[0].width,undefined);
  await stretch(65);assert.equal((await labels())[0].width,old+52);
  await p.evaluate(()=>Studio.undo());assert.equal((await labels())[0].width,undefined);
  await stretch(65);await grip.dblclick();assert.equal((await labels())[0].width,undefined);
  assert.equal((await labels())[1].width,140);await unclipped();
  await command('fit-names');assert.equal((await labels())[1].width,undefined);
  await stretch(50);const saved=await labels();
  const pan=async target=>{
   const state=()=>p.evaluate(()=>{const s=Studio.state;return {x:s.view.x,y:s.view.y,node:s.project.pages[0].nodes[0],history:s.history.length};});
   const before=await state(),box=await target.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
   await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+42,y+13,{steps:5});await p.mouse.up();
   assert.deepEqual(await state(),{...before,x:before.x+42,y:before.y+13});
   assert.equal(await p.locator('.modal:visible').count(),0);
  };
  const tool=mode=>p.evaluate(mode=>{Studio.state.tool=mode;Studio.render();},mode);
  await tool('pan');await pan(item);await pan(grip);await tool('select');
  await command('labels');
  await p.click('[data-source-layout=table]');
  await p.fill('[data-table-width]','241');
  await p.uncheck('[data-table-header]');
  assert.equal(await p.locator('.source-label-sample .source-caption').count(),0);
  await p.keyboard.press('Escape');await p.click('#draft-discard');
  assert.equal(await badge.locator('.source-grid').count(),0);
  await command('labels');await p.click('[data-source-layout=table]');
  await p.fill('[data-table-width]','242');
  await p.click('#source-label-apply');
  const grid=badge.locator('.source-grid');
  const checkTable=async()=>{
   assert.equal(await grid.locator('.source-count').count(),2);
   assert.deepEqual(await grid.locator('.source-caption span').allTextContents(),['Метка','Источник']);
   assert.equal(await badge.evaluate(el=>el.offsetWidth),242);
   assert(await badge.evaluate(el=>Math.abs(el.clientHeight-el.firstElementChild.offsetHeight)<=1));
   await unclipped();
  };
  await checkTable();await tool('pan');await pan(item);await tool('select');
  await command('full');assert.equal(await grid.count(),0);assert.deepEqual(await labels(),saved);
  await p.evaluate(()=>Studio.undo());await checkTable();
  const html=await p.evaluate(async()=>Studio.buildDocumentHTML(await Studio.portableProject(),{editableHTML:false}));
  const file=path.join(dir,'Просмотр.html');await fs.writeFile(file,html);
  await p.goto(pathToFileURL(file).href);await p.waitForSelector('#stage');await p.evaluate(()=>Studio.ready);
  assert.deepEqual(await labels(),saved);
  assert.deepEqual(await badge.locator('.source-tag').allTextContents(),['Шаблон','Пример']);
  await checkTable();assert.equal(await grip.count(),0);assert.deepEqual(errors,[]);
  console.log('PASS source labels, automatic width, drag at 125%, cancel, undo, double click and portable HTML');
 }finally{await browser.close();await fs.rm(dir,{recursive:true,force:true});}
})().catch(err=>{console.error(err);process.exitCode=1;});
