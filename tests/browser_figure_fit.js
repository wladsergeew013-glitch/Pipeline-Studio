'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions}=require('./browser_runtime');
(async()=>{
 const browser=await playwright.chromium.launch(launchOptions);
 const p=await browser.newPage({viewport:{width:1540,height:940}}),errors=[];
 p.setDefaultTimeout(4500);p.on('pageerror',e=>errors.push(String(e)));
 const reset=async (extra={},z=1)=>p.evaluate(async ({extra,z})=>{
  const s=Studio.state,pg=Studio.Core.createPage('Лист');
  s.dirty=s.fileDirty=false;
  pg.nodes=[{id:'sample',type:'block',title:'Пример',x:160,y:120,w:300,h:150,materials:[],icons:[],fontSize:14,...extra}];
  pg.layoutOptions={autoSpace:false};
  await Studio.activateDocument({id:'sizing',format:'pipeline-studio',schemaVersion:6,title:'Фигуры',pages:[pg],materials:[]},{name:'Figures.html'});
  s.view={x:0,y:0,z};s.tool='select';s.compact=false;s.selected=new Set(['sample']);Studio.render();
 },{extra,z});
 const node=p.locator('#nodes [data-node="sample"]');
 const measure=()=>node.evaluate(el=>{
  const n=Studio.state.display.nodes[0],texts=[...el.querySelectorAll('.node-label,.block-extra-field')];
  const ranges=texts.map(text=>{
   // pre-wrap lets trailing spaces hang outside the line. Measure the painted
   // words, including mixed font sizes, separately from whitespace.
   const range=document.createRange(),area=text.getBoundingClientRect();
   const walker=document.createTreeWalker(text,NodeFilter.SHOW_TEXT),boxes=[];
   while(walker.nextNode()){
    const item=walker.currentNode;
    for(const word of item.data.matchAll(/\S+/g)){
     range.setStart(item,word.index);range.setEnd(item,word.index+word[0].length);
     boxes.push(...range.getClientRects());
    }
   }
   const clipped=text.scrollHeight>text.clientHeight+1||text.scrollWidth>text.clientWidth+1||
    boxes.some(b=>b.left<area.left-1||b.right>area.right+1||b.top<area.top-1||b.bottom>area.bottom+1);
   const span=(lo,hi)=>Math.max(...boxes.map(b=>b[hi]))-Math.min(...boxes.map(b=>b[lo]));
   return {clipped,w:span('left','right')/Studio.state.view.z,h:span('top','bottom')/Studio.state.view.z};
  });
  return {w:n.w,h:n.h,auto:n.autoSize,ranges};
 });
 const save=()=>p.evaluate(async()=>Studio.parseDocumentText(await Studio.buildDocumentHTML(await Studio.portableProject(),{editableHTML:true})));
 const snapshot=()=>p.evaluate(()=>Studio.state.project.pages[0].drawings);
 try{
  await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
  await p.waitForSelector('#home-new');
  await reset();
  for(const name of ['figure','pen']){
   assert.equal(await p.locator('#tools [data-tool="'+name+'"]').count(),1);
   assert.equal(await p.locator('#top-commands [data-top-tool="'+name+'"]').count(),1);
  }
  for(const name of ['line','arrow','rect','ellipse']){
   assert.equal(await p.locator('[data-tool="'+name+'"],[data-top-tool="'+name+'"]').count(),0);
  }
  const stage=await p.locator('#stage').boundingBox();
  for(const [i,form] of ['line','arrow','rect','ellipse'].entries()){
   const tool=i%2?'[data-top-tool=figure]':'#tools [data-tool=figure]';
   await p.locator(tool).click();
   assert.equal(await p.locator('#tool-options [data-form-tool]').count(),4);
   await p.locator('[data-form-tool='+form+']').click();
   assert.equal(await p.locator('#tool-options [aria-pressed=true]').getAttribute('data-form-tool'),form);
   assert.equal(await p.evaluate(()=>Studio.state.tool),'figure');
   if(i>=2)await p.locator('#drawing-equal').check();
   if(i===1)await p.locator('#drawing-ortho').check();
   const x=stage.x+250+i*164,y=stage.y+420;
   await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+98,y+61,{steps:5});await p.mouse.up();
   const drawings=await snapshot(),d=drawings.at(-1),[a,b]=d.points;
   assert.equal(d.type,form);assert.equal(drawings.length,i+1);
   if(i>=2)assert.equal(b.x-a.x,b.y-a.y);
   if(i===1)assert.equal(a.y,b.y);
   if(i===0)assert.notEqual(a.y,b.y);
   assert.equal(await p.evaluate(()=>Studio.state.tool),'select');
  }
  const drawn=await snapshot();
  const control=p.locator('#drawing-form');
  await control.evaluate(el=>{el.closest('details').open=true;});
  for(const f of ['line','arrow','rect','ellipse']){
   await control.selectOption(f);
   const current=await snapshot();
   assert.equal(current.length,4);assert.deepEqual(current[3],{...drawn[3],type:f});
  }
  assert.deepEqual((await save()).pages[0].drawings,drawn.map(d=>({...d,legacy:false})));
  console.log('PASS One 2D command on both rails, four forms on demand, circle, square, Ortho and same-object conversion after save');

  for(const z of [.6,1,2.4])for(const options of [{},{shape:'rectangle'},{borderWidth:6},{shape:'oval'},{shape:'diamond'},{shape:'circle'}]){
   await reset(options,z);
   const anchors=await node.evaluate(el=>{
    const b=el.getBoundingClientRect();
    return [...el.querySelectorAll('.node-resize')].map(h=>{
     const r=h.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
     return {dir:h.dataset.resizeSide,x:(x-b.left)/b.width,y:(y-b.top)/b.height,hit:document.elementFromPoint(x,y)===h};
    });
   });
   assert.equal(anchors.length,8);
   for(const a of anchors){
    const dx=Math.abs(2*a.x-1),dy=Math.abs(2*a.y-1),shape=options.shape;
    const metric=shape==='circle'?Math.hypot(dx*2,dy):shape==='oval'?Math.hypot(dx,dy):shape==='diamond'?dx+dy:Math.max(dx,dy);
    const inf=JSON.stringify([z,options,a]);
    if(shape||a.dir.length===1)assert(Math.abs(metric-1)<.001,inf);
    if(a.dir.length===1)assert(Math.min(dx,dy)<.001,inf);
    assert(a.hit,'marker hidden or intercepted '+inf);
   }
  }
  console.log('PASS Centre of each resize marker on the actual outline and pointer lands on it, including zoom 240%');
  const short='Новый отчёт',long='Передача полного отчёта о проверке качества готового изделия в отдел контроля (полученные результаты требуют дополнительной проверки)';
  for(const options of [
   {title:short},{title:long},{title:long,shape:'rectangle',borderWidth:4},
   {title:long,shape:'hexagon'},{title:long,type:'decision'},{title:short,shape:'circle'},
   {title:'Две строки\nВторая строка',fontSize:24},{title:'Текст',html:'<b>Текст</b> <span style="font-size:30px">крупнее</span>'},
   {title:short,textField:{x:.08,y:.08,w:.84,h:.35},textFields:[{id:'f',title:'Дополнительный текст',fontSize:16,rect:{x:.1,y:.5,w:.8,h:.45}}]}
  ]){
   await reset({...options,w:410,h:270});
   await node.locator('[data-resize-side=se]').dblclick();
   const v=await measure(),r=v.ranges[0],info=JSON.stringify([options,v]);
   assert(v.auto&&v.ranges.every(r=>!r.clipped),info);
   if(options.title===short&&!options.shape&&!options.textField){
    assert(v.w-r.w<18&&v.h-r.h<18&&v.w<150&&v.h<=32,info);
   }
   if(options.title===long&&!options.shape&&options.type!=='decision'){
    assert(v.w<330&&v.h<180&&v.w-r.w<22&&v.h-r.h<20,info);
    const out=await save();
    assert.equal(out.pages[0].nodes[0].autoProportional,false);
    await p.evaluate(text=>Studio.change(()=>{Studio.state.project.pages[0].nodes[0].title=text}),short);
    const sm=await measure();assert(sm.w<v.w&&sm.h<v.h);
    await p.keyboard.press('Control+z');assert.deepEqual(await measure(),v);
   }
  }
  await reset({title:long,w:300,h:150,shape:'rectangle',fontSize:10,drawioText:true});
  await p.evaluate(()=>{
   const s=Studio.state,pg=s.project.pages[0],current=pg.nodes[0];
   pg.nodes.push({...current,id:'above',y:10,h:45},{...current,id:'below',y:440,h:45});
   pg.edges=[['above','sample'],['sample','below']].map(([source,target],i)=>({id:'e'+i,source,target,sourcePort:'bottom',targetPort:'top'}));
   Studio.render();
  });
  const aligned=()=>p.evaluate(()=>{
   const s=Studio.state,pg=s.display;
   return pg.edges.every(e=>{
    const a=pg.nodes.find(n=>n.id===e.source),b=pg.nodes.find(n=>n.id===e.target);
    return Math.abs(a.x+a.w/2-b.x-b.w/2)<.01;
   })&&pg.edges.length===2;
  });
  await node.locator('[data-resize-side=nw]').dblclick();
  assert(await aligned(),'automatic fitting keeps straight connections aligned');
  await p.evaluate(text=>Studio.change(()=>{Studio.state.project.pages[0].nodes[0].title=text}),short);
  assert(await aligned(),'alignment survives later edits');
  const restored=(await save()).pages[0].nodes[0];
  assert(restored.autoSize&&restored.w<150&&restored.x+restored.w/2===310);

  // The straight path can run away from the centre of all three blocks.
  // Test both a proportional port and an absolute offset clamped on shrink.
  for(const vertical of [true,false]){
   await reset({title:long,x:390,y:300,w:300,h:150,shape:'rectangle',
    portOffsets:vertical?{top:.28,bottom:.28}:{}});
   await p.evaluate(vertical=>{
    const s=Studio.state,pg=s.project.pages[0],current=pg.nodes[0];
    s.editModes.resizeAxes=false;
    const where=vertical?'y':'x';
    pg.nodes.push({...current,id:'before',[where]:5},{...current,id:'after',[where]:vertical?580:810});
    pg.edges=[['before','sample'],['sample','after']].map(([source,target],i)=>({
     id:'line'+i,source,target,sourcePort:vertical?'bottom':'right',targetPort:vertical?'top':'left',
     ...vertical?{}:{sourcePortOffset:30,targetPortOffset:30}
    }));
    Studio.render();
   },vertical);
   await node.locator('[data-resize-side=se]').dblclick();
   for(const text of ['Да',long,'Согласовать\nзаявку']){
    await p.evaluate(text=>Studio.change(()=>{Studio.state.project.pages[0].nodes[0].title=text}),text);
    assert((await measure()).ranges.every(r=>!r.clipped));
    assert(await p.evaluate(axis=>{
     const pg=Studio.state.display,endpoint=Studio.Core.edgeEndpoint;
     return pg.edges.length===2&&pg.edges.every(e=>{
      const point=role=>endpoint(pg.nodes.find(n=>n.id===e[role]),e,role)[axis];
      return Math.abs(point('source')-point('target'))<.01;
     });
    },vertical?'x':'y'),'off-centre connections stay straight after text changes');
   }
  }
  console.log('PASS Automatic fitting preserves off-centre ports and individual edge offsets');
  console.log('PASS Tight text fit for small and multi-line content, rich text, fields, multiple shapes, shrink on edit and undo');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
