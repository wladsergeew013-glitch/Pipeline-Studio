'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions}=require('./browser_runtime');
const block=(id,title,x,y,extra={})=>({id,title,type:'block',x,y,w:190,h:84,fontSize:14,fill:'#cde7cf',materials:[],icons:[],...extra});
const sheet=(id,title,nodes)=>({id,title,nodes,edges:[],buses:[],groups:[],drawings:[],collapseMode:'nodes',layoutOptions:{autoSpace:false}});
const source={pageId:'work',nodeId:'a'};
const table=(id,x,extra={})=>block(id,'Работы',x,320,{type:'table',table:{widths:[190],heights:[44],cells:[[{text:'Анализ'}]],rowIds:['r1'],colIds:['c1']},...extra});
const fixture=()=>({format:'pipeline-studio',schemaVersion:6,id:'versions',title:'Редакции',materials:[],viewState:{compact:false},pages:[
 sheet('work','Заявки',[
  block('a','Черновик',150,130),block('b','',420,130,{phantomOf:source}),
  table('t',150),table('dt',420,{phantomOf:{pageId:'work',nodeId:'t'}}),
  block('report','Легенда',660,300,{type:'summaryTable',w:380,fill:'#ffffff',summaryView:'summary',
   summaryRows:[{kind:'block',pageId:'samples',nodeId:'color',rowId:'@block',id:'s'}],
   table:{cells:[[{text:''},{text:''},{text:''}]],widths:[78,195,107],summaryLayout:{mode:'stack',columns:2,cards:[],links:true,properties:['swatch','title','sameFill'],filter:{column:-1,source:'',op:'contains',value:''}}}})]),
 sheet('samples','Образцы',[block('c','',180,130,{phantomOf:source}),block('color','Готово',480,130)])
]});
(async()=>{
 const browser=await playwright.chromium.launch(launchOptions),p=await browser.newPage({viewport:{width:1540,height:910}}),errors=[];
 p.setDefaultTimeout(5000);p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
 const el=s=>p.locator(s),node=id=>'#nodes [data-node="'+id+'"]';
 const get=id=>p.evaluate(id=>Studio.state.project.pages.flatMap(pg=>pg.nodes).find(n=>n.id===id),id);
 const history=()=>p.evaluate(()=>Studio.state.project.blockHistory||[]);
 const selected=()=>p.evaluate(()=>[...Studio.state.selected]);
 const save=()=>p.evaluate(async()=>Studio.parseDocumentText(await Studio.buildDocumentHTML(await Studio.portableProject())));
 async function reset(project=fixture(),reader=false){
  await p.evaluate(async({project,reader})=>{
   const s=Studio.state;s.dirty=s.fileDirty=false;
   await Studio.activateDocument(project,{readOnly:reader,name:'Ревизии.html'});
   s.tool='select';s.compact=false;s.view={x:0,y:0,z:1};Studio.render();
  },{project,reader});
 }
 try{
  await p.goto(pathToFileURL(path.resolve('Pipeline-Studio.html')).href);
  await p.waitForSelector('#home-new');
  await reset();
  await el(node('t')).click({button:'right'});await el('[data-context=phantom-list]').click();
  assert.equal(await el('[data-versions=places] .version-place').count(),1);
  assert.equal(await el('[data-versions=places] [aria-current]').count(),0);
  await p.keyboard.press('Escape');
  await p.evaluate(()=>Studio.jumpToNode({pageId:'samples',nodeId:'color'}));
  await el(node('color')).click({button:'right'});await el('[data-context=phantom-list]').click();
  await el('[data-summary-use]').click();assert.deepEqual(await selected(),['report']);
  await reset();
  await el(node('b')).dblclick();
  assert.match(await el('#text-save').innerText(),/ревизию/);
  await el('#text-save').click();
  assert.deepEqual((await get('b')).phantomOf,source);
  await el(node('b')).dblclick();await el('#text-edit').fill('Отменённая правка');
  await p.keyboard.press('Escape');await el('#draft-discard').click();
  assert.equal((await history()).length,0);
  await el(node('b')).click();await p.evaluate(()=>Studio.nudge('ArrowRight',20));
  assert.deepEqual((await get('b')).phantomOf,source);
  await el(node('b')).dblclick();await el('#text-edit').fill('Передано на согласование');await el('#text-save').click();
  assert.equal((await get('b')).phantomOf,undefined);
  assert.deepEqual((await get('b')).revisionOf,source);
  assert.equal((await get('a')).title,'Черновик');
  assert.equal((await history())[0].changes.find(c=>c.label==='Текст').from,'Черновик');
  await p.evaluate(()=>Studio.undo());assert.deepEqual((await get('b')).phantomOf,source);assert.equal((await history()).length,0);
  await p.evaluate(()=>Studio.redo());assert.equal((await get('b')).title,'Передано на согласование');
  await el(node('a')).dblclick();await el('#text-edit').fill('Новая заявка');await el('#text-save').click();
  assert.equal((await get('c')).title,'Новая заявка');assert.equal((await get('b')).title,'Передано на согласование');
  await el(node('b')).click();await el('#node-title').evaluate(e=>e.closest('details').open=true);
  await el('#node-title').fill('Согласовано');await el('#node-title').blur();
  assert.deepEqual((await history()).map(h=>[h.version,h.base]),[[1,0],[2,0],[3,1]]);
  const exported=await save();await reset(exported);
  await el(node('a')).click({button:'right'});await el('[data-context=phantom-list]').click();
  assert.equal(await el('.version-entry').count(),3);
  assert.match(await el('.version-change').first().innerText(),/Согласовано/);
  await el('.version-entry [data-version-place]').first().click();assert.deepEqual(await selected(),['b']);
  await el('#inspection-back').click();
  assert.equal(await el('[data-version-tab=history]').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await selected(),['a']);
  await el('.version-entry [data-version-place]').first().click();
  const before=await p.evaluate(()=>Studio.state.view);
  await el('#block-history').click();await el('[data-version-tab=places]').click();
  await el('[data-use]').filter({hasText:'Образцы'}).click();assert.deepEqual(await selected(),['c']);
  assert.equal(await p.evaluate(()=>Studio.state.pageIndex),1);
  await p.keyboard.press('Alt+ArrowLeft');
  assert.equal(await el('[data-version-tab=places]').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await p.evaluate(()=>Studio.state.view),before);
  assert.deepEqual(await selected(),['b']);
  await el('[data-use]').filter({hasText:'Образцы'}).click();
  await el('#inspection-close').click();
  assert.deepEqual(await selected(),['c']);
  assert.equal(await el('#inspection-command').isVisible(),false);
  console.log('PASS edit a phantom, cancel, undo, redo, branch history, cross-sheet navigation and HTML round trip');
  await reset();
  await el(node('b')).click({button:'right'});await el('[data-context=phantom-source]').click();
  assert.deepEqual(await selected(),['a']);
  await el('#inspection-back').click();assert.deepEqual(await selected(),['b']);
  await el('[data-context=phantom-source]').click();
  await el(node('a')).dblclick();await p.keyboard.press('Escape');
  assert(await el('#inspection-back').isVisible(),'closing an unchanged editor keeps the return command');
  await p.evaluate(()=>Studio.nudge('ArrowRight',20));
  assert.equal(await el('#inspection-command').isVisible(),false);
  await p.evaluate(()=>Studio.undo());
  assert.equal(await el('#inspection-command').isVisible(),false);
  await p.keyboard.press('Control+f');
  await el('[data-find-mode=replace]').click();await el('#quick-search').fill('Черновик');
  await el('#replacement').fill('Документ');
  await el('[data-result-node=a]').click();await el('#inspection-back').click();
  assert.equal(await el('#quick-search').inputValue(),'Черновик');
  assert.equal(await el('#replacement').inputValue(),'Документ');
  await el('[data-find-mode=find]').click();
  await el('[data-result-node=b]').click();assert.deepEqual(await selected(),['b']);
  console.log('PASS restore context menu and search inputs, keep return on cancel, clear it on edit');
  await reset();
  assert.equal(await el('#inspection-command').isVisible(),false);
  await el(node('dt')+' .table-title').dblclick();await el('.canvas-table-title-input').fill('Этапы');await el('.canvas-table-title-input').press('Enter');
  assert.equal((await get('dt')).title,'Этапы');assert.deepEqual((await get('dt')).revisionOf,{pageId:'work',nodeId:'t'});
  assert.equal((await history()).length,1);assert.equal((await get('t')).title,'Работы');
  await reset();await el(node('dt')+' td').dblclick();await el('.quick-editing').fill('Проектирование');await p.keyboard.press('Control+Enter');
  assert.equal((await get('t')).table.cells[0][0].text,'Анализ');
  assert.equal((await get('dt')).table.cells[0][0].text,'Проектирование');assert.equal((await history())[0].changes[0].to,'Проектирование');
  console.log('PASS table title and cell edits create revisions without overwriting the source');
  await reset();
  const report=node('report');
  assert.equal(await el(report+' .swatch-chip').count(),1);
  assert.equal((await get('report')).table.cells[0][2].text,'1');
  await el(report+' [data-color-count]').click();await el('[data-fill-use]').click();assert.deepEqual(await selected(),['a']);
  await el('#inspection-back').click();await el('[data-fill-use]').click();
  await el(node('a')).click();
  await el('#node-fill').evaluate(e=>{e.value='#abcdef';e.dispatchEvent(new Event('change',{bubbles:true}));});
  assert.equal(await el('#inspection-command').isVisible(),false);
  assert.equal((await get('report')).table.cells[0][2].text,'0');
  await p.evaluate(()=>Studio.undo());
  await el(report+' [data-color-swatch]').click();assert.deepEqual(await selected(),['color']);
  await reset();await el(node('t')+' .table-title').click();
  await p.evaluate(()=>Studio.action('table-edit'));
  await el('[data-table-tab=summary]').click();
  await el('#object-query').fill('Черновик');await el('#include-matching').check();
  await el('#summary-legend').click();
  assert.equal(await el('#summary-legend').getAttribute('aria-pressed'),'true');
  await el('#table-save').click();
  assert.deepEqual((await get('t')).table.summaryLayout.properties,['swatch','title','sameFill']);
  assert.equal(await el(node('t')+' .swatch-chip').count(),1);
  await reset(exported,true);
  await el(node('a')).click();await el('#block-history').click();
  assert.equal(await el('.version-entry').count(),3);
  assert.deepEqual(errors,[]);
  console.log('PASS live colour totals, drill-down, source links and reader history');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1;});
