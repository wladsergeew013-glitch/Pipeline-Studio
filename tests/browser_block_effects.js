'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions}=require('./browser_runtime');
const block=(id,x,y,extra={})=>({id,title:id,type:'block',shape:'rectangle',x,y,w:180,h:90,autoSize:false,fontSize:13,materials:[],icons:[],...extra});
const line=(id,source,target,extra={})=>({id,source,target,sourcePort:'right',targetPort:'left',arrow:true,label:'',...extra});
(async()=>{
 const browser=await playwright.chromium.launch(launchOptions);
 const p=await browser.newPage({offline:true,viewport:{width:1600,height:940}});
 const errors=[];p.setDefaultTimeout(4500);p.on('pageerror',err=>{errors.push(err.message);console.error(err.message)});
 try{
  await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
  await p.waitForSelector('#home-new');
  const activate=async project=>p.evaluate(async project=>{
   const s=Studio.state;s.dirty=s.fileDirty=false;
   await Studio.activateDocument(project,{name:'test.html'});s.tool='select';s.compact=false;s.view={x:0,y:0,z:1};Studio.render();
  },project);
  const el=sel=>p.locator(sel),click=sel=>el(sel).click(),press=k=>p.keyboard.press(k);
  const pick=async (node,edge=[])=>p.evaluate(({node,edge})=>{
   const s=Studio.state;s.selected=new Set(node);s.selectedEdges=new Set(edge);s.selectedEdge=null;
   s.selectedDrawings.clear();s.selectedBuses.clear();Studio.render();
  },{node,edge});
  const project={id:'review-demo',title:'Проект',format:'pipeline-studio',schemaVersion:6,
   materials:[{id:'one',kind:'document',title:'Технико-экономическое обоснование',filename:'Пример.docx',path:'Пример.docx'}],
   pages:[{id:'sheet',title:'Основная схема',nodes:[
    block('a',120,155,{title:'Разработка ТЭО',materials:['one'],materialBadgeMode:'table',materialBadgeAnchor:{x:1,y:.5},processPage:'next'}),
    block('b',120,400,{title:'Заключение'}),block('c',1600,400,{title:'Согласование'}),
    block('note',430,360,{title:'Примечание',type:'comment',commentHost:'a',shape:undefined})
   ],edges:[line('ab','a','b',{sourcePort:'bottom',targetPort:'top',animation:'flow'}),line('bc','b','c')],
   drawings:[],buses:[],groups:[],layoutOptions:{autoSpace:false}},
   {id:'next',title:'ТЭО',nodes:[],edges:[],buses:[],drawings:[],groups:[]}]};
  await activate(project);await pick(['a']);
  await el('#callout-mode').evaluate(e=>e.closest('details').open=true);
  await el('#callout-mode').selectOption('icons');
  const source='#nodes [data-callout=sources]',comments='#nodes [data-callout=comments]';
  assert.equal(await el(source).getAttribute('aria-expanded'),'true');
  const gray=await el(source).evaluate(e=>getComputedStyle(e).color);
  await click(source);
  assert.equal(await el('#nodes .material-badges').count(),0);
  assert.equal(await el('#nodes [data-node=note]').count(),1);
  assert.notEqual(await el(source).evaluate(e=>getComputedStyle(e).color),gray);
  await click(comments);assert.equal(await el('#nodes [data-node=note]').count(),0);
  await click(source);await click(comments);
  assert.equal(await el('#nodes [data-node=note]').count(),1);
  await el('#callout-mode').selectOption('dots');
  await click('[data-callout-dot]');await click('[data-callout-dot]');
  await el('#callout-mode').selectOption('icons');
  await click('[data-inspector-tab=animation]');
  for(const mode of ['neon','garland']){
   await el('#element-animation').selectOption(mode);
   await el('.block-light.'+mode).waitFor();
   await el('#light-palette').selectOption('holiday');
   await el('#light-speed').selectOption('slow');
   assert.equal(await el('#nodes .block-light').count(),1);
   assert.equal(await el('#nodes .block-light').evaluate(e=>getComputedStyle(e).pointerEvents),'none');
  }
  await el('#light-icons').uncheck();
  assert.equal(await el('#nodes .light-icons').count(),0);
  await el('#light-icons').check();
  await click('#dock [data-action=toggle-animations]');
  assert.equal(await el('#nodes .block-light,#edges .edge-animation').count(),0);
  await click('#dock [data-action=visibility-menu]');await el('#visibility-animations').check();
  await p.waitForSelector('#nodes .garland');
  await p.emulateMedia({reducedMotion:'reduce'});assert(await el('.block-light').isHidden());
  await p.emulateMedia({reducedMotion:'no-preference'});await press('Escape');
  console.log('PASS Separate source and comment controls, two lighting effects, dock and reduced motion');
  await pick(['a','b'],['ab','bc']);await press('Control+p');
  const count=()=>el('#proof-count').textContent();
  assert.equal(await count(),'из 1');assert.equal(await el('#proof-sheet .node').count(),2);
  assert.equal(await el('#proof-sheet .block-light,#proof-sheet .callout-toggle').count(),0);
  await el('#paper-external').check();assert.equal(await count(),'из 2');
  await el('#paper-external').uncheck();
  const b='#paper-items input[value=b]';await el(b).uncheck();assert.equal(await el('#proof-sheet .node').count(),1);
  await el(b).check();await click('#paper-remember');await el('#paper-edit-mode').check();
  await click('#proof-sheet [data-node=b]');await el('#paper-name').fill('Отчёт');await el('#paper-shape').selectOption('oval');
  await click('#paper-apply');
  assert.equal(await el('#proof-sheet [data-node=b] .node-label').innerText(),'Отчёт');
  assert.equal(await el('#proof-sheet [data-node=b] ellipse').count(),1);
  assert.equal(await el('#nodes [data-node=b] .node-label').innerText(),'Заключение');
  await el('#paper-scope').selectOption('visible');
  await click('#proof-sheet .print-continuation');
  await el('#paper-name').fill('Далее');await el('#paper-shape').selectOption('pill');await click('#paper-apply');
  const marker='#proof-sheet .print-continuation.mark-pill';
  assert.match(await el(marker).innerText(),/Далее.*2/);await el('#paper-edit-mode').uncheck();
  await click(marker);assert.match(await el(marker).innerText(),/Далее.*1/);
  const doc=await p.evaluate(async()=>{
   window.print=()=>{};
   return Studio.parseDocumentText(await Studio.buildDocumentHTML(Studio.state.project));
  });
  await click('[data-print-submit]');
  assert.equal(await el('.print-area .mark-pill').count(),2);
  await p.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
  await activate(doc);await press('Control+p');
  assert.match(await el(marker).innerText(),/Далее.*2/);
  await el('#paper-scope').selectOption('saved');assert.equal(await count(),'из 1');
  assert.equal(await el('#proof-sheet [data-node=b] .node-label').innerText(),'Отчёт');
  await click('#paper-log summary');await el('#paper-log details').first().waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS Mixed print selection, saved fragment, print-only labels, shapes, two-sided markers, HTML round trip and local history');
 }catch(e){await p.screenshot({path:path.resolve(__dirname,'../qa/block-review-error.png')});throw e}
 finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
