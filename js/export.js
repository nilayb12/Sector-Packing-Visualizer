/* Sector Packing Visualizer — export.js
   Configurable export of sectors (CSV / GeoJSON / KML) and of the measurement log.
   Loads after map.js and app.js and uses their globals (data arrays, indexes, map). */
(function(){
  const $=id=>document.getElementById(id);
  const modal=$('exportModal');
  const GEO_POLY_MAX=50000;     // fan polygons are heavy: cap GeoJSON/KML fan exports
  const GEO_POINT_MAX=400000;   // site / set points
  const MAX_SLOTS=12;           // per-site layout: max sector columns per site

  // ---- column catalogue per layout ----
  // k: key · std: standard header · src: CSV field whose original header can be used
  // needType: only when the CSV has site_type · group: repeated per sector slot (per-site layout)
  const COLS={
    sector:[
      {k:'sap',  std:'sap_id',     src:'sap', def:true},
      {k:'sector',std:'sector_id', src:'sec', def:true},
      {k:'az',   std:'azimuth',    src:'az',  def:true},
      {k:'lat',  std:'latitude',   src:'lat', def:true},
      {k:'lon',  std:'longitude',  src:'lon', def:true},
      {k:'set',  std:'set_id',     src:'set', def:true},
      {k:'type', std:'site_type',  src:'type',def:true, needType:true},
      {k:'secno',std:'sector_no',  def:false},
      {k:'bw',   std:'beamwidth',  def:false},
      {k:'setsec',std:'set_sectors',def:false, label:'sectors in set'},
      {k:'setsites',std:'set_sites',def:false, label:'sites in set'},
    ],
    site:[
      {k:'sap',  std:'sap_id',     src:'sap', def:true},
      {k:'lat',  std:'latitude',   src:'lat', def:true},
      {k:'lon',  std:'longitude',  src:'lon', def:true},
      {k:'type', std:'site_type',  src:'type',def:true, needType:true},
      {k:'nsec', std:'sector_count',def:true},
      {k:'g_sec',std:'sector_id',  src:'sec', def:true,  group:true, label:'sector IDs'},
      {k:'g_az', std:'azimuth',    src:'az',  def:true,  group:true, label:'azimuths'},
      {k:'g_set',std:'set_id',     src:'set', def:true,  group:true, label:'set IDs'},
      {k:'g_bw', std:'beamwidth',             def:false, group:true, label:'beamwidths'},
    ],
    set:[
      {k:'set',  std:'set_id',     src:'set', def:true},
      {k:'type', std:'site_type',  src:'type',def:true, needType:true},
      {k:'bw',   std:'beamwidth',  def:true},
      {k:'nsec', std:'sectors',    def:true},
      {k:'nsite',std:'sites',      def:true},
      {k:'clat', std:'centroid_lat',def:true},
      {k:'clon', std:'centroid_lon',def:true},
      {k:'sitelist',std:'site_ids',def:false, label:'site IDs (list)'},
    ]
  };
  const X={ tab:'sectors', layout:'sector', fmt:'csv', hdr:'source', type:'all', cols:{} };
  for(const L in COLS){ X.cols[L]={}; COLS[L].forEach(c=>X.cols[L][c.k]=c.def); }

  const availCols=L=>COLS[L].filter(c=>!c.needType || hasSiteType);
  const activeCols=L=>availCols(L).filter(c=>X.cols[L][c.k]);
  function hdrName(c){
    if(X.hdr==='source' && c.src && srcHeaders[c.src]) return srcHeaders[c.src];
    return c.std;
  }

  // ---- segmented toggles ----
  function seg(id, key, onChange){
    const el=$(id);
    el.addEventListener('click',e=>{
      const b=e.target.closest('button[data-v]'); if(!b) return;
      X[key]=b.dataset.v;
      el.querySelectorAll('button').forEach(x=>x.classList.toggle('active', x===b));
      onChange && onChange();
    });
  }
  function setSeg(id, v){ $(id).querySelectorAll('button').forEach(x=>x.classList.toggle('active', x.dataset.v===v)); }

  // ---- parse inputs ----
  function parseSetTokens(s){
    const found=[], missing=[];
    const toks=String(s||'').replace(/\s*-\s*/g,'-').split(/[\s,;]+/).filter(Boolean);
    for(const tok of toks){
      const m=tok.match(/^(\d+)-(\d+)$/);
      if(m){
        let a=+m[1], b=+m[2]; if(a>b) [a,b]=[b,a];
        if(b-a>5e6){ missing.push(tok); continue; }
        let c=0; for(let v=a;v<=b;v++) if(setMembers.has(v)){ found.push(v); c++; }
        if(!c) missing.push(tok);
      } else if(/^\d+$/.test(tok)){
        const v=+tok; if(setMembers.has(v)) found.push(v); else missing.push(tok);
      } else missing.push(tok);
    }
    return {found, missing};
  }
  function parseSiteTokens(s){
    const found=[], missing=[];
    for(const tok of String(s||'').split(/[\s,;]+/).filter(Boolean)){
      const si=siteIndexByName.get(tok.toUpperCase());
      if(si===undefined) missing.push(tok); else found.push(si);
    }
    return {found, missing};
  }

  // ---- resolve the rows to export ----
  function buildSelection(){
    const notes=[];
    let list;
    const all=$('xAll').checked;
    if(all){
      list=new Array(N); for(let i=0;i<N;i++) list[i]=i;
    } else {
      list=[]; const mark=new Uint8Array(N);
      const add=i=>{ if(!mark[i]){ mark[i]=1; list.push(i); } };
      const addSet=sid=>{ const m=setMembers.get(sid); if(m) m.forEach(add); };
      if($('xSelSets').checked) selected.forEach(addSet);
      if($('xViewSets').checked) inViewSetIds.forEach(addSet);
      if($('xSearched').checked && searchedSi!=null) siteSecIdx(searchedSi).forEach(add);
      if($('xSetIds').checked){
        const r=parseSetTokens($('xSetIdsIn').value);
        r.found.forEach(addSet);
        if(r.missing.length) notes.push('Set IDs not found: '+short(r.missing));
      }
      if($('xSiteIds').checked){
        const r=parseSiteTokens($('xSiteIdsIn').value);
        r.found.forEach(si=>siteSecIdx(si).forEach(add));
        if(r.missing.length) notes.push('Site IDs not found: '+short(r.missing));
      }
      list.sort((a,b)=>a-b);   // keep the source file's order
    }
    // filters
    const tf=(hasSiteType && X.type!=='all') ? +X.type : 0;
    let bb=null;
    if($('xInView').checked){ const b=map.getBounds(); bb=[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()]; }
    if(tf || bb) list=list.filter(i=>(!tf || siteTypeArr[i]===tf) &&
      (!bb || (lon[i]>=bb[0] && lon[i]<=bb[2] && lat[i]>=bb[1] && lat[i]<=bb[3])));
    return {list, notes};
  }
  const short=a=>a.slice(0,5).join(', ')+(a.length>5?' +'+(a.length-5)+' more':'');

  function countsOf(list){
    const sm=new Uint8Array(sites.length), sets=new Set(); let ns=0;
    for(const i of list){ if(!sm[siteOf[i]]){ sm[siteOf[i]]=1; ns++; } sets.add(setId[i]); }
    return {sectors:list.length, sites:ns, sets:sets.size};
  }

  // ---- row producers (stream rows to a writer, so 8 lakh rows don't sit in memory twice) ----
  const setSiteCache=new Map();
  function setSiteCount(sid){
    if(setSiteCache.has(sid)) return setSiteCache.get(sid);
    const s=new Set(); (setMembers.get(sid)||[]).forEach(i=>s.add(siteOf[i]));
    setSiteCache.set(sid,s.size); return s.size;
  }
  function sectorVal(k,i){
    switch(k){
      case 'sap': return sites[siteOf[i]];
      case 'sector': return rawSecId(i);
      case 'az': return az[i];
      case 'lat': return lat[i];
      case 'lon': return lon[i];
      case 'set': return setId[i];
      case 'type': return siteTypeArr[i]||'';
      case 'secno': return suffix[i];
      case 'bw': return bwFor(i);
      case 'setsec': return (setMembers.get(setId[i])||[]).length;
      case 'setsites': return setSiteCount(setId[i]);
    }
    return '';
  }

  // returns {headers, each(cb)} where cb(values, geo) ; geo = {kind:'fan',i} | {kind:'pt',ll,name,i}
  function makeTable(list){
    const L=X.layout, cols=activeCols(L);
    if(L==='sector'){
      return { headers:cols.map(hdrName), count:list.length, geoKind:'fan',
        each(cb){ for(const i of list) cb(cols.map(c=>sectorVal(c.k,i)), {kind:'fan', i, name:rawSecId(i)}); } };
    }
    if(L==='site'){
      // group exported rows by site (first-appearance order), sectors ordered by number
      const order=[], by=new Map();
      for(const i of list){ const s=siteOf[i]; let a=by.get(s); if(!a){ by.set(s,(a=[])); order.push(s); } a.push(i); }
      let K=0; for(const a of by.values()){ a.sort((x,y)=>suffix[x]-suffix[y]); if(a.length>K) K=a.length; }
      const truncated=K>MAX_SLOTS; K=Math.min(K,MAX_SLOTS);
      const base=cols.filter(c=>!c.group), grp=cols.filter(c=>c.group);
      const headers=base.map(hdrName);
      for(let n=1;n<=K;n++) for(const c of grp) headers.push(hdrName(c)+'_'+n);
      return { headers, count:order.length, geoKind:'pt', truncated,
        each(cb){
          for(const s of order){
            const a=by.get(s), f=a[0];
            const vals=base.map(c=>{
              switch(c.k){ case 'sap': return sites[s]; case 'lat': return lat[f]; case 'lon': return lon[f];
                case 'type': return siteTypeArr[f]||''; case 'nsec': return a.length; } return '';
            });
            for(let n=0;n<K;n++){ const i=a[n];
              for(const c of grp){
                if(i===undefined){ vals.push(''); continue; }
                vals.push(c.k==='g_sec'?rawSecId(i): c.k==='g_az'?az[i]: c.k==='g_set'?setId[i]: bwFor(i));
              }
            }
            cb(vals, {kind:'pt', ll:[lon[f],lat[f]], name:sites[s], i:f});
          }
        } };
    }
    // per set
    const order=[], by=new Map();
    for(const i of list){ const s=setId[i]; let a=by.get(s); if(!a){ by.set(s,(a=[])); order.push(s); } a.push(i); }
    order.sort((a,b)=>a-b);
    return { headers:cols.map(hdrName), count:order.length, geoKind:'pt',
      each(cb){
        for(const sid of order){
          const a=by.get(sid), siteSeen=new Map();
          for(const i of a) if(!siteSeen.has(siteOf[i])) siteSeen.set(siteOf[i], i);
          let sl=0, so=0; for(const i of siteSeen.values()){ sl+=lat[i]; so+=lon[i]; }
          const n=siteSeen.size, clat=sl/n, clon=so/n, f=a[0];
          const vals=cols.map(c=>{
            switch(c.k){
              case 'set': return sid; case 'type': return siteTypeArr[f]||''; case 'bw': return bwFor(f);
              case 'nsec': return a.length; case 'nsite': return n;
              case 'clat': return +clat.toFixed(6); case 'clon': return +clon.toFixed(6);
              case 'sitelist': return [...siteSeen.keys()].map(s=>sites[s]).join(';');
            } return '';
          });
          cb(vals, {kind:'pt', ll:[clon,clat], name:'Set '+sid, i:f});
        }
      } };
  }

  // ---- writers ----
  const csvCell=v=>{ if(v==null) return ''; const s=String(v); return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s; };
  const xmlEsc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  function toCSV(t){
    const parts=[t.headers.map(csvCell).join(',')+'\n']; let buf=[];
    t.each(v=>{ buf.push(v.map(csvCell).join(',')); if(buf.length>=5000){ parts.push(buf.join('\n')+'\n'); buf=[]; } });
    if(buf.length) parts.push(buf.join('\n')+'\n');
    return parts;
  }
  function geomOf(g){
    if(g.kind==='fan') return {type:'Polygon', coordinates:[fanPolygon(g.i)]};
    return {type:'Point', coordinates:g.ll};
  }
  function toGeoJSON(t){
    const parts=['{"type":"FeatureCollection","features":[\n']; let buf=[], first=true;
    t.each((v,g)=>{
      const props={}; t.headers.forEach((h,k)=>{ props[h]=v[k]; });
      if(g.kind==='fan') props.color=colorFor(g.i);
      buf.push(JSON.stringify({type:'Feature', properties:props, geometry:geomOf(g)}));
      if(buf.length>=2000){ parts.push((first?'':',\n')+buf.join(',\n')); first=false; buf=[]; }
    });
    if(buf.length) parts.push((first?'':',\n')+buf.join(',\n'));
    parts.push('\n]}\n');
    return parts;
  }
  const kmlColor=(hex,a)=>a+hex.slice(5,7)+hex.slice(3,5)+hex.slice(1,3);   // #rrggbb -> aabbggrr
  function toKML(t, title){
    const styles=Object.entries(SEC_COLORS).map(([k,c])=>
      '<Style id="s'+k+'"><LineStyle><color>'+kmlColor(c,'ff')+'</color><width>1.5</width></LineStyle>'+
      '<PolyStyle><color>'+kmlColor(c,'55')+'</color></PolyStyle></Style>').join('')+
      '<Style id="s0"><LineStyle><color>ff9e948b</color></LineStyle><PolyStyle><color>559e948b</color></PolyStyle></Style>'+
      '<Style id="pt"><IconStyle><color>ff00d5ff</color><scale>0.7</scale></IconStyle></Style>';
    const parts=['<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>'+
      xmlEsc(title)+'</name>'+styles+'\n']; let buf=[];
    t.each((v,g)=>{
      const data='<ExtendedData>'+t.headers.map((h,k)=>'<Data name="'+xmlEsc(h)+'"><value>'+xmlEsc(v[k]??'')+'</value></Data>').join('')+'</ExtendedData>';
      let geom, style;
      if(g.kind==='fan'){
        geom='<Polygon><outerBoundaryIs><LinearRing><coordinates>'+
          fanPolygon(g.i).map(p=>p[0].toFixed(6)+','+p[1].toFixed(6)+',0').join(' ')+
          '</coordinates></LinearRing></outerBoundaryIs></Polygon>';
        style='#s'+(SEC_COLORS[suffix[g.i]]?suffix[g.i]:0);
      } else { geom='<Point><coordinates>'+g.ll[0].toFixed(6)+','+g.ll[1].toFixed(6)+',0</coordinates></Point>'; style='#pt'; }
      buf.push('<Placemark><name>'+xmlEsc(g.name)+'</name><styleUrl>'+style+'</styleUrl>'+data+geom+'</Placemark>');
      if(buf.length>=2000){ parts.push(buf.join('\n')+'\n'); buf=[]; }
    });
    if(buf.length) parts.push(buf.join('\n')+'\n');
    parts.push('</Document></kml>\n');
    return parts;
  }
  function download(parts, name, type){
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob(parts,{type}));
    a.download=name; document.body.appendChild(a); a.click();
    setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    if(typeof toast==='function') toast('Export saved','ok',name);
  }
  function stamp(){
    const d=new Date(), p=n=>String(n).padStart(2,'0');
    return d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+'-'+p(d.getHours())+p(d.getMinutes());
  }

  // ---- UI rendering ----
  function renderCols(){
    const L=X.layout;
    $('xCols').innerHTML=availCols(L).map(c=>{
      const on=X.cols[L][c.k];
      return '<label class="xchip'+(on?' on':'')+'" data-k="'+c.k+'"><input type="checkbox"'+(on?' checked':'')+'>'+
        (c.label||c.std)+(c.group?'<em>_n</em>':'')+'</label>';
    }).join('');
  }
  $('xCols').addEventListener('change',e=>{
    const lab=e.target.closest('.xchip'); if(!lab) return;
    X.cols[X.layout][lab.dataset.k]=e.target.checked;
    lab.classList.toggle('on', e.target.checked);
    schedule();
  });

  function fmtNote(){
    const el=$('xFmtNote');
    if(X.fmt==='csv'){ el.textContent=''; return; }
    if(X.layout==='sector'){
      el.textContent = sizeMode==='m'
        ? 'Fan polygons at the current size ('+(sectorRadiusM>=1000?(sectorRadiusM/1000)+' km':sectorRadiusM+' m')+') and each sector\'s beamwidth.'
        : 'Fan polygons at the current on-screen size, converted to metres at the current zoom. Switch Size to "m" for a fixed real-world radius.';
    } else if(X.layout==='site') el.textContent='One point per site.';
    else el.textContent='One point per set, at the centre of its sites.';
  }

  let lastSel=null, timer=null;
  function schedule(){ clearTimeout(timer); timer=setTimeout(updateSummary, 120); }
  function updateSummary(){
    if(X.tab!=='sectors'){ renderMeasureTab(); return; }
    // dim the other "include" options while "Entire dataset" is on
    const all=$('xAll').checked;
    ['xSelSets','xViewSets','xSearched','xSetIds','xSiteIds','xSetIdsIn','xSiteIdsIn'].forEach(id=>{
      $(id).disabled = all || (id==='xSearched' && searchedSi==null);
    });
    fmtNote();
    const sel=buildSelection(); lastSel=sel;
    const c=countsOf(sel.list);
    const t=c.sectors? makeTable(sel.list) : null;
    let msg=c.sectors
      ? '<b>'+c.sectors.toLocaleString()+'</b> sectors · <b>'+c.sites.toLocaleString()+'</b> sites · <b>'+c.sets.toLocaleString()+'</b> sets'
      : 'Nothing selected to export';
    let ok=c.sectors>0 && activeCols(X.layout).length>0;
    if(c.sectors && !activeCols(X.layout).length) msg+='<div class="xwarn">Pick at least one column.</div>';
    if(t && X.fmt!=='csv'){
      const lim = t.geoKind==='fan' ? GEO_POLY_MAX : GEO_POINT_MAX;
      if(t.count>lim){ ok=false; msg+='<div class="xwarn">'+t.count.toLocaleString()+' features is too many for '+X.fmt.toUpperCase()+
        ' (limit '+lim.toLocaleString()+'). Narrow the selection or use CSV.</div>'; }
    }
    if(t && t.truncated) msg+='<div class="xwarn">Some sites have more than '+MAX_SLOTS+' sectors; only the first '+MAX_SLOTS+' are exported per row.</div>';
    sel.notes.forEach(n=>{ msg+='<div class="xwarn">'+n.replace(/</g,'&lt;')+'</div>'; });
    $('xSum').innerHTML=msg;
    $('xGo').disabled=!ok;
  }

  // ---- measurements tab ----
  const km=m=>m==null?'':(m/1000).toFixed(3);
  function renderMeasureTab(){
    const n=measureLog.length;
    let h='<div class="xlabel">Measurement log <span class="xhint">this session</span></div>';
    if(!n) h+='<div class="xempty">No measurements yet. Use the Measure tool: every completed A → B pair is logged here.</div>';
    else {
      h+='<table class="xtbl"><thead><tr><th>Time</th><th>A</th><th>B</th><th>A↔B</th><th>Edge↔edge</th></tr></thead><tbody>';
      measureLog.slice(-8).reverse().forEach(r=>{
        const nm=p=>p.kind==='site'?p.sector:p.lat.toFixed(4)+', '+p.lon.toFixed(4);
        h+='<tr><td>'+r.at.toLocaleTimeString()+'</td><td>'+xmlEsc(nm(r.a))+'</td><td>'+xmlEsc(nm(r.b))+'</td><td>'+km(r.ab)+' km</td><td>'+
          (r.ee==null?'—':km(r.ee)+' km')+'</td></tr>';
      });
      h+='</tbody></table>';
      if(n>8) h+='<div class="xhint" style="margin-top:4px">Showing the latest 8 of '+n+'.</div>';
    }
    $('xMeasureBody').innerHTML=h;
    $('xSum').innerHTML=n?'<b>'+n+'</b> measurement'+(n===1?'':'s'):'';
    $('xGo').disabled=!n;
    $('xClearLog').hidden=!n;
  }
  function exportMeasurements(){
    const H=['time','a_kind','a_site_id','a_sector_id','a_set_id','a_beamwidth','a_lat','a_lon',
             'b_kind','b_site_id','b_sector_id','b_set_id','b_beamwidth','b_lat','b_lon',
             'a_b_km','a_to_b_edge_km','b_to_a_edge_km','edge_edge_km','fan_size','fan_size_unit'];
    const iso=d=>{ const p=n=>String(n).padStart(2,'0'); return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+' '+p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds()); };
    const pt=p=>[p.kind,p.site,p.sector,p.set,p.bw,+p.lat.toFixed(6),+p.lon.toFixed(6)];
    const lines=[H.join(',')].concat(measureLog.map(r=>[iso(r.at),...pt(r.a),...pt(r.b),km(r.ab),km(r.abEdge),km(r.baEdge),km(r.ee),r.size,r.unit].map(csvCell).join(',')));
    download([lines.join('\n')+'\n'], 'measurements_'+stamp()+'.csv', 'text/csv');
  }

  // ---- open / close ----
  function open(){
    if(!dataLoaded) return;
    $('xSelSetsN').textContent='('+selected.size.toLocaleString()+')';
    $('xViewSetsN').textContent='('+inViewSetIds.length.toLocaleString()+')';
    $('xSearchedN').textContent=searchedSi!=null?'('+sites[searchedSi]+')':'(none)';
    $('xAllN').textContent='('+N.toLocaleString()+' sectors)';
    $('xTypeRow').style.display=hasSiteType?'':'none';
    // sensible default: what you're looking at
    if(!$('xSelSets').checked && !$('xViewSets').checked && !$('xSearched').checked &&
       !$('xSetIds').checked && !$('xSiteIds').checked && !$('xAll').checked){
      if(selected.size) $('xSelSets').checked=true;
      else if(searchedSi!=null) $('xSearched').checked=true;
    }
    renderCols(); switchTab(X.tab);
    modal.hidden=false;
  }
  function close(){ modal.hidden=true; }
  function switchTab(v){
    X.tab=v; setSeg('xTabs', v);
    $('xSectors').hidden = v!=='sectors';
    $('xMeasure').hidden = v!=='measure';
    $('xClearLog').hidden = true;
    $('xGo').textContent = v==='measure' ? 'Export CSV' : 'Export';
    updateSummary();
  }

  $('exportBtn').addEventListener('click',open);
  $('xClose').addEventListener('click',close);
  $('xCancel').addEventListener('click',close);
  modal.addEventListener('mousedown',e=>{ if(e.target===modal) close(); });
  document.addEventListener('keydown',e=>{ if(e.key==='Escape' && !modal.hidden) close(); });
  $('xTabs').addEventListener('click',e=>{ const b=e.target.closest('button[data-v]'); if(b) switchTab(b.dataset.v); });
  $('xClearLog').addEventListener('click',()=>{ measureLog.length=0; renderMeasureTab(); });
  seg('xType','type',schedule);
  seg('xLayout','layout',()=>{ renderCols(); schedule(); });
  seg('xHdr','hdr',schedule);
  seg('xFmt','fmt',schedule);
  ['xSelSets','xViewSets','xSearched','xSetIds','xSiteIds','xAll','xInView'].forEach(id=>$(id).addEventListener('change',schedule));
  // typing in a list ticks its box
  [['xSetIdsIn','xSetIds'],['xSiteIdsIn','xSiteIds']].forEach(([inp,cb])=>$(inp).addEventListener('input',()=>{
    $(cb).checked = $(inp).value.trim()!==''; schedule();
  }));

  $('xGo').addEventListener('click',()=>{
    if(X.tab==='measure'){ exportMeasurements(); return; }
    clearTimeout(timer); updateSummary();
    if($('xGo').disabled || !lastSel) return;
    const btn=$('xGo'); btn.disabled=true; btn.textContent='Exporting…';
    setTimeout(()=>{
      try{
        const t=makeTable(lastSel.list), base='sectors_'+X.layout+'_'+stamp();
        if(X.fmt==='csv') download(toCSV(t), base+'.csv', 'text/csv');
        else if(X.fmt==='geojson') download(toGeoJSON(t), base+'.geojson', 'application/geo+json');
        else download(toKML(t, base), base+'.kml', 'application/vnd.google-earth.kml+xml');
      } finally { btn.textContent='Export'; updateSummary(); }
    }, 30);
  });
})();
