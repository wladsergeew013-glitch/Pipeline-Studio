'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions}=require('./browser_runtime');

(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-outline-'));
 const browser=await playwright.chromium.launch(launchOptions);
 try{
  const errors=[];
  const editor=await browser.newPage({offline:true});
  editor.on('pageerror',err=>errors.push(err.message));
  editor.setDefaultTimeout(10000);
  // Same contents page with and without a PDF outline, as in office exports.
  await editor.setContent('<meta charset="utf-8"><style>@page{size:A4}@page wide{size:A4 landscape}section{page:wide}</style>'+
   '<h1>Содержание</h1><a href="#section">Порядок работы</a>'+
   '<section><h1 id="section">Порядок работы</h1><h2 style="margin-top:240px">Участники</h2></section>');
  const data=[];
  for(const outline of [true,false])data.push((await editor.pdf({tagged:true,outline,preferCSSPageSize:true})).toString('base64'));
  await editor.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
  await editor.waitForSelector('#home-new');
  await editor.evaluate(async data=>{
   const pg=Studio.Core.createPage('Обзор');
   const materials=[
    {id:'book',kind:'pdf',title:'Положение',path:'Положение.pdf',filename:'Положение.pdf'},
    {id:'office',kind:'document',title:'Порядок',filename:'Порядок.docx',path:'Порядок.docx',previewPath:'Порядок.pdf'},
    {id:'missing',kind:'document',title:'Отсутствует',filename:'Нет.docx',path:'Нет.docx'}
   ];
   await Studio.activateDocument({format:'pipeline-studio',schemaVersion:6,id:'toc',title:'Тест',pages:[pg],materials},{name:'Тест.html'});
   for(const [i,id] of ['book','office:preview'].entries()){
    Studio.document.sessionFiles.set(id,new File([Uint8Array.from(atob(data[i]),c=>c.charCodeAt(0))],'test.pdf',{type:'application/pdf'}));
   }
   Studio.projectMenu();
  },data);
  await editor.click('[data-action=download-pdf-reader]');
  await editor.click('#pdf-copy-save');
  await editor.getByText('Отсутствует —',{exact:false}).waitFor();
  const [download]=await Promise.all([editor.waitForEvent('download'),editor.click('#pdf-copy-save')]);
  const file=path.join(dir,'Просмотр.html');
  await download.saveAs(file);
  assert.ok(await editor.evaluate(async()=>{
   const html=await Studio.buildDocumentHTML(Studio.state.project);
   return !new DOMParser().parseFromString(html,'text/html').getElementById('studio-pdf-copies');
  }));
  await editor.close();
  const p=await browser.newPage({offline:true});
  p.on('pageerror',err=>errors.push(err.message));
  p.setDefaultTimeout(10000);
  await p.goto(pathToFileURL(file).href);
  await p.waitForFunction(()=>window.Studio?.document?.pdfCopies?.size===2);
  const f=p.frameLocator('.material-preview iframe');
  for(const id of ['book','office']){
   await p.evaluate(id=>Studio.openMaterial(id),id);
   await f.locator('article canvas').first().waitFor();
   await p.fill('#pdf-view-zoom','161');await p.press('#pdf-view-zoom','Enter');
   await p.click('#pdf-view-thumbs');
   await f.locator('#tab-thumbs').press('ArrowRight');
   await f.locator('#outline .toc-row button span').first().waitFor();
   const section=f.locator('.toc-row button[title="Порядок работы"]');
   await section.click();
   await f.locator('article[data-number="2"] canvas').waitFor();
   assert.ok(await f.locator('article[data-number="2"]').evaluate(el=>
    el.offsetWidth>el.offsetHeight&&Math.abs(el.parentNode.scrollTop-el.offsetTop)<100));
   assert.equal(await p.inputValue('#pdf-view-page'),'2');
   if(id==='book'){
    const sub=f.locator('button[title="Участники"]'),toggle=f.locator('.twist').first();
    await toggle.click();await sub.waitFor({state:'hidden'});
    await toggle.click();await sub.click();
    assert.ok(await f.locator('main').evaluate(el=>el.scrollTop>el.querySelectorAll('article')[1].offsetTop+100));
   }
   await f.locator('#tab-thumbs').click();
   await f.locator('#thumbs button').first().click();
   assert.equal(await p.inputValue('#pdf-view-page'),'1');
   await f.locator('article .goto').first().click();
   assert.equal(await p.inputValue('#pdf-view-page'),'2');
   assert.equal(await p.inputValue('#pdf-view-zoom'),'161%');
   await p.click('.modal-head [data-close]');
  }
  assert.deepEqual(errors,[]);
  console.log('PASS offline HTML with PDF, office preview, missing file warning, outline, linked contents and thumbnail navigation');
 }finally{await browser.close();await fs.rm(dir,{force:true,recursive:true})}
})().catch(err=>{console.error(err);process.exitCode=1});
