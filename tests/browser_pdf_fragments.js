'use strict';
const path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions}=require('./browser_runtime');

(async()=>{
 const browser=await playwright.chromium.launch(launchOptions);
 let p;
 try{
  const printer=await browser.newPage({offline:true});
  await printer.setContent('<p style="break-after:page">First slide</p><p>Second slide</p>');
  const data=await printer.pdf({width:'800px',height:'500px'});
  await printer.close();
  p=await browser.newPage({offline:true,viewport:{width:1290,height:840}});
  const errors=[];
  p.setDefaultTimeout(11000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
  await p.waitForSelector('#home-new');
  await p.evaluate(async bytes=>{
   const pg=Studio.Core.createPage('Обзор');
   pg.nodes=['alpha','beta'].map((id,i)=>({id,title:'РГ',x:10,y:15+i*260,w:240,h:120,type:'block',materials:['ref']}));
   const materials=[{id:'ref',kind:'document',title:'Презентация',filename:'Sample.pptx',path:'Sample.pptx',previewPath:'Sample.pdf'},
    {id:'web',kind:'link',title:'Второй источник',url:'https://example.org/glossary'}];
   const glossary=[{id:'entry',name:'Рабочая группа',short:'РГ',definition:'Определение',
    sources:[{material:'ref'},{material:'web',location:'Пункт 7'}]}];
   await Studio.activateDocument({id:'pdf-test',title:'Тест',schemaVersion:6,format:'pipeline-studio',pages:[pg],
    materials,glossary,viewState:{compact:false}},{name:'Тест.html'});
   Studio.document.sessionFiles.set('ref:preview',new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],'Sample.pdf',{type:'application/pdf'}));
   Studio.fit();
  },data.toString('base64'));
  const detail=id=>p.evaluate(id=>StudioTerms.details(Studio.state.project.glossary[0],id),id);
  const close=()=>p.keyboard.press('Escape');
  const select=async(sel,page)=>{
   await p.click(sel);
   await p.waitForSelector('#pdf-set:enabled');
   assert.match(await p.innerText('.pdf-tools'),/Слайд/);
   assert.equal(await p.innerText('#pdf-total'),'из 2');
   if(page===2)await p.click('#pdf-next');
   await p.waitForSelector('#pdf-set:enabled');
   assert.equal(await p.inputValue('#pdf-page'),String(page));
   const b=await p.locator('.pdf-paper canvas').boundingBox();
   await p.mouse.move(b.x+12,b.y+12);
   await p.mouse.down();
   await p.mouse.move(b.x+240,b.y+97,{steps:4});
   await p.mouse.up();
   assert.match(await p.innerText('#pdf-status'),/Область выделена/);
   await p.click('#pdf-set');
  };
  await detail('alpha');
  assert.equal(await p.locator('.term-open-source').count(),2);
  await select('[data-pdf-scope=all]',2);
  await p.waitForSelector('.term-details .pdf-excerpt img');
  await select('[data-pdf-scope=block]',1);
  assert.match(await p.innerText('.term-details'),/Слайд 1 · Блок/);
  await close();await detail('beta');
  assert.match(await p.innerText('.term-details'),/Слайд 2 · Общее/);
  await p.click('#term-open-source');
  await p.waitForSelector('.modal iframe[src$="#page=2"]');
  await close();await detail('alpha');
  await p.click('[data-pdf-scope=block]');
  await p.click('#pdf-unset');
  assert.match(await p.innerText('.term-details'),/Слайд 2 · Общее/);
  await close();
  const link='#nodes [data-material-id=ref][data-material-action=preview]';
  await p.locator(link).first().click();
  await select('#pdf-link-position',2);
  await p.waitForSelector('.pdf-target-panel img');
  await p.click('.pdf-target-panel button');
  await p.waitForSelector('.modal iframe[src$="#page=2"]:visible');
  await close();
  await p.locator(link).first().click();
  await p.waitForSelector('.pdf-target-panel img');
  const saved=await p.evaluate(async()=>{
   const doc=Studio.parseDocumentText(await Studio.buildDocumentHTML(Studio.state.project,{editableHTML:true}));
   const targets=doc.pages[0].nodes.flatMap(n=>n.pdfTargets||[]);
   const spot=doc.glossary[0].sources[0].spot;
   return [targets.length,targets[0].term,targets[0].spot.page,spot.page,spot.hash.length,
    !!spot.rect,spot.image.startsWith('data:image/'),doc.glossary[0].sources[1].material];
  });
  assert.deepEqual(saved,[1,'',2,2,64,true,true,'web']);
  assert.deepEqual(errors,[]);
  console.log('PASS offline PDF fragments, multiple sources, slide links, block override, reset and HTML round trip');
 }catch(e){
  if(p)console.error(await p.evaluate(()=>document.querySelector('.modal')?.innerText.slice(0,320)));
  throw e;
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
