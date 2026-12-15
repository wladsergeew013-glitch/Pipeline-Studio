'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions}=require('./browser_runtime');
const block=(id,title,x,y,extra={})=>({id,title,type:'block',x,y,w:180,h:88,fontSize:14,relativeLock:false,materials:[],icons:[],...extra});
const doc={id:'analysis',title:'Анализ',schemaVersion:6,format:'pipeline-studio',materials:[],pages:[{
 id:'s',title:'Процесс',nodes:[
  block('a','Выбор',140,130,{type:'decision'}),block('b','Согласование',500,130),block('c','Доработка',490,320),
  block('frame','Кулиса',100,480,{type:'label',labelMode:'frame',labelMembers:[],w:280,h:100}),
  block('report','Отчёт',550,480,{type:'table',w:320,table:{cells:[[{text:'Название'},{text:'Тип'}],[{text:'А'},{text:'Б'}]],widths:[160,160]}})],
 edges:[{id:'ab',source:'a',sourcePort:'right',target:'b',targetPort:'left',arrow:true,label:'Да'}],
 layoutOptions:{autoSpace:false},buses:[],groups:[],drawings:[]}]};
(async()=>{
 const browser=await playwright.chromium.launch(launchOptions),p=await browser.newPage({viewport:{width:1440,height:910}}),errors=[];
 p.setDefaultTimeout(4500);p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack?.slice(0,320))});
 const el=sel=>p.locator(sel),click=sel=>el(sel).click(),node=id=>'#nodes [data-node="'+id+'"]';
 const model=()=>p.evaluate(()=>Studio.state.project.pages[0]);
 const select=id=>p.evaluate(id=>{const s=Studio.state;s.tool='select';s.selected=new Set([id]);s.selectedEdge=s.selectedDrawing=null;s.selectedEdges.clear();s.selectedDrawings.clear();Studio.render();},id);
 const tab=name=>click('[data-table-tab="'+name+'"]');
 const shot=(sel,name)=>el(sel).screenshot({path:path.resolve(__dirname,'../qa/analysis-'+name+'.png')});
 const reset=async data=>p.evaluate(async project=>{
  const s=Studio.state;s.dirty=s.fileDirty=false;
  await Studio.activateDocument(project,{name:'analysis.html'});
  s.view={x:0,y:0,z:1};s.compact=false;s.tool='select';Studio.render();
 },data);
 const open=async id=>{await select(id);await p.evaluate(()=>Studio.action('table-edit'));};
 const undo=()=>click('[data-editor-history=undo]'),redo=()=>click('[data-editor-history=redo]');
 try{
  await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
  await p.waitForSelector('#home-new');
  await reset(doc);
  await open('report');await tab('ports');
  await click('[data-table-side=left][data-side-mode=track]');
  await el('[data-track-port=left]').first().uncheck();
  await click('#show-off-ports');
  assert.equal(await el('[data-preview-side=left][aria-pressed=false]').count(),1);
  await undo();assert.equal(await el('[data-preview-side=left][aria-pressed=true]').count(),2);
  await redo();await shot('.modal','ports');
  await tab('summary');
  await el('#object-query').fill('Согласование');
  await el('[data-analyze]').check();
  await el('#object-query').fill('');
  await el('#object-kind').selectOption('decision');
  await el('[data-analyze]').check();
  await shot('.modal','objects');
  await click('[data-analysis=properties]');
  await click('[data-property=sheet] input');
  await click('[data-property=title] [data-step="-1"]');
  await click('[data-property=number] input');
  await click('#summary-links');
  assert.equal(await el('.table-canvas [data-table-row]').count(),2);
  assert.equal(await el('.table-canvas [data-table-cell]').count(),6);
  assert.equal(await el('.table-workbench .column-divider').count(),2);
  await el('[data-property=type]').dragTo(el('[data-property=sheet]'));
  assert.equal(await el('.analysis-fields [data-order="1"]').getAttribute('data-property'),'sheet');
  await undo();
  await el('[data-selected-row="1"]').dragTo(el('[data-selected-row="0"]'));
  assert.match(await el('[data-selected-row="0"]').textContent(),/Выбор/);
  await undo();
  await shot('.modal','properties');
  await click('#analysis-filter');await el('#summary-column').selectOption('0');await el('#summary-value').fill('выбор');
  assert.equal(await el('#summary-values option[value="Выбор"]').count(),1);
  assert.equal(await el('.table-canvas [data-table-row]').count(),1);
  await click('#summary-reset-filter');await click('#table-save');
  const report=async()=>(await model()).nodes.find(n=>n.id==='report');
  assert.equal((await report()).type,'summaryTable');
  assert.deepEqual((await report()).table.cells.map(row=>row.map(c=>c.text)),[['Согласование','Этап','Процесс'],['Выбор','Условие','Процесс']]);
  console.log('PASS port preview, history, block sources, fields, ordering, filters, summary conversion');
  await el(node('report')+' .table-title').click({button:'right'});
  await click('[data-context=summary-pick]');
  await click(node('c')+' .node-label');await click(node('a')+' .node-label');
  await click('#member-pick .primary');
  assert.equal(await el('.table-canvas [data-table-row]').count(),3);
  await undo();assert.equal(await el('.table-canvas [data-table-row]').count(),2);
  await redo();await click('#table-save');
  await select('b');await p.evaluate(()=>Studio.action('edit-text'));await el('#text-edit').fill('Подтверждение');await click('#text-save');
  const saved=await p.evaluate(async()=>Studio.parseDocumentText(await Studio.buildDocumentHTML(await Studio.portableProject(),{editableHTML:true})));
  await reset(saved);assert.equal((await report()).table.cells[0][0].text,'Подтверждение');
  await click(node('report')+' [data-table-cell="0,0"]');
  assert.deepEqual(await p.evaluate(()=>[...Studio.state.selected]),['b']);
  console.log('PASS multi-pick from canvas, deduplication, source refresh after save, link to original');
  await reset(doc);
  await select('a');await p.evaluate(()=>Studio.action('edit-text'));
  await click('[data-edit-field="@conditions"]');await el('[data-condition="0"]').fill('Утверждено');
  await click('[data-add-condition]');await el('[data-condition="1"]').fill('Возврат');
  assert.match(await el('[data-output="0"]').textContent(),/Утверждено.*Согласование/);
  await shot('.modal','conditions');await click('[data-edit-field=block]');await click('[data-block-anchor=sw]');
  await click('[data-edit-field=main]');await undo();await redo();
  await p.keyboard.press('Escape');await shot('#draft-close','draft');await click('#draft-save');
  assert.equal((await model()).edges[0].label,'Утверждено');
  assert.deepEqual((await model()).nodes[0].conditions,['Утверждено','Возврат']);
  await select('a');await p.evaluate(()=>Studio.action('edit-text'));await click('[data-edit-field="@conditions"]');
  await el('.condition-editor section [data-shift="0"]').first().click();await click('#text-save');
  assert.equal((await model()).edges[0].label,'');
  await select('b');await el(node('b')+' .node-label').click({button:'right'});
  await click('#canvas-context [data-category=binding]');await shot('#canvas-context [data-category=binding]','binding');
  await click('[data-context=assign-label]');await click('#assign-label-pick');
  const box=await el(node('frame')).boundingBox();
  await p.mouse.click(box.x+box.width/2,box.y+1);
  assert.equal(await el('#assign-label-target').inputValue(),'frame');await click('#assign-label-apply');
  assert.deepEqual((await model()).nodes[3].labelMembers,['b']);
  console.log('PASS condition labels applied to edges, cross-tab history, frame picking');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exit(1);});
