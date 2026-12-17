'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions,launchTestDesktop,desktopScreenshot}=require('./browser_runtime');
const block=(id,x,y,extra={})=>({id,title:id,type:'block',x,y,w:160,h:80,fontSize:14,relativeLock:true,materials:[],icons:[],...extra});
const line=(id,source,target,extra={})=>({id,source,target,sourcePort:'right',targetPort:'left',arrow:true,label:'',...extra});
const doc=(nodes,edges=[])=>({id:'print-preview',schemaVersion:6,format:'pipeline-studio',title:'Согласование заявки',materials:[],pages:[{id:'p',title:'Маршрут',nodes,edges,groups:[],drawings:[],buses:[],collapseMode:'nodes',layoutOptions:{autoSpace:false}}]});
(async()=>{
 const desktop=process.argv.includes('--desktop'),size={width:1440,height:910};
 const dir=desktop?fs.mkdtempSync(path.join(require('os').tmpdir(),'ps-print-preview-')):null;
 const browser=desktop?await launchTestDesktop(path.join(dir,'profile')):await playwright.chromium.launch(launchOptions);
 try{
 const p=desktop?await browser.firstWindow():await browser.newPage({viewport:size}),errors=[];
 p.setDefaultTimeout(5000);p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack?.slice(0,320))});
 const reset=project=>p.evaluate(async project=>{
  const s=Studio.state;s.dirty=s.fileDirty=false;
  await Studio.activateDocument(project,{name:'print-preview.html'});s.tool='select';s.compact=false;s.view={x:0,y:0,z:1};Studio.render();
 },project);
 const el=sel=>p.locator(sel),click=sel=>el(sel).click(),press=k=>p.keyboard.press(k);
 const shot=async(sel,name)=>{
  const file=path.resolve(__dirname,'../qa/print-preview-'+(desktop?'desktop-':'')+name+'.png');
  if(!desktop)return el(sel).screenshot({path:file});
  return desktopScreenshot(browser,el(sel),file);
 };
 const active=(ids,edge)=>p.evaluate(({ids,edge})=>{
  const s=Studio.state;s.selected=new Set(ids);s.selectedEdge=edge;s.selectedEdges=new Set(edge?[edge]:[]);
  s.selectedSegment=null;s.selectedDrawing=s.selectedBus=null;s.selectedBuses.clear();s.selectedDrawings.clear();Studio.render();
 },{ids,edge});
  if(!desktop)await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
  else await p.setViewportSize(size);
  await p.waitForSelector('#home-new');

  const source=doc([
   block('a',150,150,{title:'Новая заявка',fill:'#e5efff',stroke:'#5073ae'}),
   block('b',1720,150,{title:'Согласование'}),
   block('c',150,360,{title:'Подготовить отчёт'}),
   block('d',1720,360,{title:'Отправить отчёт'})
  ],[...Array.from({length:7},(_,i)=>line('r'+i,'a','b',{style:'straight'})),line('cd','c','d',{label:'Готово',labelFill:'#d4fce5'})]);
  source.pages.push({...doc([block('z',60,60)]).pages[0],id:'second',title:'Приложение'});
  await reset(source);
  const state=()=>p.evaluate(()=>{const s=Studio.state;return JSON.stringify([s.project,s.dirty,s.view,s.pageIndex,[...s.selected]]);});
  const before=await state();
  const select=(name,value)=>el('#paper-'+name).selectOption(value);
  const page=()=>el('#proof-number').inputValue(),count=()=>el('#proof-count').textContent();
  const checkFit=async()=>assert(await p.evaluate(()=>['.paper-dialog','.print-workbench','.proof-bar','#proof-view','.paper-settings'].every(sel=>{
   const n=document.querySelector(sel);
   return n.clientWidth>=100&&n.scrollWidth<=n.clientWidth+1&&n.clientHeight>10;
  })));
  await press('Control+p');await select('size','A4');
  assert.equal(await el('#paper-scope').inputValue(),'visible');
  assert.equal(await count(),'из 2');
  assert.equal(await el('#proof-sheet .print-sheet').count(),1);
  assert.equal(await el('.print-area').count(),0);
  assert.equal(await el('#paper-jumps button').count(),2);
  assert.match(await el('#paper-jumps button').first().textContent(),/×7 → 2/);
  assert.equal(await el('#proof-routes li').count(),7);
  await el('#paper-jumps button').last().focus();assert.equal(await el('#proof-routes li').count(),1);
  assert.match(await el('#proof-routes').textContent(),/Готово/);
  assert.match(await el('#proof-routes').textContent(),/Отправить отчёт/);
  await p.mouse.click(10,12);assert(await el('.paper-dialog').isVisible());
  await checkFit();
  await shot('.paper-dialog','landscape');
  const first='#proof-sheet .print-continuation';
  const jump=await el(first).first().getAttribute('href');
  await el(first).first().click();
  assert.equal(await page(),'2');
  assert(await el(jump+'.proof-destination').isVisible());
  await press('Alt+ArrowLeft');assert.equal(await page(),'1');
  assert(await el('#proof-back').isDisabled());
  const view=el('#proof-view'),zoom=()=>el('#proof-zoom').textContent();
  const initial=await zoom(),box=await view.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
  await p.mouse.move(x,y);await p.mouse.wheel(0,-120);
  await p.waitForFunction(old=>document.querySelector('#proof-zoom').textContent!==old,initial);
  await click('#proof-in');
  const scroll=()=>view.evaluate(n=>[n.scrollLeft,n.scrollTop]);
  const start=await scroll();
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x-65,y-65,{steps:5});await p.mouse.up();
  const moved=await scroll(),magnified=await zoom();
  assert.notDeepEqual(start,moved);
  await el('#paper-jumps button').last().click();assert.equal(await page(),'2');
  await click('#proof-back');assert.equal(await zoom(),magnified);assert.deepEqual(await scroll(),moved);
  await click('#proof-fit');assert.equal(await zoom(),initial);
  await press('PageDown');assert.equal(await page(),'2');
  await click('#paper-group');assert.equal(await page(),'2');await click('#paper-group');
  await el('#proof-number').fill('1');await press('Enter');assert.equal(await page(),'1');
  await click('#paper-group');assert.equal(await el('#paper-jumps button').count(),8);
  await select('layout','cuts');assert(await el('#group-jumps').isHidden());assert.equal(await el(first).count(),0);
  await select('layout','fit');assert.equal(await count(),'из 1');assert.equal(await el('#proof-sheet .node').count(),4);
  await select('direction','portrait');assert.match(await el('#paper-summary').textContent(),/210 × 297/);
  await select('scope','pages');assert.equal(await count(),'из 2');
  await click('#proof-next');assert.equal(await el('#proof-title').textContent(),'Приложение');
  await select('scope','viewport');assert(await el('#paper-placement').isHidden());
  await press('Escape');assert.equal(await el('.paper-dialog').count(),0);
  assert.equal(await state(),before);
  console.log('PASS Live paper settings, grouped jumps and return to the same viewport without changing the model');
  await p.evaluate(()=>Studio.action('print'));await select('size','A4');
  if(!desktop){
   for(const width of [840,540]){
    await p.setViewportSize({width,height:640});await p.waitForTimeout(100);
    await shot('.paper-dialog','narrow-'+width);await checkFit();
   }
   await p.setViewportSize(size);
   await p.evaluate(()=>{window.print=()=>window.printCalled=true;});
  }
  const pdfPath=desktop?path.join(dir,"Preview.pdf"):null;
  if(desktop)await browser.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath});},pdfPath);
  await press('Control+p');
  let pdf;
  if(desktop){
   await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Preview.pdf'),null,{timeout:30000});
   pdf=fs.readFileSync(pdfPath);
  }else{
   await p.waitForFunction(()=>window.printCalled);
   await p.emulateMedia({media:'print'});
   assert.equal(await el('.print-area .print-sheet').count(),2);
   assert.equal(await el('.print-area .caption-fill').count(),1);
   pdf=await p.pdf({printBackground:true,preferCSSPageSize:true});
   await p.emulateMedia({media:'screen'});
   await p.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
  }
  const text=pdf.toString('latin1');
  assert.equal(text.match(/\/Type\s*\/Page\b/g)?.length,2);
  assert.equal(text.match(/\/Dest\s*\/jump-\d+-\d+/g)?.length,4);
  assert.equal(await el('.print-area,.paper-dialog').count(),0);
  console.log('PASS Two-page PDF with four directions matching the interactive preview');
  const comb=doc([block('a',100,125),block('b',650,125),block('c',100,725),block('d',650,725)],[
   line('ab','a','b',{bus:'bar',label:'Первая ветвь'}),line('cd','c','d',{bus:'bar',label:'Вторая ветвь'})
  ]);
  comb.pages[0].buses=[{id:'bar',mode:'free',orientation:'vertical',axis:480}];
  const chooseBranch=async id=>{
   const branch=el('[data-select-branch='+id+']');
   await branch.evaluate(button=>{for(let node=button;node;node=node.parentElement)if(node.tagName==='DETAILS')node.open=true;});
   await branch.click();
   assert.equal(await p.evaluate(()=>Studio.state.selectedEdge),id);
  };
  await reset(comb);
  await click('#edges .edge-label[data-edge=ab]');
  assert.equal(await p.evaluate(()=>Studio.state.selectedBus),'bar');
  await chooseBranch('ab');

  await press('Control+p');assert.equal(await el('#paper-scope').inputValue(),'selection');
  const map=el('#proof-sheet .diagram-print');
  assert((await map.evaluate(n=>n.offsetHeight))<160);
  assert.match(await map.textContent(),/Первая ветвь/);assert.doesNotMatch(await map.textContent(),/Вторая ветвь/);
  await select('scope','visible');assert((await map.evaluate(n=>n.offsetHeight))>600);
  await press('Escape');
  await active(['a']);await press('Control+p');await select('scope','detail');
  assert.equal(await el('#proof-sheet h3').textContent(),'a');
  await press('Escape');
  for(const incoming of [true,false]){
   const h=incoming?'b':'a',a=incoming?'a':'b',c=incoming?'c':'d';
   const edges=[a,c].map((id,i)=>line(i?'second':'first',incoming?id:h,incoming?h:id,{bus:'spine',label:i?'Вторая ветвь':'Первая ветвь'}));
   const group=doc([block('a',100,125),block('b',650,125),block(c,incoming?100:650,725)],edges);
   group.pages[0].buses=[{id:'spine',mode:incoming?'in':'out',hub:h,port:incoming?'left':'right',offset:130}];
   group.pages[0].edges[0].label='';
   await reset(group);
   await el('#edges .edge-hit[data-edge=first]').dispatchEvent('pointerdown',{button:0});
   await chooseBranch('first');
   assert.equal(await p.evaluate(()=>Studio.state.bundle.buses[0].mode),incoming?'in':'out');
   await press('Control+p');
   assert((await map.evaluate(n=>n.offsetHeight))<160);
   assert.doesNotMatch(await map.textContent(),/Вторая ветвь/);
   assert.equal(await map.locator('path[data-edge=first]').count(),1);
   assert.equal(await map.locator('path[data-edge=second]').count(),0);
   await press('Escape');
  }
  console.log('PASS Print a single branch in each of the three comb variants, preview a separate object report');
  assert.deepEqual(errors,[]);
  if(desktop)assert(await browser.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(window=>!window.isVisible())));
 }finally{
  await browser.close();
  if(desktop)fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
 }
})().catch(err=>{console.error(err);process.exitCode=1;});
