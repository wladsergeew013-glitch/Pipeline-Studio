'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url'),{playwright:pw,launchOptions}=require('./browser_runtime');
const B=path.resolve(__dirname,'..'),checks=[],errors=[],check=(name,value)=>{assert(value,name);checks.push(name);console.log('PASS',name)};
const node=(id,x,y,extra={})=>({id,type:'block',title:id,x,y,w:120,h:60,relativeLock:true,...extra}),edge=(id,source,target,extra={})=>({id,source,target,sourcePort:'right',targetPort:'left',...extra});
const fixture=()=>({id:'review',format:'pipeline-studio',schemaVersion:6,title:'Review regressions',revision:0,materials:[],viewState:{compact:false},pages:[{id:'p',title:'Page',collapseMode:'nodes',nodes:[node('a',100,100),node('b',400,100),node('c',400,300)],edges:[edge('ab','a','b',{bus:'comb'}),edge('ac','a','c',{bus:'comb'})],buses:[{id:'comb',mode:'out',hub:'a',port:'right',symmetry:false}],groups:[],drawings:[],layoutOptions:{autoSpace:false,busSymmetry:false}}]});
(async()=>{
 const base=fs.mkdtempSync(path.join(B,'qa/review-browser-')),host=http.createServer((req,res)=>{if(req.url!=='/'){res.writeHead(404);res.end();return}res.setHeader('Content-Type','text/html;charset=utf-8');res.end(fs.readFileSync(path.join(B,'Pipeline-Studio.html')))});await new Promise(resolve=>host.listen(0,'127.0.0.1',resolve));
 const browser=await pw.chromium.launch(launchOptions),p=await browser.newPage({viewport:{width:1500,height:960}});p.on('pageerror',e=>errors.push(e.message));
 try{
  await p.goto('http://127.0.0.1:'+host.address().port);await p.waitForSelector('#home-new');
  await p.evaluate(async project=>{
   const root=await navigator.storage.getDirectory(),handle=await root.getFileHandle('Review-original.html',{create:true}),writer=await handle.createWritable();await writer.write(Studio.buildDocumentHTML?await Studio.buildDocumentHTML({...project,title:'Old disk content'}):'');await writer.close();
   await Studio.activateDocument(project,{name:handle.name,handle});Studio.change(()=>Studio.state.project.title='Latest browser draft');await Studio.save();window.reviewRecentKey=Studio.document.key;
  },fixture());
  await p.evaluate(async()=>{
   await Studio.closeProject();
   const root=await navigator.storage.getDirectory(),folder=await root.getDirectoryHandle('copies',{create:true});
   const name='Review-original.html',same=await root.getFileHandle(name),other=await folder.getFileHandle(name,{create:true});
   await new Promise((resolve,reject)=>{
    const open=indexedDB.open('pipeline-studio-v1');
    open.onsuccess=()=>{
     const db=open.result,tx=db.transaction('store','readwrite'),store=tx.objectStore('store'),read=store.get('recent-v3');
     read.onsuccess=()=>{
      const [r]=read.result;
      store.put(same,'handle:legacy-handle');store.put(other,'handle:separate-copy');
      store.put([r,{...r,key:'legacy-handle',modified:r.modified-1},{...r,key:'separate-copy',modified:r.modified-2}],'recent-v3');
     };
     tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
    };open.onerror=()=>reject(open.error);
   });
   await Studio.home();
  });
  check('Two browser handles for one file merge while a same-named copy stays visible',await p.locator('[data-recent]').count()===2&&await p.locator('[data-recent="separate-copy"]').count()===1&&await p.locator('[data-recent="legacy-handle"]').count()===0);
  for(let i=0;i<2;i++){await p.evaluate(async()=>{await Studio.closeProject();await Studio.openRecentDocument(window.reviewRecentKey)});check('Browser recent reopen '+(i+1)+' keeps the latest draft and HTML dirty state',await p.evaluate(()=>Studio.state.project.title==='Latest browser draft'&&Studio.state.fileDirty));}
  await p.evaluate(async()=>{
   const root=await navigator.storage.getDirectory(),handle=await root.getFileHandle('Review-original.html');
   await Studio.closeProject();await Studio.openDocumentFile(await handle.getFile(),handle);
  });
  check('Opening the same browser file by handle reuses its recent key and pending edits',await p.evaluate(()=>Studio.document.key===window.reviewRecentKey&&Studio.state.project.title==='Latest browser draft'&&Studio.state.fileDirty));
  await p.evaluate(()=>{Studio.state.selected=new Set(['a','b','c']);Studio.render()});await p.keyboard.press('Control+d');
  check('Actual Ctrl+D creates a separate comb',await p.evaluate(()=>{const pg=Studio.state.project.pages[0],copied=pg.buses.find(b=>b.id!=='comb');return pg.nodes.length===6&&pg.edges.length===4&&pg.buses.length===2&&pg.edges.filter(e=>e.bus===copied.id).length===2&&copied.hub!=='a'}));
  await p.evaluate(()=>Studio.undo());check('Duplicating the comb is one undo operation',await p.evaluate(()=>Studio.state.project.pages[0].buses.length===1&&Studio.state.project.pages[0].nodes.length===3));await p.evaluate(()=>Studio.redo());
  const layout=fixture();layout.pages[0].nodes=[node('a',100,0,{collapsible:true}),node('at',340,200),node('b',150,1200,{collapsible:true}),node('bt',390,1400)];layout.pages[0].edges=[edge('a1','a','at'),edge('b1','b','bt')];layout.pages[0].buses=[];
  await p.evaluate(async project=>{await Studio.activateDocument(project,{name:'Layout.html'});const s=Studio.state;s.compact=true;s.collapsed.p=new Set(['a','b']);Studio.render();s.selected=new Set(['a','b']);Studio.arrangeSelection('left');s.collapsed.p.clear();Studio.render()},layout);
  check('Fold, compact, align and expand keeps hidden descendants with their roots',await p.evaluate(()=>{const ns=new Map(Studio.state.project.pages[0].nodes.map(n=>[n.id,n]));return ns.get('bt').y-ns.get('b').y===200&&ns.get('bt').x-ns.get('b').x===240}));
  await p.evaluate(async project=>{
   await Studio.activateDocument(project,{name:'Concurrent.html'});window.reviewWriteStarted=false;window.reviewWriteGate=new Promise(resolve=>window.reviewReleaseWrite=resolve);
   window.STUDIO_DESKTOP={call:async(route,data)=>{if(route==='pick-save')return {nativePath:'C:\\Review\\Concurrent.html'};if(route==='save'){window.reviewSavedHTML=data.text;window.reviewWriteStarted=true;await window.reviewWriteGate;return {nativePath:data.nativePath,filename:'Concurrent.html',digest:'test'}};throw Error(route)}};
   window.reviewSave=Studio.saveDocument();
  },fixture());await p.waitForFunction(()=>window.reviewWriteStarted);
  await p.evaluate(async()=>{Studio.change(()=>Studio.state.project.title='Edited while HTML was pending');window.reviewReleaseWrite();await window.reviewSave});
  check('Browser keeps a concurrent edit dirty after native HTML write',await p.evaluate(()=>Studio.state.fileDirty&&Studio.parseDocumentText(window.reviewSavedHTML).title==='Review regressions'&&Studio.state.project.title==='Edited while HTML was pending'));
  await p.evaluate(()=>{delete window.STUDIO_DESKTOP;Studio.state.dirty=false;Studio.state.fileDirty=false});
  const author=path.join(base,'author'),recipient=path.join(base,'recipient');fs.mkdirSync(author);fs.mkdirSync(path.join(recipient,'materials'),{recursive:true});
  const png=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=1;c.getContext('2d').fillRect(0,0,1,1);return c.toDataURL().split(',')[1]});fs.writeFileSync(path.join(recipient,'materials/photo.png'),Buffer.from(png,'base64'));
  const doc=fixture();doc.materials=[{id:'photo',title:'Photo',kind:'image',path:'materials/photo.png',nativePath:path.join(author,'photo.png')}];
  const html=await p.evaluate(async project=>{await Studio.activateDocument(project,{name:'Process.html'});return Studio.buildDocumentHTML(await Studio.portableProject())},doc),file=path.join(recipient,'Process.html');fs.writeFileSync(file,html);
  const viewer=await browser.newPage();viewer.on('pageerror',e=>errors.push(e.message));await viewer.goto(pathToFileURL(file).href);await viewer.waitForFunction(()=>window.Studio?.state.project);
  check('Moved autonomous HTML loads the image beside the recipient document',await viewer.evaluate(async()=>{const url=await Studio.resolveMaterial(Studio.state.project.materials[0]);return new Promise(resolve=>{const img=new Image();img.onload=()=>resolve(img.naturalWidth===1&&url.includes('/recipient/materials/photo.png'));img.onerror=()=>resolve(false);img.src=url})}));
  check('Ordinary standalone HTML remains a reader',await viewer.evaluate(()=>Studio.state.readOnly)&&await viewer.locator('[data-tool=block]').count()===0);
  await viewer.close();

  const editable=fixture();editable.materials=doc.materials;
  const sheet=editable.pages[0];sheet.nodes[0].relativeLock=false;sheet.nodes[1].editLocked=true;
  sheet.nodes.push(node('table',100,305,{title:'Table',type:'table',w:180,table:{cells:[[{text:'Before'}]],widths:[180],heights:[38]}}));
  await p.evaluate(async project=>{await Studio.activateDocument(project,{name:'Process.html'});window.showSaveFilePicker=undefined;},editable);
  await p.locator('#top-actions [data-action=menu]').click();
  const exportEvent=p.waitForEvent('download');await p.locator('.document-command[data-action=save-editable-html]').click();
  const shared=path.join(recipient,'Editable.html');await (await exportEvent).saveAs(shared);
  const editorContext=await browser.newContext({acceptDownloads:true,viewport:{width:1500,height:960}});
  const editor=await editorContext.newPage();editor.on('pageerror',e=>errors.push(e.message));
  await editor.goto(pathToFileURL(shared).href);await editor.locator('#stage').waitFor();
  check('Editable HTML opens its own editor with no app or server',await editor.evaluate(()=>!Studio.state.readOnly&&Studio.document.editableHTML)&&await editor.locator('[data-tool=block]').isVisible());
  check('The standalone editor resolves its image relative to the HTML',await editor.evaluate(async()=>{
   const url=await Studio.resolveMaterial(Studio.state.project.materials[0]);const image=new Image();image.src=url;
   await image.decode();return image.naturalWidth===1&&url.includes('/recipient/materials/photo.png');
  }));
  await editor.locator('[data-node=b] .node-body').click();
  check('Protected blocks stay protected in editable HTML',await editor.locator('#node-title').isDisabled());
  await editor.locator('[data-node=a] .node-label').dblclick();
  await editor.locator('#text-edit').fill('Edited in standalone HTML');await editor.locator('#text-save').click();
  await editor.locator('[data-node=table] [data-table-cell]').dblclick();
  await editor.locator('.quick-editing').fill('Edited cell');await editor.keyboard.press('Control+Enter');
  await editor.evaluate(()=>{window.showSaveFilePicker=undefined;});
  const saveEvent=editor.waitForEvent('download');await editor.keyboard.press('Control+s');
  const copy=path.join(recipient,'Edited.html');await (await saveEvent).saveAs(copy);
  const reopened=await editorContext.newPage();reopened.on('pageerror',e=>errors.push(e.message));
  await reopened.goto(pathToFileURL(copy).href);await reopened.locator('#stage').waitFor();
  check('Ctrl+S downloads an editable copy preserving block and table edits',await reopened.evaluate(()=>{
   const {nodes}=Studio.state.project.pages[0];
   return !Studio.state.readOnly&&nodes[0].title==='Edited in standalone HTML'&&nodes.find(n=>n.id==='table').table.cells[0][0].text==='Edited cell';
  }));
  await editor.evaluate(()=>Studio.save());
  await reopened.goto(pathToFileURL(shared).href);await reopened.locator('#stage').waitFor();
  check('An unchanged standalone file restores its browser draft',await reopened.evaluate(()=>Studio.state.project.pages[0].nodes[0].title==='Edited in standalone HTML'&&Studio.state.fileDirty));
  const replaced=await p.evaluate(project=>Studio.buildDocumentHTML({...project,title:'Replacement'},{editableHTML:true}),editable);
  fs.writeFileSync(shared,replaced);
  await reopened.reload();await reopened.locator('#stage').waitFor();
  check('Replacing the standalone file opens the new snapshot instead of the old draft',await reopened.evaluate(()=>Studio.state.project.title==='Replacement'&&Studio.state.project.pages[0].nodes[0].title==='a'&&!Studio.state.fileDirty));
  await editorContext.close();
  await p.evaluate(async()=>{
   const root=await navigator.storage.getDirectory(),handle=await root.getFileHandle('Writable.html',{create:true});
   window.showSaveFilePicker=async()=>handle;
  });
  await p.locator('#top-actions [data-action=menu]').click();await p.locator('.document-command[data-action=save-editable-html]').click();
  await p.waitForFunction(()=>Studio.document.handle?.name==='Writable.html'&&!Studio.state.fileDirty);
  await p.evaluate(()=>Studio.change(()=>{Studio.state.project.title='Written by the browser';}));
  await p.keyboard.press('Control+s');await p.waitForFunction(()=>!Studio.state.fileDirty);
  check('The browser file picker writes editable HTML and later saves keep that mode',await p.evaluate(async()=>{
   const html=await (await Studio.document.handle.getFile()).text();
   return !!new DOMParser().parseFromString(html,'text/html').head.querySelector('meta[name="pipeline-studio-mode"][content="editable"]')&&
    Studio.parseDocumentText(html).title==='Written by the browser';
  }));
  await p.screenshot({path:path.join(B,'qa/review-browser.png')});
  await p.evaluate(async()=>{
   const handle=Studio.document.handle;
   Studio.change(()=>Studio.state.project.title='Unsaved browser revision');
   await Studio.closeProject();
   const writer=await handle.createWritable();
   await writer.write(await Studio.buildDocumentHTML({...Studio.state.project,title:'Browser file replaced outside Studio'}));
   await writer.close();
   window.dispatchEvent(new Event('focus'));
  });
  const recent=p.locator('.recent-item').filter({has:p.locator('strong',{hasText:'Writable.html'})});
  await recent.locator('[data-state=changed]').waitFor();
  check('The browser shows both the linked file and draft when the source has changed',await recent.locator('[data-recent-draft]').isVisible()&&await recent.locator('time').isVisible());
  await p.evaluate(()=>{window.showOpenFilePicker=async()=>[await (await navigator.storage.getDirectory()).getFileHandle('Writable.html')]});
  await p.locator('#home-open').click();await p.locator('[data-version=file]').waitFor();
  await p.mouse.click(15,100);await p.keyboard.press('Escape');
  check('Escape closes the version choice after focus leaves the dialog',await p.locator('.modal').count()===0);
  await recent.locator('[data-choice=file]').click();await p.locator('#stage').waitFor();
  check('Browser recents fetch the current file through the saved handle',await p.evaluate(()=>Studio.state.project.title==='Browser file replaced outside Studio'&&!Studio.state.fileDirty));
  await p.evaluate(()=>Studio.closeProject());
  await p.locator('.recent-item:has([data-state=recovery]) [data-recent]').click();await p.locator('#stage').waitFor();
  check('The previous browser draft reopens without write access to the original',await p.evaluate(()=>Studio.state.project.title==='Unsaved browser revision'&&Studio.state.fileDirty&&!Studio.document.handle));
  check('New browser scenarios have no JavaScript errors',errors.length===0);
 }finally{
  await browser.close();await new Promise(resolve=>host.close(resolve));fs.writeFileSync(path.join(B,'qa/browser-review-regressions.json'),JSON.stringify({checks,errors},null,2));assert(base.startsWith(path.join(B,'qa')+path.sep+'review-browser-'));fs.rmSync(base,{recursive:true,force:true});
 }
 console.log('TOTAL',checks.length);
})().catch(e=>{console.error(e);process.exitCode=1});
