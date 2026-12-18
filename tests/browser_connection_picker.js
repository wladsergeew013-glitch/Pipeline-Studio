'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions}=require('./browser_runtime');

(async()=>{
 const browser=await playwright.chromium.launch(launchOptions);
 try{
  const p=await browser.newPage({offline:true,viewport:{width:1370,height:840}}),errors=[];
  p.setDefaultTimeout(7500);
  p.on('pageerror',err=>errors.push(err.message));
  await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
  await p.waitForSelector('#home-new');
  const start=async(scale=100)=>p.evaluate(async scale=>{
   const pg=Studio.Core.createPage('Согласование');
   pg.nodes=[{id:'a',title:'Нужны изменения?',fill:'#e1d5e7',stroke:'#9673a6',color:'#453469',
    borderWidth:3,bold:true,type:'decision',shape:'hexagon',x:70,y:110,w:280,h:144,fontSize:17}];
   Studio.state.dirty=false;
   await Studio.activateDocument({id:'picker',title:'Проверка',schemaVersion:6,format:'pipeline-studio',
    materials:[],pages:[pg],viewState:{compact:false}},{name:'Тест.html'});
   setUIScale(scale);Studio.state.view={x:60,y:80,z:1};Studio.render();
  },scale);
  const connect=async()=>{
   await p.click('[data-owner=a][data-port=right]');
   await p.click('[data-connection-mode=block]');
  };
  const showParts=async()=>{
   await p.click('#connection-template');
   await p.click('[data-source-options]');
  };
  const chooseType=async()=>{
   await p.click('#creation-type');
   await p.click('[data-block-kind=decision]');
  };
  const apply='[data-template="source-style"]';
  for(const typeFirst of [true,false]){
   await start();await connect();
   if(typeFirst)await chooseType();
   await showParts();
   assert.equal(await p.isChecked('[data-copy-part=size]'),false);
   await p.check('[data-copy-part=size]');
   assert.match(await p.innerText('.copy-preview'),/280 × 144/);
   await p.uncheck('[data-copy-part=size]');
   await p.uncheck('[data-copy-part=shape]');
   await p.uncheck('[data-copy-part=style]');
   assert.ok(await p.isDisabled(apply));
   await p.check('[data-copy-part=style]');
   assert.match(await p.innerText('.copy-preview'),typeFirst?/160 × 110/:/200 × /);
   await p.click(apply);
   if(!typeFirst)await chooseType();
   await p.mouse.move(800,315);
   assert.equal(await p.locator('#connection-ghost').evaluate(el=>el.style.width),'160px');
   await p.mouse.click(800,315);
   const added=await p.evaluate(()=>Studio.state.project.pages[0].nodes[1]);
   assert.deepEqual([added.type,added.title,added.w,added.h,added.fill,added.stroke,added.fontSize,
    added.bold,added.borderWidth,added.materials],['decision','Условие',160,110,'#e1d5e7','#9673a6',17,true,3,[]]);
   await p.keyboard.press('Control+z');
   assert.equal(await p.evaluate(()=>Studio.state.project.pages[0].nodes.length),1);
  }
  await start();await connect();await showParts();await p.click(apply);
  await p.click('[data-create-shape=oval]');
  assert.deepEqual(await p.evaluate(()=>{const n=commandBlock(true);return [n.shape,n.fill,n.w]}),['oval','#e1d5e7',200]);
  await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(()=>Studio.state.project.pages[0].nodes.length),1);

  await p.setViewportSize({width:1100,height:640});
  await start(130);await connect();await showParts();
  assert.ok(await p.locator('#command-picker').evaluate(m=>{
   const r=m.getBoundingClientRect();
   return r.right<=innerWidth&&r.bottom<=innerHeight&&r.left>=0&&r.top>=0&&m.scrollWidth<=m.clientWidth+1;
  }));
  assert.deepEqual(await p.locator('[data-catalog]').allTextContents(),['Мои блоки','Примеры','Недавние']);
  for(const section of ['saved','example','recent']){
   await p.click('[data-catalog='+section+']');
   assert.ok((await p.innerText('#command-picker .catalog-help')).length>15);
  }
  await p.keyboard.press('Escape');
  // A deleted project template must not turn into a built-in example of the same name.
  assert.deepEqual(await p.evaluate(()=>{
   const copy=Studio.Core.clone(Studio.Core.blockExamples[0]);
   Studio.state.project.settings.blockLibrary=[copy];
   rememberBlock(copy);
   const count=recentBlocks().length;
   Studio.state.project.settings.blockLibrary=[];
   return [count,recentBlocks().length];
  }),[1,0]);

  await p.setViewportSize({width:1370,height:840});
  await start();
  await p.evaluate(()=>{
   const pg=Studio.state.project.pages[0];
   const block=(id,x,y)=>({id,type:'block',title:id,w:120,h:60,x,y,materials:[],ports:[]});
   pg.nodes=[block('a',0,0),block('b',550,200),block('c',550,370)];
   pg.edges=[{id:'link',source:'a',sourcePort:'right',target:'b',targetPort:'left',arrow:true,
    label:'Согласовать',labelSegment:2,labelOffsetX:3,labelOffsetY:8,
    manualRouteMode:'junction-orthogonal',manualRoute:[{dx:180,dy:0},{dx:180,dy:200}]}];
   Studio.render();
  });
  const caption=()=>p.locator('#edges text.edge-label').filter({hasText:'Согласовать'}).evaluate(el=>
   [el.getAttribute('x'),el.getAttribute('y'),el.getAttribute('transform')]);
  const startPos=await caption();
  const tap=await p.evaluate(()=>{
   const r=document.querySelector('#stage').getBoundingClientRect(),v=Studio.state.view;
   return [r.left+v.x+180*v.z,r.top+v.y+30*v.z];
  });
  await p.mouse.click(...tap,{button:'right'});
  await p.click('[data-context=connection-junction]');
  assert.deepEqual(await caption(),startPos);
  await p.click('#nodes [data-junction]');
  await p.click('#nodes [data-junction] [data-port=bottom]');
  await p.click('[data-owner=c][data-port=left]');
  assert.equal(await p.evaluate(()=>Studio.state.project.pages[0].edges.find(e=>e.target==='c')?.sourcePort),'bottom');
  assert.deepEqual(await caption(),startPos);
  await p.keyboard.press('Control+z');
  await p.click('#nodes [data-junction]',{button:'right'});
  await p.click('[data-junction-remove]');
  assert.deepEqual(await caption(),startPos);
  assert.deepEqual(errors,[]);
  console.log('PASS connection picker, template identity, caption and port after branching');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
