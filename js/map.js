/* Sector Packing Visualizer — map.js
   All map-related setup: the MapLibre map, GeoJSON layers (fans + dots),
   canvas overlay sizing, zoom readout, and the top-left Map menu
   (base style, projection, label-category toggles).
   Data/UI logic (parsing, sets, measure, search) lives in app.js.
   Both share global scope; map.js loads first. */

/* =========================================================================
   Map + zoom control
   ========================================================================= */
const OFM = 'https://tiles.openfreemap.org/styles/';
const map=new maplibregl.Map({
  container:'map', style:OFM+'dark',
  center:[80.5,17.0], zoom:5, maxZoom:18
});

class ZoomReadout {
  onAdd(m){
    this._map=m;
    this._c=document.createElement('div');
    this._c.className='maplibregl-ctrl maplibregl-ctrl-group zoomctrl';
    this._c.innerHTML='<div class="zbtn"><span class="zicon">🔍</span><b id="zval">5.0</b></div>';
    return this._c;
  }
  onRemove(){ this._c.parentNode.removeChild(this._c); this._map=undefined; }
}
// Fit to selection: zooms to everything drawn (selected sets + searched site);
// with nothing drawn, to the whole loaded dataset.
class FitControl {
  onAdd(m){
    this._c=document.createElement('div');
    this._c.className='maplibregl-ctrl maplibregl-ctrl-group fitctrl';
    this._c.innerHTML='<button type="button" title="Fit to selection" aria-label="Fit to selection">'+
      '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 16 16"><path d="M1.5 1a.5.5 0 0 0-.5.5v4a.5.5 0 0 1-1 0v-4A1.5 1.5 0 0 1 1.5 0h4a.5.5 0 0 1 0 1zM10 .5a.5.5 0 0 1 .5-.5h4A1.5 1.5 0 0 1 16 1.5v4a.5.5 0 0 1-1 0v-4a.5.5 0 0 0-.5-.5h-4a.5.5 0 0 1-.5-.5M.5 10a.5.5 0 0 1 .5.5v4a.5.5 0 0 0 .5.5h4a.5.5 0 0 1 0 1h-4A1.5 1.5 0 0 1 0 14.5v-4a.5.5 0 0 1 .5-.5m15 0a.5.5 0 0 1 .5.5v4a1.5 1.5 0 0 1-1.5 1.5h-4a.5.5 0 0 1 0-1h4a.5.5 0 0 0 .5-.5v-4a.5.5 0 0 1 .5-.5"/></svg></button>';
    this._c.querySelector('button').addEventListener('click',()=>fitToSelection());
    return this._c;
  }
  onRemove(){ this._c.remove(); }
}
map.addControl(new ZoomReadout(),'bottom-right');
map.addControl(new maplibregl.NavigationControl(),'bottom-right');
map.addControl(new FitControl(),'bottom-right');
// place the fit button between the zoom readout and the +/- buttons
{ const corner=document.querySelector('.maplibregl-ctrl-bottom-right'), fit=corner&&corner.querySelector('.fitctrl'),
    nav=corner&&[...corner.children].find(c=>c.querySelector('.maplibregl-ctrl-zoom-in')); if(fit&&nav) corner.insertBefore(fit,nav); }

// collapse MapLibre's compact credits box to its (i) button (phones: it covers the legend)
function closeAttribution(){
  const a=document.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact');
  if(a){ a.classList.remove('maplibregl-compact-show'); a.removeAttribute('open'); }
}
function updateZoomLabel(){
  const el=document.getElementById('zval');
  if(el) el.textContent=map.getZoom().toFixed(1);
}

function fitToSelection(){
  if(typeof dataLoaded==='undefined' || !dataLoaded){ toast('Load a CSV first','warn'); return; }
  const rows=drawnRows();
  const pts=[];
  for(const i of rows){
    pts.push([lon[i],lat[i]]);
    // include the fan tips so the whole fan fits, not just the site
    const r=fanRadiusMeters(lat[i]);
    for(const a of [az[i]-halfBwFor(i), az[i], az[i]+halfBwFor(i)]){ const g=destPoint(lat[i],lon[i],r,a); pts.push([g[1],g[0]]); }
  }
  if(searchedSi!=null && !rows.length){ const i=siteSecList[siteSecStart[searchedSi]]; pts.push([lon[i],lat[i]]); }
  if(!pts.length){ fitToData(); toast('Nothing selected · showing all data','info'); return; }
  let w=Infinity,s=Infinity,e=-Infinity,n=-Infinity;
  for(const [x,y] of pts){ if(x<w)w=x; if(x>e)e=x; if(y<s)s=y; if(y>n)n=y; }
  // leave room for the legend (bottom-left) and the controls (right).
  // Phones: fit into the part of the map above the bottom sheet.
  let pad={top:60,bottom:60,left:legendEl.hidden?60:200,right:80};
  if(sheetOn){ sheetEnsureMapVisible(); pad={top:70,bottom:sheetVis+40,left:40,right:60}; }
  map.fitBounds([[w,s],[e,n]],{padding:pad,maxZoom:14,duration:600});
}

/* =========================================================================
   Toasts: short messages at the top centre of the map
   kind: 'ok' (green) | 'warn' (amber) | 'info' (blue)
   ========================================================================= */
const TOAST_ICONS={
  ok:'<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 16 16"><path d="M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0m-3.97-3.03a.75.75 0 0 0-1.08.022L7.477 9.417 5.384 7.323a.75.75 0 0 0-1.06 1.06L6.97 11.03a.75.75 0 0 0 1.079-.02l3.992-4.99a.75.75 0 0 0-.01-1.05z"/></svg>',
  warn:'<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 16 16"><path d="M8.982 1.566a1.13 1.13 0 0 0-1.96 0L.165 13.233c-.457.778.091 1.767.98 1.767h13.713c.889 0 1.438-.99.98-1.767zM8 5c.535 0 .954.462.9.995l-.35 3.507a.552.552 0 0 1-1.1 0L7.1 5.995A.905.905 0 0 1 8 5m.002 6a1 1 0 1 1 0 2 1 1 0 0 1 0-2"/></svg>',
  info:'<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 16 16"><path d="M8 16A8 8 0 1 0 8 0a8 8 0 0 0 0 16m.93-9.412-1 4.705c-.07.34.029.533.304.533.194 0 .487-.07.686-.246l-.088.416c-.287.346-.92.598-1.465.598-.703 0-1.002-.422-.808-1.319l.738-3.468c.064-.293.006-.399-.287-.47l-.451-.081.082-.381 2.29-.287zM8 5.5a1 1 0 1 1 0-2 1 1 0 0 1 0 2"/></svg>'
};
function toast(msg, kind, extra){
  kind=kind||'ok';
  const box=document.getElementById('toasts');
  while(box.children.length>=3) box.firstChild.remove();       // keep at most 3 on screen
  const t=document.createElement('div');
  t.className='toast '+kind;
  t.innerHTML=TOAST_ICONS[kind]+'<span></span>'+(extra?'<span class="tx"></span>':'');
  t.children[1].textContent=msg;
  if(extra) t.children[2].textContent=extra;
  box.appendChild(t);
  requestAnimationFrame(()=>t.classList.add('show'));
  setTimeout(()=>{ t.classList.remove('show'); setTimeout(()=>t.remove(),220); }, kind==='warn'?4000:2800);
}

/* =========================================================================
   Cursor coordinates (bottom of the map); click copies them
   ========================================================================= */
const coordPill=document.getElementById('coordPill'), coordTxt=document.getElementById('coordTxt');
let lastCoord=null;
// What kind of pointer touched the map last: 'mouse' | 'touch' | 'pen'.
// Touch has no hover, so hover features (tooltips, coordinates) switch to tap on touch.
let lastPtrType='mouse';
map.getCanvasContainer().addEventListener('pointerdown',e=>{ lastPtrType=e.pointerType||'mouse'; },true);
map.getCanvasContainer().addEventListener('pointermove',e=>{ if(e.pointerType==='mouse') lastPtrType='mouse'; },true);
const isTouchPtr=()=>lastPtrType==='touch';
function setCoord(ll){
  lastCoord=[ll.lat,ll.lng];
  coordTxt.textContent=lastCoord[0].toFixed(5)+', '+lastCoord[1].toFixed(5);
  coordPill.hidden=false;
}
map.on('mousemove',e=>{ if(!isTouchPtr()) setCoord(e.lngLat); });   // mouse: follows the cursor
map.on('click',e=>{ if(isTouchPtr()) setCoord(e.lngLat); });         // touch: the tapped point
coordPill.addEventListener('click',()=>{
  if(!lastCoord) return;
  const s=lastCoord[0].toFixed(5)+', '+lastCoord[1].toFixed(5);
  const done=()=>toast('Coordinates copied','ok',s);
  if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(s).then(done,()=>fallbackCopy(s,done));
  else fallbackCopy(s,done);
});
function fallbackCopy(s,done){
  const ta=document.createElement('textarea'); ta.value=s; ta.style.position='fixed'; ta.style.opacity='0';
  document.body.appendChild(ta); ta.select();
  try{ document.execCommand('copy'); done(); }catch(e){ toast('Could not copy','warn'); }
  ta.remove();
}

/* =========================================================================
   Canvas overlay sizing (measure tool draws here; owned by app.js)
   ========================================================================= */
const cv=document.getElementById('overlay'),ctx=cv.getContext('2d');
let dpr=window.devicePixelRatio||1;
function resize(){
  dpr=window.devicePixelRatio||1;
  const mc=map.getCanvas();
  const w=mc.clientWidth, h=mc.clientHeight;
  cv.width=Math.round(w*dpr); cv.height=Math.round(h*dpr);
  cv.style.width=w+'px'; cv.style.height=h+'px';
}
function ensureSize(){
  const mc=map.getCanvas();
  const w=mc.clientWidth, h=mc.clientHeight;
  if(cv.width!==Math.round(w*dpr) || cv.height!==Math.round(h*dpr)) resize();
}

/* =========================================================================
   Native GeoJSON layers: sector fans (fill+line) and site dots (circle)
   ========================================================================= */
const SRC_FANS='fans-src', LYR_FILL='fans-fill', LYR_LINE='fans-line';
const SRC_DOTS='dots-src', LYR_DOTS='dots-dots', LYR_RING='dots-ring';
let layersReady=false;

// current fan radius in meters, honoring px/m mode (px converted at current zoom+lat)
function fanRadiusMeters(lati){
  if(sizeMode==='m') return sectorRadiusM;
  const apex=map.project([0,lati]);
  const north=destPoint(lati,0,1000,0);
  const p=map.project([north[1],north[0]]);
  const pxPerKm=Math.hypot(p.x-apex.x,p.y-apex.y);
  const pxPerM=pxPerKm/1000;
  return pxPerM>0 ? sectorRadiusPx/pxPerM : 0;
}

// build a geodesic fan polygon (GeoJSON ring) for sector i, at its own beamwidth
function fanPolygon(i){
  const la=lat[i], lo=lon[i], hb=halfBwFor(i);
  const radM=fanRadiusMeters(la);
  const a0=az[i]-hb, a1=az[i]+hb;
  const step=Math.max(2,(2*hb)/48);
  const ring=[[lo,la]];
  for(let a=a0;a<=a1+1e-6;a+=step){
    const g=destPoint(la,lo,radM,a);
    ring.push([g[1],g[0]]);
  }
  ring.push([lo,la]);
  return ring;
}

// rows whose fans are drawn: every sector of the selected sets, plus the searched
// site's own sectors when its dot has been clicked on
function drawnRows(){
  if(!dataLoaded) return [];
  const out=[], seen=new Set();
  for(const sid of selected){ const m=setMembers.get(sid); if(m) for(const i of m){ out.push(i); seen.add(i); } }
  if(searchedShowSecs && searchedSi!=null)
    for(const i of siteSecIdx(searchedSi)) if(!seen.has(i)) out.push(i);
  return out;
}
let drawnCount=0;
function drawnRowsCount(){ return drawnCount; }

// site dots on the map, kept for hover / click hit-testing in app.js:
// { si, lon, lat, searched }
let dotList=[];

// (re)build the GeoJSON for selected sets + site dots, and push to the sources
function rebuildLayers(){
  if(!layersReady) return;
  updateZoomLabel();
  const fanFeats=[], dotSites=new Map();
  for(const i of drawnRows()){
    fanFeats.push({
      type:'Feature',
      properties:{ i, color:colorFor(i) },
      geometry:{ type:'Polygon', coordinates:[fanPolygon(i)] }
    });
    if(selected.has(setId[i])) dotSites.set(siteOf[i],[lon[i],lat[i]]);
  }
  drawnCount=fanFeats.length;
  const dotFeats=[];
  dotList=[];
  for(const [si,ll] of dotSites){
    dotFeats.push({type:'Feature',properties:{ring:0},geometry:{type:'Point',coordinates:ll}});
    if(si!==searchedSi) dotList.push({si, lon:ll[0], lat:ll[1], searched:false});
  }
  if(searchedSi!=null){
    const i=siteSecList[siteSecStart[searchedSi]];
    dotFeats.push({type:'Feature',properties:{ring:1,on:searchedShowSecs?1:0},geometry:{type:'Point',coordinates:[lon[i],lat[i]]}});
    dotList.push({si:searchedSi, lon:lon[i], lat:lat[i], searched:true});
  }
  map.getSource(SRC_FANS).setData({type:'FeatureCollection',features:fanFeats});
  map.getSource(SRC_DOTS).setData({type:'FeatureCollection',features:dotFeats});
  document.getElementById('vis').textContent=fanFeats.length.toLocaleString();
  drawMeasure();
  updateLegend();   // the legend describes exactly what was just drawn
}

function addLayers(){
  map.addSource(SRC_FANS,{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addLayer({ id:LYR_FILL, type:'fill', source:SRC_FANS,
    paint:{ 'fill-color':['get','color'], 'fill-opacity':0.22 } });
  map.addLayer({ id:LYR_LINE, type:'line', source:SRC_FANS,
    paint:{ 'line-color':['get','color'], 'line-width':1.2, 'line-opacity':0.95 } });

  map.addSource(SRC_DOTS,{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addLayer({ id:LYR_RING, type:'circle', source:SRC_DOTS,
    filter:['==',['get','ring'],1],
    // ring around the searched site; lightly filled while its own sectors are shown
    paint:{ 'circle-radius':9, 'circle-color':['case',['==',['get','on'],1],'rgba(255,213,0,0.22)','rgba(0,0,0,0)'],
            'circle-stroke-color':SITE_DOT, 'circle-stroke-width':1.6 } });
  map.addLayer({ id:LYR_DOTS, type:'circle', source:SRC_DOTS,
    paint:{ 'circle-radius':['case',['==',['get','ring'],1],5,3.2],
            'circle-color':SITE_DOT, 'circle-stroke-color':'#0d1117', 'circle-stroke-width':1.4 } });
  layersReady=true;
}

/* =========================================================================
   Map labels — categorise the style's symbol layers and toggle visibility.
   OpenMapTiles/OpenFreeMap layer-id conventions are matched by pattern.
   ========================================================================= */
const LABEL_CATS = {
  // order matters only for row display; matching is by id substring
  place:   { test:id => /(place|country|state|continent|city|town|village|country_|place_)/.test(id) && isSymbol(id),
             el:null },
  poi:     { test:id => /poi/.test(id) && isSymbol(id), el:null },
  road:    { test:id => /(road.*name|.*name.*road|highway.*name|label.*road|road.*label|roadname)/.test(id) && isSymbol(id), el:null },
  transit: { test:id => /(transit|station|aeroway|airport|ferry|rail.*name)/.test(id) && isSymbol(id), el:null }
};
// labels off by default
const labelState = { place:false, poi:false, road:false, transit:false };

function isSymbol(id){
  const l=map.getLayer(id);
  return l && l.type==='symbol';
}

// collect the current style's symbol layers into categories
function categorizeLabelLayers(){
  const style=map.getStyle();
  if(!style||!style.layers) return {};
  const groups={place:[],poi:[],road:[],transit:[]};
  for(const lyr of style.layers){
    if(lyr.type!=='symbol') continue;
    const id=lyr.id.toLowerCase();
    if(/poi/.test(id)) groups.poi.push(lyr.id);
    else if(/(transit|station|aeroway|airport|ferry)/.test(id)) groups.transit.push(lyr.id);
    else if(/(road|highway|street|motorway|path|route)/.test(id)) groups.road.push(lyr.id);
    else groups.place.push(lyr.id);   // remaining symbol layers = place/name labels
  }
  return groups;
}

// apply current labelState to the map's layers, and hide UI rows for empty categories
function applyLabelVisibility(){
  const groups=categorizeLabelLayers();
  for(const cat of ['place','poi','road','transit']){
    const ids=groups[cat]||[];
    const row=document.querySelector('.lblchip[data-cat="'+cat+'"]');
    if(row) row.style.display = ids.length ? 'flex' : 'none';
    const vis = labelState[cat] ? 'visible' : 'none';
    for(const id of ids){
      try{ map.setLayoutProperty(id,'visibility',vis); }catch(e){/* layer may lack layout */}
    }
  }
}

function setLabelCategory(cat,on){
  labelState[cat]=on;
  applyLabelVisibility();
}

/* =========================================================================
   Map menu (top-left): open/close, style, projection, labels
   ========================================================================= */
const mapMenuBtn=document.getElementById('mapMenuBtn');
const mapMenuPanel=document.getElementById('mapMenuPanel');
mapMenuBtn.addEventListener('click',e=>{
  e.stopPropagation();
  const open=mapMenuPanel.hasAttribute('hidden');
  if(open){ mapMenuPanel.removeAttribute('hidden'); mapMenuBtn.classList.add('active'); }
  else { mapMenuPanel.setAttribute('hidden',''); mapMenuBtn.classList.remove('active'); }
});
// click outside closes it
document.addEventListener('click',e=>{
  if(!document.getElementById('mapmenu').contains(e.target)){
    mapMenuPanel.setAttribute('hidden',''); mapMenuBtn.classList.remove('active');
  }
});

// style selector
const styleSelEl=document.getElementById('styleSel');
const styleWrap=styleSelEl.closest('.selectwrap');
// caret animation: rotate while the native picker is (likely) open.
// native <select> has no open/close event, so approximate via focus/blur + change.
styleSelEl.addEventListener('focus',()=>styleWrap&&styleWrap.classList.add('open'));
styleSelEl.addEventListener('blur',()=>styleWrap&&styleWrap.classList.remove('open'));
styleSelEl.addEventListener('change',()=>styleWrap&&styleWrap.classList.remove('open'));
// Satellite basemap: Esri World Imagery raster tiles, with Esri's boundaries & place-names
// overlay on top (toggled by the "Satellite place names" switch). Attribution per Esri terms.
const ESRI='https://server.arcgisonline.com/ArcGIS/rest/services/';
function satelliteStyle(){
  return { version:8,
    sources:{
      'esri-imagery':{ type:'raster', tileSize:256, maxzoom:19,
        attribution:'Imagery © <a href="https://www.esri.com">Esri</a>, Maxar, Earthstar Geographics, and the GIS User Community',
        tiles:[ESRI+'World_Imagery/MapServer/tile/{z}/{y}/{x}'] },
      'esri-labels':{ type:'raster', tileSize:256, maxzoom:19,
        tiles:[ESRI+'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'] }
    },
    layers:[
      { id:'esri-imagery', type:'raster', source:'esri-imagery' },
      { id:'esri-labels', type:'raster', source:'esri-labels',
        layout:{ visibility: satLabelsEl.checked ? 'visible' : 'none' } }
    ] };
}
const satLabelsEl=document.getElementById('satLabels');
const satLabelsRow=document.getElementById('satLabelsRow');
satLabelsEl.addEventListener('change',()=>{
  if(map.getLayer('esri-labels')) map.setLayoutProperty('esri-labels','visibility',satLabelsEl.checked?'visible':'none');
});
styleSelEl.addEventListener('change',e=>{
  const key=e.target.value, sat = key==='satellite';
  layersReady=false;
  // satellite has no vector labels: hide the Places/POI chips, show the place-names switch instead
  document.getElementById('mmLabels').hidden = sat;
  satLabelsRow.hidden = !sat;
  map.once('idle',()=>{
    if(!map.getSource(SRC_FANS)){ addLayers(); rebuildLayers(); }
    if(currentProjection==='globe') map.setProjection({type:'globe'});
    if(!sat) applyLabelVisibility();   // re-apply label prefs to the new style's layers
  });
  map.setStyle(sat ? satelliteStyle() : OFM+key);
});

// projection toggle (flat Mercator / globe)
let currentProjection='mercator';
const projMercator=document.getElementById('projMercator');
const projGlobe=document.getElementById('projGlobe');
function setProjection(type){
  currentProjection=type;
  map.setProjection({type});
  const globe = type==='globe';
  projGlobe.classList.toggle('active', globe);
  projMercator.classList.toggle('active', !globe);
  drawMeasure();
}
projMercator.addEventListener('click',()=>setProjection('mercator'));
projGlobe.addEventListener('click',()=>setProjection('globe'));

// interface font (Map menu). Saved choice is applied early by the script in index.html.
const FONT_KEY='spv-font', FONTS=['IBM Plex Sans','Roboto','Barlow','Jost'];
function applyFont(name){
  if(!FONTS.includes(name)) name='IBM Plex Sans';
  document.documentElement.style.setProperty('--ui-font',"'"+name+"'");
  document.querySelectorAll('#fontGrid .fontchip').forEach(b=>{
    const on=b.dataset.font===name; b.classList.toggle('on',on); b.setAttribute('aria-checked',on);
  });
  // the legend positions the measure bar from its height, which the font can change
  if(document.fonts) document.fonts.ready.then(()=>{ if(typeof layoutLeftColumn==='function') layoutLeftColumn(); });
}
document.getElementById('fontGrid').addEventListener('click',e=>{
  const b=e.target.closest('.fontchip'); if(!b) return;
  try{ localStorage.setItem(FONT_KEY,b.dataset.font); }catch(err){}
  applyFont(b.dataset.font);
});
applyFont((()=>{ try{ return localStorage.getItem(FONT_KEY); }catch(e){ return null; } })());

// label category chips (checkbox hidden; chip .on class shows state)
[['lblPlace','place'],['lblPoi','poi'],['lblRoad','road'],['lblTransit','transit']].forEach(([id,cat])=>{
  const el=document.getElementById(id);
  const chip=el.closest('.lblchip');
  el.checked=labelState[cat];              // reflect default (all off)
  if(chip) chip.classList.toggle('on', labelState[cat]);
  el.addEventListener('change',()=>{
    if(chip) chip.classList.toggle('on', el.checked);
    setLabelCategory(cat, el.checked);
  });
});

/* =========================================================================
   Map lifecycle
   ========================================================================= */
(function initMap(){
  map.on('load',()=>{
    addLayers();
    applyLabelVisibility();      // enforce labels-off default + hide empty rows
    map.resize();
    resize(); refreshSetList(); rebuildLayers();
    document.getElementById('loading').style.display='none';
    requestAnimationFrame(()=>{map.resize();resize();drawMeasure();});
    if(sheetOn) closeAttribution();
  });
  map.on('move',()=>{ updateZoomLabel(); drawMeasure(); });
  map.on('moveend',()=>{ refreshSetList(); });
  map.on('zoomend',()=>{ if(sizeMode==='px') rebuildLayers(); });
  map.on('resize',()=>{ resize(); drawMeasure(); });
  window.addEventListener('resize',()=>{ map.resize(); resize(); drawMeasure(); });
})();
