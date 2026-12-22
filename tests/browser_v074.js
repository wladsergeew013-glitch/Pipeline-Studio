 'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {playwright:pw,launchOptions}=require('./browser_runtime');
const B=path.resolve(__dirname,'..'),checks=[],errors=[],check=(name,ok=true)=>{assert.ok(ok,name);checks.push(name);console.log('PASS',name)};
const long='⚠ Для вывода через LOD в методологию общества направлено предложение по утверждению использования LOD с целью закрепления представления объекта на плане и чертеже. '+ 'Дополнительное пояснение без обрезания. '.repeat(4);
const node=(id,x,y,extra={})=>({id,title:id,type:'block',x,y,w:210,h:100,fontSize:15,locked:true,relativeLock:true,materials:[],icons:[],...extra});
const doc=()=>({id:'v074',format:'pipeline-studio',schemaVersion:6,title:'Проверка 0.7.4',revision:0,materials:[{id:'web',kind:'link',title:long,url:'https://example.invalid',version:2},{id:'keep',kind:'link',title:'Другой источник',url:'https://keep.invalid',version:1}],pages:[{id:'p',title:'Лист',nodes:[node('table',100,100,{type:'table',title:'Виды чертежей',w:260,materials:['web'],table:{autoSize:true,widths:[260],heights:[0,0],cells:[[{text:'Текст ячейки',html:'Текст <a data-open-material="web">ссылки</a> и <a data-open-material="keep">другой</a>',materials:['web','keep'],sourceOptions:{web:{display:'icon'},keep:{display:'icon'}}}],[{text:'Армирование',rowspan:1,colspan:1}]]}}),node('decision',580,100,{type:'decision',title:'Вывод из модели',w:160,h:100,locked:false,autoSize:true,autoBaseW:160,autoBaseH:100}),node('block',600,400,{title:long,w:250,h:100,materials:['web'],icons:[{src:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="24" height="24"%3E%3Ccircle cx="12" cy="12" r="10" fill="orange"/%3E%3C/svg%3E',w:24,h:24,x:5,y:5}]})],edges:[{id:'td',source:'table',target:'decision',sourcePort:'right',targetPort:'left',arrow:true}],buses:[],groups:[],drawings:[],layoutOptions:{autoSpace:false,busSymmetry:false}}]});
(async()=>{const browser=await pw.chromium.launch(launchOptions),p=await browser.newPage({viewport:{width:1500,height:950}});p.setDefaultTimeout(6500);p.on('pageerror',e=>errors.push(String(e)));
const reset=async(readOnly=false)=>p.evaluate(async({d,readOnly})=>{const s=Studio.state;s.dirty=false;s.visibility={status:true,lock:true,relative:true,icons:true};await Studio.activateDocument(d,{name:'Test-0.7.4.html',key:'v074-test',readOnly});s.view={x:20,y:20,z:1};s.rightHidden=false;Studio.render()},{d:doc(),readOnly});
const select=async id=>p.evaluate(id=>{const s=Studio.state;s.selected=new Set([id]);s.selectedEdge=null;s.selectedEdges.clear();Studio.render()},id);
async function checkSourceBadge(){
 const block=p.locator('#nodes [data-node=block]'),badge=block.locator('.material-badges'),surface=badge.locator('.source-count');
 const savedPosition=()=>p.evaluate(()=>Studio.state.project.pages[0].nodes.find(n=>n.id==='block').materialBadgePosition);
 await p.evaluate(()=>{
  const s=Studio.state;
  s.project.pages[0].nodes.find(n=>n.id==='block').shape='oval';
  s.view.z=1.25;
  Studio.render();
 });
 const original=await badge.boundingBox(),originalBlock=await block.boundingBox();
 const drag=async()=>{
  const handle=await surface.boundingBox(),x=handle.x+handle.width/2,y=handle.y+handle.height/2;
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x-100,y+125,{steps:10});
 };
 await drag();
 check('The whole source badge follows the grip while dragging at zoom',await badge.evaluate(el=>el.classList.contains('source-badge-moving')));
 await p.keyboard.press('Escape');await p.mouse.up();
 check('Escape restores the badge without writing a position',await savedPosition()===undefined&&Math.abs((await badge.boundingBox()).y-original.y)<1);
 await drag();await p.mouse.up();
 const placed=await badge.boundingBox(),position=await savedPosition();
 check('A source badge can sit outside its locked oval while the block stays put',!!position&&placed.y>originalBlock.y+originalBlock.height&&
  Math.abs(placed.x-original.x+100)<2&&Math.abs(placed.y-original.y-125)<2&&
  JSON.stringify(await block.boundingBox())===JSON.stringify(originalBlock));
 await badge.locator('.source-caption').dblclick();
 check('The repositioned badge still opens the linked sources',await p.getByRole('dialog',{name:'Источники блока'}).isVisible());
 await p.locator('[data-close]').click();
 await p.keyboard.press('Control+z');
 check('A single undo restores the original position',await savedPosition()===undefined);
 await p.keyboard.press('Control+y');
 const toggle=async()=>{await badge.click({button:'right'});await p.locator(await badge.locator('.source-summary-icon').count()?'[data-badge-command=full]':'[data-badge-command=compact]').click();};
 await toggle();
 check('The compact mode shows a single sources icon at the same saved position',await badge.locator('.source-summary-icon').isVisible()&&
  await badge.locator('.source-count').count()===0&&Math.abs((await badge.boundingBox()).x-placed.x)<1&&
  Math.abs((await badge.boundingBox()).y-placed.y)<1);
 await badge.locator('.source-summary-icon').dblclick();
 check('The compact icon opens the same list',await p.getByRole('dialog',{name:'Источники блока'}).isVisible());
 await p.locator('[data-close]').click();
 await toggle();
 check('Expanding restores the detailed badge without changing its position',await badge.locator('.source-count').count()===1&&
  JSON.stringify(await savedPosition())===JSON.stringify(position));
 await toggle();
 await badge.focus();await p.keyboard.press('Shift+ArrowLeft');
 const compactPosition=await savedPosition();
 check('The compact badge can also be moved',compactPosition.x===position.x-20&&compactPosition.y===position.y);
 await p.evaluate(async()=>{
  const data=await Studio.portableProject(),html=await Studio.buildDocumentHTML(data);
  Studio.state.dirty=false;
  await Studio.activateDocument(Studio.parseDocumentText(html),{name:'Sources.html',readOnly:true});
 });
 check('The HTML reader keeps the saved badge position and compact mode',JSON.stringify(await savedPosition())===JSON.stringify(compactPosition)&&
  await badge.locator('.source-summary-icon').isVisible()&&await badge.locator('.source-badge-tools').count()===0);
 await reset();
 const table=p.locator('#nodes [data-node=table]'),tableHeight=(await table.boundingBox()).height;
 await table.locator('.material-badges').focus();await p.keyboard.press('Shift+ArrowDown');
 check('Moving a table badge leaves its table geometry intact',await table.locator('.material-badges.is-floating').isVisible()&&Math.abs((await table.boundingBox()).height-tableHeight)<1);
 await table.locator('.material-badges').click({button:'right'});await p.locator('[data-badge-command=reset]').click();
 check('The block context menu resets the source badge',await table.locator('.material-badges.is-floating').count()===0);
 await badge.click({button:'right'});await p.locator('[data-badge-command=icons]').click();
 await badge.click({button:'right'});await p.locator('[data-badge-command=hidden]').click();
 check('The badge disappears after hiding it for this block',await badge.count()===0);
 await block.locator('.node-label').click({button:'right'});await p.locator('[data-context=show-source-badge]').click();
 check('The block context menu returns a hidden badge in its previous mode',await badge.locator('.source-count').isVisible()&&await badge.evaluate(el=>el.classList.contains('is-icons')));
 await p.evaluate(()=>{Studio.state.visibility.sources=false;Studio.render();});
 await select('block');await p.locator('[data-source-show=block]').click();
 check('Show badge also restores its visibility if the global source layer was off',await badge.isVisible());

 await reset();
 const resize=async(side,dx,dy,cancel=false)=>{
  const box=await badge.locator('[data-source-resize='+side+']').boundingBox();
  const x=box.x+box.width/2,y=box.y+box.height/2;
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+dx,y+dy,{steps:5});
  if(cancel)await p.keyboard.press('Escape');
  await p.mouse.up();
 };
 const initial=await badge.boundingBox();
 await resize('nw',-40,-30,true);
 check('Cancelling a source resize restores the original position and dimensions',JSON.stringify(await badge.boundingBox())===JSON.stringify(initial));
 await resize('w',-30,0);await resize('n',0,-24);
 const stretched=await badge.boundingBox();
 check('Left and top edges resize a source badge while preserving the opposite edges',
  Math.abs(stretched.width-initial.width-30)<1&&Math.abs(stretched.height-initial.height-24)<1&&
  Math.abs(stretched.x+stretched.width-initial.x-initial.width)<1&&Math.abs(stretched.y+stretched.height-initial.y-initial.height)<1);
 await resize('se',16,18);
 const corner=await badge.boundingBox();
 check('The corner adjusts both dimensions without a corner icon',
  Math.abs(corner.width-stretched.width-16)<1&&Math.abs(corner.height-stretched.height-18)<1&&await badge.locator('[data-source-resize] svg').count()===0);
 await reset();
}
async function checkSourceLeader(){
 await reset();
 const block=p.locator('#nodes [data-node=block]'),badge=block.locator('.material-badges'),line=p.locator('[data-source-leader=block] .source-leader-line');
 const model=()=>p.evaluate(()=>{const pg=Studio.state.project.pages[0],node=pg.nodes.find(n=>n.id==='block');return {anchor:node.materialBadgeAnchor,style:node.materialBadgeLineStyle,links:pg.edges.length};});
 const begin=async()=>{await badge.click({button:'right'});await p.locator('[data-badge-command=leader]').click();};
 await p.evaluate(()=>Studio.change(()=>{
  const n=Studio.state.project.pages[0].nodes.find(n=>n.id==='block');
  n.materialBadgeMode='table';n.materialBadgeAnchor={x:1,y:.5};
  n.materialBadgePosition={x:n.w+80,y:0};
 }));
 const port=block.locator('.port[data-port=right]').first();
 await port.hover();
 check('The right port receives pointer events above a source line at the same point',await port.evaluate(el=>{
  const r=el.getBoundingClientRect();
  return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2).closest('.port')===el;
 })&&await p.locator('#source-grips circle,#source-leaders circle').count()===0);
 await reset();
 const before=await model(),box=await block.boundingBox();
 await begin();await p.mouse.move(box.x+box.width*.34,box.y+2);
 await p.keyboard.press('Escape');
 check('Cancelling anchor placement leaves no line or stored point',await line.count()===0&&!(await model()).anchor);
 await begin();await p.mouse.click(box.x+box.width*.34,box.y+2);
 const first=await model();
 check('The source badge attaches to a point between the ports without changing the links',first.links===before.links&&Math.abs(first.anchor.x-.34)<.02&&first.anchor.y<.03&&await line.count()===1);
 check('The attachment has no permanent dot over the connection port',await p.locator('[data-source-leader=block] circle').count()===0);
 await badge.focus();const grab=p.locator('[data-source-anchor=block]'),grip=await grab.boundingBox();
 const x=grip.x+grip.width/2,y=grip.y+grip.height/2;
 await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(box.x+box.width-1,box.y+box.height*.65,{steps:10});await p.mouse.up();
 const moved=await model();
 check('Dragging the anchor moves it from the top to an arbitrary point on the right',moved.anchor.x>.97&&Math.abs(moved.anchor.y-.65)<.03);
 const point=await line.evaluate(el=>{
  const at=el.getPointAtLength(el.getTotalLength()/2);
  const {x,y}=at.matrixTransform(el.getScreenCTM());
  return {x,y};
 });
 await p.mouse.click(point.x,point.y);
 await p.locator('#source-leader-style').selectOption('wire');
 check('The source leader itself opens line settings and can use a smooth path',/ C/.test(await line.getAttribute('d'))&&(await model()).style==='wire');
 const oldLine=await line.getAttribute('d');
 await p.evaluate(()=>{Studio.change(()=>{const n=Studio.state.project.pages[0].nodes.find(n=>n.id==='block');n.w+=100;n.x-=40;});});
 check('The leader follows the block geometry and stays visible after moving',await line.getAttribute('d')!==oldLine);
 await p.evaluate(async()=>{
  const html=await Studio.buildDocumentHTML(await Studio.portableProject());
  await Studio.activateDocument(Studio.parseDocumentText(html),{name:'Sources with leader.html',readOnly:true});
 });
 check('Saved HTML keeps a visible leader, the same anchor, and the smooth style',await line.count()===1&&
  JSON.stringify((await model()).anchor)===JSON.stringify(moved.anchor)&&(await model()).style==='wire');
 await reset();
 await p.evaluate(()=>{Studio.change(()=>{Studio.state.project.pages[0].nodes.find(n=>n.id==='block').shape='oval';});});
 const oval=await block.boundingBox();
 await begin();await p.mouse.click(oval.x+oval.width*.76,oval.y+oval.height*.1);
 const curve=(await model()).anchor;
 check('The anchor follows the actual ellipse outline',Math.abs((curve.x-.5)**2+(curve.y-.5)**2-.25)<.008);
 await badge.click({button:'right'});await p.locator('[data-badge-command=detach-leader]').click();
 check('Removing an anchor leaves the source badge and the original workflow links',await badge.isVisible()&&await line.count()===0&&(await model()).links===before.links);
 await reset();
}
async function checkViewerAndBorders(){
 await p.evaluate(()=>{
  const s=Studio.state,pg=s.project.pages[0];
  for(const id of ['photo','sketch'])s.project.materials.push({id,kind:'image',title:id==='photo'?'Фото':'Эскиз',url:'https://example.invalid/'+id+'.png',version:1});
  pg.nodes.find(n=>n.id==='block').materials=['photo','sketch'];
  pg.nodes.find(n=>n.id==='table').materials=['photo'];
  Studio.render();
 });
 await p.route('https://example.invalid/*.png',route=>route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j02AAAAAASUVORK5CYII=','base64')}));
 const viewer=p.locator('.material-preview');
 const open=async(node,id)=>{
  await p.locator('#nodes [data-node="'+node+'"] .source-count[data-material-id="'+id+'"]').click();
  await viewer.locator('.viewer-img').waitFor();
  return viewer.boundingBox();
 };
 const resize=async(...keys)=>{
  await viewer.locator('.dialog-size-grip').focus();
  for(const key of keys)await p.keyboard.press(key);
  const box=await viewer.boundingBox();await p.keyboard.press('Escape');return box;
 };
 const sameSize=(a,b)=>a.width===b.width&&a.height===b.height;
 const initial=await open('block','photo'),photo=await resize('ArrowLeft','ArrowUp');
 const fresh=await open('block','sketch'),sketch=await resize('ArrowUp','ArrowUp');
 const restoredSketch=await open('block','sketch');await p.keyboard.press('Escape');
 check('Each source in a block recalls its own preview size',sameSize(initial,fresh)&&photo.width<initial.width&&sketch.height<photo.height&&sameSize(restoredSketch,sketch));
 const shared=await open('table','photo');await p.keyboard.press('Escape');
 await p.evaluate(()=>Studio.registry());await p.locator('[data-mopen="photo"]').click();await viewer.locator('.viewer-img').waitFor();
 check('The same source recalls its size from another block and from the materials registry',sameSize(shared,photo)&&sameSize(await viewer.boundingBox(),photo));
 await p.keyboard.press('Escape');await p.locator('.registry').waitFor();await p.keyboard.press('Escape');
 await p.locator('[data-action=visibility-menu]').click();await p.locator('#visibility-sources').uncheck();
 check('The view setting hides source badges across the sheet',await p.locator('#nodes .material-badges').count()===0);
 await p.locator('#visibility-sources').check();await p.locator('[data-action=visibility-menu]').click();
 await select('block');
 const appearance=p.locator('[data-section$=":appearance"]');if(!await appearance.evaluate(el=>el.open))await appearance.locator('summary').click();
 await p.locator('#node-border-style').selectOption('dashed');await p.locator('#node-border-width').fill('4');await p.locator('#node-border-width').press('Tab');
 check('Block border style and width apply to the canvas',await p.locator('#nodes [data-node=block]').evaluate(el=>getComputedStyle(el).borderTopStyle==='dashed'&&getComputedStyle(el).borderTopWidth==='4px'));
 await p.evaluate(()=>{Studio.state.project.pages[0].nodes.find(n=>n.id==='block').shape='oval';Studio.render();});
 check('An ellipse renders its configured outline',await p.locator('#nodes [data-node=block] ellipse').first().evaluate(el=>getComputedStyle(el).strokeWidth==='4px'&&getComputedStyle(el).strokeDasharray!=='none'));
 await p.evaluate(()=>{const n=Studio.state.project.pages[0].nodes.find(n=>n.id==='block');n.customBlock=Studio.Core.clone(Studio.Core.blockExamples[0]);n.stroke='#9a2451';Studio.render();});
 check('A custom polygon uses the configured width, dashes and color',await p.locator('#nodes [data-node=block] .block-outline polygon').evaluate(el=>{const style=getComputedStyle(el);return style.strokeWidth==='4px'&&style.strokeDasharray!=='none'&&style.stroke==='rgb(154, 36, 81)';}));
 await reset();
}
async function checkDialogClose(){
 const cancel=p.locator('.modal').getByRole('button',{name:'Отмена',exact:true});
 const close=p.locator('.modal [data-close]');
 await select('block');await p.locator('#node-type').click();
 check('The block type dialog has one close control',await cancel.count()===0&&await close.count()===1);
 await p.locator('[data-block-kind=decision]').click();await close.click();
 check('Closing the type dialog leaves the unsubmitted selection unapplied',await p.evaluate(()=>Studio.state.project.pages[0].nodes.find(n=>n.id==='block').type)==='block');
 await p.evaluate(()=>Studio.registry());
 await p.locator('#material-new-link').click();
 check('The material editor uses the shared close control',await cancel.count()===0&&await close.count()===1);
 await close.click();
 await p.locator('[data-mdelete=web]').click();
 check('Confirmation offers its action and the shared close control',await cancel.count()===0&&await close.count()===1&&await p.locator('#yes-confirm').isVisible());
 await close.click();
 check('Closing confirmation returns to the registry and keeps the material',await p.locator('[data-registry-id=web]').isVisible());
 await close.click();
}
async function checkOneTimeMovement(){
 await reset();
 await p.evaluate(()=>{
  const {state:s,Core:C}=Studio,pg=s.project.pages[0];
  const create=(id,x,w=125)=>({id,type:'block',title:id,x,y:260,w,h:65,relativeLock:true,materials:[],icons:[]});
  const junction=C.junctionNode(320,292.5,'join');
  pg.nodes=[create('start',110),junction,{...create('next',440),relativeLock:false},create('end',690)];
  pg.edges=[['start','join'],['join','next'],['next','end']].map(([source,target],i)=>({id:'step-'+i,source,target,sourcePort:'right',targetPort:'left',arrow:true}));
  s.view={x:20,y:60,z:1};s.compact=false;s.chrome.commands=true;
  s.editModes.moveChain=true;Studio.render();
 });
 const block=p.locator('#nodes [data-node=start] .node-label');
 const notice=p.locator('#move-command'),positions=()=>p.evaluate(()=>Studio.state.project.pages[0].nodes.map(n=>n.y));
 const initial=await positions(),options=await p.evaluate(()=>JSON.stringify(Studio.state.editModes));
 const begin=async(mode='selection')=>{
  await block.click({button:'right'});await p.locator('[data-context=move-once]').click();
  await notice.locator('[data-move-scope='+mode+']').click();
 };
 const drag=async dy=>{
  const box=await block.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
  await p.keyboard.down('Alt');await p.mouse.move(x,y);await p.mouse.down();
  await p.mouse.move(x,y+dy,{steps:6});await p.keyboard.up('Alt');
 };
 await begin();check('An explicit movement command opens at the top even with prompts off',await notice.isVisible());
 await drag(36);await p.keyboard.press('Escape');await p.mouse.up();
 check('Cancelling a preview keeps all original coordinates',JSON.stringify(await positions())===JSON.stringify(initial)&&await notice.isHidden());
 await begin();await drag(32);await p.mouse.up();
 check('Selection-only movement overrides saved chain settings for one gesture',
  (await positions()).every((y,i)=>Math.abs(y-initial[i]-(i===0?32:0))<1)&&await notice.isHidden());
 await p.keyboard.press('Control+z');
 check('Undo reverts the entire movement in one step',JSON.stringify(await positions())===JSON.stringify(initial));
 await begin('neighbors');await drag(-30);await p.mouse.up();
 check('Neighbors extend across a junction to one block and stop before its child',
  (await positions()).every((y,i)=>Math.abs(y-initial[i]-(i<3?-30:0))<1));
 await p.keyboard.press('Control+z');
 await begin('chain');await drag(25);await p.mouse.up();
 check('Chain mode moves across disabled relative locks without modifying them',
  (await positions()).every((y,i)=>Math.abs(y-initial[i]-25)<1)&&await p.evaluate(options=>
   !Studio.state.project.pages[0].nodes[2].relativeLock&&JSON.stringify(Studio.state.editModes)===options,options));
 await p.keyboard.press('Control+z');
 await begin();await p.keyboard.press('Shift+ArrowUp');
 check('Arrow keys can complete a one-time movement with its chosen scope',
  (await positions()).every((y,i)=>Math.abs(y-initial[i]-(i===0?-10:0))<1)&&await notice.isHidden());
 await p.evaluate(()=>{Studio.state.chrome.commands=false;Studio.state.editModes.moveChain=false;});
 await reset();
}
async function checkInspectorControls(){
 const toggle=p.locator('#top-actions [data-action=inspector-panels]'),menu=p.locator('#inspector-panels-menu');
 const panel=p.locator('#right-panel'),handle=p.locator('#inspector-resize');
 const tab=id=>p.locator(`#inspector-tab-${id}`),option=id=>menu.locator(`[data-show-inspector-panel=${id}]`);
 const panelTitle=()=>panel.locator('.inspector-head span').innerText();
 const resize=async delta=>{
  const box=await handle.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+delta,y,{steps:5});await p.mouse.up();
 };
 await toggle.click();
 check('The Panels menu lists tools and the three inspector panels and respects the project feature',
  await menu.locator('[data-show-inspector-panel]').count()===3&&await menu.locator('[data-show-toolrail]').isChecked()&&await option('readiness').isDisabled());
 await toggle.click();await menu.waitFor({state:'hidden'});
 await p.evaluate(()=>Studio.change(()=>Studio.state.project.settings={features:{development:true}}));
 await tab('readiness').click();
 await panel.locator('#inspector-close').click();
 check('The close button hides only the active panel',await tab('readiness').isHidden()&&await panelTitle()==='Свойства'&&await tab('animation').isVisible());
 await toggle.click();await option('readiness').check();
 check('Reopening a panel selects it immediately',await tab('readiness').isVisible()&&await panelTitle()==='Готовность');
 await option('properties').uncheck();await option('animation').uncheck();await option('readiness').uncheck();
 check('The workspace expands when all panels are closed',await panel.isHidden()&&await handle.isHidden());
 await p.keyboard.press('Escape');
 await p.locator('#inspector-toggle').click();await option('properties').check();await p.keyboard.press('Escape');
 const before=await panel.boundingBox(),stageWidth=(await p.locator('#stage').boundingBox()).width;
 await resize(-90);
 check('Widening the inspector reserves the same space from the canvas',Math.abs((await panel.boundingBox()).width-before.width-90)<2&&Math.abs((await p.locator('#stage').boundingBox()).width-stageWidth+90)<2);
 await p.waitForTimeout(100);
 await p.reload();await p.waitForSelector('#home-new');await reset();
 check('Panel width and individual visibility survive restart',Math.abs((await panel.boundingBox()).width-before.width-90)<2&&await tab('animation').isHidden());
 await p.setViewportSize({width:520,height:730});await resize(100);
 const narrow=await panel.boundingBox();
 check('The inspector remains resizable on a narrow screen',narrow.x>0&&narrow.width<before.width+30&&narrow.x+narrow.width<=521);
 await select('block');
 const categories=panel.locator('#inspector-categories'),fold=panel.locator('#inspector-fold'),section=panel.locator('[data-section-id=appearance]');
 check('Property groups start with appearance and end at protection and deletion',
  (await panel.locator('.property-group h3').allTextContents()).join(' / ')==='Внешний вид / Данные / Связи и поведение / Служебное'&&
  await panel.locator('#inspector > :last-child [data-action=delete]').count()===1);
 await fold.click();
 check('One control collapses every visible property category',await panel.locator('details[open]').count()===0);
 await fold.click();
 check('The same control expands every visible property category',await panel.locator('details:not([open])').count()===0);
 await categories.click();
 await p.locator('[data-inspector-category=appearance]').uncheck();
 check('Category visibility hides a section and leaves the other controls visible',await section.isHidden()&&
  await panel.locator('[data-section-id=text]').isVisible()&&await categories.evaluate(el=>el.classList.contains('is-filtered')));
 await p.keyboard.press('Escape');
 await select('decision');await select('block');
 check('Temporary category visibility survives changing the selection',await section.isHidden());
 await categories.click();await p.locator('[data-inspector-category-reset]').click();await p.keyboard.press('Escape');
 check('Showing all categories restores the section with its previous expansion',await section.isVisible()&&await section.evaluate(el=>el.open));
 await p.setViewportSize({width:1500,height:950});
 await handle.dblclick();await toggle.click();await option('animation').check();
 await p.keyboard.press('Escape');await reset();
}
try{await p.goto('file:///'+B.replaceAll('\\','/')+'/Pipeline-Studio.html');await p.waitForSelector('#home-new');await reset();await select('decision');const first=await p.locator('[data-node=decision]').boundingBox();await p.locator('#node-locked').check();const fixed=await p.locator('[data-node=decision]').boundingBox();check('Locking an automatic decision preserves its fitted dimensions',Math.abs(first.width-fixed.width)<1&&Math.abs(first.height-fixed.height)<1);
const pos=await p.evaluate(()=>{const n=Studio.state.project.pages[0].nodes[1];return [n.x,n.y]});await p.evaluate(()=>Studio.nudge('ArrowRight',20));check('Absolute lock still blocks manual movement',JSON.stringify(await p.evaluate(()=>{const n=Studio.state.project.pages[0].nodes[1];return [n.x,n.y]}))===JSON.stringify(pos));
await p.evaluate(()=>Studio.change(()=>Studio.state.project.pages[0].nodes[1].title='Текст условия значительно длиннее исходного текста и должен свободно помещаться в ромбе при включённой фиксации'));const grown=await p.locator('[data-node=decision]').boundingBox();check('Editing a locked decision keeps proportional text autofit active',grown.width>fixed.width&&grown.height>fixed.height&&Math.abs(grown.width/grown.height-1.6)<.02);
check('Autosized locked connection remains attached to the measured decision port',await p.evaluate(()=>{const s=Studio.state,d=s.display,n=d.nodes.find(n=>n.id==='decision'),r=Studio.Core.edgePath(d.edges[0],new Map(d.nodes.map(n=>[n.id,n])));return Math.abs(r.points.at(-1).x-n.x)<.01&&Math.abs(r.points.at(-1).y-n.y-n.h/2)<.01}));
check('All node types place lock and relative marks together above their left edge',await p.evaluate(()=>['table','decision','block'].every(id=>{const n=document.querySelector('[data-node="'+id+'"]'),marks=[...n.querySelectorAll('.node-state-icons>span')].map(el=>el.getBoundingClientRect()),b=n.getBoundingClientRect();return marks.length===2&&Math.abs(marks[0].top-marks[1].top)<1&&marks[0].bottom<b.top&&marks[0].left>=b.left&&marks[0].left-b.left<8})));await p.screenshot({path:path.join(B,'qa/v074-status-marks.png')});
const before=await p.evaluate(()=>JSON.stringify(Studio.state.project));await p.locator('#dock [data-action=visibility-menu]').click();await p.locator('#visibility-status').uncheck();check('Visibility switch hides every state row without changing document data',await p.locator('.node-state-icons').count()===0&&await p.evaluate(()=>JSON.stringify(Studio.state.project))===before);await p.locator('#visibility-status').check();await p.locator('#visibility-lock').uncheck();check('Individual visibility switches can keep relative marks while hiding locks',await p.locator('#nodes .node-lock').count()===0&&await p.locator('#nodes .relative-badge').count()===3);await p.locator('#visibility-icons').uncheck();check('Attached block icons can be hidden independently',await p.locator('#nodes .icon-object').count()===0);await p.waitForTimeout(100);await p.reload();await p.waitForSelector('#home-new');await p.evaluate(async d=>{await Studio.activateDocument(d,{name:'Test-0.7.4.html',key:'v074-test'});Studio.render()},doc());check('Visibility preferences survive application restart',await p.locator('#nodes .node-lock').count()===0&&await p.locator('#nodes .icon-object').count()===0&&await p.locator('#nodes .relative-badge').count()===3);
await reset();await p.evaluate(()=>Studio.showNodeMaterials(Studio.state.project.pages[0].nodes[2]));check('Source window uses a short fixed heading and shows the full block text below',await p.locator('.modal-head h2').innerText()==='Источники блока'&&await p.locator('.sources-context').innerText().then(t=>t.includes('Дополнительное пояснение без обрезания.'))&&await p.locator('.modal-head h2').evaluate(el=>el.scrollHeight<=el.clientHeight+1));check('Long source titles wrap fully without a truncated chip',await p.locator('.sources-list .file-chip-name').evaluate(el=>getComputedStyle(el).whiteSpace==='normal'&&el.scrollWidth<=el.clientWidth+1&&el.innerText.endsWith('Дополнительное пояснение без обрезания.')));const initial=await p.locator('.sources-dialog').boundingBox(),grip=await p.locator('.dialog-size-grip').boundingBox();await p.mouse.move(grip.x+5,grip.y+5);await p.mouse.down();await p.mouse.move(grip.x+140,grip.y+100,{steps:7});await p.mouse.up();const expanded=await p.locator('.sources-dialog').boundingBox();check('Source window can be resized in both dimensions',expanded.width>initial.width+100&&expanded.height>initial.height+60);await p.screenshot({path:path.join(B,'qa/v074-sources.png')});await p.locator('[data-close]').click();await p.evaluate(()=>Studio.showNodeMaterials(Studio.state.project.pages[0].nodes[2]));const restored=await p.locator('.sources-dialog').boundingBox();check('Source window remembers its chosen dimensions',Math.abs(restored.width-expanded.width)<2&&Math.abs(restored.height-expanded.height)<2);await p.locator('.dialog-size-grip').focus();await p.keyboard.press('ArrowRight');check('Resize grip supports keyboard adjustment',Math.abs((await p.locator('.sources-dialog').boundingBox()).width-restored.width-20)<2);await p.locator('[data-close]').click();
await p.evaluate(()=>Studio.registry());check('Material registry provides a delete button for each source',await p.locator('[data-mdelete]').count()===2);await p.locator('[data-mdelete=web]').click();check('Deletion confirmation describes bindings and preserves file contents',await p.locator('.modal-content').innerText().then(t=>t.includes('Привязки будут убраны')&&t.includes('Файлы на диске сохраняются')));await p.locator('#yes-confirm').click();check('Deleting a source clears table and block bindings while preserving text and other sources',await p.evaluate(()=>{const s=Studio.state,t=s.project.pages[0].nodes[0],c=t.table.cells[0][0];return s.project.materials.length===1&&c.html==='Текст ссылки и <a data-open-material="keep">другой</a>'&&c.text==='Текст ячейки'&&c.materials.join()==='keep'&&!c.sourceOptions.web&&s.project.pages[0].nodes[2].materials.length===0&&t.materials.length===0}));await p.locator('[data-close]').click();await p.keyboard.press('Control+z');check('Ctrl+Z restores a deleted registry record and all its original bindings',await p.evaluate(()=>{const s=Studio.state,c=s.project.pages[0].nodes[0].table.cells[0][0];return s.project.materials.some(m=>m.id==='web')&&c.materials.includes('web')&&c.html.includes('data-open-material="web"')&&!s.project.deletedMaterials?.length}));await p.keyboard.press('Control+y');await p.evaluate(()=>Studio.save());await p.evaluate(()=>Studio.home());await p.locator('[data-recent="v074-test"]').click();await p.waitForSelector('#stage');check('Saved draft does not resurrect a deleted source on reopening',await p.evaluate(()=>!Studio.state.project.materials.some(m=>m.id==='web')));
await reset();await checkSourceBadge();await checkSourceLeader();await checkViewerAndBorders();await checkDialogClose();await checkOneTimeMovement();await checkInspectorControls();await p.locator('#top-actions [data-action=menu]').click();
check('The settings menu is the main toolbar route to reconnect the materials folder',await p.locator('#top-actions [data-action=bind-folder]').count()===0&&await p.locator('.document-command[data-action=bind-folder]').isVisible());
await p.locator('.modal-overlay').click({position:{x:4,y:4}});
check('Clicking the backdrop keeps the document menu open',await p.locator('.document-command[data-action=bind-folder]').isVisible());
await p.keyboard.press('Escape');await p.locator('.modal-overlay').waitFor({state:'hidden'});
await p.locator('#top-actions [data-action=menu]').click();
check('Document commands have icons and descriptive hover help',await p.locator('.document-command').evaluateAll(els=>els.length>=12&&els.every(el=>el.querySelector('svg')&&el.title.length>15)));check('Document menu uses compact rows and fits without scrolling at desktop size',await p.locator('.modal-content').evaluate(el=>el.scrollHeight<=el.clientHeight+1)&&await p.locator('.document-command').first().evaluate(el=>el.getBoundingClientRect().height<=44));await p.screenshot({path:path.join(B,'qa/v074-document-menu.png')});await p.locator('[data-action=rename-project]').click();await p.locator('#dialog-input').fill('Правка до закрытия');await p.locator('#dialog-save').click();await p.evaluate(()=>Studio.projectMenu());await p.locator('[data-action=close-project]').click();await p.waitForSelector('#home-new');check('Close project returns to the start screen and clears editing selection',await p.evaluate(()=>Studio.state.home&&Studio.state.selected.size===0));await p.locator('[data-recent="v074-test"]').click();await p.waitForSelector('#stage');check('Closing a dirty project preserves its latest edit in the recent document',await p.evaluate(()=>Studio.state.project.title)==='Правка до закрытия');
await reset();await p.evaluate(()=>{const s=Studio.state;s.server=true;Studio.change(()=>s.project.title='Правка с ошибкой сохранения');window.savedFetch=window.fetch;window.fetch=async()=>new Response(JSON.stringify({error:'Test save failure'}),{status:500,headers:{'Content-Type':'application/json'}})});const failure=await p.evaluate(async()=>{try{await Studio.closeProject();return false}catch{return !Studio.state.home&&Studio.state.dirty&&Studio.state.project.title==='Правка с ошибкой сохранения'}finally{window.fetch=window.savedFetch;Studio.state.server=false;Studio.state.dirty=false}});check('Failed autosave keeps the project open and its edit intact',failure);await reset(true);check('Reader can inspect layout state capsules',await p.locator('.node-state-icons').count()>0);await p.evaluate(()=>Studio.registry());check('Reader material registry has no source deletion commands',await p.locator('[data-mdelete]').count()===0);await p.locator('[data-close]').click();await p.evaluate(()=>Studio.projectMenu());check('Reader document menu offers project close without editing commands',await p.locator('[data-action=close-project]').count()===1&&await p.locator('[data-action=rename-project]').count()===0);await p.locator('[data-action=close-project]').click();await p.waitForSelector('#home-new');check('Reader can close a project and return home',await p.evaluate(()=>Studio.state.home));check('New workflows produce no JavaScript errors',errors.length===0);
}catch(e){await p.screenshot({path:path.join(B,'qa/v074-failure.png')});console.log('FAILURE STATE',await p.evaluate(()=>({home:Studio.state.home,body:document.body.innerText.slice(-1500)})));throw e;}finally{fs.writeFileSync(path.join(B,'qa/browser-v074.json'),JSON.stringify({checks,errors,chromium:browser.version()},null,2));await browser.close()}
console.log('TOTAL',checks.length);
})().catch(e=>{console.error(e);process.exitCode=1});
