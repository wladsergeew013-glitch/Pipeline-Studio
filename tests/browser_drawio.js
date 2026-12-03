'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {deflateRawSync}=require('node:zlib'),{pathToFileURL}=require('node:url');
const {playwright,launchOptions,desktopExecutable}=require('./browser_runtime');
const desktop=process.argv.includes('--desktop');
const graph=cells=>'<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'+cells+'</root></mxGraphModel>';
const vertex=(id,parent,style,value,x,y,w,h)=>`<mxCell id="${id}" parent="${parent}" vertex="1" style="${style}" value="${value}"><mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/></mxCell>`;
const first=graph(
 '<mxCell id="edge" parent="1" edge="1" source="one" target="two" style="edgeStyle=orthogonalEdgeStyle;exitX=1;exitY=0.25;entryX=0;entryY=0.5;strokeColor=#248371;dashed=1"><mxGeometry relative="1" as="geometry"><Array as="points"><mxPoint x="250" y="110"/></Array></mxGeometry></mxCell>'+
 vertex('caption','edge','edgeLabel;html=1','Да',0,0,20,10)+
 '<object id="one" label="Пуск&lt;br&gt;процесса" link="data:page/id,second">'+vertex('nested','group','ellipse;html=1;fillColor=#ffcc33','','15','25',120,70)+'</object>'+
 vertex('two','group','rhombus','Принять?',240,25,90,90)+vertex('group','1','swimlane','Проверка',50,100,430,190)+
 vertex('tab','1','shape=table','Параметры',40,370,200,75)+vertex('row','tab','shape=tableRow','',0,0,200,34)+
 vertex('a','row','','Размер',0,0,80,34)+vertex('b','row','','Значение',80,0,120,34)
);
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j02AAAAAASUVORK5CYII=';
const second=graph(vertex('one','1','rounded=1','Готово',5,20,140,60)+
 vertex('tri','1','triangle;direction=west','',200,20,90,60)+vertex('pic','1','shape=image;image=data:image/png;base64,'+png+';','',300,20,80,40)+
 vertex('stencil','1','shape=mxgraph.external.icon','Сервис',420,20,80,60)+
 '<mxCell id="line" parent="1" edge="1" style="endArrow=none"><mxGeometry as="geometry"><mxPoint x="20" y="20" as="sourcePoint"/><mxPoint x="190" y="30" as="targetPoint"/></mxGeometry></mxCell>');
const packed=deflateRawSync(Buffer.from(encodeURIComponent(second))).toString('base64');
const diagram='<mxfile><diagram id="first" name="Основной">'+first+'</diagram><diagram id="second" name="Итог">'+packed+'</diagram></mxfile>';
(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-drawio-')),source=path.join(dir,'Процесс.drawio'),target=path.join(dir,'Рабочая схема.html');
 await fs.writeFile(source,diagram);
 const app=desktop?await playwright._electron.launch({executablePath:desktopExecutable,args:['--studio-test-profile',path.join(dir,'profile'),'--studio-no-register','--studio-hidden']}):await playwright.chromium.launch(launchOptions);
 try{
  const p=desktop?await app.firstWindow():await app.newPage();
  const errors=[];p.on('pageerror',err=>errors.push(err.message));
  if(!desktop){await p.addInitScript(()=>{window.showOpenFilePicker=undefined;});await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);}
  else await app.evaluate(({dialog},{source,target})=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]});dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},{source,target});
  const select=async(button,file)=>{
   if(desktop){await app.evaluate(({dialog},f)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[f]});},file);await button.click();}
   else{const [chooser]=await Promise.all([p.waitForEvent('filechooser'),button.click()]);await chooser.setFiles(file);}
  };
  await select(p.locator('#home-open'),source);await p.locator('#stage').waitFor();
  const imported=await p.evaluate(()=>Studio.state.project);
  const [a,b]=imported.pages,oval=a.nodes.find(n=>n.sourceId==='one'),decision=a.nodes.find(n=>n.type==='decision'),container=a.nodes.find(n=>n.type==='label'),table=a.nodes.find(n=>n.table),[edge]=a.edges;
  assert.equal(imported.title,'Процесс');assert.deepEqual(imported.pages.map(p=>p.title),['Основной','Итог']);assert.equal(oval.shape,'oval');
  assert.deepEqual([oval.x,oval.y,oval.w,oval.h,oval.fill,oval.title],[65,125,120,70,'#ffcc33','Пуск\nпроцесса']);
  assert.ok(container.labelMembers.includes(oval.id)&&container.labelMembers.includes(decision.id));
  assert.deepEqual([edge.source,edge.target,edge.label,edge.dashed,edge.stroke],[oval.id,decision.id,'Да',true,'#248371']);
  assert.ok(oval.ports.some(port=>port.id===edge.sourcePort&&port.y===.25));assert.equal(edge.manualRoute.length,1);
  assert.deepEqual(table.table.cells[0].map(c=>c.text),['Размер','Значение']);assert.equal(imported.materials.find(m=>m.id===oval.materials[0]).target.pageId,b.id);
  assert.equal(b.nodes[0].title,'Готово');assert.equal(b.drawings[0].type,'line');assert.notEqual(oval.id,b.nodes[0].id);
  assert.deepEqual(b.nodes.find(n=>n.sourceId==='tri').customBlock.outline,[[1,0],[1,1],[0,.5]]);
  assert.equal(b.nodes.find(n=>n.sourceId==='pic').icons[0].src,'data:image/png;base64,'+png);
  assert.equal(imported.importReport[1].simplifications[0].id,'stencil');
  console.log('PASS Plain and compressed sheets, native shapes, grouping, table, internal link, edge label, ports and bends');
  await p.evaluate(()=>Studio.change(()=>Studio.state.project.pages[1].nodes[0].title='Исправлено'));
  if(desktop){
   const key=await p.evaluate(()=>Studio.document.key);
   await p.evaluate(()=>Studio.closeProject());await select(p.locator('#home-open'),source);await p.locator('#stage').waitFor();
   assert.equal(await p.evaluate(()=>Studio.document.key),key);
   assert.equal(await p.evaluate(()=>Studio.state.project.pages[1].nodes[0].title),'Исправлено');
   await p.evaluate(()=>Studio.closeProject());assert.equal(await p.locator('[data-recent]').count(),1);
   await p.locator('[data-recent]').click();await p.locator('#stage').waitFor();
   await p.evaluate(()=>Studio.saveDocument());assert.equal(await fs.readFile(source,'utf8'),diagram);assert.match(await fs.readFile(target,'utf8'),/Исправлено/);
   console.log('PASS Reopening the same draw.io source resumes the pending edit with one recent card');
  }
  else await fs.writeFile(target,await p.evaluate(async()=>Studio.buildDocumentHTML(await Studio.portableProject())));
  await p.evaluate(()=>Studio.closeProject());await select(p.locator('#home-open'),target);await p.locator('#stage').waitFor();
  assert.equal(await p.evaluate(()=>Studio.state.project.pages[1].nodes[0].title),'Исправлено');
  console.log('PASS Editing and saving the imported project as HTML, then reopening it');
  const menuImport=async file=>{await p.evaluate(()=>Studio.projectMenu());await select(p.locator('[data-action=import-drawio]'),file);};
  const bad=path.join(dir,'Broken.xml');await fs.writeFile(bad,'<mxfile><diagram name="Повреждён">broken!</diagram></mxfile>');
  const original=await p.evaluate(()=>Studio.state.project.id);await menuImport(bad);
  await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Не удалось распаковать'));
  assert.equal(await p.evaluate(()=>Studio.state.project.id),original);
  const simple=path.join(dir,'Один лист.xml');await fs.writeFile(simple,second);await menuImport(simple);
  await p.waitForFunction(()=>Studio.state.project?.title==='Один лист');assert.equal(await p.evaluate(()=>Studio.state.project.pages.length),1);
  console.log('PASS Document menu imports raw mxGraphModel XML and preserves the active document on an invalid import');
  const stencil=deflateRawSync(Buffer.from(encodeURIComponent('<shape><foreground><path><move x="0" y="50"/><curve/><curve/><curve/><curve/></path></foreground></shape>'))).toString('base64');
  const visio=graph(vertex('gateway','1','shape=stencil('+stencil+');rotation=180','X',150,50,40,40)+
   vertex('branch','1','shape=rectangle','Ветка',300,170,100,75)+vertex('pin','1','','',350,170,0,0)+
   '<mxCell id="leg" parent="1" edge="1" source="pin" target="gateway" style="edgeStyle=none;entryX=0;entryY=0.5;startArrow=classic;endArrow=none"><mxGeometry relative="1" as="geometry"><Array as="points"><mxPoint x="350" y="70"/></Array></mxGeometry></mxCell>');
  const restored=await p.evaluate(raw=>Studio.Core.importDrawio(raw,'Развилка'),visio);
  const page=restored.pages[0],nodes=new Map(page.nodes.map(n=>[n.id,n])),[leg]=page.edges;
  assert.equal(page.nodes.length,2);assert.equal(nodes.get(leg.source).sourceId,'branch');assert.equal(nodes.get(leg.target).shape,'oval');
  assert.equal(leg.targetPort,'right');assert.equal(leg.arrowStart,true);assert.equal(leg.arrow,false);
  const points=await p.evaluate(({nodes,leg})=>Studio.Core.edgePath(leg,new Map(nodes)).points,{nodes:[...nodes],leg});
  assert.deepEqual(points.map(p=>[p.x,p.y]),[[350,170],[350,70],[190,70]]);
  console.log('PASS Visio stencil, invisible port on a branch, flipped endpoint and exact drawn bends');
  const setup=await p.evaluate(async doc=>{
   const page=doc.pages[0];page.layoutOptions={autoSpace:true};
   await Studio.activateDocument(doc);
   const s=Studio.state,n=s.project.pages[0].nodes.find(n=>n.sourceId==='gateway');
   s.selected.add(n.id);Studio.render();
   const position=()=>{const {x,y}=s.display.nodes.find(node=>node.id===n.id);return [x,y,s.view.x,s.view.y];};
   const before=position(),field=document.querySelector('#node-collapsible');field.checked=true;
   field.dispatchEvent(new Event('change',{bubbles:true}));
   const enabled=position(),autoSpace=s.project.pages[0].layoutOptions.autoSpace;
   return {before,enabled,autoSpace,root:n.id,branch:page.nodes.find(n=>n.sourceId==='branch').id};
  },restored);
  assert.equal(setup.autoSpace,false);
  assert.deepEqual(setup.enabled,setup.before);
  const toggle=p.locator(`#nodes [data-collapse-node="${setup.root}"]`);
  const continuation=p.locator(`#nodes [data-node="${setup.branch}"]`);
  await toggle.click();
  assert.equal(await continuation.count(),0);
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');
  const anchor=await p.evaluate(id=>{const s=Studio.state,n=s.display.nodes.find(node=>node.id===id);return [n.x,n.y,s.view.x,s.view.y];},setup.root);
  assert.deepEqual(anchor,setup.before);
  await toggle.click();
  assert.equal(await continuation.count(),1);
  console.log('PASS Fold hides and restores the continuation of an imported reverse-stored arrow and holds the starting block in place');

  const joins=graph(
   vertex('a','1','rectangle','Первый вход',20,90,100,60)+
   vertex('b','1','rectangle','Второй вход',240,15,100,45)+
   vertex('c','1','rectangle','Общий этап',460,90,100,60)+
   vertex('d','1','rectangle','Независимый поток',365,210,100,50)+
   vertex('e','1','rectangle','Другой этап',365,10,100,60)+
   '<mxCell id="spine" parent="1" edge="1" source="a" target="c" style="edgeStyle=none;endArrow=classic;exitX=1;exitY=0.5;entryX=0;entryY=0.5"><mxGeometry relative="1" as="geometry"/></mxCell>'+
   '<mxCell id="branch" parent="1" edge="1" source="b" style="edgeStyle=none;endArrow=none;exitX=0.5;exitY=1"><mxGeometry relative="1" as="geometry"><mxPoint x="290" y="120" as="targetPoint"/></mxGeometry></mxCell>'+
   '<mxCell id="crossing" parent="1" edge="1" source="d" target="e" style="edgeStyle=none;endArrow=classic;exitX=0.5;exitY=0;entryX=0.5;entryY=1"><mxGeometry relative="1" as="geometry"/></mxCell>'+
   vertex('point','1','shape=waypoint','',210,295,8,8)+
   vertex('from-point','1','rectangle','Продолжение',300,280,100,40)+
   '<mxCell id="waypoint-output" parent="1" edge="1" source="point" target="from-point" style="edgeStyle=none;endArrow=classic"><mxGeometry relative="1" as="geometry"/></mxCell>'+
   '<mxCell id="open-end" parent="1" edge="1" source="from-point" style="edgeStyle=none;endArrow=none"><mxGeometry relative="1" as="geometry"><mxPoint x="150" y="385" as="targetPoint"/></mxGeometry></mxCell>'
  );
  const importedJoins=await p.evaluate(raw=>Studio.Core.importDrawio(raw,'Узлы'),joins);
  const sheet=importedJoins.pages[0],dot=sheet.nodes.find(n=>n.junction&&!n.sourceId),explicit=sheet.nodes.find(n=>n.sourceId==='point');
  assert.ok(dot?.junction&&explicit?.junction);
  assert.ok(sheet.edges.find(e=>e.sourceId==='branch').target===dot.id);
  assert.equal(sheet.edges.filter(e=>e.sourceId==='spine').length,2);
  assert.equal(sheet.edges.filter(e=>e.sourceId==='crossing').length,1);
  const fold=await p.evaluate(page=>{
   const inputs=page.nodes.filter(n=>['a','b'].includes(n.sourceId)),target=page.nodes.find(n=>n.sourceId==='c');
   for(const input of inputs)input.collapsible=true;
   return [Studio.Core.collapseState(page,new Set([inputs[0].id])).hidden.has(target.id),
    Studio.Core.collapseState(page,new Set(inputs.map(n=>n.id))).hidden.has(target.id)];
  },sheet);
  assert.deepEqual(fold,[false,true]);
  console.log('PASS draw.io waypoints and unambiguous endpoints on lines become real junctions, while crossings stay independent');

  await p.evaluate(async doc=>{await Studio.activateDocument(doc);await Studio.action('review-links');},importedJoins);
  await p.locator('#review-link-kind').selectOption('open-end');
  assert.equal(await p.locator('[data-review-link]').count(),1);
  await p.locator('[data-review-link]').click();
  const openEnd=p.locator('#nodes .import-open-end.selected');
  assert.equal(await openEnd.count(),1);
  await openEnd.locator('.port').click();
  await p.locator(`#nodes [data-owner="${sheet.nodes.find(n=>n.sourceId==='d').id}"][data-port="left"]`).click();
  assert.equal(await p.locator('#nodes .import-open-end').count(),0);
  assert.equal(await p.evaluate(()=>Studio.Core.openImportedConnections(Studio.state.project.pages[0]).length),0);
  console.log('PASS Diagram review finds and focuses a loose imported end, which becomes a junction when connected');

  assert.deepEqual(errors,[]);
 }finally{
  if(desktop)await app.evaluate(({app})=>app.exit(0));
  await app.close();await fs.rm(dir,{recursive:true,force:true});
 }
})().catch(err=>{console.error(err);process.exitCode=1;});
