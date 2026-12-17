'use strict';
const fs=require('fs'),path=require('path'),playwright=require('playwright');
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const executablePath=process.env.STUDIO_CHROMIUM||(fs.existsSync(edge)?edge:null);
const desktopPath=process.platform==='win32'?'desktop/dist/windows/win-unpacked/Pipeline Studio.exe':'desktop/dist/linux/linux-unpacked/start.sh';
const desktopExecutable=process.env.STUDIO_DESKTOP_EXE||path.join(__dirname,'..',desktopPath);
const python=process.env.STUDIO_PYTHON||process.env.PYTHON||(process.platform==='win32'?'python':'python3');
const screenshotDir=section=>path.join(__dirname,'..',process.env.STUDIO_UPDATE_DOC_IMAGES==='1'?'docs/images':'qa',section);
// A test can stop on an assertion with an unsaved diagram. Answer the native
// close prompt in this isolated Electron process even on that path.
async function launchTestDesktop(profile,{cwd,args=[]}={}){
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const instance=await playwright._electron.launch({
  executablePath:desktopExecutable,cwd,env,timeout:60000,
  args:['--disable-background-timer-throttling','--disable-renderer-backgrounding',
   '--studio-hidden','--studio-no-register','--studio-test-profile',profile,...args]
 });
 try{
  await instance.evaluate(({app,BrowserWindow,dialog},runnerPid)=>{
   // Keep animation frames and screenshots running while the window is hidden.
   const keepRendering=win=>win.webContents.setBackgroundThrottling(false);
   BrowserWindow.getAllWindows().forEach(keepRendering);
   app.on('browser-window-created',(_,win)=>keepRendering(win));
   const original=dialog.showMessageBoxSync;
   dialog.showMessageBoxSync=(...args)=>{
    const options=args.at(-1),discard=options?.buttons?.indexOf('Закрыть без сохранения');
    if(options?.title==='Есть несохранённые изменения'&&discard>=0)return discard;
    return original.apply(dialog,args);
   };
   // An interrupted runner cannot reach its finally block. Signal 0 only
   // checks whether that runner still exists. Keep this in the test instance.
   const watch=setInterval(()=>{
    try{process.kill(runnerPid,0);}
    catch(error){
     if(error.code!=='ESRCH')return;
     clearInterval(watch);app.quit();
    }
   },1000);
   watch.unref();
  },process.pid);
  return instance;
 }catch(error){
  await instance.close().catch(()=>{});
  throw error;
 }
}
// Chromium's screenshot command waits for a visible compositor. Electron
// can capture the same contents without making a test window visible.
async function desktopScreenshot(instance,locator,file){
 await locator.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 const rect=await locator.boundingBox();
 if(!rect)throw Error('Missing screenshot target '+locator);
 const png=await instance.evaluate(async({BrowserWindow},area)=>{
  const win=BrowserWindow.getAllWindows()[0];
  const bounds=Object.fromEntries(Object.entries(area).map(([k,v])=>[k,Math.round(v)]));
  const image=await win.webContents.capturePage(bounds);
  if(image.isEmpty())throw Error('Empty desktop screenshot');
  return image.toPNG().toString('base64');
 },rect);
 fs.writeFileSync(file,Buffer.from(png,'base64'));
}
// Select by UTF-16 coordinates across formatting and link boundaries.
async function selectEditorText(locator,from,to){
 await locator.evaluate((el,[from,to])=>{
  el.focus();
  if(el.isContentEditable){
   const locate=offset=>{
    const nodes=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
    for(let n=nodes.nextNode();n;n=nodes.nextNode()){
     if(offset<=n.length)return [n,offset];
     offset-=n.length;
    }
    throw Error('Text selection outside field');
   };
   getSelection().setBaseAndExtent(...locate(from),...locate(to));
  }else el.setSelectionRange(from,to);
  el.dispatchEvent(new Event('select'));
 },[from,to]);
}

module.exports={playwright,selectEditorText,launchTestDesktop,desktopScreenshot,desktopExecutable,python,screenshotDir,launchOptions:{headless:true,...(executablePath?{executablePath}:{})}};
