'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions,selectEditorText,launchTestDesktop,desktopScreenshot}=require('./browser_runtime');
const block=(id,x,y,extra={})=>({id,title:id,type:'block',x,y,w:160,h:80,fontSize:14,relativeLock:true,materials:[],icons:[],...extra});
const line=(id,source,target,extra={})=>({id,source,target,sourcePort:'right',targetPort:'left',arrow:true,label:'',...extra});
const doc=(nodes,edges=[])=>({id:'branches',schemaVersion:6,format:'pipeline-studio',title:'Ветвь',materials:[],pages:[{id:'p',title:'Лист',nodes,edges,groups:[],drawings:[],buses:[],collapseMode:'nodes',layoutOptions:{autoSpace:false}}]});
const table=(id,x,y)=>block(id,x,y,{w:300,type:'table',title:'Предварительное согласование приложений к проекту до передачи в рабочую группу',portConfig:{body:['left'],rows:['right'],disabled:{}},table:{widths:[150,150],heights:[45,62],cells:[[{text:'Название'},{text:'Итог'}],[{text:'Текст'},{text:'Значение'}]]}});
(async()=>{
 const desktop=process.argv.includes('--desktop'),size={width:1440,height:910};
 const dir=desktop?fs.mkdtempSync(path.join(require('os').tmpdir(),'ps-branches-')):null;
 const browser=desktop?await launchTestDesktop(path.join(dir,'profile')):await playwright.chromium.launch(launchOptions);
 try{
 const p=desktop?await browser.firstWindow():await browser.newPage({viewport:size}),errors=[];
 p.setDefaultTimeout(5000);p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack?.slice(0,320))});
 const reset=project=>p.evaluate(async project=>{
  const s=Studio.state;s.dirty=s.fileDirty=false;
  await Studio.activateDocument(project,{name:'branches.html'});s.tool='select';s.compact=false;s.view={x:0,y:0,z:1};Studio.render();
 },project);
 const el=sel=>p.locator(sel),click=sel=>el(sel).click(),press=k=>p.keyboard.press(k);
 const reveal=selector=>el(selector).evaluate(node=>{for(let obj=node;obj;obj=obj.parentElement)if(obj.tagName==='DETAILS')obj.open=true;node.scrollIntoView({block:'center'});});
 const shot=async(sel,name)=>{
  const file=path.resolve(__dirname,'../qa/branches-'+(desktop?'desktop-':'')+name+'.png');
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
  await reset(doc([block('up',70,130),block('comment',345,130,{type:'comment'}),table('table',640,130)],
   [line('a','up','comment'),line('b','comment','table')]));
  const stage=await el('#stage').boundingBox();
  const blank=()=>p.mouse.click(stage.x+425,stage.y+535,{button:'right'});
  const positions=()=>p.evaluate(()=>Studio.state.display.nodes.map(n=>n.x));
  const move=async id=>{await active([id]);await p.evaluate(()=>Studio.nudge('ArrowRight',20));};
  await move('table');assert.deepEqual(await positions(),[70,345,660]);
  await move('comment');assert.deepEqual(await positions(),[70,365,680]);
  await active([],'b');assert.equal(await el('#edge-parent-role').inputValue(),'source');
  await reveal('#edge-parent-role');await el('#edge-parent-role').selectOption('none');
  await move('comment');assert.deepEqual(await positions(),[70,385,680]);
  await active(['comment']);await blank();assert.equal(await el('[data-context=copy-selection]').count(),1);
  assert.equal(await el('[data-context=context-block]').count(),0);await press('Escape');
  await active(['up','comment']);await blank();assert.match(await el('.selection-menu-title').innerText(),/2/);await press('Escape');
  await active([],'b');await blank();assert.equal(await el('[data-context=edit-caption]').count(),1);await press('Escape');
  console.log('PASS Directed moves through an intermediate comment and right-click on empty canvas for nodes, multi-selection and edge');

  await reset(doc([table('table',160,120)]));
  const title='#nodes [data-node=table] .table-title',ports=side=>el('#nodes [data-owner=table][data-port="'+side+'"]');
  assert.equal(await ports('top').count(),1);assert.equal(await ports('bottom').count(),1);
  for(const z of [.8,1.4]){
   await p.evaluate(z=>{Studio.state.view.z=z;Studio.render();},z);
   const area=await el(title).boundingBox(),before=(await model()).nodes[0].table;
   await p.mouse.dblclick(area.x+area.width*.38,area.y+area.height+(z<1?1:-1));
   const after=(await model()).nodes[0].table,rect=await el(title).boundingBox();
   assert(rect.height>area.height+5,JSON.stringify({rect,area}));
   assert.deepEqual(after.cells,before.cells);assert.deepEqual(after.heights,before.heights);
   assert.equal(await el('.modal').count(),0);assert(await el(title).evaluate(t=>t.scrollHeight<=t.clientHeight+1));
   assert.equal(after.fieldLayout.find(f=>f.id==='title').h,Math.round(rect.height/z));
   if(z<1){await p.evaluate(()=>Studio.undo());assert.deepEqual((await model()).nodes[0].table,before);}
  }
  await active(['table']);await reveal('[data-vertical-ports=top]');
  await el('[data-vertical-ports=top]').selectOption('rows');
  assert.equal(await el('[data-owner=table][data-port-column]').count(),2);
  assert.equal(await ports('top').count(),0);
  await el('[data-vertical-ports=top]').selectOption('none');await el('[data-vertical-ports=bottom]').selectOption('none');
  await reopen();assert.equal(await ports('top').count(),0);assert.equal(await ports('bottom').count(),0);
  assert(await el(title).evaluate(t=>t.scrollHeight<=t.clientHeight+1));
  console.log('PASS Auto-fit only the title at 80% and 140%, undo, top and bottom table ports and explicit disable after reopen');

  await reset(doc([block('original',130,115)]));await active(['original']);
  await press('Control+c');await click('[data-paste-mode=duplicate]');await press('Control+v');
  await el('#paste-preview').waitFor();await shot('#paste-command','copy');
  await p.mouse.click(stage.x+450,stage.y+165);
  assert.deepEqual((await model()).nodes.at(-1).phantomOf,{pageId:'p',nodeId:'original'});
  await press('Control+c');await press('Control+v');await el('#paste-preview').waitFor();
  await click('[data-paste-mode=copy]');await p.mouse.click(stage.x+645,stage.y+360);
  assert.equal((await model()).nodes.length,3);assert.equal((await model()).nodes[2].phantomOf,undefined);
  await p.evaluate(()=>Studio.change(()=>Studio.state.project.pages[0].nodes[0].title='Изменено'));
  assert.deepEqual((await model()).nodes.map(n=>n.title),['Изменено','Изменено','original']);
  console.log('PASS Linked duplicate and independent copy taken from the duplicate');

  const inkDoc=doc([]);
  inkDoc.pages[0].drawings=[{id:'ink1',type:'rect',color:'#2277cc',width:2,points:[{x:170,y:172},{x:301,y:240}]}];
  await reset(inkDoc);
  await click('#ink [data-drawing=ink1]');await press('Control+c');
  await click('[data-paste-mode=duplicate]');await press('Control+v');
  await el('#paste-preview').waitFor();await p.mouse.click(stage.x+480,stage.y+210);
  await p.evaluate(()=>Studio.change(()=>{
   const original=Studio.state.project.pages[0].drawings[0];original.points[1].x+=20;original.type='ellipse';original.color='#008020';
  }));
  const linked=(await model()).drawings[1];
  assert.equal(linked.phantomOf.drawingId,'ink1');assert.equal(linked.type,'ellipse');assert.equal(linked.color,'#008020');
  assert.equal(linked.points[1].x-linked.points[0].x,151);
  assert.equal(linked.points[0].x,480);
  await blank();await click('[data-context=phantom-source]');assert.equal(await p.evaluate(()=>Studio.state.selectedDrawing),'ink1');
  console.log('PASS Linked drawing keeps its own location, follows the shape and links back to the original');

  await reset(doc([block('start',70,180),block('end',660,410)],[line('e','start','end',{label:'Проверка'})]));
  await active([],'e');assert.deepEqual(await endpoints(),[220,450]);
  await reveal('#edge-arrow-start');await el('#edge-arrow-start').focus();
  assert.equal(await el('[data-endpoint=source]').count(),1);
  await el('#edge-arrow-start').selectOption('dot');assert.equal(await el('[data-endpoint=source]').count(),1);
  await el('#edge-arrow').hover();assert.equal(await el('[data-endpoint=target]').count(),1);
  await el('#edge-arrow').focus();await shot('#stage','endpoint');
  await click('#edge-pattern');
  assert.equal(await el('#edge-pattern option svg').count(),5);
  await shot('body','patterns');
  await press('Escape');await el('#edge-pattern').selectOption('axis');
  assert.equal((await model()).edges[0].linePattern,'axis');
  console.log('PASS Endpoint highlighting and samples inside every line option');
  await reveal('#edge-source-offset');await el('#edge-source-offset').fill('13');await press('Tab');
  await el('#edge-target-offset').fill('-11');await p.mouse.click(stage.x+122,stage.y+529);
  assert.deepEqual(await endpoints(),[233,439]);
  await active([],'e');await reveal('#edge-source-offset');await shot('#inspector','offsets');
  await click('[data-reset-offset=source]');assert.deepEqual(await endpoints(),[220,439]);
  await p.evaluate(()=>Studio.undo());assert.deepEqual(await endpoints(),[233,439]);
  await reopen();assert.deepEqual(await endpoints(),[233,439]);
  console.log('PASS Per-connection offsets, reset, undo and HTML reopen');

  await el('#edges .edge-label[data-edge=e]').dblclick();
  await el('#quick-edge-label').fill('Проверено ❌');await shot('#quick-edge-editor','quick');
  await click('#quick-caption-editor');
  assert.equal(await el('#edge-caption-draft').textContent(),'Проверено ❌');
  assert.equal((await model()).edges[0].label,'Проверка');
  await selectEditorText(el('#edge-caption-draft'),0,4);await click('[data-text-format=bold]');
  assert.equal(await el('#edge-caption-draft span').first().evaluate(v=>v.style.fontWeight),'700');
  const svg='#caption-sample';
  assert.equal(await el(svg+' text').textContent(),'Проверено ❌');
  const mid=await el(svg+' [data-caption-part="1"]').evaluate(line=>{
   const point=line.getPointAtLength(line.getTotalLength()/2).matrixTransform(line.getScreenCTM());
   return {x:point.x,y:point.y};
  });
  await p.mouse.click(mid.x,mid.y);assert.equal(await el('#caption-segment').inputValue(),'1');
  await el('#caption-offset-X').fill('17');await click('[data-editor-history=undo]');
  assert.equal(await el('#caption-offset-X').inputValue(),'0');await click('[data-editor-history=redo]');
  assert.equal(await el('#caption-offset-X').inputValue(),'17');
  await click('[data-text-zoom=in]');await shot('.modal','caption');
  if(!desktop){
   await p.setViewportSize({width:790,height:705});await shot('.modal','narrow');
   assert(await el('.modal-content').evaluate(c=>c.scrollWidth<=c.clientWidth+1));
   await p.setViewportSize(size);
  }
  await click('#apply-caption');await reopen();
  const edge=(await model()).edges[0];
  assert.equal(edge.label,'Проверено ❌');assert.equal(edge.labelOffsetX,17);assert.equal(edge.labelSegment,1);
  assert.equal(edge.labelRuns[0].style.bold,true);assert.equal(edge.labelRuns[0].end,4);
  await active([],'e');await reveal('#edge-label');await el('#edge-label').fill('Новый черновик');
  await click('#caption-editor');assert.equal(await el('#edge-caption-draft').textContent(),'Новый черновик');
  await p.mouse.click(4,4);await press('Escape');await click('#draft-discard');
  assert.equal((await model()).edges[0].label,'Проверено ❌');
  await el('#edge-label').fill('Черновик с клавиатуры');await el('#edge-label').press('Control+Enter');
  assert.equal(await el('#edge-caption-draft').textContent(),'Черновик с клавиатуры');
  await click('#apply-caption');
  await reveal('#edge-source-offset');
  if(desktop){
   const output=path.join(dir,'Редактор.html');
   await browser.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},output);
   await el('#edge-source-offset').fill('-17');await el('#edge-source-offset').press('Control+s');
   await p.waitForFunction(()=>!Studio.state.fileDirty&&!Studio.state.dirty);
   const item=await p.evaluate(text=>Studio.parseDocumentText(text).pages[0].edges[0],fs.readFileSync(output,'utf8'));
   assert.equal(item.sourcePortOffset,-17);assert.equal(item.targetPortOffset,-11);assert.equal(item.label,'Черновик с клавиатуры');
   console.log('PASS Ctrl+S from the active offset input saves both endpoints to the desktop file');
  }
  await el('#edge-source-port').selectOption('top');
  const moved=(await model()).edges[0];assert.equal(moved.sourcePort,'top');assert.equal(moved.sourcePortOffset,undefined);
  assert.equal(moved.targetPortOffset,-11);

  console.log('PASS Quick label and inspector open the three-pane editor with current draft, formatting, segment, undo, discard and save');

  const paintDoc=doc([block('paper',130,90,{fill:'#ffffff'}),block('rhomb',448,170,{type:'decision',fill:'#ffffff'}),
    block('frame',100,70,{type:'label',labelMode:'frame',labelMembers:[],w:555,h:270,fill:'#fff9dd'}),table('grid',145,420)]);
  const paintFace=id=>'#nodes [data-node="'+id+'"]';
  const swatch=async sel=>{await reveal(sel);await click(sel);await el('#paint-picker').waitFor()};
  const pointColor=async(sel,property='backgroundColor')=>el(sel).first().evaluate((e,k)=>getComputedStyle(e)[k],property);
  const hex='#paint-picker .paint-hex',sky='rgb(48, 147, 226)',historySize=()=>p.evaluate(()=>Studio.state.history.length);
  await reset(paintDoc);await active(['paper']);
  await swatch('#node-fill');
  const paintBox=await el('#paint-picker .paint-square').boundingBox();
  await p.mouse.move(paintBox.x+18,paintBox.y+15);await p.mouse.down();
  const firstColor=await pointColor(paintFace('paper'));
  await p.mouse.move(paintBox.x+180,paintBox.y+89,{steps:10});
  assert.notEqual(await pointColor(paintFace('paper')),firstColor);
  assert.notEqual(firstColor,'rgb(255, 255, 255)');
  await p.mouse.up();await el(hex).fill('3093E2');
  assert.equal(await pointColor(paintFace('paper')),sky);
  await shot('#paint-picker','paint');
  await press('Escape');
  assert.equal(await pointColor(paintFace('paper')),'rgb(255, 255, 255)');assert.equal(await historySize(),0);
  await swatch('#node-fill');await el(hex).fill('#00ccaa');await el(hex).fill('#3093e2');await press('Enter');
  assert.equal((await model()).nodes[0].fill,'#3093e2');assert.equal(await historySize(),1);
  await p.evaluate(()=>Studio.undo());assert.equal((await model()).nodes[0].fill,'#ffffff');
  await active(['paper']);await swatch('#node-fill');await el(hex).fill('deffff');
  await click('#node-stroke');assert.equal(await el('#node-stroke').getAttribute('aria-expanded'),'true');
  await press('Escape');await p.evaluate(()=>Studio.undo());
  await active(['frame']);await swatch('#node-fill');await el(hex).fill('3093E2');
  assert.equal(await pointColor('[data-label-frame=frame] svg>*','fill'),sky);
  await p.mouse.click(830,415);assert.equal((await model()).nodes[2].fill,'#3093e2');
  await active(['paper','rhomb']);await swatch('[data-bulk-key=fill]');await el(hex).fill('#3093e2');
  assert.equal(await pointColor(paintFace('paper')),sky);assert.equal(await pointColor(paintFace('rhomb')+' svg>polygon','fill'),sky);
  await press('Enter');assert.equal((await model()).nodes[1].fill,'#3093e2');assert.equal(await historySize(),2);
  await active(['paper']);await p.evaluate(()=>Studio.action('edit-text'));await click('[data-edit-field=block]');
  await swatch('[data-contour-color=fill]');await el(hex).fill('F58127');
  assert.equal(await pointColor('#block-text-preview .node'),'rgb(245, 129, 39)');await press('Escape');
  assert.equal(await pointColor('#block-text-preview .node'),sky);await press('Escape');
  assert(!await el('#draft-discard').count());
  await active(['grid']);await p.evaluate(()=>{Studio.state.quickCell={node:'grid',r:1,c:0};Studio.render();});
  await swatch('#quick-cell-fill');await el(hex).fill('#3093E2');
  assert.equal(await pointColor('[data-node=grid] [data-table-cell="1,0"]'),sky);await press('Escape');
  await p.evaluate(()=>{Studio.state.quickCell=null;Studio.render();});await p.evaluate(()=>Studio.action('table-edit'));
  const cell0='#table-grid [data-cell="0,0"]';
  await click(cell0);await swatch('#cell-color');await el(hex).fill('3093E2');
  const cellFill=()=>el(cell0).evaluate(e=>getComputedStyle(e.parentElement).backgroundColor);
  assert.equal(await cellFill(),sky);
  await press('Escape');assert.notEqual(await cellFill(),sky);
  await swatch('#cell-color');await el(hex).fill('112233');await el(hex).fill('3093E2');await press('Enter');
  await click('[data-editor-history=undo]');assert.notEqual(await cellFill(),sky);
  await click('[data-editor-history=redo]');assert.equal(await cellFill(),sky);
  await click('#table-save');assert.equal((await model()).nodes[3].table.cells[0][0].fill,'#3093e2');
  await reopen();assert.equal((await model()).nodes[3].table.cells[0][0].fill,'#3093e2');
  await active(['paper']);await reveal('#node-fill');
  await el('#node-fill').evaluate(input=>{input.value='#abcdef';input.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal((await model()).nodes[0].fill,'#abcdef');
  if(desktop){
   const output=path.join(dir,'Цвет.html');
   await browser.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},output);
   await swatch('#node-fill');await el(hex).fill('D75613');await el(hex).press('Control+s');
   await p.waitForFunction(()=>!Studio.state.fileDirty&&!Studio.state.dirty);
   const item=await p.evaluate(text=>Studio.parseDocumentText(text).pages[0].nodes[0],fs.readFileSync(output,'utf8'));
   assert.equal(item.fill,'#d75613');
  }
  console.log('PASS Live colour while dragging, HEX, Esc, one undo per palette, frames, multi-selection and block/table drafts');

  const switches=key=>'[data-mode-switch="'+key+'"]';
  const settings=key=>'[data-mode-settings="'+key+'"]';
  const modes=()=>p.evaluate(()=>({...Studio.state.editModes,tool:Studio.state.tool,pending:Studio.state.pendingPort?.node}));
  const preference=async(key,name,value)=>{
   await click('#tools '+settings(key));
   await el('#mode-'+name).setChecked(value);
   await press('Escape');
  };
  const collisionDoc=doc([block('left',150,150),block('right',350,150)]);
  await reset(collisionDoc);await active(['left']);
  assert.equal(await el('#dock [data-action=align-menu]').count(),0);
  assert.equal(await el('#tools .toolrail-group[aria-label=Режимы] [data-mode-switch]').count(),2);
  assert.equal(await el('#top-commands [data-mode-switch]').count(),2);
  const initial=await model(),history=await p.evaluate(()=>Studio.state.history.length);
  await click('#tools [data-tool=marquee]');
  await click('#tools '+switches('intersections'));await click('#top-commands '+switches('construction'));
  assert.equal((await modes()).tool,'marquee');
  assert.equal(await el('#top-commands '+switches('intersections')).getAttribute('aria-pressed'),'true');
  assert.equal(await el('#tools '+switches('construction')).getAttribute('aria-pressed'),'false');
  await click('#tools '+settings('intersections'));
  await el('#mode-allowOverlap').uncheck();
  await shot('#intersections-settings','intersections');
  await press('Escape');assert.equal((await modes()).tool,'marquee');
  await click('#tools [data-tool=pan]');
  await el('#top-commands '+switches('construction')).click({button:'right'});
  await el('#mode-grid').check();await el('#mode-gridSize').fill('32');await el('#mode-gridSize').press('Tab');
  await el('#mode-construction').check();
  await shot('#construction-settings','construction');
  await press('Escape');assert.equal((await modes()).tool,'pan');
  assert.equal((await modes()).gridSize,32);assert((await modes()).construction&&(await modes()).intersections);
  assert.equal((await modes()).allowOverlap,false);
  assert.deepEqual(await model(),initial);
  assert.equal(await p.evaluate(()=>Studio.state.history.length),history);
  assert.deepEqual(await p.evaluate(()=>[...Studio.state.selected]),['left']);
  console.log('PASS Independent construction and intersection controls retain selection, tool, history and preferences');
  await click('#tools [data-tool=select]');
  const step=async dx=>{await active(['left']);await p.evaluate(dx=>Studio.nudge('ArrowRight',dx),dx);return (await model()).nodes[0].x;};
  assert((await step(100))<=191);
  await reset(collisionDoc);await preference('intersections','allowOverlap',true);
  assert.equal(await step(100),250);
  await click('#tools '+switches('intersections'));await reset(collisionDoc);
  assert((await step(100))<=191);
  await click('#tools '+switches('intersections'));await preference('intersections','allowOverlap',false);
  await reset(collisionDoc);await click('#tools [data-tool=block]');
  const stageBox=await el('#stage').boundingBox();
  const place=(x,y)=>p.mouse.click(stageBox.x+x,stageBox.y+y);
  await place(265,172);assert.equal((await model()).nodes.length,2);
  await place(610,320);assert.equal((await model()).nodes.length,3);
  assert.equal(await p.evaluate(()=>Studio.state.history.length),1);
  console.log('PASS Block collision limits, original behavior on suspend and retry at another location');
  await preference('construction','grid',false);
  const crossingDoc=doc([block('a',130,290),block('b',735,290),block('c',410,110),block('d',410,530)],
    [line('vertical','c','d',{sourcePort:'bottom',targetPort:'top'})]);
  await reset(crossingDoc);
  await click('[data-owner=a][data-port=right]');
  await click('#crossing-mode');await click('[data-cross-mode=bridge]');
  await preference('intersections','allowThrough',false);
  await preference('intersections','allowLines',false);
  assert.equal((await modes()).pending,'a');
  assert.equal(await el('#crossing-mode').getAttribute('data-mode'),'avoid');
  await click('#tools '+switches('intersections'));
  assert.equal(await el('#crossing-mode').getAttribute('data-mode'),'bridge');
  await click('#tools '+switches('intersections'));await click('[data-owner=b][data-port=left]');
  const issues=()=>p.evaluate(()=>Studio.Core.geometryConflicts(Studio.state.display,true));
  assert.equal((await model()).edges.length,2);assert.equal((await model()).edges[1].crossingMode,'avoid');
  assert.deepEqual(await issues(),[]);
  await reset(crossingDoc);await preference('intersections','allowLines',true);
  const connect=()=>p.evaluate(()=>{Studio.connectPorts('a','right','b','left')});
  await connect();assert((await issues()).some(k=>k.startsWith('lines:')));
  const throughDoc=doc([block('a',130,290),block('b',735,290),block('middle',400,290)]);
  await reset(throughDoc);await preference('intersections','allowThrough',false);
  await connect();assert.equal((await model()).edges.length,1);assert.deepEqual(await issues(),[]);
  await reset(throughDoc);await preference('intersections','allowThrough',true);
  await connect();assert((await issues()).some(k=>k.startsWith('line-block:')));
  await click('#tools '+switches('intersections'));await reopen();
  assert((await issues()).some(k=>k.startsWith('line-block:')));
  console.log('PASS Separate line, obstacle and block permissions, active connection and saved crossing geometry');
  const dragMode=async enabled=>{
   await reset(collisionDoc);
   if((await modes()).construction!==enabled)await click('#tools '+switches('construction'));
   const box=await el('#nodes [data-node=left]').boundingBox();
   await p.mouse.move(box.x+50,box.y+30);await p.mouse.down();
   await p.mouse.move(box.x+50,box.y+127,{steps:5});await p.mouse.up();
   return (await model()).nodes[0].y;
  };
  await preference('construction','grid',true);
  assert.equal(await dragMode(true),256);assert.equal(await dragMode(false),247);
  assert.equal(await dragMode(true),256);
  if(!desktop){
   await p.setViewportSize({width:710,height:600});
   await click('#top-commands [data-top-menu]:visible >> nth=0');
   await el('#top-tool-menu button').filter({hasText:'Настроить «Построение»'}).click();
   const box=await el('#construction-settings').boundingBox();
   assert(box.x>=0&&box.y>=0&&box.x+box.width<=710&&box.y+box.height<=600);
   await press('Escape');
   await p.reload();await p.waitForSelector('#home-new');
   assert.equal((await modes()).gridSize,32);assert.equal((await modes()).allowOverlap,false);
   assert((await modes()).construction&&!(await modes()).intersections);
  }
  console.log('PASS Construction grid, disabling and restoring snapping, narrow settings and profile persistence');
  assert.deepEqual(errors,[]);
  if(desktop){
   assert(await p.evaluate(()=>Studio.state.dirty||Studio.state.fileDirty));
   assert(await browser.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(window=>!window.isVisible())));
  }
 }finally{
  await browser.close();
  if(desktop)fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
 }
 if(desktop)console.log('PASS Unattended close after an unsaved drag in a hidden test window');
})().catch(err=>{console.error(err);process.exitCode=1;});
