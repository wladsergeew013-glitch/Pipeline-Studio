// A target is a page (or slide) and a rectangle in normalized page coordinates.
// Keep a small raster excerpt for file:// readers without access to PDF bytes.
const PdfFragments=(()=>{
 const supported=m=>m&&(m.kind==='pdf'||m.kind==='document'||
  m.previewPath||m.previewMaterial||m.previewNativePath||m.previewURL||m.previewAsset);
 const unit=m=>fileType(m)==='slides'?'Слайд':'Страница';
 const limit=64*1024*1024;
 let library,worker;
 async function engine(){
  if(!library)library=(async()=>{
   const modules=await Promise.all(STUDIO_PDF_JS.map(async encoded=>{
    const stream=new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'));
    return URL.createObjectURL(new Blob([await new Response(stream).arrayBuffer()],{type:'text/javascript'}));
   }));
   try{
    const lib=await import(modules[0]);
    worker=modules[1];lib.GlobalWorkerOptions.workerSrc=worker;
    return lib;
   }finally{URL.revokeObjectURL(modules[0])}
  })().catch(e=>{library=null;throw e});
  return library;
 }
 async function bytes(m){
  const pdf=m.previewMaterial&&!DOC.pdfCopies?.has(m.id)?mat(m.previewMaterial):m;
  if(!pdf)throw Error('PDF-предпросмотр недоступен.');
  const preview=pdf===m&&m.kind!=='pdf';
  if(preview&&!DOC.pdfCopies?.has(m.id)&&!m.previewPath&&!m.previewNativePath&&!m.previewAsset&&!m.previewURL){
   if(desktopAvailable()&&canPreviewOffice(m))return new Uint8Array(await nativeCall('read-office-pdf',nativeSource(m)));
   throw Error('Укажите PDF-предпросмотр документа.');
  }
  const url=await resolveMaterial(pdf,preview);
  if(!url)throw Error('Выберите PDF-файл для разметки.');
  if(new URL(url,location.href).protocol==='file:'){
   if(desktopAvailable())return new Uint8Array(await nativeCall('read-pdf',{url}));
   throw Error('Браузер не может сам прочитать локальный PDF. Выберите его один раз для разметки.');
  }
  const response=await fetch(url,{signal:AbortSignal.timeout(20000)});
  if(!response.ok||Number(response.headers.get('content-length'))>limit)throw Error('Не удалось получить PDF до 64 МБ.');
  return new Uint8Array(await response.arrayBuffer());
 }
 const clamp=x=>Math.min(1,Math.max(0,x));
 function box(el,r){
  el.hidden=!r;
  if(r)Object.assign(el.style,{left:r.x*100+'%',top:r.y*100+'%',width:r.w*100+'%',height:r.h*100+'%'});
 }
 function picture(canvas,rect){
  const x=rect?Math.max(0,rect.x-.045):0,y=rect?Math.max(0,rect.y-.03):0;
  const w=rect?Math.min(1,rect.x+rect.w+.045)-x:1,h=rect?Math.min(1,rect.y+rect.h+.03)-y:1;
  const cut=document.createElement('canvas'),sw=w*canvas.width,sh=h*canvas.height;
  const scale=Math.min(1,1250/sw,1150/sh);
  cut.width=Math.max(1,Math.round(sw*scale));cut.height=Math.max(1,Math.round(sh*scale));
  cut.getContext('2d').drawImage(canvas,x*canvas.width,y*canvas.height,sw,sh,0,0,cut.width,cut.height);
  return {image:cut.toDataURL('image/webp',.9),mark:rect?{x:(rect.x-x)/w,y:(rect.y-y)/h,w:rect.w/w,h:rect.h/h}:null};
 }
 function thumbnail(parent,spot){
  if(!spot||!/^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(spot.image))return;
  const fig=document.createElement('figure');
  fig.className='pdf-excerpt';
  fig.innerHTML='<img alt="Сохранённый фрагмент документа"><i></i>';
  $('img',fig).src=spot.image;
  box($('i',fig),spot.mark);parent.append(fig);
 }
 function choose(m,original,onApply,title){
  settingsChild(()=>{
   const content=modal(title,`<div class="pdf-tools">
    <button id="pdf-prev" title="Назад">${uiIcon('chevronLeft')}</button>
    <label>${unit(m)} <input type="number" min="1" value="1" id="pdf-page"> <span id="pdf-total"></span></label>
    <button id="pdf-next" title="Вперёд">${uiIcon('chevronRight')}</button>
    <select aria-label="Масштаб страницы" id="pdf-scale"><option value="1">По ширине</option><option value="1.5">150%</option><option value="2">200%</option></select>
    <button id="pdf-whole">Вся страница</button>
    <button id="pdf-choose" hidden>Выбрать PDF…</button><input type="file" id="pdf-file" accept=".pdf" hidden>
   </div><div id="pdf-status" role="status">Открываю PDF…</div>
   <div class="pdf-scroll"><div class="pdf-paper" hidden><canvas></canvas><i hidden></i></div></div>`,
   `<small>Выделение и снимок фрагмента сохранятся в схеме. Файл останется без изменений.</small>
    ${original?'<button id="pdf-unset">Снять привязку</button>':''}<button id="pdf-set" class="primary" disabled>Применить</button>`);
   const area=$('.pdf-scroll',content),paper=$('.pdf-paper',area),canvas=$('canvas',paper),mark=$('i',paper);
   const input=$('#pdf-page'),status=$('#pdf-status'),apply=$('#pdf-set'),prev=$('#pdf-prev'),next=$('#pdf-next'),pick=$('#pdf-choose');
   let pdf,loading,painting,rect,start,number=1,hash='',dirty=false,matched=true;
   const update=()=>{
    box(mark,rect);
    status.textContent=(matched?'':'Версия PDF изменилась. Выберите место заново. ')+(rect?'Область выделена. Чтобы заменить, обведите другую.':'Обведите фрагмент мышью или сохраните страницу целиком.');
   };
   function failure(e){
    if(!content.isConnected)return;
    status.textContent=e.message||'Не удалось открыть PDF.';pick.hidden=false;apply.disabled=true;
   }
   async function show(n){
    if(!pdf||painting)return;
    number=Math.max(1,Math.min(pdf.numPages,Math.round(n)||1));
    input.value=number;
    prev.disabled=number===1;next.disabled=number===pdf.numPages;
    apply.disabled=true;painting=true;
    try{
     const page=await pdf.getPage(number);
     if(!content.isConnected)return;
     const basic=page.getViewport({scale:1}),scale=Math.min(2100/basic.width,2900/basic.height);
     const viewport=page.getViewport({scale});
     canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
     const task=page.render({canvasContext:canvas.getContext('2d'),viewport});
     painting=task;await task.promise;
     if(!content.isConnected)return;
     paper.hidden=false;apply.disabled=false;update();
     area.scrollTop=rect?Math.max(0,rect.y*paper.offsetHeight-90):0;
    }catch(e){failure(e)}
    finally{painting=null}
   }
   async function load(data){
    if(!content.isConnected)return;
    if(data.length>limit||!/^\s*%PDF-/.test(new TextDecoder().decode(data.slice(0,1024))))throw Error('Выберите PDF до 64 МБ.');
    hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
    matched=!original||original.hash===hash;
    const lib=await engine();
    if(!content.isConnected)return;
    loading=lib.getDocument({data,isEvalSupported:false,useWorkerFetch:false,useWasm:false,useSystemFonts:true});
    loading.onPassword=()=>{failure(Error('Для разметки нужен PDF без пароля.'));loading.destroy()};
    pdf=await loading.promise;
    if(!content.isConnected)return;
    input.max=pdf.numPages;$('#pdf-total').textContent='из '+pdf.numPages;
    rect=matched?original?.rect:null;pick.hidden=true;
    await show(original?.page||1);
   }
   bytes(m).then(load).catch(failure);
   pick.onclick=()=>$('#pdf-file').click();
   $('#pdf-file').onchange=async e=>{
    const file=e.target.files[0];e.target.value='';if(!file)return;
    try{
     if(file.size>limit)throw Error('Выберите PDF до 64 МБ.');
     const expected=(m.previewPath||m.previewNativePath||mat(m.previewMaterial)?.filename||(m.kind==='pdf'&&m.filename)||'').split(/[\\/]/).pop();
     if(expected&&expected!==file.name)throw Error('Выберите «'+expected+'».');
     await load(new Uint8Array(await file.arrayBuffer()));
    }catch(err){failure(err)}
   };
   const go=n=>{if(!pdf||painting)return;rect=null;dirty=true;show(n)};
   prev.onclick=()=>go(number-1);next.onclick=()=>go(number+1);
   input.onchange=()=>go(+input.value);
   input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();input.blur()}};
   $('#pdf-whole').onclick=()=>{rect=null;dirty=true;update()};
   $('#pdf-scale').onchange=e=>{paper.style.width=(+e.target.value*100)+'%'};
   const point=e=>{const r=canvas.getBoundingClientRect();return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)}};
   canvas.onpointerdown=e=>{
    if(e.button||painting)return;
    e.preventDefault();canvas.setPointerCapture(e.pointerId);start=point(e);
   };
   canvas.onpointermove=e=>{
    if(!start)return;
    const end=point(e);
    box(mark,{x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),w:Math.abs(start.x-end.x),h:Math.abs(start.y-end.y)});
   };
   canvas.onpointerup=e=>{
    if(!start)return;
    const end=point(e),w=Math.abs(start.x-end.x),h=Math.abs(start.y-end.y);
    if(w>.004&&h>.002){rect={x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),w,h};dirty=true}
    start=null;update();
   };
   canvas.onpointercancel=()=>{start=null;update()};
   function done(spot){closeModal();onApply(spot)}
   const save=()=>{if(!apply.disabled)done({page:number,rect:rect||null,hash,...picture(canvas,rect)})};
   apply.onclick=save;
   if(original)$('#pdf-unset').onclick=()=>done(null);
   currentModal.onDispose=()=>{painting?.cancel?.();loading?.destroy().catch(()=>{})};
   guardDraftClose(content.parentElement,()=>dirty,save);
  });
 }
 function set(node,material,term,slot,spot){
  node.pdfTargets=(node.pdfTargets||[]).filter(t=>t.material!==material||t.term!==term||t.slot!==slot);
  if(spot)node.pdfTargets.push({material,term,slot,spot});
  if(!node.pdfTargets.length)delete node.pdfTargets;
 }
 function get(node,material,term='',slot=''){
  return node?.pdfTargets?.find?.(t=>t.material===material&&t.term===term&&t.slot===slot)?.spot;
 }
 function owner(el){
  const node=el?.closest('[data-node],[data-source-owner]');
  const id=node?.dataset.node||node?.dataset.sourceOwner;
  if(!id)return;
  const cell=el.closest('[data-row-id][data-col-id],[data-cell]');
  const slot=cell?'cell:'+(cell.dataset.cell||JSON.stringify([cell.dataset.rowId,cell.dataset.colId])):'';
  return {id,slot};
 }
 function attach(m,context,viewer){
  const node=page().nodes.find(n=>n.id===context?.id);
  if(!node||!supported(m)||currentModal!==viewer)return;
  const slot=context.slot||'',spot=get(node,m.id,'',slot),head=$('.modal-head .preview-actions');
  if(!head)return;
  if(!S.readOnly&&!node.editLocked){
   const b=document.createElement('button'),label=spot?'Изменить место':'Указать место';
   b.innerHTML=uiIcon('pdfLocation')+'<span>'+label+'</span>';b.title=label;b.setAttribute('aria-label',label);
   b.id='pdf-link-position';head.prepend(b);
   b.onclick=()=>choose(m,spot,next=>{
    change(()=>set(node,m.id,'',slot,next));
    queueMicrotask(()=>{if(currentModal===viewer){closeModal();openMaterial(m.id,null,context).catch(e=>toast(e.message))}});
   },'Ссылка из блока №'+node.blockNumber);
  }
  if(spot)focus(spot,m);
 }
 function focus(spot,m,showPage=false){
  const frame=$('.modal iframe');
  if(!frame||!Number.isSafeInteger(spot.page)||spot.page<1)return;
  if(currentModal.pdfPage)currentModal.pdfPage(spot.page);
  else frame.src=frame.src.split('#')[0]+'#page='+spot.page;
  if(!spot.rect||showPage)return;
  const panel=document.createElement('div');panel.className='pdf-target-panel';
  panel.innerHTML=`<div>${unit(m)} ${spot.page} · Сохранённый фрагмент <button>Показать документ</button></div>`;
  thumbnail(panel,spot);
  if(!panel.querySelector('figure'))return;
  frame.parentElement.append(panel);frame.hidden=true;
  $('button',panel).onclick=()=>{frame.hidden=false;panel.remove()};
 }
 return {get,set,choose,owner,attach,focus,supported,unit,thumbnail,picture,engine,bytes};
})();
