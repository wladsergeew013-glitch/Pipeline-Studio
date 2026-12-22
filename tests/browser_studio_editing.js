'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions,selectEditorText}=require('./browser_runtime');
const block=(id,x,y,extra={})=>({id,title:id,type:'block',x,y,w:120,h:60,fontSize:14,relativeLock:false,materials:[],icons:[],...extra});
const line=(id,source,target)=>({id,source,target,sourcePort:'right',targetPort:'left',arrow:true,label:''});
const doc=(nodes,edges=[])=>({id:'test',schemaVersion:6,format:'pipeline-studio',title:'Проверка',materials:[],pages:[{id:'p',title:'Лист',nodes,edges,groups:[],drawings:[],buses:[],collapseMode:'nodes',layoutOptions:{autoSpace:false}}]});
(async()=>{
 const browser=await playwright.chromium.launch(launchOptions),p=await browser.newPage({viewport:{width:1540,height:940}}),errors=[];
 p.setDefaultTimeout(4000);
 p.on('pageerror',e=>{errors.push(e.message);console.error(e.message,e.stack?.slice(0,400))});
 const reset=project=>p.evaluate(async project=>{
  const s=Studio.state;s.dirty=s.fileDirty=false;
  await Studio.activateDocument(project,{name:'test.html'});s.tool='select';s.compact=false;s.view={x:0,y:0,z:1};Studio.render();
 },project);
 const click=(id,shift=false)=>p.locator('#nodes [data-node="'+id+'"]').first().click({modifiers:shift?['Shift']:[]});
 const reveal=selector=>p.locator(selector).evaluate(el=>{for(let obj=el;obj;obj=obj.parentElement)if(obj.tagName==='DETAILS')obj.open=true;});
 const selected=()=>p.evaluate(()=>[...Studio.state.selected]);
 const model=()=>p.evaluate(()=>Studio.state.project.pages[0]);
 const selectText=(selector,from,to)=>selectEditorText(p.locator(selector),from,to);
 const ctx=async(id,cmd)=>{
  await p.locator('#nodes [data-node="'+id+'"]').first().evaluate(el=>el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,button:2,clientX:240,clientY:240})));
  if(['label-members','assign-label'].includes(cmd))await p.locator('#canvas-context [data-category=binding]').click();
  if(cmd==='label-auto-size')await p.locator('#canvas-context [data-category=options]').click();
  await p.locator('[data-context="'+cmd+'"]').click();
 };
 try{
  await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
  await p.waitForSelector('#home-new');
  const flat=await p.evaluate(async()=>{
   const xml='<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="lane" value="Lane" style="swimlane" parent="1" vertex="1"><mxGeometry width="300" height="100"/></mxCell>'+
    [0,1,2,3].map(i=>'<mxCell id="r'+i+'" value="'+i+'" style="text" vertex="1" parent="lane"><mxGeometry x="'+150*(i%2)+'" y="'+(20+40*Math.floor(i/2))+'" width="150" height="40"/></mxCell>').join('')+'</root></mxGraphModel>';
   const pg=(await Studio.Core.importDrawio(xml,'Grid')).pages[0];return pg.nodes.map(n=>n.table?.cells.map(row=>row.map(c=>c.text)));
  });
  assert.deepEqual(flat,[[['0','1'],['2','3']]]);
  console.log('PASS draw.io swimlane with flat rows imports as one grid');
  await reset({...doc([block('old',90,110)]),settings:{uiFontSize:21}});
  assert.equal(await p.evaluate(()=>document.documentElement.style.getPropertyValue('--ui-font')),'13px');
  const setColor=(selector,color)=>p.locator(selector).evaluate((el,color)=>{el.value=color;el.dispatchEvent(new Event('change',{bubbles:true}));},color);
  await reset(doc([block('circle',240,210,{shape:'circle',w:200,h:100}),block('frame',100,110,{type:'label',labelMode:'frame',labelMembers:[],w:470,h:290})]));
  await ctx('frame','label-fold');
  assert.equal(await p.locator('#nodes [data-node=circle]').count(),0);
  await ctx('frame','label-fold');
  await reveal('#node-border-style');
  await p.locator('#node-border-style').selectOption('dashed');await setColor('#node-fill','#aaccee');await setColor('#node-stroke','#112233');
  await p.locator('#node-border-width').fill('4');await p.locator('#node-border-width').blur();
  const colors=await p.locator('[data-label-frame=frame] svg>*').evaluate(el=>{const style=getComputedStyle(el);return [style.fill,style.stroke,style.strokeWidth,style.strokeDasharray]});
  assert.deepEqual(colors.slice(0,3),['rgb(170, 204, 238)','rgb(17, 34, 51)','4px']);assert.notEqual(colors[3],'none');
  await click('circle');
  const offsets=await p.locator('#nodes [data-node=circle] .node-resize').evaluateAll(handles=>handles.map(handle=>{
   const box=handle.parentElement.getBoundingClientRect(),h=handle.getBoundingClientRect();
   return Math.hypot(h.x+h.width/2-box.x-box.width/2,h.y+h.height/2-box.y-box.height/2);
  }));
  assert.equal(offsets.length,8);assert(offsets.every(r=>Math.abs(r-50)<1));
  await p.evaluate(()=>Studio.projectMenu());
  const group=id=>p.locator('[data-action="'+id+'"]').evaluate(el=>el.closest('section').querySelector('h3').textContent);
  assert.equal(await group('interface-settings'),'Программа');
  assert.equal(await group('project-feature-settings'),'Проект');
  const before=await p.evaluate(()=>JSON.stringify(Studio.state.project));
  await p.click('[data-action=interface-settings]');
  assert.equal(await p.locator('#project-block-font,#terms-tab').count(),0);
  await p.fill('#program-ui-font','16');await p.keyboard.press('Tab');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.document-menu');
  await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(()=>JSON.stringify(Studio.state.project)),before);
  await p.evaluate(()=>Studio.action('project-feature-settings'));
  assert.equal(await p.locator('#project-ui-font,#program-settings,#proof-words,#program-ui-font').count(),0);
  await p.locator('#project-block-font').fill('21');
  assert.equal(await p.evaluate(()=>document.documentElement.style.getPropertyValue('--ui-font')),'16px');
  await setColor('#sheet-background','#f1f1f1');await p.locator('#apply-project-features').click();
  assert.equal(await p.locator('#stage').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(241, 241, 241)');
  await p.locator('[data-top-tool=block]').click();assert.equal(await p.evaluate(()=>Studio.state.placement.node.fontSize),21);
  await p.keyboard.press('Escape');
  console.log('PASS frame collapse with disconnected contents, border, fill, round handles, sheet background and project font');

  const simple=()=>doc([block('alpha',190,220),block('beta',500,220),block('other',820,220),block('frame',100,410,{type:'label',labelMode:'frame',labelMembers:[],w:440,h:170})]);
  await reset(simple());
  const stage=await p.locator('#stage').boundingBox();
  const point=(x,y)=>[stage.x+x,stage.y+y];
  await p.locator('#tools [data-tool=marquee]').click();await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(()=>Studio.state.tool),'marquee');
  await p.mouse.move(...point(145,162));await p.mouse.down();await p.mouse.move(...point(680,330),{steps:8});await p.mouse.up();
  assert.deepEqual((await selected()).sort(),['alpha','beta']);
  await click('other',true);assert.equal((await selected()).length,3);
  await click('other',true);assert.deepEqual((await selected()).sort(),['alpha','beta']);
  await p.locator('#bulk-assign-label').click();await p.locator('#assign-label-apply').click();
  assert.deepEqual((await model()).nodes[3].labelMembers.sort(),['alpha','beta']);
  await p.locator('#tools [data-tool=select]').click();await ctx('frame','label-members');await p.locator('#label-members-pick').click();
  await click('other');await p.locator('#member-pick .primary').click();
  assert.equal(await p.locator('#nodes .label-member-selected').count(),3);
  await ctx('other','assign-label');assert.equal(await p.locator('#assign-label-target').inputValue(),'frame');await p.keyboard.press('Escape');
  console.log('PASS marquee survives Esc, Shift toggles nodes, selection joins a frame from the canvas');
  await click('alpha');await p.keyboard.press('Control+x');assert.equal((await model()).nodes.length,3);
  await p.mouse.move(...point(735,459));await p.keyboard.press('Control+v');
  assert.equal((await model()).nodes.length,3);assert(await p.locator('#paste-preview .paste-shape').isVisible());
  await p.keyboard.press('Enter');
  let pg=await model(),pasted=pg.nodes.at(-1);
  assert(Math.abs(pasted.x+(pasted.offsetX||0)-735)<1);assert(Math.abs(pasted.y+(pasted.offsetY||0)-459)<1);
  assert(pg.nodes.find(n=>n.id==='frame').labelMembers.includes(pasted.id));
  await click('beta');await p.keyboard.press('Control+d');
  const phantom=(await model()).nodes.at(-1);assert.equal(phantom.phantomOf.nodeId,'beta');
  await ctx(phantom.id,'phantom-source');assert.deepEqual(await selected(),['beta']);
  await p.evaluate(()=>Studio.action('edit-text'));await selectText('#text-edit',1,3);
  await p.locator('[data-text-format=bold]').click();
  await p.locator('#block-text-preview').dispatchEvent('wheel',{deltaY:-100});
  assert(await p.locator('.sample-controls').isVisible());
  await p.locator('.sample-controls').waitFor({state:'hidden',timeout:3300});
  assert(await p.locator('.block-text-workbench').evaluate(el=>{
   const [input,preview,options]=[...el.children].map(c=>c.getBoundingClientRect());
   return input.right<=preview.left&&preview.right<=options.left;
  }));
  await p.locator('#text-edit').click({button:'right'});
  assert.equal(await p.locator('#text-context [data-format-command]').count(),6);
  await p.keyboard.press('Escape');
  await selectText('#text-edit',1,3);await p.locator('#text-link').click();
  await p.locator('#block-link-kind').selectOption('node');await p.locator('#block-link-search').fill('other');await p.locator('#block-link-add').click();
  await p.locator('#text-save').click();
  pg=await model();const original=pg.nodes.find(n=>n.id==='beta');
  assert.equal(original.styleRuns.length,1);assert.equal(original.styleRuns[0].start,1);assert.equal(original.styleRuns[0].end,3);
  assert(original.styleRuns[0].style.bold);assert(!original.bold);assert.match(original.html,/data-open-material/);
  assert.equal(pg.nodes.at(-1).html,original.html);
  await ctx('beta','phantom-list');assert.equal(await p.locator('[data-use]').count(),1);await p.keyboard.press('Escape');
  console.log('PASS cut and paste at pointer, linked phantom, zoom, selected letters and block links');
  await reset(simple());
  await p.locator('[data-top-tool=block]').click();await p.locator('#creation-type').click();await p.locator('[data-block-kind=decision]').click();
  assert(await p.locator('[data-create-shape]').count()>3);
  assert((await p.locator('#creation-type').getAttribute('title')).length>10);
  assert.equal(await p.locator('#creation-library').count(),0);await p.locator('#creation-type').click();assert(await p.locator('#creation-library').isVisible());
  assert(await p.locator('[data-block-kind] small').evaluateAll(hints=>hints.length>=4&&hints.every(h=>h.innerText.length>10)));await p.keyboard.press('Escape');await p.keyboard.press('Escape');
  await p.locator('[data-top-tool=figure]').click();await p.locator('[data-form-tool=line]').click();await p.locator('#drawing-ortho').check();
  await p.mouse.move(...point(220,380));await p.mouse.down();await p.mouse.move(...point(420,420),{steps:6});await p.mouse.up();
  pg=await model();assert.equal(pg.drawings[0].points[0].y,pg.drawings[0].points.at(-1).y);
  await p.keyboard.press('Escape');await p.mouse.click(...point(325,380));await reveal('#drawing-form');await p.locator('#drawing-form').selectOption('ellipse');
  assert.equal((await model()).drawings[0].type,'ellipse');
  assert(await p.locator('#ink [data-drawing]').first().evaluate(el=>el.getBoundingClientRect().height>10));
  console.log('PASS creation commands, orthographic drawing and editable shape');
  await reset(doc([block('a',180,190,{type:'decision'}),block('b',810,190)],[line('ab','a','b')]));
  await click('a');await reveal('#decision-conditions');await p.locator('#decision-conditions').fill('Ветка 1\nВетка 2');await p.locator('#decision-conditions').blur();
  assert.equal((await model()).edges[0].label,'Ветка 1');
  await reveal('[data-port-offset=right]');await p.locator('[data-port-offset=right]').fill('35');await p.locator('[data-port-offset=right]').blur();
  assert.equal((await model()).nodes[0].portOffsets.right,.35);
  await reveal('#movement-scope');await p.locator('#movement-scope').selectOption('neighbors');await p.locator('[data-action=toggle-chain-move]').click();
  assert.equal((await model()).nodes[0].relativeLock,false);
  await p.locator('.edge-hit[data-edge=ab]').dispatchEvent('pointerdown',{button:0});
  await reveal('#caption-editor');await p.locator('#caption-editor').click();await p.locator('#edge-caption-draft').fill('Подпись участка');
  await selectText('#edge-caption-draft',0,4);await p.locator('.modal [data-text-format=italic]').click();
  await p.locator('.modal [data-editor-history=undo]').click();await p.locator('.modal [data-editor-history=redo]').click();
  await p.locator('#apply-caption').click();
  assert.equal((await model()).edges[0].labelRuns[0].end,4);
  await reveal('#point-visible');await p.locator('#point-visible').click();
  pg=await model();assert(pg.nodes.at(-1).junction);assert.equal(pg.edges.length,2);
  const junctionPorts=p.locator('#nodes [data-junction] [data-port]');
  assert.equal(await junctionPorts.count(),4);
  await p.locator('#junction-through').uncheck();
  assert.equal(await junctionPorts.count(),2);
  await p.locator('#junction-through').check();
  assert.equal(await junctionPorts.count(),4);
  await p.locator('#junction-size').fill('12');await p.locator('#junction-size').blur();
  assert.equal((await model()).nodes.at(-1).junctionSize,12);
  await setColor('#junction-color','#995533');
  assert.equal((await model()).nodes.at(-1).stroke,'#995533');
  await p.mouse.click(...point(440,520));assert.equal(await p.locator('#nodes .connection-junction').count(),1);
  await click(pg.nodes.at(-1).id);await p.keyboard.press('Delete');await p.locator('#junction-keep').click();
  assert.equal((await model()).edges.length,1);
  console.log('PASS conditions, manual port position, per-block movement, rich labels, route points and keep links');
  await reset(doc([block('source',200,260,{w:160}),block('dest',760,260),block('extra',570,530)],[line('edge','source','dest')]));
  await p.locator('.edge-hit[data-edge=edge]').dispatchEvent('pointerdown',{button:0});
  await p.mouse.move(...point(760,290));await p.mouse.down();await p.mouse.move(...point(630,536),{steps:12});await p.mouse.up();
  pg=await model();assert.equal(pg.edges.length,1);assert.equal(pg.edges[0].target,'extra');assert.equal(pg.edges[0].targetPort,'top');
  await p.locator('[data-top-tool=painter]').click();await p.locator('#painter-size').check();
  await click('source');await click('dest');assert.equal((await model()).nodes[1].w,160);
  await p.keyboard.press('Escape');
  console.log('PASS dragging selected endpoint to another face and copying a size via eyedropper');
  await reset(doc([block('a',180,190),block('b',810,190)],[line('ab','a','b')]));
  await p.mouse.click(...point(520,220),{button:'right'});await p.locator('[data-context=insert-middle]').click();
  pg=await model();assert.equal(pg.edges.length,2);assert.equal(pg.nodes.length,3);assert.equal(pg.nodes[2].x+pg.nodes[2].w/2,555);
  console.log('PASS insert a block at the midpoint via the connection menu');

  const source=block('a',180,190),owner=block('holder',100,510,{type:'label',labelMode:'frame',labelMembers:['a']});
  await reset(doc([source,owner]));
  await p.locator('[data-owner=a][data-port=right]').click();
  await p.locator('[data-connection-mode=block]').click();await p.locator('#creation-type').click();await p.locator('[data-block-kind=decision]').click();
  await p.locator('[data-create-shape=hexagon]').click();await p.locator('#crossing-mode').click();await p.locator('[data-cross-mode=bridge]').click();
  await p.mouse.click(...point(660,310));pg=await model();
  assert.equal(pg.nodes.at(-1).type,'decision');assert.equal(pg.nodes.at(-1).shape,'hexagon');
  assert(pg.nodes[1].labelMembers.includes(pg.nodes.at(-1).id));assert.equal(pg.edges[0].crossingMode,'bridge');
  console.log('PASS linked placement uses the chosen shape, crossing mode and source frame');
  await reset(doc([block('l',140,310),block('r',900,310),block('t',460,110),block('b',460,560)],
   [line('lr','l','r'),{...line('tb','t','b'),sourcePort:'bottom',targetPort:'top'}]));
  await p.locator('#edges [data-crossing]').click({button:'right'});
  assert(await p.locator('#inspector [data-cross-style=bridge]').isVisible());
  await p.locator('#crossing-menu [data-cross-style=bridge]').click();
  const crossing=p.locator('#edges [data-crossing]');
  assert.match(await crossing.locator('path').getAttribute('d'),/A/);
  assert.match(await p.locator('.edge[data-edge=lr]').getAttribute('mask'),/scene-overlap/);
  assert.equal(await p.locator('.edge[data-edge=tb]').getAttribute('mask'),null);
  await crossing.click();
  assert(await p.locator('.crossing-properties [data-cross-style=plain]').isVisible());
  await p.locator('.crossing-properties [data-cross-style=plain]').click();
  assert.equal(await crossing.locator('path,circle:not(.crossing-hit)').count(),0);
  await p.locator('#tools [data-tool=marquee]').click();
  const mark=await crossing.boundingBox();
  await p.mouse.move(mark.x+mark.width+16,mark.y+mark.height+16);await p.mouse.down();
  await p.mouse.move(mark.x-16,mark.y-16,{steps:5});await p.mouse.up();
  await p.locator('#crossing-menu [data-cross-style=bridgeVertical]').click();
  assert.match(await p.locator('.edge[data-edge=tb]').getAttribute('mask'),/scene-overlap/);
  assert.equal(await p.locator('.edge[data-edge=lr]').getAttribute('mask'),null);
  await p.locator('#tools [data-tool=select]').click();
  await p.locator('.edge-hit[data-edge=lr]').dispatchEvent('pointerdown',{button:0});await reveal('#line-crossings');
  await p.locator('#line-crossings').selectOption('avoid');
  assert.equal(await p.locator('#edges [data-crossing]').count(),0);
  assert.equal((await model()).nodes.length,4);
  console.log('PASS per-intersection bridge and routed detour preserve graph connectivity');
  await reset(doc([block('a',180,190),block('b',810,190)],[line('ab','a','b')]));
  await p.mouse.click(...point(520,220),{button:'right'});await p.locator('[data-context=route-break]').click();
  const tap=(await model()).nodes.at(-1);assert(tap.routeBreak);
  await p.mouse.click(...point(450,510));await p.evaluate(()=>Studio.focusNode('b'));
  await p.keyboard.press('ArrowDown');pg=await model();
  assert.equal(pg.nodes.at(-1).id,tap.id);assert.equal(pg.nodes.at(-1).x,tap.x);assert.equal(pg.edges.length,2);
  console.log('PASS invisible route break remains after deselection and stretching');

  const busDoc=doc([block('hub',140,300),block('above',680,110),block('below',680,470)],
   [{...line('a','hub','above'),bus:'comb'},{...line('b','hub','below'),bus:'comb'}]);
  busDoc.pages[0].buses.push({id:'comb',mode:'out',hub:'hub',port:'right',offset:120,symmetry:false});
  await reset(busDoc);
  assert.equal(await p.locator('#edges circle[r="2.5"]').count(),1);
  await p.locator('.edge-hit[data-edge=a]').dispatchEvent('pointerdown',{button:0});
  await reveal('[data-unbus=a]');await p.locator('[title="Подпись ветви"]').first().click();
  const long='Длинная подпись отдельной ветви общей гребёнки';
  await p.locator('#edge-caption-draft').fill(long);await p.locator('#apply-caption').click();
  assert.equal((await model()).edges[0].label,long);
  await p.locator('[data-unbus=a]').click();
  pg=await model();assert(!pg.edges[0].bus);assert.equal(pg.edges.length,2);
  await p.locator('.edge-hit[data-edge=a]').dispatchEvent('dblclick',{clientX:560,clientY:180});
  assert.equal(await p.locator('#edge-caption-draft').textContent(),long);
  await p.keyboard.press('Escape');
  console.log('PASS comb corners omit dots, a branch can be labelled and detached, long captions use a dialog');
  const dash={style:'straight',dashed:true};
  await reset(doc([block('head',150,250),block('end',870,250)],
   [{...line('first','head','end'),...dash},{...line('second','head','end'),...dash}]));
  await p.locator('.edge-hit[data-edge=first]').dispatchEvent('pointerdown',{button:0});
  await reveal('#merge-dashes');await p.locator('#merge-dashes').check();
  assert.equal(await p.locator('#edges path.edge[mask]').count(),1);
  await reveal('#edge-arrow-start');await p.locator('#edge-arrow-start').selectOption('arrow');
  assert.equal((await model()).edges[0].arrowStart,true);
  await reveal('[data-line-type=wire]');await p.locator('[data-line-type=wire]').click();
  assert.equal((await model()).edges[0].style,'wire');
  assert.equal(await p.locator('[data-line-type] svg').count(),3);
  assert.equal(await p.locator('#edge-arrow-start').inputValue(),'arrow');
  console.log('PASS shared dashed stroke, visual line choices and start arrow');

  await reset(doc([block('one',180,190),block('two',760,400)],[line('elbow','one','two')]));
  await p.locator('.edge-hit[data-edge=elbow]').dispatchEvent('pointerdown',{button:0});
  await reveal('#caption-editor');await p.locator('#caption-editor').click();
  const segments=await p.locator('#caption-segment option').allInnerTexts();
  assert(segments.length>=4&&segments[1].includes('у порта')&&segments.at(-1).includes('у порта'));
  await p.locator('#caption-segment').selectOption('0');
  await p.locator('#edge-caption-draft').fill('У порта');await p.locator('#apply-caption').click();
  assert.equal((await model()).edges[0].labelSegment,0);
  assert.equal((await model()).edges[0].label,'У порта');
  console.log('PASS Two bends expose both terminal segments for editing and keep a label on the first segment');

  const multi=doc([block('one',220,170)]);
  multi.pages.push({...doc([block('other',300,420)]).pages[0],id:'second',title:'Другой лист'});
  await reset(multi);
  await click('one');await reveal('#node-type');await p.locator('#node-type').click();
  const firstDescription=await p.locator('#block-function-description').innerText();
  await p.locator('[data-block-kind=decision]').click();
  assert(firstDescription.length>10&&firstDescription!==await p.locator('#block-function-description').innerText());
  await p.keyboard.press('Escape');
  for(const [index,color] of [[0,'#ddccbb'],[1,'#eeeedd']]){
   await p.locator('[data-footer-page="'+index+'"]').click();await p.evaluate(()=>Studio.action('project-feature-settings'));
   assert((await p.locator('.modal').innerText()).includes(require('node:fs').readFileSync(path.resolve(__dirname,'../VERSION'),'utf8').trim()));
   await setColor('#sheet-background',color);
   await p.locator('#project-block-font').fill('18');await p.locator('#project-font-existing').check();
   await p.locator('#apply-project-features').click();
  }
  const both=await p.evaluate(async()=>Studio.parseDocumentText(await Studio.buildDocumentHTML(await Studio.portableProject())));
  assert.deepEqual(both.pages.map(pg=>pg.background),['#ddccbb','#eeeedd']);
  assert.deepEqual(both.pages.map(pg=>pg.nodes[0].fontSize),[18,18]);
  console.log('PASS Type descriptions change, project settings show version, project font and independent sheet backgrounds survive export');

  await reset(doc([block('auto',190,140,{w:470,h:246,type:'table',table:{widths:[320,150],heights:[135,70],autoSize:false,
   cells:[[{text:'Две\nстроки'},{text:'Правая'}],[{text:'Объединённая ячейка с длинной подписью',colspan:2},null]]}})]));
  await p.evaluate(()=>{Studio.state.view.z=.8;Studio.render()});
  const first=await p.locator('[data-table-cell="0,0"]').first().boundingBox();
  await p.mouse.move(first.x+first.width-2,first.y+18);
  const fit=selector=>p.locator(selector).dblclick({position:{x:selector.includes('col')?3:40,y:selector.includes('col')?15:3}});
  await fit('[data-quick-col="0"]');
  const fitted=(await model()).nodes[0].table;
  assert(fitted.widths[0]>80&&fitted.widths[0]<300);assert.equal(fitted.widths[1],150);
  await p.mouse.move(first.x+45,first.y+20);
  await fit('[data-quick-row="0"]');
  const resized=(await model()).nodes[0].table;
  assert(resized.heights[0]>=50&&resized.heights[0]<100);assert.equal(resized.heights[1],70);
  assert.equal(await p.locator('.quick-editing').count(),0);
  await p.keyboard.press('Control+z');assert.equal((await model()).nodes[0].table.heights[0],135);
  await p.keyboard.press('Control+z');assert.equal((await model()).nodes[0].table.widths[0],320);
  console.log('PASS double-click to fit a column or row, including merged cells and undo at 80%');

  await p.evaluate(()=>Studio.focusNode('auto'));
  await p.locator('#nodes [data-resize="auto"]').dblclick();
  assert.equal((await model()).nodes[0].table.autoSize,true);
  await p.keyboard.press('Control+z');assert.equal((await model()).nodes[0].table.autoSize,false);

  const fitBlock=block('fit',320,250,{title:'Короткий',w:300,h:150});
  const fitHandle=side=>p.locator('#nodes [data-resize="fit"][data-resize-side="'+side+'"]').dblclick();
  const fitRect=()=>p.locator('#nodes [data-node="fit"]').boundingBox();
  for(const side of ['w','e','n','s']){
   await reset(doc([fitBlock]));await click('fit');await fitHandle(side);
   const item=(await model()).nodes[0];
   if('we'.includes(side)){
    assert(item.w<200&&item.w>=60,side+' width '+item.w);assert.equal(item.h,150);
   }else{
    assert(item.h<100&&item.h>=30,side+' height '+item.h);assert.equal(item.w,300);
   }
   assert.equal(item.x,320+(side==='w'?300-item.w:0));assert.equal(item.y,250+(side==='n'?150-item.h:0));
   assert(!item.autoSize);assert.equal(await p.locator('#text-edit').count(),0);
   await p.keyboard.press('Control+z');
   const {x,y,w,h}= (await model()).nodes[0];assert.deepEqual([x,y,w,h],[320,250,300,150]);
  }
  await reset(doc([fitBlock]));await p.evaluate(()=>{Studio.state.view.z=.8;Studio.render()});
  const border=await fitRect();
  await p.mouse.dblclick(border.x+border.width-1,border.y+border.height*.25);
  assert((await model()).nodes[0].w<200,'raw border of an unselected block');
  await p.locator('#nodes [data-node="fit"]').dblclick();
  await p.waitForSelector('#text-edit');await p.keyboard.press('Escape');
  const longFit=block('fit',460,280,{title:'Длинная подпись '.repeat(9),w:120,h:48});
  await reset(doc([longFit]));await click('fit');await fitHandle('nw');
  const grown=await p.evaluate(()=>Studio.state.display.nodes[0]);
  assert(grown.w>120&&grown.h>48);
  assert(!await p.locator('#node-auto-proportions').isChecked());
  assert(Math.abs(grown.x+grown.w-580)<.01&&Math.abs(grown.y+grown.h-328)<.01);
  assert(await p.locator('#node-auto-size').isChecked());
  const restoredFit=await p.evaluate(async()=>Studio.parseDocumentText(await Studio.buildDocumentHTML(await Studio.portableProject(),{editableHTML:true})).pages[0].nodes[0]);
  assert(restoredFit.autoSize&&restoredFit.autoBaseW===120&&restoredFit.autoBaseH===48);
  await p.keyboard.press('Control+z');assert(!(await model()).nodes[0].autoSize);
  await reset(doc([longFit]));await click('fit');await reveal('#node-auto-size');await p.locator('#node-auto-size').check();
  const option=await p.evaluate(()=>Studio.state.display.nodes[0]);
  assert.equal(option.w,grown.w);assert.equal(option.h,grown.h);
  await p.locator('#node-auto-proportions').check();
  const proportional=await p.evaluate(()=>Studio.state.display.nodes[0]);
  assert(Math.abs(proportional.w/proportional.h-2.5)<.001);
  console.log('PASS fit four sides, border at 80%, unchanged text editing, corner matches automatic sizing, save and undo');

  await reset(doc([{...fitBlock,locked:true}]));
  const lockedBorder=await fitRect();
  await p.mouse.dblclick(lockedBorder.x+1,lockedBorder.y+40);
  assert.equal((await model()).nodes[0].w,300);assert.equal(await p.locator('#text-edit').count(),0);
  await reset(doc([{...fitBlock,type:'comment',title:'Первая строка\nВторая строка',fontSize:24}]));
  await click('fit');await fitHandle('s');
  const commentHeight=(await model()).nodes[0].h;
  assert(Math.abs(commentHeight-(24*1.32*2+10))<1,'two lines, 4px vertical padding and 1px border');
  assert(await p.locator('#nodes .node-label').evaluate(el=>el.scrollHeight<=el.clientHeight));
  await reset(doc([{...fitBlock,type:'decision',w:360,h:200}]));
  const diamond=await fitRect();
  await p.mouse.dblclick(diamond.x+diamond.width*.875,diamond.y+diamond.height*.375);
  assert((await model()).nodes[0].w<250,'fit from the sloping outline of a decision');
  await reset(doc([{...fitBlock,type:'image',symbolImage:'А'}]));
  await p.locator('#nodes .photo').evaluate(image=>image.decode());
  await click('fit');await fitHandle('w');
  const photo=(await model()).nodes[0];
  assert.equal(photo.x+photo.w,620);assert.equal(photo.h,150);
  assert(Math.abs(photo.w/150-await p.locator('#nodes .photo').evaluate(image=>image.naturalWidth/image.naturalHeight))<.01);
  await reset(doc([{...fitBlock,textFields:[{id:'desc',title:'Второе поле',fontSize:24,rect:{x:.1,y:.3,w:.5,h:.6}}]}]));
  await click('fit');await fitHandle('e');
  const fieldFits=await p.locator('#nodes .block-extra-field').evaluate(el=>{
   const range=document.createRange();range.selectNodeContents(el);
   return el.clientWidth>=el.scrollWidth&&el.clientHeight>=el.scrollHeight&&range.getBoundingClientRect().height<=el.clientHeight;
  });
  assert(fieldFits,'the additional field fits at its chosen font size');

  const frameDoc=doc([block('inner',400,310),{...fitBlock,type:'label',labelMode:'frame',labelMembers:['inner'],h:220}]);
  await reset(frameDoc);
  const frameBox=await fitRect();
  await p.mouse.dblclick(frameBox.x+frameBox.width-1,frameBox.y+70);
  assert.equal((await model()).nodes[1].w,216,'background frame border');
  await p.evaluate(()=>Studio.focusNode('fit'));await fitHandle('se');
  const around=(await model()).nodes[1];
  assert.deepEqual([around.x,around.y,around.w,around.h],[384,294,152,92]);
  assert.equal((await model()).nodes[0].x,400);
  {
   const assigned=doc([block('left',280,250),block('right',700,380),
    block('fit',140,140,{type:'label',labelMode:'sign',labelMembers:[],w:800,h:420,title:'Регистрация'}),
    block('unused',930,630,{type:'label',labelMode:'sign',labelMembers:[]})],[line('lr','left','right')]);
   await reset(assigned);
   await p.locator('#tools [data-tool=marquee]').click();
   await p.mouse.move(...point(105,90));await p.mouse.down();await p.mouse.move(...point(970,590),{steps:6});await p.mouse.up();
   const multi=()=>p.evaluate(()=>Studio.selectionV075());
   const choice=await multi();
   assert.equal(choice.node.length,3);assert.deepEqual(choice.edge,['lr']);
   await p.locator('#nodes [data-node=left]').click({button:'right'});
   assert.equal(await p.locator('[data-context=edit-text]').count(),0);
   assert.equal(await p.locator('.selection-menu-title').innerText(),'Выбрано · 4');
   assert.deepEqual(await multi(),choice);
   await p.locator('#canvas-context [data-category=binding]').click();await p.locator('[data-context=assign-label]').click();
   assert.equal(await p.locator('#assign-label-target').inputValue(),'fit');
   await p.locator('#assign-label-apply').click();
   const linked=await model();
   assert.deepEqual(linked.nodes[2].labelMembers.sort(),['left','right']);
   assert.deepEqual([linked.nodes[2].y,linked.nodes[2].h],[140,420]);
   assert.deepEqual(await multi(),choice);
   await p.locator('#edges [data-edge=lr]').first().evaluate(el=>el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,button:2,clientX:560,clientY:260})));
   await p.locator('[data-context=clear-selection]').click();
   assert.equal((await multi()).edge.length,0);
   await p.locator('#tools [data-tool=select]').click();
   await p.mouse.click(...point(202,140));assert.deepEqual(await selected(),['fit']);
   await fitHandle('n');
   const resized=(await model()).nodes[2];
   assert(resized.y>140&&resized.y<250&&resized.h>300&&resized.y+resized.h===560);
   await fitHandle('se');
   const fitted=(await model()).nodes[2];
   assert(fitted.x<280&&fitted.y<250&&fitted.x+fitted.w>820&&fitted.y+fitted.h>440);
   assert.deepEqual((await model()).nodes.slice(0,2),linked.nodes.slice(0,2));
   await p.locator('#nodes [data-label-command=fold][data-label-id=fit]').click();
   assert.equal(await p.locator('#nodes [data-node=left],#nodes [data-node=right]').count(),0);
   await p.locator('#nodes [data-label-command=fold][data-label-id=fit]').click();
   assert.equal(await p.locator('#nodes [data-node=left],#nodes [data-node=right]').count(),2);
   assigned.pages[0].nodes[2].labelMembers=['left','right'];
   Object.assign(assigned.pages[0].nodes[2],{y:530,h:30});
   await reset(assigned);
   await p.mouse.click(...point(202,530),{button:'right'});
   await p.locator('[data-context=label-fit]').click();
   assert.deepEqual((await model()).nodes[2],fitted,'explicit repair restores a collapsed strip');
   await p.keyboard.press('Control+z');assert.equal((await model()).nodes[2].h,30);
   console.log('PASS mixed context menu, one selected owner, side and corner fit of a large sign, recovery and undo');
  }

  {
   await reset(doc([
    block('fit',100,108,{type:'label',labelMode:'frame',labelMembers:['inside','right'],w:910,h:535}),
    block('inside',240,250),block('right',580,360),block('extra',810,500)
   ]));
   await p.evaluate(()=>{Studio.state.editModes.ortho=false;});
   const frame=async()=>(await model()).nodes.find(n=>n.id==='fit');
   const bounds=async()=>{const {x,y,w,h}=await frame();return [x,y,w,h];};
   const width=()=>p.locator('[data-label-frame=fit]').evaluate(el=>parseFloat(el.style.width));
   await p.mouse.click(...point(100,270));await reveal('#label-auto-size');
   assert.equal(await p.locator('#label-auto-size').isChecked(),false);
   await p.locator('#label-auto-size').check();
   assert.deepEqual(await bounds(),[224,234,492,202]);
   assert.equal(await p.locator('#nodes [data-node=fit] .node-resize').count(),0);
   assert(await p.locator('#node-width').isDisabled());
   await p.keyboard.down('Alt');
   await p.mouse.move(...point(635,390));await p.mouse.down();await p.mouse.move(...point(715,460),{steps:6});
   assert.equal(await width(),572);
   await p.mouse.up();await p.keyboard.up('Alt');
   assert.deepEqual(await bounds(),[224,234,572,272]);
   await p.keyboard.press('Control+z');assert.deepEqual(await bounds(),[224,234,492,202]);
   await p.keyboard.press('Control+y');assert.deepEqual(await bounds(),[224,234,572,272]);
   await click('right');
   const handle=await p.locator('#nodes [data-resize=right][data-resize-side=e]').boundingBox();
   const x=handle.x+handle.width/2,y=handle.y+handle.height/2;
   await p.keyboard.down('Alt');await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+50,y,{steps:5});
   assert.equal(await width(),622);
   await p.mouse.up();await p.keyboard.up('Alt');assert.equal((await frame()).w,622);
   for(const add of [true,false]){
    await ctx('fit','label-members');
    await p.locator('[data-label-member=extra]').setChecked(add);await p.locator('#label-members-save').click();
    assert.deepEqual(await bounds(),add?[224,234,722,342]:[224,234,622,272]);
   }
   const saved=await p.evaluate(async()=>Studio.parseDocumentText(await Studio.buildDocumentHTML(await Studio.portableProject(),{editableHTML:true})));
   await reset(saved);assert.equal((await frame()).labelAutoSize,true);
   const fold=p.locator('#nodes [data-node=fit] [data-label-command=fold]');
   await fold.click();assert.equal(await p.locator('#nodes [data-node=right]').count(),0);
   await fold.click();assert.deepEqual(await bounds(),[224,234,622,272]);
   await ctx('fit','label-auto-size');assert.equal((await frame()).labelAutoSize,false);
   assert(await p.locator('#nodes [data-node=fit] .node-resize').count()>0);
   await p.mouse.move(...point(710,450));await p.mouse.down();await p.mouse.move(...point(570,450),{steps:6});await p.mouse.up();
   assert((await model()).nodes.find(n=>n.id==='right').x<600);
   assert.deepEqual(await bounds(),[224,234,622,272]);
   await reset(doc([
    block('heading',40,100,{type:'label',labelMode:'sign',labelAutoSize:true,labelMembers:['cell'],
     title:'Результаты проверки и утверждения предварительного расписания учебных занятий на осенний семестр'}),
    block('cell',320,410),block('outside',745,450)
   ]));
   const caption=p.locator('#nodes [data-node=heading] .label-caption'),area=await caption.boundingBox();
   const cell=await p.locator('#nodes [data-node=cell]').boundingBox();
   assert(area.height>60&&area.y+area.height<cell.y,'wrapped label stays above its members');
   await p.mouse.move(area.x+area.width/2,area.y+area.height/2);await p.keyboard.down('Alt');await p.mouse.down();
   await p.mouse.move(area.x+area.width/2+60,area.y+area.height/2+20,{steps:6});await p.mouse.up();await p.keyboard.up('Alt');
   const moved=await p.locator('#nodes [data-node=cell]').boundingBox(),shifted=await caption.boundingBox();
   assert.equal(moved.x-cell.x,60);assert.equal(moved.y-cell.y,20);
   assert.equal(shifted.x-area.x,60);assert.equal(shifted.y-area.y,20);
   assert.equal((await model()).nodes[2].x,745);
   console.log('PASS live frame, resize, changing members, undo, HTML, folding and return to manual size');
  }

  const shapes=doc([block('inner',400,310)]);
  shapes.pages[0].drawings=[{id:'box',type:'rect',width:2,color:'#555555',points:[{x:320,y:250},{x:620,y:470}]}];
  await reset(shapes);
  await p.locator('#ink [data-drawing="box"]').click({position:{x:30,y:20}});
  await p.locator('#ink [data-drawing-resize=se]').dblclick();
  assert.deepEqual((await model()).drawings[0].points,[{x:384,y:294},{x:536,y:386}]);
  await p.keyboard.press('Control+z');
  const boxBorder=await p.locator('#ink [data-drawing="box"]:not([data-drawing-resize])').boundingBox();
  await p.mouse.dblclick(boxBorder.x+1,boxBorder.y+45);
  assert.deepEqual((await model()).drawings[0].points,[{x:384,y:250},{x:620,y:470}]);
  await reset(doc([{...fitBlock,icons:[{w:48,h:63,x:14,y:24,glyph:'А'}]}]));
  await p.evaluate(()=>Studio.focusNode('fit'));
  await p.locator('#nodes .icon-object').dblclick();
  await p.locator('#nodes .icon-size-grip').dblclick();
  const fittedIcon=(await model()).nodes[0].icons[0];
  assert.deepEqual([fittedIcon.w,fittedIcon.h],[36,36]);

  const sourceDoc=doc([{...fitBlock,materials:['web'],materialBadgeSize:{w:360,h:120},materialBadgePosition:{x:0,y:180}}]);
  sourceDoc.materials=[{id:'web',kind:'link',title:'Документ',url:'https://example.invalid'}];
  await reset(sourceDoc);
  await p.locator('#nodes [data-source-resize=w]').dblclick();
  const badgeFit=(await model()).nodes[0];assert.equal(badgeFit.materialBadgeSize.h,120);
  assert.equal(badgeFit.materialBadgeSize.w,288);assert.equal(badgeFit.materialBadgePosition.x,72);
  await p.locator('#nodes [data-source-resize=se]').dblclick();
  assert.equal((await model()).nodes[0].materialBadgeSize,undefined);
  console.log('PASS locked objects, comments, diamond outline, image ratio, frame, closed drawing and source badge');

  await reset(doc([block('table',180,150,{type:'table',table:{widths:[150],cells:[[{text:'Первая'}],[{text:'Вторая'}]]}})]));
  await p.evaluate(()=>Studio.focusNode('table'));await reveal('#table-port-mode');
  await p.locator('#table-port-mode').selectOption('main');
  assert.equal(await p.locator('#nodes [data-port]').count(),4);await p.locator('#table-port-mode').selectOption('rows');
  assert.equal(await p.locator('#nodes .row-port').count(),4);
  await p.evaluate(()=>{Studio.state.view={x:0,y:0,z:1};Studio.render();});
  await p.locator('[data-top-tool=table]').click();
  await p.locator('#table-template').selectOption('legend');assert.equal(await p.evaluate(()=>Studio.state.placement.node.table.cells.length),4);
  await p.locator('#table-template').selectOption('cards');
  await p.locator('[data-summary-page=sources]').click();await p.locator('[data-summary-row="1"]').check();await p.locator('#apply-summary').click();await p.mouse.click(...point(590,280));
  assert.equal(await p.locator('#nodes .summary-cards').innerText(),'Вторая');
  const roundTrip=await p.evaluate(async()=>Studio.parseDocumentText(await Studio.buildDocumentHTML(await Studio.portableProject())));
  await reset(roundTrip);assert.equal(await p.locator('#nodes .summary-cards').innerText(),'Вторая');
  console.log('PASS table templates and linked cards survive saving and reopening');
  await p.setViewportSize({width:900,height:760});
  await p.locator('#top-commands [data-top-menu="2"]').click();
  await p.locator('#top-tool-menu button').filter({hasText:/таблиц/i}).first().click();
  assert.equal(await p.locator('#table-template').isVisible(),true);
  await p.keyboard.press('Escape');
  await p.setViewportSize({width:620,height:760});
  await p.locator('[data-top-menu=all]').click();
  assert.equal(await p.locator('#top-tool-menu button').count(),await p.locator('#top-commands .top-group button').count());
  await p.keyboard.press('Escape');
  await p.setViewportSize({width:1540,height:940});
  console.log('PASS compact command menus expose the same actions at narrow widths');

  await reset(doc([block('a',180,190),block('b',2750,190)],[line('ab','a','b')]));
  await click('a');
  const testPrint=async(mode,format,options={})=>{
   await p.emulateMedia({media:'screen'});
   await p.evaluate(({mode,format,options})=>{Studio.preparePrint(mode,{format,...options});},{mode,format,options});
   await p.emulateMedia({media:'print'});
   const rendered=await p.evaluate(({layout})=>{
    const area=document.querySelector('.print-area');
    for(const a of area.querySelectorAll('.print-continuation')){
     const pair=document.getElementById(a.hash.slice(1));
     if(!pair||pair.hash!=='#'+a.id)throw Error('Missing return link');
    }
    if(!layout)for(const el of area.querySelectorAll('.node')){
     const r=el.getBoundingClientRect(),box=el.closest('.diagram-print').getBoundingClientRect();
     if(Math.min(r.x-box.x,r.y-box.y,box.right-r.right,box.bottom-r.bottom)<-.1)throw Error('Clipped block');
    }
    return [area.children.length,area.querySelectorAll('.node').length,area.querySelectorAll('.print-continuation').length];
   },options);
   const pdf=await p.pdf({printBackground:true,preferCSSPageSize:true});
   assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length,rendered[0]);
   if(rendered[2])assert.equal(pdf.toString('latin1').match(/\/Dest\s*\/jump-\d+-\d+/g)?.length,rendered[2]);
   await p.emulateMedia({media:'screen'});
   return rendered;
  };
  assert.deepEqual(await testPrint('selection','A4'),[1,1,0]);
  assert.deepEqual(await testPrint('visible','A4'),[3,2,4]);
  assert.deepEqual(await testPrint('visible','A1'),[1,2,0]);
  assert.deepEqual(await testPrint('visible','A4',{layout:'fit'}),[1,2,0]);
  assert.deepEqual(await testPrint('viewport','A4',{layout:'cuts'}),[1,1,0]);
  await reset(doc([block('wide',100,80,{w:1650,h:120}),block('end',2080,100)],[line('one','wide','end')]));
  assert.deepEqual(await testPrint('visible','A4'),[2,2,2]);
  assert.deepEqual(await testPrint('visible','A4',{layout:'cuts'}),[3,4,0]);
  await reset(doc([block('left',150,150),block('right',1720,150)],
   Array.from({length:7},(_,i)=>({...line('e'+i,'left','right'),style:'straight'}))));
  assert.deepEqual(await testPrint('visible','A4'),[2,2,2]);
  assert.match(await p.locator('.print-continuation').first().textContent(),/×7 → 2/);
  assert.deepEqual(await testPrint('visible','A4',{group:false}),[2,2,14]);
  await p.evaluate(()=>Studio.action('print'));
  await p.locator('#paper-layout').selectOption('cuts');assert(await p.locator('#paper-group').isHidden());
  await p.locator('#paper-layout').selectOption('continuations');assert(await p.locator('#paper-group').isVisible());
  await p.keyboard.press('Escape');

  console.log('PASS fragment PDF and paginated PDF with paired continuation numbers');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
