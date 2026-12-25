/* Sector Packing Visualizer
   Fans & site dots render as native MapLibre GeoJSON layers (GPU, projection-correct).
   Measure overlay (transient lines/markers) stays on a 2D canvas. */

let N = 0;
// Bottom sheet state (phones). 'var' so code anywhere can read it before the sheet section runs.
var sheetOn=false;           // true while the phone layout (bottom sheet) is active
var sheetVis=0;              // visible height of the sheet in px (0 on desktop)
var sheetCover=0;            // how much of the map counts as covered for "in view" (full counts as half)
let beamwidth = 120;         // sector beamwidth in degrees (120 or 180), global toggle
let HALF_BW = beamwidth/2;   // half-beamwidth used by the renderer
let sizeMode = 'px';         // 'px' = fixed on-screen pixels, 'm' = real-world meters
let sectorRadiusPx = 90;     // on-screen wedge radius in CSS pixels
let sectorRadiusM = 250;     // real-world wedge radius in meters
const SEC_COLORS = {1:"#f85149", 2:"#3fb950", 3:"#4f9dff"};
const MAX_SETS_LIST = 500;   // cap the in-view list for usability
const SITE_DOT = "#ffd500";  // yellow highlight for sites
const TWO_PI = Math.PI*2;

// measure tool
let measureMode=false;
let measurePts=[];           // up to 2 picked points: {lon,lat,i,label}
let measureEdges=[];         // drawn edge lines: {key, from:[lon,lat], to:[lon,lat], col}
const hiddenLines=new Set(); // line keys toggled off in the readout
let searchedSap=null;        // searched site highlight (sap_id) or null
let searchedSi=null;         // searched site index (into sites[]) or null
let searchedShowSecs=false;  // clicking the searched site's dot toggles its own sectors
let lastMeasureVals=null;    // distances of the current A/B pair (for the measurement log)
const measureLog=[];         // completed measurements this session (exported from the Export dialog)

// ---- data arrays (populated from a loaded CSV) ----
let lat,lon,az,siteOf,suffix,setId,sites;
let siteTypeArr=null;        // per-row site_type (2/3, 0 = not given)
let rawSecIds=new Map();     // row -> original sector_id, only where it differs from <sap>_<suffix>
let srcHeaders={};           // original header names as written in the CSV (for exports)
let siteSecStart=null, siteSecList=null;   // site -> its sector rows (CSR index)
let setMembers=new Map();    // set_id -> [rows]
let siteIndexByName=new Map();             // UPPERCASE sap_id -> site index
let setType=new Map();       // set_id -> site_type (2/3) when the CSV provides it
let hasSiteType=false;
let beamwidthLocked=false;   // true when selection's site_type drives beamwidth
const TYPE_TO_BW = {2:180, 3:120};   // 2-sector sites = 180deg, 3-sector = 120deg
let uniqueSets=0;
const selected = new Set();  // selected set_ids
let dataLoaded=false;
let inViewSetIds=[];         // all set_ids with sites in the current view (set list, export)

/* =========================================================================
   CSV parsing / ingest
   ========================================================================= */
function parseCSV(text){
  text = text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const lines = text.split('\n');
  let h=0; while(h<lines.length && lines[h].trim()==='') h++;
  if(h>=lines.length) throw new Error('Empty file');
  const rawHeader = lines[h].split(',').map(s=>s.trim().replace(/^"|"$/g,''));
  const header = rawHeader.map(s=>s.toLowerCase());
  // accepted column-name aliases (header already lowercased -> case-insensitive)
  const ALIASES = {
    sap: ['sap_id','site_id'],
    sec: ['sector_id','uid'],
    az:  ['azimuth','az'],
    lat: ['latitude','lat'],
    lon: ['longitude','long','lon'],
    set: ['set_id']
  };
  const OPTIONAL = { type: ['site_type','sector_count','sec_count'] };
  const resolve = names => { for(const n of names){ const idx=header.indexOf(n); if(idx>=0) return idx; } return -1; };
  const ci = { sap:resolve(ALIASES.sap), sec:resolve(ALIASES.sec), az:resolve(ALIASES.az),
               lat:resolve(ALIASES.lat), lon:resolve(ALIASES.lon), set:resolve(ALIASES.set),
               type:resolve(OPTIONAL.type) };   // -1 if absent (optional)
  for(const [k,v] of Object.entries(ci)){
    if(k==='type') continue;                    // site_type is optional
    if(v<0) throw new Error('Missing required column. Expected one of: '+ALIASES[k].join(', '));
  }
  const rows=[];
  for(let i=h+1;i<lines.length;i++){
    const ln=lines[i];
    if(!ln || ln.trim()==='') continue;
    const p=ln.split(',');
    const la=parseFloat(p[ci.lat]), lo=parseFloat(p[ci.lon]), a=parseFloat(p[ci.az]);
    const sid=parseInt(p[ci.set],10);
    if(!isFinite(la)||!isFinite(lo)||!isFinite(a)||!Number.isFinite(sid)) continue;
    const stype = ci.type>=0 ? parseInt(p[ci.type],10) : NaN;   // 2, 3, or NaN
    rows.push([ (p[ci.sap]||'').trim(), (p[ci.sec]||'').trim(), a, la, lo, sid, stype ]);
  }
  // remember the header names exactly as written, for "source" headers in exports
  const hdrs={};
  for(const k of ['sap','sec','az','lat','lon','set','type']) if(ci[k]>=0) hdrs[k]=rawHeader[ci[k]];
  return {rows, headers:hdrs};
}

function ingest(parsed){
  const rows=parsed.rows;
  N = rows.length;
  if(N===0) throw new Error('No valid data rows found');
  // Float64 keeps the CSV's coordinates/azimuths exactly (needed for faithful exports)
  lat=new Float64Array(N); lon=new Float64Array(N); az=new Float64Array(N);
  suffix=new Uint8Array(N); setId=new Uint32Array(N); siteOf=new Uint32Array(N);
  siteTypeArr=new Uint8Array(N);
  rawSecIds=new Map(); srcHeaders=parsed.headers||{};
  sites=[]; const sidx=new Map(); const us=new Set();
  setType=new Map();          // set_id -> site_type (2 or 3), if provided
  hasSiteType=false;
  for(let i=0;i<N;i++){
    const [sap,sec,a,la,lo,sid,stype]=rows[i];
    lat[i]=la; lon[i]=lo; az[i]=((a%360)+360)%360;
    let si=sidx.get(sap);
    if(si===undefined){ si=sites.length; sidx.set(sap,si); sites.push(sap); }
    siteOf[i]=si;
    const m=sec.lastIndexOf('_');
    const sfx = m>=0 ? parseInt(sec.slice(m+1),10) : NaN;
    suffix[i]= Number.isFinite(sfx) ? (sfx & 0xFF) : 0;
    if(sec !== sap+'_'+suffix[i]) rawSecIds.set(i, sec);   // keep only the ones we can't rebuild
    setId[i]=sid>=0 ? sid : 0;
    us.add(setId[i]);
    if(Number.isFinite(stype)){
      hasSiteType=true; siteTypeArr[i]=stype & 0xFF;
      if(!setType.has(setId[i])) setType.set(setId[i], stype);
    }
  }
  uniqueSets=us.size;
  buildIndexes();
  dataLoaded=true;
}

// lookup indexes: site -> rows (CSR), set -> rows, site name -> site index
function buildIndexes(){
  const nS=sites.length;
  siteSecStart=new Uint32Array(nS+1);
  for(let i=0;i<N;i++) siteSecStart[siteOf[i]+1]++;
  for(let s=0;s<nS;s++) siteSecStart[s+1]+=siteSecStart[s];
  siteSecList=new Uint32Array(N);
  const cur=siteSecStart.slice(0,nS);
  for(let i=0;i<N;i++) siteSecList[cur[siteOf[i]]++]=i;
  setMembers=new Map();
  for(let i=0;i<N;i++){ let a=setMembers.get(setId[i]); if(!a) setMembers.set(setId[i],(a=[])); a.push(i); }
  siteIndexByName=new Map();
  for(let s=0;s<nS;s++){ const k=sites[s].toUpperCase(); if(!siteIndexByName.has(k)) siteIndexByName.set(k,s); }
}
// a site's sector rows, ordered by sector number
function siteSecIdx(si){
  const out=Array.from(siteSecList.subarray(siteSecStart[si],siteSecStart[si+1]));
  return out.sort((a,b)=>suffix[a]-suffix[b]);
}

async function loadCSVText(text){
  ingest(parseCSV(text));
  document.getElementById('tot').textContent=N.toLocaleString();
  document.getElementById('sitesN').textContent=sites.length.toLocaleString();
  document.getElementById('setsN').textContent=uniqueSets.toLocaleString();
  selected.clear();
  document.getElementById('selN').textContent='0';
  searchedSap=null; searchedSi=null; searchedShowSecs=false;
  syncSearchClear();
  syncBeamwidthLock();
  refreshSetList(); rebuildLayers();
  const xb=document.getElementById('exportBtn'); if(xb) xb.disabled=false;
  toast('Loaded '+N.toLocaleString()+' sectors','ok',sites.length.toLocaleString()+' sites · '+uniqueSets.toLocaleString()+' sets');
}
function secId(i){ return sites[siteOf[i]]+'_'+suffix[i]; }
function rawSecId(i){ const r=rawSecIds.get(i); return r!==undefined ? r : secId(i); }
function colorFor(i){ return SEC_COLORS[suffix[i]] || "#8b949e"; }
function fmtAz(v){ return Number.isInteger(v) ? String(v) : String(+v.toFixed(2)); }

// Actual beamwidth of a sector: from the CSV's site_type when present (2 -> 180, 3 -> 120),
// otherwise the global setting. (The 120/180 toggle is hidden but kept for future studies.)
function halfBwFor(i){
  if(hasSiteType){ const bw=TYPE_TO_BW[siteTypeArr[i]]; if(bw) return bw/2; }
  return HALF_BW;
}
function bwFor(i){ return halfBwFor(i)*2; }

/* =========================================================================
   Geodesy helpers
   ========================================================================= */
function haversine(lo1,la1,lo2,la2){
  const R=6371008.8, toR=Math.PI/180;
  const dLa=(la2-la1)*toR, dLo=(lo2-lo1)*toR;
  const a=Math.sin(dLa/2)**2 + Math.cos(la1*toR)*Math.cos(la2*toR)*Math.sin(dLo/2)**2;
  return 2*R*Math.asin(Math.sqrt(a));
}
function bearing(la1,lo1,la2,lo2){
  const toR=Math.PI/180;
  const y=Math.sin((lo2-lo1)*toR)*Math.cos(la2*toR);
  const x=Math.cos(la1*toR)*Math.sin(la2*toR)-Math.sin(la1*toR)*Math.cos(la2*toR)*Math.cos((lo2-lo1)*toR);
  return (Math.atan2(y,x)/toR+360)%360;
}
function destPoint(la,lo,distM,brg){
  const R=6371008.8,toR=Math.PI/180,dr=distM/R;
  const b=brg*toR,l1=la*toR;
  const l2=Math.asin(Math.sin(l1)*Math.cos(dr)+Math.cos(l1)*Math.sin(dr)*Math.cos(b));
  const g2=lo*toR+Math.atan2(Math.sin(b)*Math.sin(dr)*Math.cos(l1), Math.cos(dr)-Math.sin(l1)*Math.sin(l2));
  return [l2/toR, g2/toR];
}
function fmtDist(m){ return m>=1000 ? (m/1000).toFixed(2)+' km' : Math.round(m)+' m'; }

/* =========================================================================
   Measure overlay (transient 2D canvas)
   ========================================================================= */
// A<->B dashed line: white on dark, near-black on light so it stays visible on either basemap
function abLineCol(){ return document.documentElement.dataset.theme==='light' ? '#1f2328' : '#ffffff'; }
function drawMeasure(){
  ensureSize();
  ctx.clearRect(0,0,cv.width,cv.height);
  if(measurePts.length===0) return;
  if(measurePts.length===2){
    for(const e of measureEdges){
      if(hiddenLines.has(e.key)) continue;
      const f=map.project([e.from[0],e.from[1]]);
      const t=map.project([e.to[0],e.to[1]]);
      ctx.beginPath();
      ctx.moveTo(f.x*dpr,f.y*dpr);ctx.lineTo(t.x*dpr,t.y*dpr);
      ctx.lineWidth=2.4*dpr;ctx.strokeStyle=e.col;ctx.stroke();
      for(const pt of [f,t]){
        ctx.beginPath();ctx.arc(pt.x*dpr,pt.y*dpr,4*dpr,0,TWO_PI);
        ctx.fillStyle=e.col;ctx.fill();
        ctx.lineWidth=1.4*dpr;ctx.strokeStyle="#0d1117";ctx.stroke();
      }
    }
    if(!hiddenLines.has('ab')){
      const a=map.project([measurePts[0].lon,measurePts[0].lat]);
      const b=map.project([measurePts[1].lon,measurePts[1].lat]);
      ctx.beginPath();
      ctx.setLineDash([6*dpr,5*dpr]);
      ctx.moveTo(a.x*dpr,a.y*dpr);ctx.lineTo(b.x*dpr,b.y*dpr);
      ctx.lineWidth=2*dpr;ctx.strokeStyle=abLineCol();ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  for(const p of measurePts){
    const s=map.project([p.lon,p.lat]);
    ctx.beginPath();ctx.arc(s.x*dpr,s.y*dpr,6*dpr,0,TWO_PI);
    ctx.fillStyle="#ffffff";ctx.fill();
    ctx.lineWidth=2*dpr;ctx.strokeStyle="#58a6ff";ctx.stroke();
    if(p.label){
      ctx.fillStyle="#04101f";
      ctx.font="bold "+(9*dpr)+"px system-ui,sans-serif";
      ctx.textAlign="center";ctx.textBaseline="middle";
      ctx.fillText(p.label, s.x*dpr, s.y*dpr+0.5*dpr);
    }
  }
}

/* =========================================================================
   Sets-in-view list
   ========================================================================= */
// Bounds of the part of the map you can actually see. On phones the bottom sheet covers the
// lower part of the map, so "in view" stops at the sheet's top edge. With the sheet at full
// height only a strip of map shows, so it counts as half (the list you were browsing stays).
// Desktop: map.getBounds().
function visibleBounds(){
  const b=map.getBounds();
  if(!sheetOn || sheetCover<=0) return b;
  const c=map.getCanvas(), w=c.clientWidth, h=Math.max(1, c.clientHeight-sheetCover);
  try{
    const pts=[[0,0],[w,0],[0,h],[w,h]].map(p=>map.unproject(p));
    if(pts.some(p=>!isFinite(p.lng)||!isFinite(p.lat))) return b;
    const lo=pts.map(p=>p.lng), la=pts.map(p=>p.lat);
    return new maplibregl.LngLatBounds([Math.min(...lo),Math.min(...la)],[Math.max(...lo),Math.max(...la)]);
  }catch(e){ return b; }
}
function refreshSetList(){
  if(!dataLoaded) return;
  const b=visibleBounds(),w=b.getWest(),e=b.getEast(),s=b.getSouth(),n=b.getNorth(),pad=0.02;
  const seen=new Map();
  for(let i=0;i<N;i++){
    const la=lat[i],lo=lon[i];
    if(lo<w-pad||lo>e+pad||la<s-pad||la>n+pad) continue;
    seen.set(setId[i], (seen.get(setId[i])||0)+1);
  }
  const ids=[...seen.keys()].sort((a,b)=>a-b);
  inViewSetIds=ids;
  document.getElementById('setInView').textContent=ids.length.toLocaleString();
  const list=document.getElementById('setlist');
  const empty=document.getElementById('setempty');
  if(ids.length===0){ list.innerHTML=''; empty.style.display='block';
    empty.textContent='No sets in the current view. Pan or zoom the map.'; return; }
  empty.style.display='none';
  const shown=ids.slice(0,MAX_SETS_LIST);
  let html=shown.map(id=>{
    const sel=selected.has(id)?' checked':'';
    const cls=selected.has(id)?' class="setrow sel"':' class="setrow"';
    return '<label'+cls+' data-id="'+id+'"><input type="checkbox"'+sel+'>'+
           '<span class="sid">Set '+id+'</span>'+
           '<span class="n">'+seen.get(id)+' sec</span></label>';
  }).join('');
  if(ids.length>MAX_SETS_LIST){
    html+='<div id="setempty" style="display:block">Showing first '+MAX_SETS_LIST+
          ' of '+ids.length.toLocaleString()+' sets in view. Zoom in to narrow down.</div>';
  }
  list.innerHTML=html;
  list.querySelectorAll('.setrow').forEach(row=>{
    const cb=row.querySelector('input');
    cb.addEventListener('change',()=>toggleSet(+row.dataset.id, cb.checked, row));
  });
}

function toggleSet(id, on, row){
  if(on) selected.add(id); else selected.delete(id);
  if(row) row.classList.toggle('sel', on);
  document.getElementById('selN').textContent=selected.size.toLocaleString();
  syncBeamwidthLock();
  rebuildLayers();
}

document.getElementById('clearSel').addEventListener('click',()=>{
  selected.clear();
  document.getElementById('selN').textContent='0';
  syncBeamwidthLock();
  refreshSetList(); rebuildLayers();
});

/* =========================================================================
   Size + beamwidth controls
   ========================================================================= */
const sizeRange=document.getElementById('sizeRange');
const sizeVal=document.getElementById('sizeVal');
const sizeUnit=document.getElementById('sizeUnit');
const btnPx=document.getElementById('modePx'), btnM=document.getElementById('modeM');

function fmtMeters(m){
  if(m>=1000){ sizeUnit.textContent='km'; return (m/1000).toFixed(m%1000===0?0:1); }
  sizeUnit.textContent='m'; return String(m);
}
function applyMode(mode){
  sizeMode=mode;
  if(mode==='px'){
    btnPx.classList.add('active'); btnM.classList.remove('active');
    sizeUnit.textContent='px';
    sizeRange.min=20; sizeRange.max=300; sizeRange.step=5;
    sizeRange.value=sectorRadiusPx; sizeVal.textContent=sectorRadiusPx;
  } else {
    btnM.classList.add('active'); btnPx.classList.remove('active');
    sizeRange.min=50; sizeRange.max=450000; sizeRange.step=50;
    sizeRange.value=sectorRadiusM; sizeVal.textContent=fmtMeters(sectorRadiusM);
  }
  rebuildLayers();
}
sizeRange.addEventListener('input',e=>{
  const v=+e.target.value;
  if(sizeMode==='px'){ sectorRadiusPx=v; sizeVal.textContent=v; }
  else { sectorRadiusM=v; sizeVal.textContent=fmtMeters(v); }
  scheduleRebuild();   // debounced; slider fires rapidly
});
btnPx.addEventListener('click',()=>applyMode('px'));
btnM.addEventListener('click',()=>applyMode('m'));

const bw120=document.getElementById('bw120'), bw180=document.getElementById('bw180');
const bwLockIcon=document.getElementById('bwLock');
function setBeamwidth(deg){
  beamwidth=deg; HALF_BW=deg/2;
  bw120.classList.toggle('active', deg===120);
  bw180.classList.toggle('active', deg===180);
  const sb=document.getElementById('subBw'); if(sb) sb.textContent=deg;
}
function applyBeamwidth(deg){          // manual click path
  if(beamwidthLocked) return;          // ignore while locked to data
  setBeamwidth(deg);
  rebuildLayers();
}
bw120.addEventListener('click',()=>applyBeamwidth(120));
bw180.addEventListener('click',()=>applyBeamwidth(180));

// derive beamwidth from the selection's site_type when uniform; lock the toggle if so
function syncBeamwidthLock(){
  let locked=false, deg=null;
  if(hasSiteType && selected.size>0){
    let type=null, uniform=true;
    for(const sid of selected){
      const t=setType.get(sid);
      if(t===undefined){ uniform=false; break; }
      if(type===null) type=t; else if(type!==t){ uniform=false; break; }
    }
    if(uniform && TYPE_TO_BW[type]!==undefined){ locked=true; deg=TYPE_TO_BW[type]; }
  }
  beamwidthLocked=locked;
  // reflect lock state in the UI
  bw120.disabled=locked; bw180.disabled=locked;
  document.getElementById('bwctl').classList.toggle('locked', locked);
  if(bwLockIcon) bwLockIcon.style.display = locked ? 'inline-flex' : 'none';
  if(locked && deg!==beamwidth) setBeamwidth(deg);
  return locked;
}

// debounce rapid slider input into ~1 rebuild per animation frame
let rebuildQueued=false;
function scheduleRebuild(){
  if(rebuildQueued) return;
  rebuildQueued=true;
  requestAnimationFrame(()=>{ rebuildQueued=false; rebuildLayers(); });
}

/* =========================================================================
   Measure tool
   ========================================================================= */
const measureBtn=document.getElementById('measureBtn');
const measureOut=document.getElementById('measureOut');
const SNAP_PX=14;

function setMeasureMode(on){
  measureMode=on;
  measureBtn.classList.toggle('active',on);
  map.getCanvas().style.cursor = on ? 'crosshair' : '';
  if(on){ measurePts=[]; renderMeasureOut(); drawMeasure(); }
}
measureBtn.addEventListener('click',()=>setMeasureMode(!measureMode));

// nearest drawn sector apex (selected sets + the searched site's sectors when shown), within SNAP_PX
function snapToSector(mx,my){
  const rows=drawnRows();
  if(!rows.length) return null;
  let best=null,bd=SNAP_PX;
  const b=map.getBounds(),w=b.getWest(),e=b.getEast(),s=b.getSouth(),n=b.getNorth(),pad=0.05;
  for(const i of rows){
    const la=lat[i],lo=lon[i];
    if(lo<w-pad||lo>e+pad||la<s-pad||la>n+pad) continue;
    const p=map.project([lo,la]);
    const d=Math.hypot(mx-p.x,my-p.y);
    if(d<bd){bd=d;best=i;}
  }
  return best;   // sector index or null
}

function distToFanEdge(fromLon,fromLat, i){
  const alon=lon[i], alat=lat[i], hb=halfBwFor(i);
  const radM=fanRadiusMeters(alat);
  const distAP=haversine(alon,alat,fromLon,fromLat);
  const brg=bearing(alat,alon,fromLat,fromLon);
  let da=((brg-az[i]+540)%360)-180;
  const within = Math.abs(da)<=hb;
  if(within){
    const ep=destPoint(alat,alon,radM,brg);
    return {dist:Math.abs(distAP - radM), pt:[ep[1],ep[0]]};
  } else {
    const edgeAz = az[i] + (da>0 ? hb : -hb);
    const proj = distAP*Math.cos((da - (da>0?hb:-hb))*Math.PI/180);
    const clamped=Math.max(0,Math.min(radM,proj));
    const ep=destPoint(alat,alon,clamped,edgeAz);
    return {dist:haversine(ep[1],ep[0], fromLon,fromLat), pt:[ep[1],ep[0]]};
  }
}
function fanBoundaryPts(i){
  const alat=lat[i], alon=lon[i], radM=fanRadiusMeters(alat), hb=halfBwFor(i);
  const a0=az[i]-hb, a1=az[i]+hb;
  const pts=[[alon,alat]];
  const EDGE_STEPS=8, ARC_STEP=Math.max(2,(2*hb)/40);
  for(let s=1;s<=EDGE_STEPS;s++){ const g=destPoint(alat,alon,radM*s/EDGE_STEPS,a0); pts.push([g[1],g[0]]); }
  for(let a=a0;a<=a1+1e-6;a+=ARC_STEP){ const g=destPoint(alat,alon,radM,a); pts.push([g[1],g[0]]); }
  for(let s=EDGE_STEPS-1;s>=1;s--){ const g=destPoint(alat,alon,radM*s/EDGE_STEPS,a1); pts.push([g[1],g[0]]); }
  return pts;
}
function fanToFanDist(i,j){
  const P=fanBoundaryPts(i), Q=fanBoundaryPts(j);
  let best=Infinity, bp=null, bq=null;
  for(const p of P) for(const q of Q){
    const d=haversine(p[0],p[1],q[0],q[1]);
    if(d<best){best=d;bp=p;bq=q;}
  }
  return {dist:best, from:bp, to:bq};
}

/* =========================================================================
   Legend (bottom-left). Shown while anything is drawn; the measure tool sits above it.
   ========================================================================= */
const legendEl=document.getElementById('legend');
const legendBody=document.getElementById('legendBody');
let legendUserFolded=false;     // folded by the user (header click)
let legendAutoFolded=false;     // folded automatically because the left column ran out of room
// 120-degree fan icon: apex at the bottom, arc on top, same shape as the fans on the map
const legendFan=c=>'<svg class="fan" viewBox="0 0 18 12"><path d="M9 10.5 L1.21 6 A9 9 0 0 1 16.79 6 Z" fill="'+c+
  '" fill-opacity=".32" stroke="'+c+'" stroke-width="1.3" stroke-linejoin="round"/><circle cx="9" cy="10.5" r="1.3" fill="'+c+'"/></svg>';
const MAX_LEGEND_SETS=8;        // longer set lists end in "+N more"
function sizeLabel(){
  if(sizeMode==='px') return sectorRadiusPx+' px';
  return sectorRadiusM>=1000 ? (+(sectorRadiusM/1000).toFixed(1))+' km' : sectorRadiusM+' m';
}
function updateLegend(){
  const rows=drawnRows();
  if(!rows.length && searchedSi==null){ legendEl.hidden=true; layoutLeftColumn(); return; }
  let h='';
  if(!rows.length){             // only the searched site's ring is on the map
    legendBody.innerHTML='<div class="lr"><span class="ico"><span class="ring"></span></span>Searched site</div>';
    legendEl.hidden=false; layoutLeftColumn(); return;
  }
  const counts={}, bws=new Set();
  for(const i of rows){ counts[suffix[i]]=(counts[suffix[i]]||0)+1; bws.add(bwFor(i)); }
  for(const n of [1,2,3]){
    const c=counts[n]||0;
    h+='<div class="lr'+(c?'':' dim')+'">'+legendFan(SEC_COLORS[n])+'Sector '+n+'<span class="k">'+c.toLocaleString()+'</span></div>';
  }
  // other sector numbers (4+, or IDs without a number) drawn in grey
  const other=Object.keys(counts).filter(k=>!SEC_COLORS[k]).reduce((t,k)=>t+counts[k],0);
  if(other) h+='<div class="lr">'+legendFan('#8b949e')+'Other<span class="k">'+other.toLocaleString()+'</span></div>';
  h+='<div class="sep"></div>';
  if(selected.size){
    const ids=[...selected].sort((a,b)=>a-b);
    const shown=ids.slice(0,MAX_LEGEND_SETS).join(', ')+(ids.length>MAX_LEGEND_SETS?' +'+(ids.length-MAX_LEGEND_SETS)+' more':'');
    h+='<div class="lsets"><span class="sub">'+(ids.length===1?'Set':'Sets')+'</span><span class="v">'+shown+'</span></div>';
  }
  const bw=[...bws].sort((a,b)=>b-a).map(v=>v+'°').join(' · ');
  h+='<div class="lr"><span class="sub">Beamwidth</span><span class="v">'+bw+'</span></div>';
  h+='<div class="lr"><span class="sub">Fan size</span><span class="v">'+sizeLabel()+'</span></div>';
  h+='<div class="sep"></div>';
  if(selected.size) h+='<div class="lr"><span class="ico"><span class="dot"></span></span>Site in selected set</div>';
  if(searchedSi!=null) h+='<div class="lr"><span class="ico"><span class="ring"></span></span>Searched site</div>';
  legendBody.innerHTML=h;
  legendEl.hidden=false;
  layoutLeftColumn();
}
// Stack the measure bar just above the legend. If the column would reach the top-left
// controls (small window + open measurement), fold the legend down to its header.
function layoutLeftColumn(){
  const mb=document.getElementById('measurebar');
  const stageH=document.getElementById('stage').clientHeight - (sheetOn?sheetVis:0);   // phones: above the sheet
  const TOP_RESERVE=60;          // keep clear of the Map menu button
  const place=()=>{ mb.style.bottom = legendEl.hidden ? '10px' : (10+legendEl.offsetHeight+8)+'px'; };
  const wantFold=()=>{
    if(legendEl.hidden) return false;
    legendEl.classList.remove('folded');   // measure with the legend open
    const total=10+legendEl.offsetHeight+8+mb.offsetHeight+TOP_RESERVE;
    return total>stageH;
  };
  legendAutoFolded=wantFold();
  legendEl.classList.toggle('folded', legendUserFolded||legendAutoFolded);
  document.getElementById('legendHead').setAttribute('aria-expanded', !(legendUserFolded||legendAutoFolded));
  place();
}
document.getElementById('legendHead').addEventListener('click',()=>{
  if(legendAutoFolded && !legendUserFolded) return;   // no room to open it right now
  legendUserFolded=!legendUserFolded;
  layoutLeftColumn();
});
window.addEventListener('resize',layoutLeftColumn);

function renderMeasureOut(){
  measureEdges=[];
  if(measurePts.length===0){ measureOut.style.display='none'; layoutLeftColumn(); return; }
  measureOut.style.display='block';
  if(measurePts.length===1){
    const t=measurePts[0].i!=null?'site':'point';
    measureOut.innerHTML='<span class="mk">A set ('+t+'). Click point B.</span>'+
      '<button class="mclear" id="mClear">Clear</button>';
  } else {
    const A=measurePts[0], B=measurePts[1];
    const d=haversine(A.lon,A.lat,B.lon,B.lat);
    const C1="#f59e0b", C2="#22d3ee", C3="#c084fc";
    function row(key,col,label,dist){
      const off=hiddenLines.has(key);
      return '<div class="mline'+(off?' off':'')+'">'+
        '<span class="msw" data-line="'+key+'" style="background:'+col+'" title="toggle line"></span>'+
        '<span class="mk">'+label+'</span> <b>'+fmtDist(dist)+'</b></div>';
    }
    let html=row('ab',abLineCol(),'A \u2194 B',d);
    lastMeasureVals={ab:d, abEdge:null, baEdge:null, ee:null};
    if(B.i!=null){
      const fe=distToFanEdge(A.lon,A.lat,B.i);
      lastMeasureVals.abEdge=fe.dist;
      measureEdges.push({key:'ab_edge', from:[A.lon,A.lat], to:fe.pt, col:C1});
      html+=row('ab_edge',C1,'A \u2192 B edge',fe.dist);
    }
    if(A.i!=null){
      const fe=distToFanEdge(B.lon,B.lat,A.i);
      lastMeasureVals.baEdge=fe.dist;
      measureEdges.push({key:'ba_edge', from:[B.lon,B.lat], to:fe.pt, col:C2});
      html+=row('ba_edge',C2,'B \u2192 A edge',fe.dist);
    }
    if(A.i!=null && B.i!=null){
      const ff=fanToFanDist(A.i,B.i);
      lastMeasureVals.ee=ff.dist;
      measureEdges.push({key:'ee', from:ff.from, to:ff.to, col:C3});
      const lbl = ff.dist<1 ? 'A edge \u2194 B edge <span class="mk">(overlap)</span>' : 'A edge \u2194 B edge';
      html+=row('ee',C3,lbl,ff.dist);
    }
    html+='<div class="mhint">tip: click a color to hide/show its line</div>';
    html+='<button class="mclear" id="mClear">Clear</button>';
    measureOut.innerHTML=html;
    measureOut.querySelectorAll('.msw[data-line]').forEach(el=>{
      el.addEventListener('click',()=>{
        const k=el.dataset.line;
        if(hiddenLines.has(k)) hiddenLines.delete(k); else hiddenLines.add(k);
        renderMeasureOut(); drawMeasure();
      });
    });
  }
  const c=document.getElementById('mClear');
  if(c) c.addEventListener('click',()=>{measurePts=[];hiddenLines.clear();renderMeasureOut();drawMeasure();});
  layoutLeftColumn();   // the readout's height changed: re-stack the left column
}

map.getCanvas().addEventListener('click',ev=>{
  if(!measureMode) return;
  const rect=map.getCanvas().getBoundingClientRect();
  const mx=ev.clientX-rect.left,my=ev.clientY-rect.top;
  const si=snapToSector(mx,my);
  let pt;
  if(si!=null){ pt={lon:lon[si],lat:lat[si],i:si}; }
  else { const ll=map.unproject([mx,my]); pt={lon:ll.lng,lat:ll.lat,i:null}; }
  if(measurePts.length>=2){ measurePts=[]; hiddenLines.clear(); }
  pt.label = measurePts.length===0 ? 'A' : 'B';
  measurePts.push(pt);
  renderMeasureOut();
  drawMeasure();
  if(measurePts.length===2) logMeasure();
});

// record a completed A/B measurement (exported from the Export dialog -> Measurements)
function logMeasure(){
  const v=lastMeasureVals; if(!v) return;
  const desc=p=> p.i!=null
    ? {kind:'site', site:sites[siteOf[p.i]], sector:rawSecId(p.i), set:setId[p.i], bw:bwFor(p.i), lat:p.lat, lon:p.lon}
    : {kind:'point', site:'', sector:'', set:'', bw:'', lat:p.lat, lon:p.lon};
  measureLog.push({
    at:new Date(), a:desc(measurePts[0]), b:desc(measurePts[1]),
    ab:v.ab, abEdge:v.abEdge, baEdge:v.baEdge, ee:v.ee,
    size: sizeMode==='m' ? sectorRadiusM : sectorRadiusPx, unit: sizeMode
  });
}

/* =========================================================================
   Hover tooltip (native feature query)
   ========================================================================= */
const tip=document.getElementById('tip');
function compass(deg){
  const dirs=['N','NE','E','SE','S','SW','W','NW'];
  return dirs[Math.round(((deg%360)/45))%8];
}
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let tipLastKey=null;   // cache: what's currently in the tooltip ('sec:<row>' or 'site:<idx>:<state>')
const DOT_HIT_PX=9;    // hover/click radius around a yellow site dot (dots themselves are ~3px)
const DOT_HIT_TOUCH=18;// same for a finger tap
let tipPinned=false;   // touch: tooltip opened by a tap; stays until the next tap or map move

// nearest site dot under the cursor (dotList is rebuilt with the layers in map.js)
function dotAt(mx,my,r){
  let best=null, bd=r||DOT_HIT_PX;
  for(const d of dotList){
    const p=map.project([d.lon,d.lat]);
    const dist=Math.hypot(mx-p.x,my-p.y);
    if(dist<=bd){ bd=dist; best=d; }
  }
  return best;
}
function sectorTipHtml(i){
  const col=colorFor(i), dir=compass(az[i]);
  return '<div class="thd"><span class="tsw" style="background:'+col+'"></span>'+
    '<span class="sid">'+esc(rawSecId(i))+'</span></div>'+
    '<div class="trow"><span class="tk">Set</span><span class="tv">'+setId[i]+'</span></div>'+
    '<div class="trow"><span class="tk">Azimuth</span><span class="tv">'+fmtAz(az[i])+'\u00b0 '+dir+'</span></div>'+
    '<div class="trow"><span class="tk">Beamwidth</span><span class="tv">'+bwFor(i)+'\u00b0</span></div>'+
    '<div class="trow"><span class="tk">Lat, Lon</span><span class="tv">'+lat[i].toFixed(5)+', '+lon[i].toFixed(5)+'</span></div>';
}
function siteTipHtml(d){
  const rows=siteSecIdx(d.si);
  let h='<div class="thd"><span class="tdot"></span><span class="sid">'+esc(sites[d.si])+'</span></div>'+
    '<table class="ttbl"><thead><tr><th>Sector ID</th><th>Set ID</th><th>Az</th></tr></thead><tbody>';
  for(const i of rows){
    h+='<tr><td><span class="tsw" style="background:'+colorFor(i)+'"></span>'+esc(rawSecId(i))+'</td>'+
       '<td>'+setId[i]+'</td><td>'+fmtAz(az[i])+'\u00b0</td></tr>';
  }
  h+='</tbody></table>';
  if(d.searched && !measureMode)
    h+='<div class="thint">'+(isTouchPtr()?'Tap':'Click')+' to '+(searchedShowSecs?'hide':'show')+' this site\'s sectors</div>';
  else if(isTouchPtr())
    h+='<div class="thint tclose">Tap elsewhere to close</div>';
  return h;
}
function placeTip(ev){
  const rect=map.getCanvas().getBoundingClientRect();
  const mx=ev.point.x, my=ev.point.y;
  const tw=tip.offsetWidth, th=tip.offsetHeight, gap=14;
  const H=rect.height-(sheetOn?sheetVis:0);          // phones: keep it above the bottom sheet
  let x=mx+gap, y=my+gap;
  if(x+tw>rect.width-6) x=mx-gap-tw;
  if(y+th>H-6) y=my-gap-th;
  if(x<6) x=6; if(y<6) y=6;
  tip.style.left=x+'px'; tip.style.top=y+'px';
  tip.classList.add('show');
}
map.on('mousemove',ev=>{
  if(isTouchPtr()) return;          // touch has no hover: tooltips open on tap (see 'click' below)
  if(!layersReady || !dataLoaded){ hideTip(); return; }
  const canvas=map.getCanvas();
  // 1) site dots take priority. The tooltip ignores the mouse, so it can't block measure clicks.
  const d=dotAt(ev.point.x, ev.point.y);
  if(d){
    const key='site:'+d.si+':'+(d.searched?(searchedShowSecs?1:0):'-')+':'+(measureMode?1:0);
    if(key!==tipLastKey){ tipLastKey=key; tip.innerHTML=siteTipHtml(d); tip.classList.add('wide'); }
    placeTip(ev);
    if(!measureMode) canvas.style.cursor = d.searched ? 'pointer' : '';
    return;
  }
  // 2) sector fans (not while measuring). Fans aren't clickable, so the cursor stays normal.
  if(measureMode){ hideTip(); return; }
  canvas.style.cursor='';
  const feats=drawnRowsCount()>0 ? map.queryRenderedFeatures(ev.point,{layers:[LYR_FILL]}) : [];
  if(feats.length){
    const i=feats[0].properties.i, key='sec:'+i;
    if(key!==tipLastKey){ tipLastKey=key; tip.innerHTML=sectorTipHtml(i); tip.classList.remove('wide'); }
    placeTip(ev);
  } else {
    hideTip();
  }
});
function hideTip(){ tip.classList.remove('show'); tipLastKey=null; tipPinned=false; }

// Mouse: only the searched site's dot is clickable: it shows/hides that site's own sectors.
// Touch: a tap also opens the tooltip of the site dot or fan under the finger; tapping
// empty map closes it. Ignored while measuring, so a measure tap never toggles anything.
map.on('click',ev=>{
  if(!dataLoaded) return;
  const touch=isTouchPtr();
  if(measureMode){ if(touch) hideTip(); return; }
  const d=dotAt(ev.point.x, ev.point.y, touch?DOT_HIT_TOUCH:DOT_HIT_PX);
  if(d && d.searched){
    searchedShowSecs=!searchedShowSecs;
    rebuildLayers();
    tipLastKey=null;
    tip.innerHTML=siteTipHtml(d); tip.classList.add('wide'); placeTip(ev);
    tipPinned=touch;
    return;
  }
  if(!touch) return;
  if(d){ tipLastKey=null; tip.innerHTML=siteTipHtml(d); tip.classList.add('wide'); placeTip(ev); tipPinned=true; return; }
  const feats=drawnRowsCount()>0 ? map.queryRenderedFeatures(ev.point,{layers:[LYR_FILL]}) : [];
  if(feats.length){
    tipLastKey=null; tip.innerHTML=sectorTipHtml(feats[0].properties.i)+'<div class="thint tclose">Tap elsewhere to close</div>';
    tip.classList.remove('wide'); placeTip(ev); tipPinned=true; return;
  }
  hideTip();
});
// a tapped tooltip belongs to a spot on the map: close it when the map moves
map.on('movestart',()=>{ if(tipPinned) hideTip(); });

/* =========================================================================
   Theme: System (default) / Light / Dark
   The initial theme is applied by a small script in index.html before the page paints.
   'system' follows the OS setting live, through the prefers-color-scheme media query.
   ========================================================================= */
const THEME_KEY='spv-theme';
const themeMQ=window.matchMedia('(prefers-color-scheme: dark)');
let themePref='system';
try{ themePref=localStorage.getItem(THEME_KEY)||'system'; }catch(e){}
function applyTheme(animate){
  const dark = themePref==='dark' || (themePref==='system' && themeMQ.matches);
  if(animate){ document.body.classList.add('theme-anim'); setTimeout(()=>document.body.classList.remove('theme-anim'),260); }
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  if(typeof renderMeasureOut==='function' && measurePts.length===2){ renderMeasureOut(); drawMeasure(); }
  document.querySelectorAll('#themeTog button').forEach(b=>{
    const on=b.dataset.theme===themePref;
    b.classList.toggle('active',on); b.setAttribute('aria-checked',on);
  });
}
document.getElementById('themeTog').addEventListener('click',e=>{
  const b=e.target.closest('button[data-theme]'); if(!b || b.dataset.theme===themePref) return;
  themePref=b.dataset.theme;
  try{ localStorage.setItem(THEME_KEY,themePref); }catch(err){}
  applyTheme(true);
});
// follow OS changes while on System
themeMQ.addEventListener('change',()=>{ if(themePref==='system') applyTheme(true); });
applyTheme(false);

/* =========================================================================
   Sidebar collapse  (button, or the [ key)
   ========================================================================= */
const appEl=document.getElementById('app');
const sidebarEl=document.getElementById('sidebar');
/* Smooth collapse/expand.
   Animating the sidebar's width changes the map area's size every frame, and MapLibre redraws the
   whole map on each size change, which made the slide stutter on every machine. Instead:
   - the map is held at the larger of its start/end sizes (anchored top-left) while the sidebar
     slides over or off it, so it is resized once per toggle: at the start when collapsing (it
     grows) or at the end when expanding (it shrinks). A matching pan keeps the view still.
   - MapLibre's own resize tracking is paused during the slide (it would redraw a second time).
   - MapLibre's right-hand control corners glide with the sidebar edge using a CSS transform with
     the same duration/easing, so no per-frame JavaScript is needed. */
const SB_MS=220;                                    // keep in sync with the #sidebar transition
let sbAnimating=false, sbTimer=null;
const stageEl=document.getElementById('stage'), mapBoxEl=document.getElementById('map');
function rightCorners(){ return [...mapBoxEl.querySelectorAll('.maplibregl-ctrl-top-right,.maplibregl-ctrl-bottom-right')]; }
function bottomCorners(){ return [...mapBoxEl.querySelectorAll('.maplibregl-ctrl-bottom-left,.maplibregl-ctrl-bottom-right')]; }
function setTrackResize(on){ if('_trackResize' in map) map._trackResize=on; }   // MapLibre v5 internal flag
function setMapBox(w,h){
  const c=map.getContainer(), w0=c.clientWidth, h0=c.clientHeight;
  if(w==null){ mapBoxEl.style.width=mapBoxEl.style.height=mapBoxEl.style.right=mapBoxEl.style.bottom=''; }
  else { mapBoxEl.style.right='auto'; mapBoxEl.style.bottom='auto'; mapBoxEl.style.width=w+'px'; mapBoxEl.style.height=h+'px'; }
  const dw=c.clientWidth-w0, dh=c.clientHeight-h0;
  if(dw||dh){
    map.resize();                                   // keeps the centre, so content shifts by half the change
    map.panBy([dw/2,dh/2],{animate:false});         // ...shift it back: nothing moves on screen
    resize(); drawMeasure();
  }
}
// place MapLibre's control corners at the visible stage edge: x/y = how much of the map is hidden
// on the right/bottom. With anim=true they glide there with the sidebar's own duration and easing.
function placeCorners(x,y,anim){
  const tr=anim?'transform '+SB_MS+'ms ease':'none';
  mapBoxEl.querySelectorAll('.maplibregl-ctrl-top-right,.maplibregl-ctrl-bottom-right,.maplibregl-ctrl-bottom-left').forEach(k=>{
    const right=!k.classList.contains('maplibregl-ctrl-bottom-left'), bottom=!k.classList.contains('maplibregl-ctrl-top-right');
    k.style.transition=tr;
    k.style.transform='translate('+(right?-x:0)+'px,'+(bottom?-y:0)+'px)';
  });
}
function clearCorners(){
  [...mapBoxEl.querySelectorAll('.maplibregl-ctrl-top-right,.maplibregl-ctrl-bottom-right,.maplibregl-ctrl-bottom-left')]
    .forEach(k=>{ k.style.transition=''; k.style.transform=''; });
}
function finishSidebarAnim(){
  if(!sbAnimating) return;
  clearTimeout(sbTimer);
  clearCorners();
  setMapBox(null);                                  // back to filling the stage (one resize if it shrank)
  sbAnimating=false;
  // let any pending resize-observer callback pass while tracking is still off, then turn it back on
  requestAnimationFrame(()=>requestAnimationFrame(()=>setTrackResize(true)));
  if(typeof layoutLeftColumn==='function') layoutLeftColumn();
}
function toggleSidebar(){
  if(sheetOn){ sheetStep(); return; }               // phones: '[' steps the bottom sheet instead
  if(sbAnimating) return;                           // ignore repeat presses mid-slide
  const w0=stageEl.clientWidth, h0=stageEl.clientHeight;
  // measure where the stage will end up (layout only; nothing is painted in between)
  sidebarEl.style.transition='none';
  appEl.classList.toggle('collapsed');
  const w1=stageEl.clientWidth, h1=stageEl.clientHeight;
  appEl.classList.toggle('collapsed');
  void sidebarEl.offsetWidth;
  sidebarEl.style.transition='';
  sbAnimating=true;
  setTrackResize(false);
  const W=Math.max(w0,w1), H=Math.max(h0,h1);
  // hold the map at the larger size (grows it now when collapsing, the one redraw),
  // and keep its controls at the currently visible edge
  setMapBox(W,H);
  placeCorners(W-w0, H-h0, false);
  const start=()=>{
    void mapBoxEl.offsetWidth;
    placeCorners(W-w1, H-h1, true);                 // glide with the sidebar
    appEl.classList.toggle('collapsed');
    sbTimer=setTimeout(finishSidebarAnim, SB_MS+250); // fallback if transitionend never fires
  };
  // collapsing: let the grown map paint first, so its redraw doesn't eat the slide's first frames
  if(W>w0 || H>h0) requestAnimationFrame(()=>requestAnimationFrame(start));
  else start();                                     // expanding: the map shrinks after the slide
}
document.getElementById('sidebarToggle').addEventListener('click',toggleSidebar);
document.addEventListener('keydown',e=>{
  if(e.key!=='[' || e.ctrlKey || e.metaKey || e.altKey) return;
  const t=document.activeElement && document.activeElement.tagName;
  if(t==='INPUT' || t==='TEXTAREA' || t==='SELECT') return;            // typing, not a shortcut
  if(!document.getElementById('exportModal').hidden) return;           // dialog open
  e.preventDefault(); toggleSidebar();
});
sidebarEl.addEventListener('transitionend',ev=>{
  if(ev.target!==sidebarEl || (ev.propertyName!=='width' && ev.propertyName!=='height')) return;
  finishSidebarAnim();
});

/* =========================================================================
   Bottom sheet (phones, <= 680 px wide)
   The map fills the screen; the panel is a card over its lower part with three heights:
     peek = handle + title + search,  half = 50% of the screen,  full = all but a strip of map.
   Drag the handle, the title row or the "Sets in view" row; tap the handle to step up.
   Smoothness: the map is never resized by the sheet. While dragging/animating, the card is
   held at its taller height and moved with a transform (no layout per frame); its real height
   is set once when it comes to rest. The floating map controls follow via --sheet-vis.
   ========================================================================= */
const sheetMQ=window.matchMedia('(max-width:680px)');
const sheetGrab=document.getElementById('sheetGrab');
const SHEET_MS=240;                     // keep in sync with the .sheet-anim transition in styles.css
let sheetSnap='peek';                   // 'peek' | 'half' | 'full'
let sheetAnimating=false, sheetTimer=null, sheetDrag=null;

function sheetHeights(){
  const H=appEl.clientHeight;
  // peek: from the card's top edge to the bottom of the search row, plus a margin
  const top=sidebarEl.getBoundingClientRect().top, srch=document.querySelector('.search').getBoundingClientRect().bottom;
  const safeB=parseFloat(getComputedStyle(sidebarEl).paddingBottom)||0;
  const peek=Math.min(Math.round(srch-top+12+safeB), Math.round(H*0.4));
  const full=Math.max(peek+40, H-72);
  const half=Math.min(full-40, Math.max(peek+40, Math.round(H*0.5)));
  return {peek, half, full};
}
function setSheetVis(v){
  sheetVis=v;
  appEl.style.setProperty('--sheet-vis', v+'px');
}
// the card at rest: real height = visible height, no transform
function sheetRest(v){
  clearTimeout(sheetTimer);
  appEl.classList.remove('sheet-anim');
  sidebarEl.style.height=v+'px';
  sidebarEl.style.transform='';
  setSheetVis(v);
  sheetCover = sheetSnap==='full' ? sheetHeights().half : v;
  appEl.classList.toggle('sheet-full', sheetSnap==='full');
  sheetAnimating=false;
  layoutLeftColumn();
  refreshSetList();                     // "in view" = the map above the sheet
  drawMeasure();
}
// move to a snap height; anim=false jumps there
function sheetGo(snap, anim){
  if(!sheetOn) return;
  sheetSnap=snap;
  const v1=sheetHeights()[snap];
  if(snap!=='full') appEl.classList.remove('sheet-full');      // controls reappear as it leaves full
  if(anim===false){ sheetRest(v1); return; }
  const v0=sheetVis;
  if(v0===v1){ sheetRest(v1); return; }
  // hold the card at the taller of the two heights, showing v0 of it
  const hold=Math.max(sidebarEl.offsetHeight, v0, v1);
  if(sidebarEl.offsetHeight!==hold){
    sidebarEl.style.height=hold+'px';
    sidebarEl.style.transform='translateY('+(hold-v0)+'px)';
    void sidebarEl.offsetHeight;
  }
  sheetAnimating=true;
  appEl.classList.add('sheet-anim');
  sidebarEl.style.transform='translateY('+(hold-v1)+'px)';
  setSheetVis(v1);
  clearTimeout(sheetTimer);
  sheetTimer=setTimeout(()=>sheetRest(v1), SHEET_MS+200);     // fallback if transitionend is missed
}
sidebarEl.addEventListener('transitionend',ev=>{
  if(!sheetOn || ev.target!==sidebarEl || ev.propertyName!=='transform' || !sheetAnimating) return;
  sheetRest(sheetVis);
});
// handle tap / '[' : peek -> half -> full -> half
function sheetStep(){ sheetGo(sheetSnap==='peek'?'half':sheetSnap==='half'?'full':'half'); }
// before moving the camera: make sure some map is visible (drop a full sheet to half)
function sheetEnsureMapVisible(){ if(sheetOn && sheetSnap==='full') sheetGo('half'); }
// flyTo offset that centres the target in the visible map (above the sheet)
function camOffset(){ sheetEnsureMapVisible(); return [0, sheetOn ? -sheetVis/2 : 0]; }

// ---- dragging ----
function sheetDragStart(e){
  if(!sheetOn || e.button>0) return;
  if(e.currentTarget!==sheetGrab && e.target.closest('button,input,select,textarea,a,label')) return;   // let controls work
  const h=sheetHeights();
  const hold=h.full;
  sheetDrag={y0:e.clientY, v0:sheetVis, h, hold, moved:false, fromGrab:e.currentTarget===sheetGrab,
             last:[{t:performance.now(), y:e.clientY}], raf:0, y:e.clientY, id:e.pointerId, el:e.currentTarget};
  e.currentTarget.setPointerCapture(e.pointerId);
}
function sheetDragMove(e){
  const d=sheetDrag; if(!d || e.pointerId!==d.id) return;
  d.y=e.clientY;
  if(!d.moved){
    if(Math.abs(d.y-d.y0)<6) return;      // still a tap
    d.moved=true;
    clearTimeout(sheetTimer); sheetAnimating=false;
    appEl.classList.remove('sheet-anim','sheet-full');
    appEl.classList.add('sheet-drag');
    sidebarEl.style.height=d.hold+'px';     // one layout: hold at full height for the drag...
    sidebarEl.style.transform='translateY('+(d.hold-d.v0)+'px)';   // ...still showing the same part
    hideTip();
  }
  d.last.push({t:performance.now(), y:d.y}); if(d.last.length>5) d.last.shift();
  if(!d.raf) d.raf=requestAnimationFrame(()=>{
    d.raf=0;
    let v=d.v0+(d.y0-d.y);
    const lo=d.h.peek, hi=d.h.full;
    if(v<lo) v=lo-(lo-v)*0.35;             // rubber-band past the ends
    if(v>hi) v=hi+(v-hi)*0.35;
    v=Math.max(Math.min(v,d.hold),40);
    sidebarEl.style.transform='translateY('+(d.hold-v)+'px)';
    setSheetVis(Math.round(v));
  });
}
function sheetDragEnd(e){
  const d=sheetDrag; if(!d || e.pointerId!==d.id) return;
  sheetDrag=null;
  if(d.raf) cancelAnimationFrame(d.raf);
  try{ d.el.releasePointerCapture(d.id); }catch(_){}
  appEl.classList.remove('sheet-drag');
  if(!d.moved){ if(d.fromGrab) sheetStep(); return; }
  // flick velocity (px/ms, + = upwards) over the last few samples
  const a=d.last[0], b=d.last[d.last.length-1];
  const vel=(b.t>a.t)?(a.y-b.y)/(b.t-a.t):0;
  const v=d.v0+(d.y0-d.y);
  const order=['peek','half','full'];
  let snap;
  if(Math.abs(vel)>0.45){                  // flick: next height in that direction
    if(vel>0) snap=order.find(k=>d.h[k]>v+8)||'full';
    else snap=[...order].reverse().find(k=>d.h[k]<v-8)||'peek';
  } else {                                  // slow drag: nearest height
    snap=order.reduce((best,k)=>Math.abs(d.h[k]-v)<Math.abs(d.h[best]-v)?k:best,'peek');
  }
  sheetGo(snap);
}
[sheetGrab, document.querySelector('#ctrl .hdr'), document.querySelector('#sets .sh')].forEach(el=>{
  el.addEventListener('pointerdown',sheetDragStart);
  el.addEventListener('pointermove',sheetDragMove);
  el.addEventListener('pointerup',sheetDragEnd);
  el.addEventListener('pointercancel',sheetDragEnd);
});
sheetGrab.addEventListener('keydown',e=>{
  if(e.key==='Enter'||e.key===' '){ e.preventDefault(); sheetStep(); }
  else if(e.key==='ArrowUp'){ e.preventDefault(); sheetGo(sheetSnap==='peek'?'half':'full'); }
  else if(e.key==='ArrowDown'){ e.preventDefault(); sheetGo(sheetSnap==='full'?'half':'peek'); }
});
// typing a search at peek: lift the sheet so the results list has room
document.getElementById('q').addEventListener('focus',()=>{ if(sheetOn && sheetSnap==='peek') sheetGo('half'); });

// ---- switching between desktop and phone layouts, and window resizes ----
function applySheetMode(){
  const on=sheetMQ.matches;
  if(on===sheetOn){
    if(!on || sheetDrag) return;
    if(sheetAnimating){ setTimeout(applySheetMode, SHEET_MS+250); return; }   // re-fit once it settles
    sheetRest(sheetHeights()[sheetSnap]);   // keyboard opened/closed, rotation
    return;
  }
  sheetOn=on;
  if(on){
    if(sbAnimating) finishSidebarAnim();
    legendUserFolded=true;                  // phones: legend starts folded (tap its header to open)
    sidebarEl.style.height=''; sidebarEl.style.transform='';
    sheetSnap=dataLoaded?'half':'peek';
    sheetRest(sheetHeights()[sheetSnap]);
    if(typeof closeAttribution==='function') closeAttribution();
  } else {
    clearTimeout(sheetTimer); sheetAnimating=false; sheetDrag=null;
    appEl.classList.remove('sheet-anim','sheet-full','sheet-drag');
    sidebarEl.style.height=''; sidebarEl.style.transform='';
    setSheetVis(0); sheetCover=0;
    hideTip();
    layoutLeftColumn(); refreshSetList();
  }
}
window.addEventListener('resize',applySheetMode);
applySheetMode();
if(document.fonts && document.fonts.ready) document.fonts.ready.then(()=>{ if(sheetOn && !sheetDrag && !sheetAnimating) sheetRest(sheetHeights()[sheetSnap]); });

/* =========================================================================
   Data picker
   ========================================================================= */
const picker=document.getElementById('picker');
const dropzone=document.getElementById('dropzone');
const fileInput=document.getElementById('fileInput');
const perr=document.getElementById('perr');
function showErr(msg){ perr.textContent=msg; }

async function handleFile(file){
  if(!file) return;
  showErr('');
  if(!/\.csv$/i.test(file.name) && file.type!=='text/csv' && file.type!==''){
    showErr('Please choose a .csv file.'); return;
  }
  document.getElementById('loading').style.display='flex';
  document.getElementById('lmsg').textContent='Parsing '+file.name+' ...';
  try{
    const text=await file.text();
    await loadCSVText(text);
    picker.style.display='none';
    document.getElementById('loading').style.display='none';
    if(sheetOn) sheetGo('half',false);              // phones: show stats and the set list
    fitToData();
  }catch(err){
    document.getElementById('loading').style.display='none';
    showErr(err.message||('Could not parse file'));
  }
}
function fitToData(){
  if(!dataLoaded||N===0) return;
  let mnLa=Infinity,mxLa=-Infinity,mnLo=Infinity,mxLo=-Infinity;
  for(let i=0;i<N;i++){
    if(lat[i]<mnLa)mnLa=lat[i]; if(lat[i]>mxLa)mxLa=lat[i];
    if(lon[i]<mnLo)mnLo=lon[i]; if(lon[i]>mxLo)mxLo=lon[i];
  }
  const pad=sheetOn?{top:60,bottom:sheetVis+30,left:30,right:30}:40;   // phones: above the sheet
  if(isFinite(mnLa)) map.fitBounds([[mnLo,mnLa],[mxLo,mxLa]],{padding:pad,duration:0});
}
document.getElementById('pickBtn').addEventListener('click',()=>fileInput.click());
fileInput.addEventListener('change',e=>handleFile(e.target.files[0]));
['dragenter','dragover'].forEach(ev=>dropzone.addEventListener(ev,e=>{
  e.preventDefault();e.stopPropagation();dropzone.classList.add('drag');
}));
['dragleave','drop'].forEach(ev=>dropzone.addEventListener(ev,e=>{
  e.preventDefault();e.stopPropagation();dropzone.classList.remove('drag');
}));
dropzone.addEventListener('drop',e=>{
  const f=e.dataTransfer.files&&e.dataTransfer.files[0];
  handleFile(f);
});

/* =========================================================================
   SAP search
   ========================================================================= */
const q=document.getElementById('q'),go=document.getElementById('go'),resBox=document.getElementById('results');
function flyToSite(siteName){
  const si=siteIndexByName.get(String(siteName).toUpperCase());
  if(si===undefined) return false;
  const i=siteSecList[siteSecStart[si]];
  searchedSap=sites[si]; searchedSi=si; searchedShowSecs=false;   // new search starts with its sectors hidden
  map.flyTo({center:[lon[i],lat[i]],zoom:15,offset:camOffset()}); rebuildLayers();
  syncSearchClear();
  return true;
}
// remove the searched site from the map (its ring, highlight and any shown sectors)
function clearSearchedSite(){
  if(searchedSi==null) return;
  searchedSap=null; searchedSi=null; searchedShowSecs=false;
  q.value=''; resBox.style.display='none';
  hideTip();
  rebuildLayers();
  syncSearchClear();
}
// the × in the search box is shown only while a site is searched
function syncSearchClear(){
  const b=document.getElementById('qClear');
  b.hidden = searchedSi==null;
  q.classList.toggle('has-clear', !b.hidden);
}
document.getElementById('qClear').addEventListener('click',clearSearchedSite);

// ---- search mode (Site / Set) ----
let searchMode='site';
const smSite=document.getElementById('smSite'), smSet=document.getElementById('smSet');
function setSearchMode(mode){
  searchMode=mode;
  smSite.classList.toggle('active', mode==='site');
  smSet.classList.toggle('active', mode==='set');
  q.placeholder = mode==='site' ? 'Search SAP / Site ID' : 'Search Set ID';
  q.value=''; resBox.style.display='none';
}
smSite.addEventListener('click',()=>setSearchMode('site'));
smSet.addEventListener('click',()=>setSearchMode('set'));

// select a set: check it in the list (if visible), draw it, and let beamwidth lock sync
function selectSet(id){
  selected.add(id);
  document.getElementById('selN').textContent=selected.size.toLocaleString();
  // reflect in the in-view list checkbox if present
  const row=document.querySelector('.setrow[data-id="'+id+'"]');
  if(row){ row.classList.add('sel'); const cb=row.querySelector('input'); if(cb) cb.checked=true; }
  syncBeamwidthLock();
  rebuildLayers();
}

function doSearchSet(){
  const term=q.value.trim();
  if(!term) return;
  const id=parseInt(term,10);
  if(!Number.isFinite(id) || String(id)!==term.replace(/^0+(?=\d)/,'')){
    resBox.style.display='none'; toast('Enter a numeric set ID','warn'); return;
  }
  // does this set exist in the data?
  const exists=setMembers.has(id);
  if(!exists){ resBox.style.display='none'; toast('Set '+id+' not found in the data','warn'); return; }
  if(selected.has(id)){ resBox.style.display='none'; toast('Set '+id+' is already selected','info'); return; }
  selectSet(id);
  resBox.style.display='none';
  const m=setMembers.get(id), bwSet=[...new Set(m.map(bwFor))].map(v=>v+'°').join('/');
  toast('Set '+id+' added','ok',m.length+' sector'+(m.length===1?'':'s')+' · '+bwSet);
}

function doSearch(){
  if(searchMode==='set'){ doSearchSet(); return; }
  const term=q.value.trim();
  if(!term)return;
  const parts=term.split(',');
  if(parts.length===2&&!isNaN(+parts[0])&&!isNaN(+parts[1])){
    map.flyTo({center:[+parts[1],+parts[0]],zoom:15,offset:camOffset()});resBox.style.display='none';return;
  }
  const t=term.toLowerCase(),matches=[];
  for(let s=0;s<sites.length&&matches.length<50;s++) if(sites[s].toLowerCase().includes(t)) matches.push(sites[s]);
  if(matches.length===0){resBox.style.display='none';toast('No site matches “'+term+'”','warn');return;}
  if(matches.length===1){flyToSite(matches[0]);resBox.style.display='none';return;}
  resBox.innerHTML=matches.map(m=>'<div data-s="'+m+'">'+m+'</div>').join('');
  resBox.style.display='block';
  resBox.querySelectorAll('div').forEach(d=>d.addEventListener('click',()=>{
    q.value=d.dataset.s;flyToSite(d.dataset.s);resBox.style.display='none';
  }));
}
go.addEventListener('click',doSearch);
q.addEventListener('keydown',e=>{
  if(e.key==='Enter') doSearch();
  else if(e.key==='Escape') clearSearchedSite();
});
