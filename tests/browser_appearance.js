'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions,selectEditorText,launchTestDesktop,desktopScreenshot,screenshotDir}=require('./browser_runtime');
const block=(id,x,y,extra={})=>({id,title:id,type:'block',x,y,w:160,h:80,fontSize:14,relativeLock:true,materials:[],icons:[],...extra});
const line=(id,source,target,extra={})=>({id,source,target,sourcePort:'right',targetPort:'left',arrow:true,label:'',...extra});
const doc=(nodes,edges=[])=>({id:'appearance',schemaVersion:6,format:'pipeline-studio',title:'Оформление',materials:[],pages:[{id:'p',title:'Лист',nodes,edges,groups:[],drawings:[],buses:[],collapseMode:'nodes',layoutOptions:{autoSpace:false}}]});
(async()=>{
 const desktop=process.argv.includes('--desktop'),size={width:1440,height:910};
 const dir=desktop?fs.mkdtempSync(path.join(require('os').tmpdir(),'ps-appearance-')):null;
 const browser=desktop?await launchTestDesktop(path.join(dir,'profile')):await playwright.chromium.launch(launchOptions);
 try{
 const p=desktop?await browser.firstWindow():await browser.newPage({viewport:size}),errors=[];
 p.setDefaultTimeout(5000);p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack?.slice(0,320))});
 const reset=project=>p.evaluate(async project=>{
  const s=Studio.state;s.dirty=s.fileDirty=false;
  await Studio.activateDocument(project,{name:'appearance.html'});s.tool='select';s.compact=false;s.view={x:0,y:0,z:1};Studio.render();
 },project);
 const el=sel=>p.locator(sel),click=sel=>el(sel).click(),press=k=>p.keyboard.press(k);
 const reveal=selector=>el(selector).evaluate(node=>{for(let obj=node;obj;obj=obj.parentElement)if(obj.tagName==='DETAILS')obj.open=true;node.scrollIntoView({block:'center'});});
 const shot=async(sel,name)=>{
  if(!desktop&&process.env.STUDIO_UPDATE_DOC_IMAGES==='1'&&['connection','painter'].includes(name)){
   const folder=screenshotDir('appearance');fs.mkdirSync(folder,{recursive:true});
   return el(sel).screenshot({path:path.join(folder,name+'.png')});
  }
  const file=path.resolve(__dirname,'../qa/appearance-'+(desktop?'desktop-':'')+name+'.png');
  if(!desktop)return el(sel).screenshot({path:file});
  return desktopScreenshot(browser,el(sel),file);
 };
 const model=()=>p.evaluate(()=>Studio.state.project.pages[0]);
 const active=(ids,edge)=>p.evaluate(({ids,edge})=>{
  const s=Studio.state;s.selected=new Set(ids);s.selectedEdge=edge;s.selectedEdges=new Set(edge?[edge]:[]);
  s.selectedSegment=null;s.selectedDrawing=s.selectedBus=null;s.selectedBuses.clear();s.selectedDrawings.clear();Studio.render();
 },{ids,edge});
 const reopen=async()=>reset(await p.evaluate(async()=>Studio.parseDocumentText(await Studio.buildDocumentHTML(await Studio.portableProject(false)))));
 const endpoints=()=>p.evaluate(()=>{const route=Studio.state.bundle.routes.get('e');return [route.points[0],route.points.at(-1)].map(point=>point.y);});
  if(!desktop)await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
  else await p.setViewportSize(size);
  await p.waitForSelector('#home-new');
  const figure=()=>doc([
   block('a',110,140,{fill:'#deebff'}),block('b',650,140,{fill:'#fff2d6'}),
   block('c',110,330),block('d',650,330),block('f',110,530),block('g',650,530)
  ],[line('e','a','b',{label:'На проверку',width:4,dashed:true,linePattern:'axis',stroke:'#3960b5',arrow:false,startDot:true,endDot:true,
    labelFill:'#fbecc7',labelColor:'#292352',fontSize:15,labelRuns:[{start:0,end:11,style:{bold:true}}]}),
   line('h','c','d',{label:'Своя подпись',style:'straight',labelOffsetX:12}),
   line('i','f','g',{label:'Итог',width:3,style:'orthogonal',sourcePortOffset:6,targetPortOffset:6})]);
  const select=async(nodes,edges)=>p.evaluate(({nodes,edges})=>{
   const s=Studio.state;s.selected=new Set(nodes);s.selectedEdge=edges.length===1?edges[0]:null;s.selectedEdges=new Set(edges);
   s.selectedSegment=null;s.selectionCategory='all';Studio.render();
  },{nodes,edges});
  const edge=async(id='e')=>(await model()).edges.find(e=>e.id===id);
  const history=()=>p.evaluate(()=>Studio.state.history.length);
  const undo=()=>p.evaluate(()=>Studio.undo()),redo=()=>p.evaluate(()=>Studio.redo());
  await reset(figure());
  const stage=await el('#stage').boundingBox();
  const tap=(x,y,opt)=>p.mouse.click(stage.x+x,stage.y+y,opt);
  const hover=(x,y)=>p.mouse.move(stage.x+x,stage.y+y);
  const source='[data-pick-offset=source]',target='[data-pick-offset=target]',output='#edge-offset-command output';
  await tap(343,180);await shot('#inspector','connection');await click(source);
  await hover(270,201);await p.waitForFunction(()=>document.querySelector('#edge-offset-command output')?.textContent==='+21 px');
  assert.deepEqual(await endpoints(),[201,180]);assert.equal((await edge()).sourcePortOffset,undefined);
  await shot('#stage','offset');
  await press('Escape');assert.equal(await history(),0);assert.deepEqual(await endpoints(),[180,180]);
  assert.equal(await el('#offset-guide').count(),0);
  await click(source);await tap(270,201);
  assert.equal((await edge()).sourcePortOffset,21);assert.equal(await history(),1);
  await press('Control+z');assert.deepEqual(await endpoints(),[180,180]);await press('Control+y');
  assert.deepEqual(await endpoints(),[201,180]);
  await tap(400,692,{button:'right'});await click('[data-context=offset-target]');
  await press('Shift+ArrowUp');await press('ArrowUp');assert.equal(await el(output).textContent(),'-11 px');await press('Enter');
  assert.equal((await edge()).targetPortOffset,-11);await reopen();
  assert.deepEqual(await endpoints(),[201,169]);await active([],'e');
  const port='[data-owner=a][data-port=right]',tip='.connection-tip[data-tip-end=source]';
  const centerY=async selector=>{
   const r=await el(selector).boundingBox();assert(r,selector);
   return Math.round(r.y+r.height/2-stage.y);
  };
  assert.equal(await centerY(port+'.connected-port'),180);
  assert.equal(await centerY(tip),201);
  assert.equal(await centerY('[data-owner=b][data-port=left].connected-port'),180);
  assert.equal(await centerY('.connection-tip[data-tip-end=target]'),169);
  for(const [x,y] of [[420,270],[165,180]]){
   await tap(x,y);
   assert.equal(await el('.connection-tip,.connected-port').count(),0);
   await active([],'e');
  }
  await click(target);await click('[data-offset-zero]');await click('[data-offset-ok]');
  assert.equal((await edge()).targetPortOffset||0,0);assert.equal((await edge()).sourcePortOffset,21);
  assert.equal(await el('.connection-tip').count(),1);
  const dragPort=async(x,y,handle=port)=>{
   await hover(234,167);const box=await el(handle).boundingBox();assert(box);
   await p.mouse.move(box.x+box.width/2,box.y+box.height/2);await p.mouse.down();
   await p.mouse.move(stage.x+x,stage.y+y,{steps:10});await p.mouse.up();
  };
  await p.keyboard.down('Alt');await dragPort(270,166);await p.keyboard.up('Alt');
  assert.equal((await edge()).sourcePortOffset,-14);
  await dragPort(270,196,tip);
  assert.equal(await centerY(port),180);
  assert.equal(await centerY(tip),196);
  console.log('PASS Selected ports stay fixed while separate endpoint dots move, disappear and reopen');
  assert.deepEqual(await endpoints(),[196,180],'Moving along a side affects only the dragged end');
  await dragPort(335,370);
  const junction=(await model()).nodes.find(n=>n.junction);
  assert(junction && (await edge()).source===junction.id);
  assert.equal((await edge()).sourcePort,'top');
  assert.equal((await edge()).target,'b');
  assert.equal((await model()).edges.length,4);
  await undo();
  assert.equal((await model()).nodes.length,6);
  assert.equal((await edge()).source,'a');
  assert.deepEqual(await endpoints(),[196,180]);
  await active([],'e');
  await dragPort(190,140);assert.equal((await edge()).sourcePort,'top');assert.equal((await edge()).sourcePortOffset,undefined);
  console.log('PASS Offset preview, Escape, undo/redo, menu, keyboard, reset, Alt+drag, reconnect and HTML');
  const table=block('t',540,290,{type:'table',w:260,title:'План',table:{cells:[[{text:'Этап'},{text:'Итог'}],[{text:'А'},{text:'Б'}]],
   widths:[100,160],heights:[50,60]},portConfig:{body:['bottom'],rows:['left','top'],disabled:{}}});
  const tableDoc=await p.evaluate(doc=>{
   const t=doc.pages[0].nodes[2],C=Studio.Core;C.initTable(t);t.h=C.tableMetrics(t).total;
   for(const [i,side] of ['left','top'].entries())doc.pages[0].edges[i].targetPort=C.ports(t).find(port=>port.side===side).id;
   return doc;
  },doc([block('a',100,290),block('b',510,94),table],[line('e','a','t'),line('v','b','t',{sourcePort:'bottom'})]));
  await reset(tableDoc);
  for(const [id,key,delta] of [['e','y',25],['v','x',50]]){
   await active([],id);await click(target);
   const {x,y}=await p.evaluate(id=>Studio.state.bundle.routes.get(id).points.at(-1),id);
   await hover(x,y);await p.mouse.down();await hover(x+(key==='x'?95:0),y+(key==='y'?95:0));await p.mouse.up();
   assert.equal((await edge(id)).targetPortOffset,delta);
   const tip=await p.evaluate(id=>Studio.state.bundle.routes.get(id).points.at(-1),id);
   assert(Math.abs(tip[key]-({x,y})[key]-delta)<1e-6);
  }
  console.log('PASS Drag clamps to row and column boundaries on a table');
  const paint='[data-top-tool=painter]',use='[data-paint-selected]';
  const geometry=()=>p.evaluate(()=>Studio.state.project.pages[0].edges.map(e=>[e.id,e.source,e.target,e.sourcePort,e.targetPort,
   e.sourcePortOffset,e.targetPortOffset,e.style,e.label,e.labelOffsetX,e.manualRoute,Studio.state.bundle.routes.get(e.id).points]));
  const appearance=e=>[e.width,e.dashed,e.linePattern,e.stroke,e.arrow,e.startDot,e.endDot,e.labelFill,e.labelColor,e.fontSize];
  await reset(figure());const geom=await geometry();
  await tap(343,180);await click(paint);assert.match(await el(use).textContent(),/Взять выделенное/);
  await tap(345,180);assert.equal(await el('#painter-route').count(),1);
  await tap(340,370);assert.deepEqual(appearance(await edge('h')),appearance(await edge()));
  assert.deepEqual(await geometry(),geom);assert.equal(await history(),1);
  await press('Escape');await undo();assert.equal((await edge('h')).labelFill,undefined);
  await active([],'e');await click(paint);await click(use);
  await tap(345,576);assert.deepEqual(appearance(await edge('i')),appearance(await edge()));
  await press('Escape');await undo();
  await tap(345,370);await p.keyboard.down('Shift');await tap(345,576);await p.keyboard.up('Shift');
  await click(paint);await tap(345,180);assert.match(await el(use).textContent(),/выделению · 2/);
  await shot('#tool-options','painter');
  await click(use);assert.equal(await history(),1);await press('Escape');
  for(const id of ['h','i']){
   const e=await edge(id);assert.deepEqual(appearance(e),appearance(await edge()));
   assert.equal(e.labelRuns[0].end,e.label.length);assert.equal(e.labelRuns[0].style.bold,true);
  }
  assert.deepEqual(await geometry(),geom);await undo();assert.equal((await edge('i')).width,3);await redo();
  await reopen();assert.deepEqual(await geometry(),geom);
  console.log('PASS Pick a selected line by mouse or button, transfer to one or many and preserve routes, labels and ports');
  const comb=figure();
  comb.pages[0].buses=[{id:'bar',mode:'free',orientation:'vertical',axis:480,stroke:'#778899'}];
  for(const item of comb.pages[0].edges.slice(1))item.bus='bar';
  await reset(comb);
  for(const [dx,dy] of [[22,-15],[-10,9]]){
   const box=await el('.edge-label[data-edge=h]').boundingBox();
   const x=box.x+box.width/2,y=box.y+box.height/2;
   await p.mouse.move(x,y);await p.mouse.down();
   await p.mouse.move(x+dx,y+dy,{steps:5});await p.mouse.up();
   assert.equal(await p.evaluate(()=>Studio.state.selectedBus),'bar');
  }
  assert.equal((await edge('h')).labelOffsetX,24);
  assert.equal((await edge('h')).labelOffsetY,-6);
  assert.equal((await edge('i')).labelOffsetX||0,0);
  await reopen();
  assert.equal((await edge('h')).labelOffsetX,24);
  assert.equal((await edge('h')).labelOffsetY,-6);
  console.log('PASS Drag one label on an unselected and selected comb, keep offsets after HTML export');
  await reset(comb);
  await click(paint);await tap(345,180);await tap(343,370);await press('Escape');
  assert.deepEqual(appearance(await edge('h')),appearance(await edge()));
  assert.equal((await edge('i')).stroke,undefined);
  const ownArms='#edges [data-bus-paint=bar] path[stroke-dasharray="13 4 1 4"]';
  assert.equal(await el(ownArms).count(),2);
  assert(await el(ownArms).evaluateAll(arms=>arms.every(arm=>arm.style.strokeWidth==='4px'&&arm.hasAttribute('marker-start'))));
  assert.equal(await p.evaluate(()=>{
   const area=Studio.preparePrint('visible',{layout:'fit'});
   const count=area.querySelectorAll('path[data-edge=bar][stroke-dasharray="13 4 1 4"]').length;area.remove();return count;
  }),2);
  await click(paint);await tap(480,460);assert.equal(await p.evaluate(()=>Studio.state.propertyPainter.source?.kind),'bus');
  await press('Escape');console.log('PASS Separate styles on free comb branches and the shared spine, canvas and print');
  const palette=async(id,value,key='Enter')=>{
   await reveal(id);await click(id);await el('#paint-picker .paint-hex').fill(value);
   if(key)await press(key);
  };
  const bulk=key=>'[data-bulk-key='+key+']';
  const mixed=figure();mixed.pages[0].nodes[2].editLocked=true;mixed.pages[0].edges[2].editLocked=true;
  await reset(mixed);await select(['a','b','c'],['e','h','i']);await click('[data-bulk-kind=node]');
  assert.equal(await el(bulk('fill')).evaluate(e=>e.closest('label').querySelector('small').textContent),'Разное');
  await shot('#inspector','bulk');const before=await model();
  await palette(bulk('fill'),'#3093e2');assert.equal(await history(),1);
  const filled=await model();assert.deepEqual(filled.nodes.slice(0,2).map(n=>n.fill),['#3093e2','#3093e2']);
  assert.deepEqual(filled.nodes[2],before.nodes[2]);assert.deepEqual(filled.edges,before.edges);
  await undo();assert.deepEqual(await model(),before);await redo();assert.deepEqual(await model(),filled);
  await select([],['e','h','i']);await el(bulk('linePattern')).selectOption('dotted');await el(bulk('arrow')).selectOption('dot');
  const restyled=await model();
  assert(restyled.edges.slice(0,2).every(e=>e.linePattern==='dotted'&&e.dashed&&e.endDot&&!e.arrow));
  assert.deepEqual(restyled.edges[2],before.edges[2]);assert.deepEqual(restyled.nodes,filled.nodes);
  assert.deepEqual(await geometry(),geom);
  console.log('PASS Mixed selection, different values, protected items, shared fill, line pattern and markers in one undo per property');
  await palette('#edge-label-fill','#9aad42',null);
  const fills=(where='#edges')=>el(where+' .caption-fill').evaluateAll(rects=>rects.map(r=>r.getAttribute('fill')));
  assert.deepEqual(await fills(),['#9aad42','#9aad42']);await press('Escape');
  assert.deepEqual(await fills(),['#fbecc7']);assert.deepEqual(await model(),restyled);
  await palette('#edge-label-fill','#f9d79a');assert.deepEqual(await fills(),['#f9d79a','#f9d79a']);
  await click('#edge-label-fill-clear');assert.deepEqual(await fills(),[]);
  await undo();assert.deepEqual(await fills(),['#f9d79a','#f9d79a']);
  await reset(figure());await active([],'h');
  await palette('#edge-label-fill','#ffffff');assert.equal((await edge('h')).labelFill,'#ffffff');
  await click('#edge-label-fill-clear');assert.equal((await edge('h')).labelFill,'transparent');
  await reveal('#caption-editor');await click('#caption-editor');
  const text=el('#edge-caption-draft');
  await selectEditorText(text,0,4);await click('#text-quotes');assert.equal(await text.textContent(),'«Своя» подпись');
  await click('#text-quotes');assert.equal(await text.textContent(),'Своя подпись');
  await palette('#caption-fill','#b4e8d1',null);assert.deepEqual(await fills('#caption-sample'),['#b4e8d1']);
  assert.equal((await edge('h')).labelFill,'transparent');await press('Enter');await click('[data-editor-history=undo]');
  assert.deepEqual(await fills('#caption-sample'),[]);await click('[data-editor-history=redo]');
  assert.deepEqual(await fills('#caption-sample'),['#b4e8d1']);await shot('.modal','caption');
  await click('#apply-caption');await reopen();assert.equal((await edge('h')).labelFill,'#b4e8d1');
  console.log('PASS Live caption colour, no fill, mixed colours, cancel, undo, redo, HTML and quote toggle');
  const diagram=doc([block('a',100,110,{type:'decision',decisionLabelStyle:'emoji'}),block('b',650,110),
   block('c',650,580)],[line('e','a','b',{decisionResult:'yes',labelCentered:false}),line('v','b','c',{
    sourcePort:'bottom',targetPort:'top',label:'Лист проверки\nИтог',labelFill:'#f8d3d0',fontSize:18,
    labelRuns:[{start:0,end:4,style:{bold:true,fontSize:23}}]})]);
  await reset(diagram);await active([],'e');const decision=await edge();
  await reveal('#caption-editor');await click('#caption-editor');await palette('#caption-fill','#cee8fb');
  assert.equal(await el('#caption-sample [data-edge-emoji=check]').count(),1);
  await click('#apply-caption');assert.deepEqual(await edge(),{...decision,labelFill:'#cee8fb'});
  await reopen();await shot('#stage','caption-canvas');
  const measured=async sel=>{
   const rects=await el(sel+' .caption-fill').evaluateAll(rows=>rows.map(rect=>{
    const label=rect.nextElementSibling,box=rect.getBBox(),b=label.getBBox();
    return {w:box.width,h:box.height,dx:box.x-b.x,dy:box.y-b.y,dw:box.width-b.width,dh:box.height-b.height,
     transform:rect.getAttribute('transform'),match:rect.getAttribute('transform')===label.getAttribute('transform')};
   }));
   assert.equal(rects.length,2);
   for(const r of rects)assert(r.match&&r.w>9&&r.h>5&&Math.abs(r.dx+4)<.01&&Math.abs(r.dy+2)<.01&&Math.abs(r.dw-8)<.01&&Math.abs(r.dh-4)<.01,JSON.stringify(r));
   assert(rects.some(r=>r.transform?.includes('rotate')));
  };
  await measured('#edges');
  await p.evaluate(()=>{Studio.preparePrint('visible',{format:'A4',layout:'fit'})});
  await p.emulateMedia({media:'print'});await measured('.print-area');
  const print={preferCSSPageSize:true,printBackground:true};
  const pdf=desktop?Buffer.from(await browser.evaluate(async({BrowserWindow},options)=>{
   const bytes=await BrowserWindow.getAllWindows()[0].webContents.printToPDF(options);
   return bytes.toString('base64');
  },print),'base64'):await p.pdf(print);
  assert.equal(pdf.toString('ascii',0,5),'%PDF-');
  assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length,1);
  fs.writeFileSync(path.resolve(__dirname,desktop?'../qa/appearance-desktop.pdf':'../qa/appearance.pdf'),pdf);
  await p.emulateMedia({media:'screen'});await p.evaluate(()=>document.querySelector('.print-area')?.remove());
  console.log('PASS Automatic decision icon, multiline rotated background and print placement');
  await reset(tableDoc);await active(['t']);await p.evaluate(()=>Studio.action('table-edit'));await click('[data-table-tab=title]');
  const title=el('#editor-table-name');await selectEditorText(title,0,4);await click('#text-quotes');
  assert.equal(await title.textContent(),'«План»');await click('#text-quotes');assert.equal(await title.textContent(),'План');
  await selectEditorText(title,4,4);await click('#text-quotes');assert.equal(await title.textContent(),'План«»');
  await click('#text-quotes');assert.equal(await title.textContent(),'План');await click('#table-save');
  console.log('PASS Toggle quotes in the table title with and without a selection');
  const linked=figure();
  linked.materials.push({id:'m',kind:'node',title:'Назначение',target:{pageId:'p',nodeId:'b'}});
  Object.assign(linked.pages[0].nodes[0],{title:'Открыть отчёт',
   html:'Открыть <a data-open-material="m" class="inline-material" href="#material">отчёт</a>',
   styleRuns:[{start:8,end:13,style:{italic:true}}]});
  await reset(linked);await active(['a']);await p.evaluate(()=>Studio.action('edit-text'));
  const input=el('#text-edit'),link=input.locator('.text-draft-link');
  await selectEditorText(input,8,13);await click('#text-quotes');
  assert.equal(await input.textContent(),'Открыть «отчёт»');assert.equal(await link.textContent(),'отчёт');
  await selectEditorText(input,8,15);await click('#text-quotes');
  assert.equal(await input.textContent(),'Открыть отчёт');assert.equal(await link.textContent(),'отчёт');
  await click('#text-save');await reopen();
  assert.equal(await el('[data-node=a] [data-open-material=m]').first().textContent(),'отчёт');
  assert.deepEqual((await model()).nodes[0].styleRuns,linked.pages[0].nodes[0].styleRuns);
  console.log('PASS Quote and unquote a formatted link, preserve its boundaries and reopen');
  await reset(figure());await click(paint);await el('#painter-mode').selectOption('fill');
  const previous=await edge('h');
  await tap(343,180);await tap(343,370);await press('Escape');
  assert.deepEqual(await edge('h'),{...previous,labelFill:'#fbecc7'});
  console.log('PASS Transfer only the caption background without changing the line');
  await reset(figure());await click('#tools [data-tool=marquee]');
  await hover(86,106);await p.mouse.down();await hover(845,247);await p.mouse.up();
  await click('[data-bulk-kind=node]');await click('[data-style-preset=green]');
  const grouped=await model();
  assert(grouped.nodes.slice(0,2).every(n=>n.fill==='#d5e8d4'&&n.stroke==='#82b366'));
  assert.equal((await edge()).stroke,'#3960b5');
  await click('[data-bulk-kind=edge]');await click('[data-style-preset=purple]');
  assert.equal((await edge()).stroke,'#9673a6');assert.deepEqual((await model()).nodes,grouped.nodes);
  await undo();assert.deepEqual(await model(),grouped);
  console.log('PASS Marquee with two blocks and one connection, style each category separately');
  const similar=figure(),pg=similar.pages[0];
  pg.nodes[1].type='comment';pg.nodes[1].fill='#deebff';pg.nodes[2].fill='#DEEBFF';
  pg.nodes[3].collapsible=true;pg.nodes.push(block('hidden',950,310,{fill:'#deebff'}));
  pg.edges.push(line('hidden-link','d','hidden'));
  similar.pages.push({...doc([block('other',300,110,{fill:'#deebff'})]).pages[0],id:'other-page'});
  await reset(similar);
  await p.evaluate(()=>{const s=Studio.state;s.collapsed.p=new Set(['d']);Studio.render();});
  assert.equal(await el('#nodes [data-node=hidden]').count(),0);
  const picked=()=>p.evaluate(()=>{const s=Studio.state;return [[...s.selected],[...s.selectedEdges]];});
  const right={button:'right'};
  await tap(182,185,right);await click('[data-category=similar]');
  assert.match(await el('[data-context=select-color]').textContent(),/заливка · 2/);
  await click('[data-context=select-color]');assert.deepEqual(await picked(),[['a','c'],[]]);
  await tap(890,705,right);await click('[data-context=print-selection]');
  assert.equal(await el('#paper-scope').inputValue(),'selection');
  assert.equal(await el('#proof-sheet .node').count(),2);await press('Escape');
  await tap(348,370,right);await click('[data-category=similar]');
  assert.match(await el('[data-context=select-stroke]').textContent(),/линия · 1/);
  await click('[data-context=select-color]');
  assert.deepEqual(await picked(),[[],['h','i']]);
  await click('[data-bulk-action=clear-selection]');
  await tap(348,180,right);await click('[data-category=similar]');await click('[data-context=select-type]');
  assert.deepEqual(await picked(),[[],['e','h','i']]);
  assert.equal(await history(),0);
  console.log('PASS Similarity within one visible type, folded chains, context on blank area, fragment preview');
  await select(['a','b','c'],['e','h']);
  await click('[data-bulk-kind=edge]');assert.match(await el('#bulk-only').textContent(),/2 из 5/);
  await click('#bulk-only');assert.deepEqual(await picked(),[[],['e','h']]);
  await el(bulk('width')).fill('6');await press('Enter');
  assert.deepEqual((await model()).edges.map(e=>e.width),[6,6,3,undefined]);
  await undo();
  await select(['a','b','c'],['e','h']);await el('#selection-category').selectOption('comment');
  await click('#bulk-only');assert.deepEqual(await picked(),[['b'],[]]);
  await select(['a','b'],['e']);await click('[data-bulk-kind=edge]');await click('#bulk-only');
  assert.equal(await p.evaluate(()=>Studio.state.selectedEdge),'e');
  assert(await el(source).isVisible());
  console.log('PASS Narrow the actual selection to a pair of edges, a comment or a single connection');
  assert.deepEqual(errors,[]);
  if(desktop)assert(await browser.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(window=>!window.isVisible())));
 }finally{
  await browser.close();
  if(desktop)fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
 }
})().catch(err=>{console.error(err);process.exitCode=1;});
