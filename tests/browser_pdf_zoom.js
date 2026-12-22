'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions,launchTestDesktop,desktopScreenshot}=require('./browser_runtime');
const desktop=process.argv.includes('--desktop');
const root=path.resolve(__dirname,'..');
(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-zoom-'));
 const profile=path.join(dir,'profile');
 const file=process.env.STUDIO_TEST_PDF||path.join(root,'documents/01 Тестовый документ PDF.pdf');
 const data=await fs.readFile(file);
 const source=path.join(dir,'Шкала.pdf');
 await fs.writeFile(source,data);
 try{
  for(const restart of [false,true]){
   const app=desktop?await launchTestDesktop(profile):await playwright.chromium.launchPersistentContext(profile,{...launchOptions,offline:true});
   const errors=[];
   try{
    const p=desktop?await app.firstWindow():await app.newPage();
    p.on('pageerror',err=>errors.push(err.message));
    p.setDefaultTimeout(7500);
    if(!desktop)await p.goto(pathToFileURL(path.join(root,'Pipeline-Studio.html')).href);
    await p.waitForSelector('#home-new');
    await p.setViewportSize({width:1550,height:910});
    if(desktop)await app.evaluate(({dialog},f)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[f]})},source);
    await p.evaluate(async bytes=>{
     const pg=Studio.Core.createPage('Обзор');
     const materials=['first','second'].map(id=>({id,title:'Шкала оценки инициатив · 0–5',kind:'pdf',filename:'Шкала.pdf',path:'Шкала.pdf'}));
     pg.nodes=['alpha','beta'].map((id,i)=>({id,type:'block',materials:['first','second'],title:'Заявка',x:10,y:15+i*260,w:240,h:120}));
     if(window.STUDIO_DESKTOP){
      const picked=await STUDIO_DESKTOP.call('pick');
      for(const row of materials)row.nativePath=picked.nativePath;
     }
     await Studio.activateDocument({id:'pdf-zoom',title:'Тест',schemaVersion:6,format:'pipeline-studio',pages:[pg],materials,viewState:{compact:false}},{name:'Тест.html'});
     if(bytes)for(const m of materials)Studio.document.sessionFiles.set(m.id,new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],m.filename,{type:'application/pdf'}));
     Studio.fit();
    },desktop?'':data.toString('base64'));
    const zoom=p.locator('#pdf-view-zoom'),frame=p.frameLocator('.material-preview iframe');
    const ready=async()=>{
     await frame.locator('article canvas').first().waitFor();
     assert.equal(await p.locator('.pdf-native').count(),0);
    };
    const open=async id=>{await p.evaluate(id=>Studio.openMaterial(id),id);await ready()};
    const close=()=>p.click('.modal-head [data-close]');
    const shot=async label=>{
     if(!process.env.STUDIO_TEST_PDF)return;
     const dest=path.join(root,'qa/pdf-zoom/'+label+(desktop?'-desktop':'')+'.png');
     if(desktop)await desktopScreenshot(app,p.locator('.material-preview'),dest);
     else await p.locator('.material-preview').screenshot({path:dest});
    };
    const viaNode=async id=>{
     await p.locator('#nodes [data-node="'+id+'"] [data-material-id=first][data-material-action=preview]').first().click();
     await ready();
    };
    if(restart){
     await open('first');
     assert.equal(await zoom.inputValue(),'161%');
     await close();await open('second');
     assert.equal(await p.getAttribute('#pdf-view-fit','aria-pressed'),'true');
     console.log('PASS PDF preferences survive restart');
    }else{
     await viaNode('alpha');
     await zoom.fill('161');await zoom.press('Enter');
     assert.equal(await zoom.inputValue(),'161%');
     await p.waitForFunction(()=>{const paper=document.querySelector('.material-preview iframe').contentDocument.querySelector('article');return paper.clientWidth===+paper.dataset.painted});
     const width=await frame.locator('article').first().evaluate(el=>el.clientWidth);
     await p.click('#pdf-view-thumbs');await frame.locator('aside canvas').first().waitFor();
     await shot('reader');
     if(await frame.locator('article').count()>1){
      await p.click('#pdf-view-next');
      await frame.locator('article[data-number="2"] canvas').waitFor();
      assert.equal(await p.inputValue('#pdf-view-page'),'2');
      await frame.locator('#thumbs button').first().click();
      assert.equal(await p.inputValue('#pdf-view-page'),'1');
     }
     await frame.locator('main').dispatchEvent('wheel',{ctrlKey:true,deltaY:-100,clientX:240,clientY:160});
     assert.equal(await zoom.inputValue(),'175%');
     await frame.locator('main').press('Control+0');
     assert.equal(await zoom.inputValue(),'100%');
     await zoom.fill('161');await zoom.press('Enter');
     await p.click('#pdf-view-plus');assert.equal(await zoom.inputValue(),'175%');
     await p.click('#pdf-view-minus');assert.equal(await zoom.inputValue(),'150%');
     await zoom.fill('161%');await zoom.press('Enter');
     await close();await open('second');
     assert.equal(await p.getAttribute('#pdf-view-width','aria-pressed'),'true');
     await p.click('#pdf-view-fit');await close();
     await viaNode('beta');
     assert.equal(await zoom.inputValue(),'161%');
     assert.equal(await frame.locator('article').first().evaluate(el=>el.clientWidth),width);
     await p.click('#back-registry');await p.click('[data-mopen=first]');await ready();
     assert.equal(await zoom.inputValue(),'161%');
     await p.evaluate(()=>setUIScale(120));
     for(const w of [1200,880,640,500,362]){
      await p.locator('.material-preview').evaluate((el,w)=>el.style.width=w+'px',w);
      await p.waitForTimeout(100);
      assert.ok(await p.locator('.material-preview').evaluate(el=>{
       const h=el.querySelector('header').getBoundingClientRect();
       const rects=[...el.querySelectorAll('header :is(h2,a,button,input)')].map(e=>e.getBoundingClientRect()).filter(r=>r.width);
       return rects.every((r,i)=>r.left>=h.left-1&&r.right<=h.right+1&&r.top>=h.top-1&&r.bottom<=h.bottom+1&&
        rects.slice(i+1).every(b=>b.left>=r.right-1||b.right<=r.left+1||b.top>=r.bottom-1||b.bottom<=r.top+1));
      }),'Toolbar bounds '+w);
      if(w===500)await shot('narrow');
     }
     assert.equal(await zoom.inputValue(),'161%');
     await p.click('#pdf-view-system');
     await p.waitForSelector('.pdf-native');
     await p.click('#pdf-view-system');await ready();
     assert.equal(await zoom.inputValue(),'161%');
     console.log('PASS exact scale, two sources, two blocks, registry, thumbnails, native viewer and narrow header at 120%');
    }
    await close();
    assert.deepEqual(errors,[]);
   }finally{await app.close()}
  }
 }finally{await fs.rm(dir,{recursive:true,force:true})}
})().catch(err=>{console.error(err);process.exitCode=1});
