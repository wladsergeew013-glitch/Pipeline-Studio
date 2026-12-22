// The PDF plug-in does not expose its zoom. Render accessible PDFs with the
// bundled PDF.js and keep the original URL as the iframe's native fallback.
const StudioPdfPreview=(()=>{
 const recent=new Map();
 const bounded=z=>Math.max(25,Math.min(500,Math.round(z)));
 const valid=z=>z==='width'||z==='page'||Number.isInteger(z)&&bounded(z)===z;
 const markup=`<!doctype html><html lang="ru"><meta charset="utf-8"><style>
 *{box-sizing:border-box}body{margin:0;background:#e6ebf3;font:14px system-ui;color:#415474}
 main{position:absolute;inset:0;overflow:auto;overscroll-behavior:contain;overflow-anchor:none;outline:none;scrollbar-gutter:stable}
 article{position:relative;margin:14px auto;background:white;box-shadow:0 2px 6px #23395828;overflow:hidden}
 canvas{display:block;width:100%;height:100%}
 .text{position:absolute;inset:0;width:100%!important;height:100%!important;line-height:1;text-size-adjust:none;forced-color-adjust:none}
 .text span,.text br{position:absolute;color:transparent;white-space:pre;transform-origin:0 0;cursor:text}
 .text span{font-size:calc(var(--total-scale-factor)*var(--font-height)*var(--min-font-size));transform:rotate(var(--rotate,0deg)) scaleX(var(--scale-x,1)) scale(calc(1 / var(--min-font-size)))}
 .text ::selection{background:#5b86fa55}
 :root{--rail:clamp(236px,23vw,324px);--blue:#354bd0;--line:#dce4f1}
 [hidden]{display:none!important}
 aside{position:absolute;inset:0 auto 0 0;width:var(--rail);background:#f8faff;border-right:1px solid #d2daea;display:flex;flex-direction:column;z-index:1}
 aside:not([hidden])+main{left:var(--rail)}
 button{font:inherit;border:0;background:none;color:inherit;cursor:pointer;padding:0}
 button:focus-visible,summary:focus-visible{outline:2px solid #6274de;outline-offset:-2px}
 nav{display:flex;flex:none;border-bottom:1px solid var(--line);padding:0 6px;background:#fff}
 nav button{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;min-height:40px;font-size:12px;font-weight:500;box-shadow:inset 0 -2px transparent}
 nav button:hover,.toc-row:hover{background:#edf2ff;color:var(--blue)}
 nav button[aria-selected=true]{color:var(--blue);box-shadow:inset 0 -2px currentColor;font-weight:600}
 nav svg{width:15px;height:15px}
 [role=tabpanel]{overflow:auto;overscroll-behavior:contain;flex:1;padding:12px 8px;scrollbar-width:thin}
 #thumbs button{display:block;width:min(78%,164px);margin:7px auto 22px;font-size:12px;text-align:center}
 #thumbs button div{background:white;box-shadow:0 1px 5px #21356233;margin-bottom:8px}
 #thumbs button:is(:hover,[aria-current=true]) div{outline:2px solid #4f59db;outline-offset:2px}
 #thumbs button[aria-current=true]{color:var(--blue);font-weight:600}
 #outline{font:13px/1.45 system-ui;color:#263d5e}
 #outline p{color:#5d708c;padding:0 8px}
 .toc-row{border-radius:5px;display:flex;align-items:baseline;gap:3px;padding:1px 5px 1px 0}
 .toc-row button{text-align:left;overflow-wrap:anywhere;min-width:0;flex:1;display:flex;gap:5px;padding:6px 0}
 .toc-row button span{margin-left:auto;font-size:11px;color:#667995;font-variant-numeric:tabular-nums;flex:none}
 .toc-row:has([aria-current=true]){color:var(--blue);background:#e5ecff}
 .toc-row .twist,.toc-row:before{flex:none;width:19px;justify-content:center;align-self:stretch}
 .toc-row:not(:has(.twist)):before{content:''}
 .twist svg{width:13px;height:16px}
 .twist[aria-expanded=true] svg{transform:rotate(90deg)}
 .branch{border-left:1px solid var(--line);margin-left:9px;padding-left:4px}
 .goto{position:absolute;cursor:pointer;border-radius:2px}
 .goto:hover,.goto:focus-visible{background:#2859ff18;box-shadow:inset 0 -2px #436bf0}
 @media(max-width:730px){:root{--rail:205px}nav button{font-size:11px;gap:4px}nav{padding:0 2px}}
 @media(max-width:540px){aside:not([hidden])+main{left:0}aside{box-shadow:6px 0 22px #1c36532b}}
 </style><body><aside hidden aria-label="Навигация по PDF">
 <nav role="tablist" aria-label="Содержание документа">
  <button role="tab" id="tab-thumbs" aria-controls="thumbs" aria-selected="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="2" y="1" width="12" height="14" rx="1"/><path d="M6 1v14M2 6h4M2 10h4"/></svg>Миниатюры</button>
  <button role="tab" id="tab-outline" aria-controls="outline" aria-selected="false" tabindex="-1" title="Оглавление и закладки PDF"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M1 3h2m2 0h10M1 8h2m2 0h10M1 13h2m2 0h10"/></svg>Оглавление</button>
 </nav>
 <div role="tabpanel" id="thumbs" aria-labelledby="tab-thumbs"></div>
 <div role="tabpanel" id="outline" aria-labelledby="tab-outline" hidden><p>Читаю оглавление…</p></div>
 </aside><main tabindex="0" aria-label="Страницы документа"><p style="text-align:center">Открываю PDF…</p></main></body></html>`;
 function button(id,icon,label){
  return `<button type="button" id="pdf-view-${id}" title="${label}" aria-label="${label}">${uiIcon(icon)}</button>`;
 }
 async function read(url,office){
  if(office)return new Uint8Array(await nativeCall('read-office-pdf',office));
  if(new URL(url,location.href).protocol==='file:')return new Uint8Array(await nativeCall('read-pdf',{url}));
  const r=await fetch(url,{referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)});
  if(!r.ok||Number(r.headers.get('content-length'))>64*1024*1024)throw Error('PDF недоступен для чтения');
  const bytes=new Uint8Array(await r.arrayBuffer());
  if(bytes.length>64*1024*1024)throw Error('Большой PDF');
  return bytes;
 }
 function mount(frame,url,sizeKey,office=null){
  const viewer=currentModal,dialog=frame.closest('.modal'),head=dialog.querySelector('.modal-head');
  const key='pipeline-studio:pdf-zoom:'+sizeKey;
  let mode=recent.get(key)||'width';
  try{const saved=JSON.parse(localStorage.getItem(key));if(valid(saved))mode=saved}catch{}
  const controls=document.createElement('div');
  controls.className='pdf-navigation';
  controls.setAttribute('role','group');controls.setAttribute('aria-label','Просмотр PDF');
  controls.innerHTML=`<div class="pdf-paging">
   ${button('thumbs','panels','Миниатюры и оглавление')}
   ${button('prev','chevronLeft','Предыдущая страница')}
   <input id="pdf-view-page" aria-label="Номер страницы" inputmode="numeric" value="1"><span id="pdf-view-total"></span>
   ${button('next','chevronRight','Следующая страница')}</div>
   <div class="pdf-magnification">${button('minus','zoomOut','Уменьшить')}
    <input id="pdf-view-zoom" aria-label="Масштаб PDF в процентах" inputmode="decimal" title="Масштаб от 25 до 500 %">
    ${button('plus','zoomIn','Увеличить')}
    ${button('width','pdfWidth','По ширине')}
    ${button('fit','fit','Вся страница')}</div>
   ${button('system','pdfPrint','Стандартный просмотр PDF, печать и скачивание')}`;
  head.querySelector('.preview-actions').before(controls);
  dialog.classList.add('pdf-reader');
  const field=id=>controls.querySelector('#pdf-view-'+id);
  const zoom=field('zoom'),page=field('page'),system=field('system');
  let session,disposed=false,target=Number(new URL(url,location.href).hash.match(/page=(\d+)/)?.[1])||1;
  let percent=100,native=false,limited=false;
  const oldDispose=viewer.onDispose;
  viewer.onDispose=()=>{disposed=true;session?.close();oldDispose?.()};
  function display(){
   zoom.value=percent+'%';
   field('minus').disabled=percent<=25;field('plus').disabled=percent>=500;
   field('width').setAttribute('aria-pressed',mode==='width');
   field('fit').setAttribute('aria-pressed',mode==='page');
  }
  function changeZoom(value,point){
   if(!valid(value))return display();
   mode=value;recent.set(key,mode);
   try{localStorage.setItem(key,JSON.stringify(mode))}catch{}
   if(limited)nativePage();
   else if(session)session.layout(point);
   if(typeof mode==='number'){percent=mode;display()}
  }
  function step(direction,point){
   const stops=[25,33,50,67,75,90,100,110,125,150,175,200,250,300,400,500];
   changeZoom(direction>0?stops.find(n=>n>percent)||500:stops.reverse().find(n=>n<percent)||25,point);
  }
  function bindInput(input,apply){
   input.onfocus=()=>input.select();
   input.onchange=()=>apply(Number(input.value.trim().replace(/%$/,'').replace(',','.')));
   input.onkeydown=e=>{
    if(e.key==='Enter'){e.preventDefault();input.blur()}
    if(e.key==='Escape'){e.stopPropagation();input.value=input===zoom?percent+'%':String(target);input.blur()}
   };
  }
  bindInput(zoom,v=>v>0?changeZoom(bounded(v)):display());
  bindInput(page,v=>session?.go(v||target));
  field('minus').onclick=()=>step(-1);field('plus').onclick=()=>step(1);
  field('width').onclick=()=>changeZoom('width');field('fit').onclick=()=>changeZoom('page');
  field('prev').onclick=()=>session?.go(target-1);field('next').onclick=()=>session?.go(target+1);
  field('thumbs').onclick=()=>session?.toggleSidebar();
  function nativePage(){
   const setting=mode==='width'?'view=FitH':mode==='page'?'view=Fit':'zoom='+mode;
   frame.src=url.split('#')[0]+'#page='+target+'&'+setting;
   if(typeof mode==='number')percent=mode;
   display();
   if(typeof mode==='string')zoom.value=mode==='width'?'Ширина':'Лист';
  }
  function switchViewer(useNative){
   native=useNative;
   session?.close();session=null;
   controls.classList.toggle('pdf-native',native);
   controls.classList.toggle('pdf-limited',limited);
   system.title=native?'Вернуться к просмотру Studio':'Стандартный просмотр PDF, печать и скачивание';
   system.setAttribute('aria-label',system.title);
   system.innerHTML=uiIcon(native?'undo':'pdfPrint');
   if(limited)system.hidden=true;
   if(native){
    nativePage();frame.removeAttribute('srcdoc');
   }else{
    frame.srcdoc=markup;
    frame.src=url;
   }
  }
  system.onclick=()=>switchViewer(!native);
  viewer.pdfPage=n=>{
   target=n;
   if(native)nativePage();
   else{frame.src=url.split('#')[0]+'#page='+n;session?.go(n)}
  };
  frame.onload=()=>{
   if(disposed||native||!frame.contentDocument?.querySelector('main'))return;
   session?.close();
   session=reader(frame.contentDocument);
  };
  function reader(doc){
   const area=doc.querySelector('main'),sidebar=doc.querySelector('aside'),rail=doc.querySelector('#thumbs'),win=doc.defaultView;
   const sheets=[],visible=new Set(),pending=new Map();
   let loading,pdf,lib,observer,thumbObserver,resize,closed=false,repaint,initial=true;
   const live=()=>!closed&&!disposed&&frame.contentDocument===doc;
   const close=()=>{
    closed=true;clearTimeout(repaint);observer?.disconnect();thumbObserver?.disconnect();resize?.disconnect();
    for(const job of pending.values())job.cancel();
    loading?.destroy().catch(()=>{});
   };
   function fallback(){
    if(!live())return;
    limited=true;switchViewer(true);
   }
   function indicate(n){
    target=n;
    if(document.activeElement!==page)page.value=n;
    field('prev').disabled=n===1;field('next').disabled=n===sheets.length;
    const old=rail.querySelector('[aria-current=true]');
    if(old!==rail.children[n-1]){
     old?.removeAttribute('aria-current');
     rail.children[n-1]?.setAttribute('aria-current','true');
     if(!sidebar.hidden&&!rail.hidden)rail.children[n-1]?.scrollIntoView({block:'nearest'});
    }
    selectEntry();
   }
   function go(n){
    target=n;
    if(!sheets.length||!area.clientWidth)return;
    n=Math.max(1,Math.min(sheets.length,Math.round(n)));
    indicate(n);page.value=n;
    area.scrollTop=sheets[n-1].offsetTop-14;
   }
   function active(){
    const y=area.scrollTop+Math.min(area.clientHeight*.35,250);
    let lo=0,hi=sheets.length-1;
    while(lo<hi){
     const mid=Math.ceil((lo+hi)/2);
     if(sheets[mid].offsetTop<=y)lo=mid;else hi=mid-1;
    }
    return lo+1;
   }
   function release(el){
    pending.get(el)?.cancel();pending.delete(el);
    el.replaceChildren();delete el.dataset.painted;
   }
   function measureSheet(el,p){
    if(el.base!==sheets[0].base||el===sheets[0])return;
    const base=el.base=p.getViewport({scale:96/72});
    rail.children[Number(el.dataset.number)-1].firstElementChild.style.aspectRatio=base.width+'/'+base.height;
    if(base.width!==sheets[0].base.width||base.height!==sheets[0].base.height)layout();
   }
   async function paint(el,thumb=false){
    if(!live()||!el.clientWidth||pending.has(el)||el.dataset.painted===String(el.clientWidth))return;
    const request={cancel(){this.cancelled=true;this.render?.cancel();this.text?.cancel()}};
    pending.set(el,request);
    try{
     const p=await pdf.getPage(+el.dataset.number);
     if(!live()||request.cancelled)return;
     const base=p.getViewport({scale:1}),width=el.clientWidth;
     if(!thumb)measureSheet(el,p);
     if(request.cancelled)return;
     const ratio=width/base.width;
     const scale=Math.min(ratio*Math.max(1,win.devicePixelRatio),Math.sqrt(10000000/(base.width*base.height)),8192/Math.max(base.width,base.height));
     const viewport=p.getViewport({scale}),canvas=doc.createElement('canvas');
     canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
     request.render=p.render({canvasContext:canvas.getContext('2d'),viewport});
     await request.render.promise;
     if(!live()||request.cancelled)return;
     el.replaceChildren(canvas);el.dataset.painted=width;
     if(!thumb){
      request.canvas=canvas;addLinks(el,p,viewport,request).catch(()=>{});
      const layer=doc.createElement('div');
      layer.className='text';layer.style.setProperty('--total-scale-factor',ratio);
      el.append(layer);
      request.text=new lib.TextLayer({textContentSource:p.streamTextContent(),container:layer,viewport:p.getViewport({scale:ratio})});
      await request.text.render();
     }
    }catch(error){if(!request.cancelled&&!thumb&&!el.firstChild)fallback()}
    finally{if(pending.get(el)===request)pending.delete(el)}
   }
   function layout(point){
    if(!live()||!sheets.length||!area.clientWidth)return;
    const first=sheets[0],x=point?.x??area.clientWidth/2,y=point?.y??0;
    const anchor=sheets[active()-1],ax=(area.scrollLeft+x-anchor.offsetLeft)/anchor.offsetWidth,ay=(area.scrollTop+y-anchor.offsetTop)/anchor.offsetHeight;
    const fit=Math.max(1,area.clientWidth-32)/first.base.width;
    const scale=mode==='width'?fit:mode==='page'?Math.min(fit,(area.clientHeight-28)/first.base.height):mode/100;
    percent=Math.max(1,Math.round(scale*100));display();
    for(const el of sheets){
     const width=Math.max(1,Math.round(el.base.width*scale));
     if(el.style.width!==width+'px'||el.style.height!==Math.round(el.base.height*scale)+'px'){
      pending.get(el)?.cancel();pending.delete(el);
      el.style.width=width+'px';el.style.height=Math.round(el.base.height*scale)+'px';
     }
    }
    if(initial){initial=false;go(target);area.scrollLeft=(area.scrollWidth-area.clientWidth)/2}
    else{
     area.scrollLeft=anchor.offsetLeft+ax*anchor.offsetWidth-x;
     area.scrollTop=anchor.offsetTop+ay*anchor.offsetHeight-y;
    }
    clearTimeout(repaint);repaint=setTimeout(()=>visible.forEach(el=>paint(el)),65);
   }
   // PDF outlines and in-page links (including R7 Office tables of contents)
   // use the same named or explicit PDF destinations. Only follow local jumps.
   const tabs=[...doc.querySelectorAll('nav [role=tab]')],outline=doc.querySelector('#outline');
   const destinations=new Map(),entries=[];
   let requested=false,jumpVersion=0,highlighted;
   function destination(dest){
    const key=JSON.stringify(dest);
    if(!destinations.has(key))destinations.set(key,(async()=>{
     const d=typeof dest==='string'?await pdf.getDestination(dest):dest;
     if(!Array.isArray(d)||!d.length)return;
     const index=Number.isInteger(d[0])?d[0]:await pdf.getPageIndex(d[0]);
     if(!Number.isInteger(index)||index<0||index>=pdf.numPages)return;
     const kind=d[1]?.name;
     const top=kind==='XYZ'?d[3]:kind==='FitR'?d[5]:['FitH','FitBH'].includes(kind)?d[2]:null;
     const left=['XYZ','FitR'].includes(kind)?d[2]:null;
     return {n:index+1,top,left};
    })().catch(()=>null));
    return destinations.get(key);
   }
   function selectEntry(){
    if(outline.hidden||sidebar.hidden)return;
    let best,nearest=-Infinity;
    for(const entry of entries){
     if(!entry.pos||entry.pos.n>target)continue;
     const sheet=sheets[entry.pos.n-1];
     const y=sheet.offsetTop+offset(sheet,entry.pos).y;
     if(y<=area.scrollTop+40&&y>=nearest){nearest=y;best=entry.button}
    }
    if(best===highlighted)return;
    highlighted?.removeAttribute('aria-current');
    highlighted=best;best?.setAttribute('aria-current','true');
   }
   function offset(sheet,pos){
    const v=sheet.base;
    const [x,y]=v.convertToViewportPoint(pos.left??v.viewBox[0],pos.top??v.viewBox[3]);
    return {x:x*sheet.offsetWidth/v.width,y:y*sheet.offsetHeight/v.height};
   }
   async function follow(dest){
    const version=++jumpVersion,pos=await destination(dest);
    if(!live()||version!==jumpVersion)return;
    if(!pos)return toast('Не удалось найти раздел в документе.');
    // A destination can be on an unpainted landscape or rotated page.
    // Resolve its real viewport before converting PDF coordinates.
    const sheet=sheets[pos.n-1];
    if(sheet!==sheets[0]&&sheet.base===sheets[0].base){
     const p=await pdf.getPage(pos.n).catch(()=>null);
     if(!live()||version!==jumpVersion)return;
     if(!p)return toast('Не удалось открыть страницу раздела.');
     measureSheet(sheet,p);
    }
    if(win.innerWidth<=540&&!sidebar.hidden)toggleSidebar();
    go(pos.n);
    const point=offset(sheet,pos);
    area.scrollTop=sheet.offsetTop+Math.max(0,point.y)-16;
    if(point.x+sheet.offsetLeft<area.scrollLeft||point.x+sheet.offsetLeft>area.scrollLeft+area.clientWidth)
     area.scrollLeft=sheet.offsetLeft+point.x-24;
    selectEntry();
   }
   function buildTree(nodes,container,depth=0){
    for(const node of nodes){
     const title=node.title?.trim()||'Раздел',children=node.items?.length&&depth<32;
     if(!children&&node.dest==null)continue;
     const row=doc.createElement('div'),button=doc.createElement('button');
     row.className='toc-row';button.textContent=title;button.title=title;
     container.append(row);
     if(children){
      const book=doc.createElement('div'),twist=doc.createElement('button');
      book.className='branch';book.hidden=depth>0;
      twist.className='twist';twist.innerHTML=uiIcon('chevronRight');
      twist.setAttribute('aria-label','Подразделы · '+title);
      twist.setAttribute('aria-expanded',!book.hidden);
      twist.onclick=()=>{book.hidden=!book.hidden;twist.setAttribute('aria-expanded',!book.hidden)};
      row.append(twist);container.append(book);
      if(node.dest==null)button.onclick=twist.onclick;
      buildTree(node.items,book,depth+1);
     }
     row.append(button);
     if(node.dest==null)continue;
     button.onclick=()=>follow(node.dest);
     entries.push({button,dest:node.dest});
    }
   }
   // Some office exports retain a linked contents page without /Outlines.
   // Match captions to real local links, never guess targets from page numbers.
   async function linkedContents(){
    for(let n=1;n<=Math.min(8,pdf.numPages)&&live();n++){
     const sheet=await pdf.getPage(n);
     const links=(await sheet.getAnnotations({intent:'display'})).filter(a=>a.subtype==='Link'&&a.dest!=null&&a.rect);
     if(!links.length)continue;
     const {items}=await sheet.getTextContent();
     const words=items.filter(t=>t.str?.trim());
     const heading=words.find(t=>/^(содержание|оглавление|contents|table of contents)$/i.test(t.str.trim()));
     if(!heading)continue;
     const rows=new Map();
     for(const link of links.sort((a,b)=>b.rect[3]-a.rect[3])){
      const [,bottom,,top]=link.rect,key=JSON.stringify(link.dest);
      if(bottom>=heading.transform[5]||rows.has(key))continue;
      const title=words.filter(t=>t.transform[5]>=bottom-1&&t.transform[5]<=top+1)
       .map(t=>t.str).join(' ').replace(/[.…·\s]+\d+\s*$/,'').replace(/[.…·\s]+$/,'').trim();
      if(title)rows.set(key,{title,dest:link.dest});
     }
     if(rows.size)return [...rows.values()];
    }
    return [];
   }
   async function fillOutline(){
    if(requested||!pdf)return;
    requested=true;
    try{
     const tree=await pdf.getOutline().catch(()=>null);
     if(!live())return;
     outline.replaceChildren();
     buildTree(tree||[],outline);
     if(!entries.length){
      const linked=await linkedContents();
      if(!live())return;
      buildTree(linked,outline);
     }
     if(!entries.length){
      const note=doc.createElement('p');
      note.textContent='В PDF нет закладок. Для перехода по страницам откройте «Миниатюры».';
      outline.append(note);return;
     }
     for(const entry of entries){
      entry.pos=await destination(entry.dest);
      if(!live())return;
      if(!entry.pos)continue;
      const number=doc.createElement('span');number.textContent=entry.pos.n;
      entry.button.append(number);
     }
     selectEntry();
    }catch{if(live())outline.textContent='Не удалось прочитать оглавление.'}
   }
   function switchTab(tab){
    for(const t of tabs){
     const show=t===tab;
     t.tabIndex=show?0:-1;t.setAttribute('aria-selected',show);
     doc.getElementById(t.getAttribute('aria-controls')).hidden=!show;
    }
    if(!outline.hidden){fillOutline();selectEntry()}
    else rail.children[target-1]?.scrollIntoView({block:'nearest'});
   }
   for(const tab of tabs){
    tab.onclick=()=>switchTab(tab);
    tab.onkeydown=e=>{
     if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
     e.preventDefault();
     const next=e.key==='Home'?tabs[0]:e.key==='End'?tabs[1]:tabs.find(t=>t!==tab);
     switchTab(next);next.focus();
    };
   }
   function toggleSidebar(){
    sidebar.hidden=!sidebar.hidden;
    field('thumbs').setAttribute('aria-pressed',!sidebar.hidden);
    if(!sidebar.hidden)switchTab(tabs.find(t=>t.tabIndex===0));
   }
   async function addLinks(el,p,viewport,request){
    const annotations=await p.getAnnotations({intent:'display'});
    if(!live()||request.cancelled||!el.firstChild||el.firstChild!==request.canvas)return;
    for(const a of annotations){
     if(a.subtype!=='Link'||a.dest==null||!a.rect)continue;
     const [x1,y1,x2,y2]=viewport.convertToViewportRectangle(a.rect);
     const link=doc.createElement('button');
     link.className='goto';link.title='Перейти к разделу';
     link.setAttribute('aria-label',link.title);
     Object.assign(link.style,{left:Math.min(x1,x2)*100/viewport.width+'%',top:Math.min(y1,y2)*100/viewport.height+'%',
      width:Math.abs(x1-x2)*100/viewport.width+'%',height:Math.abs(y1-y2)*100/viewport.height+'%'});
     link.onclick=()=>follow(a.dest);el.append(link);
    }
   }
   area.onscroll=()=>{if(sheets.length&&!initial&&area.clientWidth)indicate(active())};
   area.addEventListener('wheel',e=>{
    if(!(e.ctrlKey||e.metaKey)||!e.deltaY)return;
    e.preventDefault();step(-Math.sign(e.deltaY),{x:e.clientX-area.offsetLeft,y:e.clientY});
   },{passive:false});
   doc.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();dismissModal();return}
    if((e.ctrlKey||e.metaKey)&&['+','=','-','0'].includes(e.key)){
     e.preventDefault();if(e.key==='0')changeZoom(100);else step(e.key==='-'?-1:1);
    }
   });
   async function start(){
    const data=await read(url,office);
    if(!live())return;
    lib=await PdfFragments.engine();
    if(!live())return;
    field('thumbs').setAttribute('aria-pressed','false');
    loading=lib.getDocument({data,ownerDocument:doc,isEvalSupported:false,useWorkerFetch:false,useWasm:false,useSystemFonts:true});
    loading.onPassword=fallback;
    pdf=await loading.promise;
    if(!live())return;
    const first=await pdf.getPage(1);
    if(!live())return;
    const base=first.getViewport({scale:96/72});
    area.replaceChildren();field('total').textContent='/ '+pdf.numPages;
    observer=new win.IntersectionObserver(entries=>{
     for(const {target:el,isIntersecting} of entries){
      if(isIntersecting){visible.add(el);paint(el)}
      else{visible.delete(el);release(el)}
     }
    },{root:area,rootMargin:'240px 0px'});
    thumbObserver=new win.IntersectionObserver(entries=>{
     for(const {target:el,isIntersecting} of entries){
      if(isIntersecting)paint(el,true);else release(el);
     }
    },{root:rail});
    for(let i=1;i<=pdf.numPages;i++){
     const el=doc.createElement('article');el.base=base;el.dataset.number=i;
     el.setAttribute('aria-label','Страница '+i);
     sheets.push(el);area.append(el);observer.observe(el);
     const btn=doc.createElement('button'),mini=doc.createElement('div');
     mini.dataset.number=i;mini.style.aspectRatio=base.width+'/'+base.height;
     btn.setAttribute('aria-label','Страница '+i);
     btn.append(mini,String(i));btn.onclick=()=>{go(i);if(win.innerWidth<=540)toggleSidebar()};rail.append(btn);thumbObserver.observe(mini);
    }
    if(!outline.hidden)fillOutline();
    layout();resize=new win.ResizeObserver(()=>layout());resize.observe(area);
   }
   start().catch(fallback);
   return {close,layout,go,toggleSidebar};
  }
  limited=new URL(url,location.href).protocol==='file:'&&!desktopAvailable();
  percent=typeof mode==='number'?mode:100;
  display();
  switchViewer(limited);
 }
 return {mount};
})();
