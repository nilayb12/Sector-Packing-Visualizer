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
map.addControl(new ZoomReadout(),'bottom-right');
map.addControl(new maplibregl.NavigationControl(),'bottom-right');

function updateZoomLabel(){
  const el=document.getElementById('zval');
  if(el) el.textContent=map.getZoom().toFixed(1);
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

// build a geodesic fan polygon (GeoJSON ring) for sector i
function fanPolygon(i){
  const la=lat[i], lo=lon[i];
  const radM=fanRadiusMeters(la);
  const a0=az[i]-HALF_BW, a1=az[i]+HALF_BW;
  const step=Math.max(2,(2*HALF_BW)/48);
  const ring=[[lo,la]];
  for(let a=a0;a<=a1+1e-6;a+=step){
    const g=destPoint(la,lo,radM,a);
    ring.push([g[1],g[0]]);
  }
  ring.push([lo,la]);
  return ring;
}

// (re)build the GeoJSON for selected sets + site dots, and push to the sources
function rebuildLayers(){
  if(!layersReady) return;
  updateZoomLabel();
  const fanFeats=[], dotSites=new Map();
  if(selected.size>0){
    for(let i=0;i<N;i++){
      if(!selected.has(setId[i])) continue;
      fanFeats.push({
        type:'Feature',
        properties:{ i, color:colorFor(i) },
        geometry:{ type:'Polygon', coordinates:[fanPolygon(i)] }
      });
      dotSites.set(siteOf[i],[lon[i],lat[i]]);
    }
  }
  const dotFeats=[];
  for(const [si,ll] of dotSites){
    dotFeats.push({type:'Feature',properties:{ring:0},geometry:{type:'Point',coordinates:ll}});
  }
  if(searchedSap!==null){
    const idx=sites.indexOf(searchedSap);
    if(idx>=0){
      for(let i=0;i<N;i++){ if(siteOf[i]===idx){
        dotFeats.push({type:'Feature',properties:{ring:1},geometry:{type:'Point',coordinates:[lon[i],lat[i]]}});
        break;
      }}
    }
  }
  map.getSource(SRC_FANS).setData({type:'FeatureCollection',features:fanFeats});
  map.getSource(SRC_DOTS).setData({type:'FeatureCollection',features:dotFeats});
  document.getElementById('vis').textContent=fanFeats.length.toLocaleString();
  drawMeasure();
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
    paint:{ 'circle-radius':9, 'circle-color':'rgba(0,0,0,0)',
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
styleSelEl.addEventListener('change',e=>{
  const key=e.target.value;
  layersReady=false;
  map.once('idle',()=>{
    if(!map.getSource(SRC_FANS)){ addLayers(); rebuildLayers(); }
    if(currentProjection==='globe') map.setProjection({type:'globe'});
    applyLabelVisibility();   // re-apply label prefs to the new style's layers
  });
  map.setStyle(OFM+key);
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
  });
  map.on('move',()=>{ updateZoomLabel(); drawMeasure(); });
  map.on('moveend',()=>{ refreshSetList(); });
  map.on('zoomend',()=>{ if(sizeMode==='px') rebuildLayers(); });
  map.on('resize',()=>{ resize(); drawMeasure(); });
  window.addEventListener('resize',()=>{ map.resize(); resize(); drawMeasure(); });
})();
