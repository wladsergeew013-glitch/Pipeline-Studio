'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {once}=require('node:events');
const {launchTestDesktop}=require('./browser_runtime');

async function checkClose(dirty){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-exit-'));
 const file=path.join(dir,'Схема.html'),report=path.join(dir,'close.txt');
 const original=fs.readFileSync(path.join(__dirname,'..','documents','Demo.html'));
 fs.writeFileSync(file,original);
 const instance=await launchTestDesktop(path.join(dir,'profile'),{args:[file]});
 const child=instance.process();
 try{
  const page=await instance.firstWindow();
  await page.waitForFunction(file=>window.Studio?.document.nativePath===file&&!Studio.state.home,file);
  const hidden=await instance.evaluate(({dialog,BrowserWindow},report)=>{
   // Record the answer supplied by the test harness before the process exits.
   const show=dialog.showMessageBoxSync;
   dialog.showMessageBoxSync=(...args)=>{
    const answer=show(...args);
    process.getBuiltinModule('fs').writeFileSync(report,args.at(-1).buttons[answer]);
    return answer;
   };
   return BrowserWindow.getAllWindows().every(window=>!window.isVisible());
  },report);
  assert(hidden);
  if(dirty)await page.evaluate(()=>Studio.change(()=>{Studio.state.project.title='Несохранённая правка';}));
  assert.equal(await page.evaluate(()=>!!(Studio.state.fileDirty||Studio.state.dirty)),dirty);
 }finally{
  await instance.close();
  if(child.exitCode===null&&child.signalCode===null)await once(child,'exit');
 }
 assert.equal(child.exitCode,0);
 assert.equal(fs.existsSync(report)?fs.readFileSync(report,'utf8'):'',dirty?'Закрыть без сохранения':'');
 assert(fs.readFileSync(file).equals(original));
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
 console.log('PASS Unattended desktop exit with '+(dirty?'unsaved changes':'an unchanged document')+' leaves the file intact');
}
(async()=>{await checkClose(true);await checkClose(false);})().catch(err=>{console.error(err);process.exitCode=1;});
