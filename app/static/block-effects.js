// An independent overlay follows the same contour as the ports. Geometry,
// text, link hit areas and the printable representation remain unchanged.
const BlockEffects=(()=>{
 const palettes={
  ice:['Лёд','#215be6','#10bde5','#5851e9','#03c6a9'],
  dusk:['Сумерки','#6e42f1','#de3eaf','#465ff4','#fe8f47'],
  holiday:['Праздничная','#087e80','#ef495a','#f7a622','#406af6']
 };
 const choices=(node,line=false)=>line?{flow:'Движение по линии'}:
  node.type==='label'||node.junction||node.importPoint?{pulse:'Пульсация'}:
  {pulse:'Пульсация',neon:'Неоновый контур',garland:'Гирлянда'};
 const palette=n=>Object.hasOwn(palettes,n.lightPalette)?n.lightPalette:n.animation==='garland'?'holiday':'ice';
 const speeds={slow:'Медленно',normal:'Плавно',fast:'Быстро'};
 function fields(n,line,locked){
  const disabled=locked?'disabled':'';
  const base=`<label class="field">Эффект<select id="element-animation" ${disabled}>${optionList({'':'Без анимации',...choices(n,line)},n.animation||'')}</select></label>`;
  const lights=!line&&['neon','garland'].includes(n.animation);
  const pause=S.visibility.animations===false?'Анимации скрыты. Включите их на нижней панели.':
   matchMedia('(prefers-reduced-motion: reduce)').matches?'В системе включено уменьшение движения.':'';
  return base+(lights?`<div class="effect-options">
   <label class="field">Палитра<select id="light-palette" ${disabled}>${optionList(Object.fromEntries(Object.entries(palettes).map(([id,[title]])=>[id,title])),palette(n))}</select></label>
   <div class="effect-colors" aria-hidden="true">${palettes[palette(n)].slice(1).map(c=>`<i style="background:${c}"></i>`).join('')}</div>
   <label class="field">Скорость<select id="light-speed" ${disabled}>${optionList(speeds,n.lightSpeed||'normal')}</select></label>
   <label class="check-row"><input type="checkbox" id="light-icons" ${n.lightIcons!==false?'checked':''} ${disabled}>Подсвечивать значки</label>
   </div>`:'')+(pause?`<p class="tip">${pause}</p>`:'');
 }
 function set(node,field,line){
  if(node.editLocked||S.readOnly)return;
  const id=field.id,v=field.value;
  if(id==='element-animation'&&(!v||Object.hasOwn(choices(node,line),v))){
   change(()=>{if(v)node.animation=v;else delete node.animation});
  }else if(!line){
   if(id==='light-icons')change(()=>node.lightIcons=field.checked);
   if(id==='light-palette'&&Object.hasOwn(palettes,v))change(()=>node.lightPalette=v);
   if(id==='light-speed'&&Object.hasOwn(speeds,v))change(()=>node.lightSpeed=v);
  }
 }
 function render(n){
  const w=n.w,h=n.h,contour=nodeContour(n);
  const garland=n.animation==='garland';
  const [,a,b,c,d]=palettes[palette(n)];
  const seconds=n.lightSpeed==='slow'?8:n.lightSpeed==='fast'?3:5;
  let shape;
  if(Array.isArray(contour)){
   const points=contour.map(([x,y])=>x*w+','+y*h).join(' ');
   shape=`polygon points="${points}"`;
  }else if(contour==='oval'||contour==='circle'){
   const r=Math.min(w,h)/2;
   shape=`ellipse cx="${w/2}" cy="${h/2}" rx="${contour==='circle'?r:w/2}" ry="${contour==='circle'?r:h/2}"`;
  }else{
   shape=`rect width="${w}" height="${h}" rx="${contour==='rounded'?w*.09:Math.min(10,w/6,h/6)}" ry="${contour==='rounded'?h*.09:Math.min(10,w/6,h/6)}"`;
  }
  // With pathLength=100, dashes remain evenly spaced on any closed outline.
  const laps=Math.max(2,Math.min(32,Math.round((w+h)/38)));
  const string=[a,b,c,d].map((color,i)=>`<${shape} pathLength="${laps*4}" stroke="${color}" stroke-dasharray=".001 3.999" stroke-dashoffset="${i+.5}" style="animation-delay:-${seconds*i/4}s"/>`).join('');
  return `<svg aria-hidden="true" class="block-light ${garland?'garland':'neon'}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="--shine:${a};--tempo:${seconds}s">
    <${shape} class="light-rim" stroke="${a}"/>
    ${garland?`<g class="bulbs">${string}</g>`:
     `<${shape} class="light-run" pathLength="100" stroke="${b}"/><${shape} class="light-run light-tail" pathLength="100" stroke="${c}"/>`}
   </svg>`;
 }
 return {fields,set,render};
})();
