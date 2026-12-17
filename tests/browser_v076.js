'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {playwright:pw,launchOptions}=require('./browser_runtime');
const B=path.resolve(__dirname,'..'),checks=[],errors=[],check=(name,ok)=>{assert.ok(ok,name);checks.push(name);console.log('PASS',name)};
const n=(id,x,y,extra={})=>({id,title:id,type:'block',x,y,w:120,h:60,fontSize:14,relativeLock:true,materials:[],icons:[],...extra});
const e=(id,source,target,extra={})=>({id,source,target,sourcePort:'right',targetPort:'left',arrow:true,label:'',...extra});
const fixture=()=>({id:'v076',format:'pipeline-studio',schemaVersion:6,title:'Проверка 0.7.6',revision:0,materials:[],viewState:{compact:false},pages:[{id:'p',title:'Лист',collapseMode:'nodes',nodes:[n('vk',100,180,{title:'ВК 💧'}),n('ov',100,350,{title:'ОВ 💨'}),n('drawings',400,90,{title:'Список видов чертежей',type:'table',w:210,table:{widths:[210],heights:[36],autoSize:false,cells:[[{text:'Принципиальные схемы'}]]}}),n('volumes',400,350,{title:'Вывод объёмов',type:'table',w:210,table:{widths:[210],heights:[36,36,36],autoSize:false,cells:[[{text:'Угловые спецификации'}],[{text:'СО'}],[{text:'ВР'}]]}}),n('draw-output',720,100,{type:'decision'}),n('volume-output',720,410,{type:'decision'}),n('other-a',100,650),n('other-b',400,650)],edges:[e('a','vk','drawings',{bus:'comb',label:'Ветка',labelCentered:true}),e('b','ov','drawings',{bus:'comb'}),e('c','vk','volumes',{bus:'comb'}),e('d','drawings','draw-output'),e('v','volumes','volume-output'),e('other','other-a','other-b')],buses:[{id:'comb',mode:'free',orientation:'vertical',symmetry:false,alignGap:64}],groups:[],drawings:[],layoutOptions:{autoSpace:false,busSymmetry:false}}]});
(async()=>{const browser=await pw.chromium.launch(launchOptions),p=await browser.newPage({viewport:{width:1800,height:1050}});p.setDefaultTimeout(6500);p.on('pageerror',e=>errors.push(e.message));
const reset=async()=>p.evaluate(async d=>{await Studio.activateDocument(d,{name:'Opened.html',key:'v076-tests'});const s=Studio.state;s.compact=false;s.view={x:20,y:20,z:.8};s.tool='select';Studio.render()},fixture());
const combSelected=()=>p.evaluate(()=>{const s=Studio.state;return s.selectedBus==='comb'&&s.selectedBuses.has('comb')&&s.selectedEdge===null&&s.selectedEdges.size===0});
const hit=async(id,shift=false)=>p.locator(`.edge-hit[data-edge=${id}]`).dispatchEvent('pointerdown',{button:0,shiftKey:shift});
try{await p.goto('file:///'+B.replaceAll('\\','/')+'/Pipeline-Studio.html');await p.waitForSelector('#home-new');
check('Start screen opens Studio and draw.io documents without project-folder navigation',await p.locator('.home-actions button').count()===2&&await p.locator('#home-open').innerText().then(t=>t.includes('Открыть схему')&&t.includes('HTML')&&t.includes('draw.io'))&&await p.locator('#home-folder').count()===0&&await p.evaluate(()=>Studio.openProjectFolder===undefined));
await reset();await hit('a');check('Clicking a comb member selects the comb as one object',await combSelected());
check('Symmetry is a separate comb section',await p.locator('[data-section="bus:bus-symmetry"] #bus-auto-align').count()===1&&await p.locator('[data-section="bus:bus-geometry"] #bus-auto-align').count()===0);
check('A selected comb has a spine handle and no individual branch segment grips',await p.locator('[data-bus-handle=comb]').count()===1&&await p.locator('[data-segment-edge=a]').count()===0);
await p.locator('#stage').click({position:{x:1200,y:140}});
check('Clearing a comb removes both its spine handle and port highlights',!await combSelected()&&await p.locator('#edges .bus-handle,#nodes .common-port,#nodes .branch-port').count()===0);
await hit('a');
await p.locator('#bus-auto-align').check();check('Enabling symmetry equalizes actual upper and lower port shoulders',await p.evaluate(()=>{const s=Studio.state,C=Studio.Core,ns=new Map(s.display.nodes.map(n=>[n.id,n])),a=C.endpoint(ns.get('vk'),'right'),b=C.endpoint(ns.get('ov'),'right'),t=C.endpoint(ns.get('drawings'),'left'),u=C.endpoint(ns.get('volumes'),'left');return Math.abs(a.y-t.y-(u.y-b.y))<.01}));
check('Symmetry carries only each table continuation',await p.evaluate(()=>{const s=Studio.state,ns=new Map(s.display.nodes.map(n=>[n.id,n])),raw=new Map(s.project.pages[0].nodes.map(n=>[n.id,n]));return ['drawings','volumes'].every(id=>{const child=id==='drawings'?'draw-output':'volume-output';return Math.abs(ns.get(id).y-raw.get(id).y-(ns.get(child).y-raw.get(child).y))<.01})}));
await p.screenshot({path:path.join(B,'qa/v076-comb.png')});const beforeOff=await p.evaluate(()=>Studio.state.display.nodes.map(n=>[n.id,n.x,n.y]));await p.locator('#bus-auto-align').uncheck();check('Turning symmetry off keeps the visible geometry',await p.evaluate(before=>before.every(([id,x,y])=>{const n=Studio.state.display.nodes.find(n=>n.id===id);return Math.abs(n.x-x)<.01&&Math.abs(n.y-y)<.01}),beforeOff));
await hit('c');check('Another branch retains whole-comb selection',await combSelected());await p.locator('[data-edge=a].edge-label').dispatchEvent('pointerdown',{button:0});check('Clicking the branch label also selects its whole comb',await combSelected());await p.locator('.edge-hit[data-edge=b]').dispatchEvent('dblclick',{button:0});check('Double-click cannot edit a single member route inside the comb',await combSelected()&&await p.locator('.modal').count()===0);
await p.locator('.edge-hit[data-edge=a]').dispatchEvent('contextmenu',{button:2,clientX:500,clientY:500});check('Comb member context menu offers comb operations',await combSelected()&&await p.locator('[data-context=dissolve-bus]').count()===1&&await p.locator('[data-context=route-add]').count()===0);await p.locator('#canvas-context').evaluate(el=>el.remove());
await hit('other',true);check('Shift-selection preserves the comb plus a separate connection',await p.evaluate(()=>{const s=Studio.state;return s.selectedBuses.has('comb')&&s.selectedEdges.size===1&&s.selectedEdges.has('other')}));await hit('c',true);check('Shift-click removes the entire comb from the mixed selection',await p.evaluate(()=>{const s=Studio.state;return !s.selectedBus&&!s.selectedBuses.size&&s.selectedEdges.has('other')}));
await reset();await p.evaluate(()=>Studio.state.readOnly=true);await hit('b');check('Reader mode selects a comb member as the whole comb',await combSelected());check('Reader mode exposes no comb editing fields or handles',await p.locator('#bus-auto-align').count()===0&&await p.locator('[data-bus-handle=comb]').count()===0);const edgesBefore=await p.evaluate(()=>Studio.state.project.pages[0].edges.length);await p.keyboard.press('Delete');check('Reader selection cannot delete the comb or its members',await p.evaluate(()=>Studio.state.project.pages[0].edges.length)===edgesBefore);
await reset();await p.evaluate(()=>{
 const pg=Studio.state.project.pages[0];
 Object.assign(pg.buses[0],{mode:'out',hub:'vk',port:'right',offset:70});
 delete pg.edges.find(edge=>edge.id==='b').bus;
 Studio.render();
});await hit('a');
const commonHandle=p.locator('[data-bus-handle=comb]');
const combGeometry=()=>p.evaluate(()=>({
 offset:Studio.state.project.pages[0].buses[0].offset,axis:Studio.state.bundle.buses[0].axis,history:Studio.state.history.length
}));
const originalComb=await combGeometry();
const pullHandle=async()=>{
 const box=await commonHandle.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
 await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+24,y,{steps:5});await p.evaluate(()=>new Promise(requestAnimationFrame));
};
await pullHandle();
const previewComb=await combGeometry();
check('Dragging a comb with a shared port previews its spine without changing the saved offset',
 previewComb.axis>originalComb.axis+20&&previewComb.offset===originalComb.offset&&previewComb.history===0);
await p.keyboard.press('Escape');await p.mouse.up();
check('Escape restores the shared-port comb exactly',JSON.stringify(await combGeometry())===JSON.stringify(originalComb));
await pullHandle();await p.mouse.up();
const committedComb=await combGeometry();
check('Releasing the comb handle records one change to its offset',
 Math.abs(committedComb.offset-100)<1&&committedComb.history===1);
await reset();await p.evaluate(()=>{const s=Studio.state,pg=s.project.pages[0];pg.layoutOptions.autoSpace=true;s.selected=new Set(['drawings']);Studio.render()});const independent=await p.evaluate(()=>{const s=Studio.state,n=s.display.nodes.find(n=>n.id==='volume-output');return [n.x,n.y]});await p.evaluate(()=>Studio.nudge('ArrowDown',20));check('Nudging the drawing-list branch preserves the independent volumes output',await p.evaluate(([x,y])=>{const n=Studio.state.display.nodes.find(n=>n.id==='volume-output');return n.x===x&&n.y===y},independent));
const center=await p.evaluate(()=>{const s=Studio.state,n=s.display.nodes.find(n=>n.id==='draw-output'),r=document.querySelector('#stage').getBoundingClientRect();return {x:r.x+s.view.x+(n.x+n.w/2)*s.view.z,y:r.y+s.view.y+(n.y+n.h/2)*s.view.z}});await p.mouse.move(center.x,center.y);await p.mouse.down();await p.mouse.move(center.x+25,center.y+20,{steps:6});await p.mouse.up();check('Pointer drag with compaction off preserves the independent condition block',await p.evaluate(([x,y])=>{const n=Studio.state.display.nodes.find(n=>n.id==='volume-output');return n.x===x&&n.y===y&&!Studio.state.compact},independent));
await p.evaluate(async()=>{const d=Studio.document;d.path='D:/Документы/Проект/Очень длинная папка/Opened.html';await Studio.save();await Studio.home()});check('Recent document exposes its known path in a wrapping line',await p.locator('.recent-info').first().innerText().then(t=>t.includes('Путь: D:/Документы/Проект/Очень длинная папка/Opened.html'))&&await p.locator('.recent-path').first().evaluate(el=>getComputedStyle(el).whiteSpace)==='normal');await p.screenshot({path:path.join(B,'qa/v076-home.png')});
await reset();await p.evaluate(async()=>{Studio.document.path='';Studio.state.dirty=true;await Studio.save();await Studio.home()});check('An unknown absolute path is explained without inventing a folder',await p.locator('.recent-info').allInnerTexts().then(ts=>ts.some(t=>t.includes('Opened.html · полный путь недоступен браузеру'))));
await reset();await p.evaluate(()=>{const d=Studio.document;d.path='D:/Документы/Opened.html';d.handle={kind:'file',name:'Opened.html'};window.showDirectoryPicker=async()=>({name:'Материалы',resolve:async()=>null,async *entries(){}})});await p.evaluate(()=>Studio.bindFolder());check('Binding a materials folder does not change the document to a fabricated path',await p.evaluate(()=>Studio.document.path)==='D:/Документы/Opened.html');
check('New workflows produce no browser JavaScript errors',errors.length===0);
}catch(e){console.log('RECENT',await p.locator('.recent-info').allInnerTexts());await p.screenshot({path:path.join(B,'qa/v076-failure.png')});throw e}finally{fs.mkdirSync(path.join(B,'qa'),{recursive:true});fs.writeFileSync(path.join(B,'qa/browser-v076.json'),JSON.stringify({checks,errors,chromium:browser.version()},null,2));await browser.close()}console.log('TOTAL',checks.length);
})().catch(e=>{console.error(e);process.exitCode=1});
