// ══ MÓDULO DE CALIDAD (QC) ══
// Módulo aparte de EUDR: se activa por empresa en Config (tabla empresa_modulos).
// Muestras con código único QC-CSU-2612-0042-d, análisis físico, cataciones SCA,
// reporte PDF por muestra y certificados de calidad en el paquete del importador.
// Usa los ayudantes de index.html: getSupa, currentUser, escH, showToast, paqLibs, aCSV...

var qcModulos={}, qcMuestras=[], qcCatas=[], qcRegs=[], qcLotes=[], qcExps={}, qcEmpresas=[], qcConfigs={};
var qcSel=null, qcEditando=null, qcCataEditando=null, qcFiltro='all', qcQuery='';

var QC_ESTADOS={recibida:'📥 Recibida',en_analisis:'🔬 En análisis',aprobada:'✅ Aprobada',rechazada:'⛔ Rechazada'};
var QC_TIPOS={oferta:'Oferta',preembarque:'Preembarque',embarque:'Embarque',llegada:'Llegada',interna:'Control interno'};
var QC_CONCEPTOS={'':'— Sin definir —',comprado:'Comprado',vendido:'Vendido',no_comprado:'No comprado',vencido:'Vencido'};
var QC_MALLAS=[['malla_18','18/64"'],['malla_17','17/64"'],['malla_16','16/64"'],['malla_15','15/64"'],['malla_14','14/64"'],['malla_13','13/64"'],['malla_12','12/64"'],['malla_0','Fondo']];
var QC_ATRIBUTOS=[['fragancia','Fragancia / aroma'],['sabor','Sabor'],['residual','Sabor residual'],['acidez','Acidez'],['cuerpo','Cuerpo'],['uniformidad','Uniformidad'],['balance','Balance'],['dulzor','Dulzor'],['taza_limpia','Taza limpia'],['general','General']];
var QC_TAZAS=['Limpia','Reposo','Fenol','Moho','Fermento','Vinagre','Terroso','Astringente'];

// Campos del formulario de muestra: [columna, etiqueta, tipo, ayuda]
var QC_SECCIONES=[
  ['Identificación',[['tipo','Tipo de muestra','select',QC_TIPOS],['ref_externa','Su código de referencia','text','Ej: CDDM0091'],['fecha_recepcion','Fecha de recepción','date'],['fecha_analisis','Fecha de análisis','date']]],
  ['Origen',[['proveedor','Proveedor *','text'],['productor','Productor','text'],['pais','País','text'],['departamento','Departamento','text'],['municipio','Municipio','text'],['finca','Finca','text'],['altitud_msnm','Altitud (msnm)','number'],['variedad','Variedad','text','Ej: Bourbon Rosado'],['proceso','Proceso','text','Ej: Lavado']]],
  ['Oferta',[['kg_cps','Disponible CPS (kg)','number'],['kg_exc','Disponible excelso (kg)','number'],['precio_kg','Precio por kg (interno)','number'],['moneda','Moneda','select',{COP:'COP',USD:'USD',EUR:'EUR'}],['concepto','Resultado comercial','select',QC_CONCEPTOS]]],
  ['Análisis físico',[['humedad_pct','Humedad (%)','number'],['peso_muestra_g','Pergamino trillado (g)','number','Ej: 250'],['almendra_total_g','Almendra total (g)','number'],['almendra_sana_g','Almendra sana (g)','number'],['merma_pct','Merma (%)','number'],['factor_rendimiento','Factor de rendimiento','number'],['broca_pct','Broca (%)','number'],['pasilla_pct','Pasilla (%)','number'],['grupo1_pct','Defectos 1er grupo (%)','number']]],
  ['Granulometría (%)',QC_MALLAS.map(function(m){return [m[0],m[1],'number'];})]
];
function qcCampos(){return QC_SECCIONES.reduce(function(a,s){return a.concat(s[1]);},[]).concat([['notas','Notas internas','text'],['registro_id'],['lote_id']]);}

function qcEl(id){return document.getElementById(id);}
function qcNum(v,dec){return v==null||v===''?'—':Number(v).toLocaleString('es-CO',{minimumFractionDigits:dec||0,maximumFractionDigits:dec==null?2:dec});}
function qcFecha(f){return f?String(f).slice(0,10).split('-').reverse().join('/'):'—';}
function qcHoy(){return new Date().toLocaleDateString('en-CA',{timeZone:'America/Bogota'});}
function qcCerrada(m){return m.estado==='aprobada'||m.estado==='rechazada';}
function qcError(e){showToast('Error: '+(e.message||e),'error');}

// ── Suscripción ──
function qcModuloActivo(mod){return !!mod&&mod.activo&&(!mod.vence_en||mod.vence_en>=qcHoy());}
async function cargarModulos(){
  var u=currentUser; qcModulos={}; qcEl('tab-qc').classList.add('hidden');
  var db=getSupa(); if(!db||!u||u.role==='proveedor') return;
  var r=await db.from('empresa_modulos').select('*').eq('modulo','qc');
  if(r.error||currentUser!==u) return;            // sin la migración, el módulo no aparece
  (r.data||[]).forEach(function(m){qcModulos[m.org_id]=m;});
  var visible=u.role==='super'?Object.values(qcModulos).some(qcModuloActivo):qcModuloActivo(qcModulos[u.org_id]);
  qcEl('tab-qc').classList.toggle('hidden',!visible);
}
function qcReiniciar(){
  qcModulos={};qcMuestras=[];qcCatas=[];qcRegs=[];qcLotes=[];qcExps={};qcEmpresas=[];qcConfigs={};
  qcSel=null;qcEditando=null;qcCataEditando=null;qcQuery='';qcFiltro='all';
  qcEl('tab-qc').classList.add('hidden');
  ['qc-form','qc-detalle','qc-config'].forEach(function(id){qcEl(id).innerHTML='';qcEl(id).classList.remove('visible');});
  qcEl('qc-tbody').innerHTML='';qcEl('qc-stats').innerHTML='';qcEl('qc-buscar').value='';
}
// Fila de Config (solo super): activar y poner vencimiento
function qcFilaSuscripcion(empresaId){
  var m=qcModulos[empresaId], on=qcModuloActivo(m), vencido=m&&m.activo&&!on;
  return '<div style="margin-top:10px;font-size:12px;color:var(--ink3);display:flex;gap:8px;align-items:center;flex-wrap:wrap">☕ Módulo de Calidad: '+
    '<strong style="color:'+(on?'var(--accent)':'var(--warn)')+'">'+(on?'Activo':vencido?'Vencido':'Inactivo')+'</strong>'+
    '<label style="display:flex;gap:6px;align-items:center;font-size:12px">Vence <input type="date" id="qc-vence-'+empresaId+'" value="'+escH(m&&m.vence_en||'')+'" style="width:auto;padding:4px 8px;font-size:12px"></label>'+
    '<button class="btn-sm primary" onclick="qcGuardarSuscripcion(\''+empresaId+'\',true)">'+(m&&m.activo?'Guardar fecha':'Activar')+'</button>'+
    (m&&m.activo?'<button class="btn-sm danger" onclick="qcGuardarSuscripcion(\''+empresaId+'\',false)">Desactivar</button>':'')+'</div>';
}
async function qcGuardarSuscripcion(id,activo){
  if(!activo&&!confirm('¿Desactivar el módulo de Calidad? La empresa dejará de ver sus muestras; los datos se conservan.')) return;
  var r=await getSupa().from('empresa_modulos').upsert({org_id:id,modulo:'qc',activo:activo,vence_en:qcEl('qc-vence-'+id).value||null,updated_at:new Date().toISOString()},{onConflict:'org_id,modulo'});
  if(r.error){showToast(/does not exist|schema cache/i.test(r.error.message)?'Falta aplicar la migración 20261223_01_calidad.sql':'Error: '+r.error.message,'error');return;}
  showToast('Módulo de Calidad '+(activo?'activado':'desactivado'));
  await cargarModulos(); renderEmpresas();
}

// ── Carga ──
async function renderCalidad(){
  var db=getSupa(), av=qcEl('qc-aviso'); av.style.display='none';
  if(!db||!currentUser) return;
  var q=await Promise.all([
    db.from('qc_muestras').select('*').order('created_at',{ascending:false}),
    db.from('qc_cataciones').select('*').order('created_at'),
    db.from('eudr_registros').select('id,ref_code,proveedor,municipio,region,org_id,status').order('created_at',{ascending:false}),
    db.from('exportacion_lotes').select('id,exportacion_id,registro_id,org_id,marca_ico'),
    db.from('exportaciones').select('id,codigo'),
    db.from('empresas').select('*').order('nombre'),
    db.from('qc_config').select('*')
  ]);
  var err=q.map(function(r){return r.error;}).filter(Boolean)[0];
  if(err){av.textContent='No se pudieron cargar las muestras: '+err.message;av.style.display='block';return;}
  qcMuestras=q[0].data||[];qcCatas=q[1].data||[];qcRegs=q[2].data||[];qcLotes=q[3].data||[];
  qcExps={};(q[4].data||[]).forEach(function(e){qcExps[e.id]=e;});
  qcEmpresas=q[5].data||[];qcConfigs={};(q[6].data||[]).forEach(function(c){qcConfigs[c.org_id]=c;});
  qcPintarLista();
  if(qcSel){if(qcMuestra(qcSel)) qcPintarDetalle(); else qcCerrarDetalle();}
}
function qcMuestra(id){return qcMuestras.find(function(m){return m.id===id;});}
function qcCatasDe(id){return qcCatas.filter(function(c){return c.muestra_id===id;});}
function qcEmpresa(id){return qcEmpresas.find(function(e){return e.id===id;})||{};}
function qcOrgsActivas(){return qcEmpresas.filter(function(e){return qcModuloActivo(qcModulos[e.id]);});}
function qcVinculo(m){
  var l=qcLotes.find(function(x){return x.id===m.lote_id;}), r=qcRegs.find(function(x){return x.id===m.registro_id;});
  return {lote:l||null,registro:r||null,exportacion:l?qcExps[l.exportacion_id]||null:null};
}

// ── Lista ──
function qcPintarLista(){
  var n={all:qcMuestras.length,recibida:0,en_analisis:0,aprobada:0,rechazada:0};
  qcMuestras.forEach(function(m){n[m.estado]++;});
  var con=qcMuestras.filter(function(m){return m.puntaje!=null;});
  var prom=con.length?con.reduce(function(s,m){return s+ +m.puntaje;},0)/con.length:null;
  qcEl('qc-stats').innerHTML=[['☕',n.all,'Muestras'],['🔬',n.recibida+n.en_analisis,'Por cerrar'],['✅',n.aprobada,'Aprobadas'],['⭐',prom==null?'—':qcNum(prom,2),'Puntaje promedio']].map(function(s){
    return '<div class="stat-card"><div class="stat-card-icon">'+s[0]+'</div><div class="stat-card-val">'+s[1]+'</div><div class="stat-card-label">'+s[2]+'</div></div>';}).join('');
  qcEl('qc-filtros').innerHTML=[['all','Todas']].concat(Object.entries(QC_ESTADOS)).map(function(t){
    var on=qcFiltro===t[0];
    return '<button onclick="qcFiltro=\''+t[0]+'\';qcPintarLista()" style="padding:6px 14px;border-radius:20px;font-size:12px;font-weight:600;cursor:pointer;border:1.5px solid '+(on?'var(--accent)':'var(--border2)')+';background:'+(on?'var(--accent)':'#fff')+';color:'+(on?'#fff':'var(--ink2)')+'">'+t[1]+' ('+n[t[0]]+')</button>';}).join('');
  var list=qcFiltradas(), tb=qcEl('qc-tbody');
  tb.innerHTML=list.length?list.map(function(m){
    var v=qcVinculo(m);
    return '<tr'+(m.id===qcSel?' style="background:var(--accent-light)"':'')+'><td style="font-family:\'DM Mono\',monospace;font-size:12px;color:var(--accent);white-space:nowrap">'+escH(m.codigo)+(m.ref_externa?'<div style="font-size:11px;color:var(--ink3)">'+escH(m.ref_externa)+'</div>':'')+'</td>'+
      '<td><strong>'+escH(m.proveedor)+'</strong><div style="font-size:11px;color:var(--ink3)">'+escH([m.finca,m.municipio,m.departamento].filter(Boolean).join(', '))+'</div></td>'+
      '<td>'+escH(m.variedad||'—')+'<div style="font-size:11px;color:var(--ink3)">'+escH(m.proceso||'')+'</div></td>'+
      '<td style="font-size:12px">'+qcFecha(m.fecha_analisis)+'</td><td><strong>'+qcNum(m.puntaje,2)+'</strong></td>'+
      '<td style="font-size:12px">'+(v.lote?escH(v.lote.marca_ico):v.registro?escH(v.registro.ref_code):'—')+'</td>'+
      '<td style="font-size:12px;white-space:nowrap">'+QC_ESTADOS[m.estado]+'</td><td><button class="btn-sm primary" onclick="qcAbrir(\''+m.id+'\')">Abrir</button></td></tr>';
  }).join(''):'<tr><td colspan="8" style="text-align:center;padding:22px;color:var(--ink3);font-style:italic">'+(qcMuestras.length?'Sin resultados.':'Aún no hay muestras. Registre la primera con «Nueva muestra».')+'</td></tr>';
}
function qcFiltradas(){
  var q=qcQuery.toLowerCase();
  return qcMuestras.filter(function(m){
    if(qcFiltro!=='all'&&m.estado!==qcFiltro) return false;
    var v=qcVinculo(m);
    return !q||[m.codigo,m.ref_externa,m.proveedor,m.productor,m.finca,m.municipio,m.departamento,m.variedad,m.proceso,v.lote&&v.lote.marca_ico,v.registro&&v.registro.ref_code].some(function(x){return String(x||'').toLowerCase().includes(q);});
  });
}
function qcDescargar(blob,nombre){var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=nombre;a.click();setTimeout(function(){URL.revokeObjectURL(a.href);},10000);}
function qcExportarCSV(){
  var cols=['codigo','estado','puntaje'].concat(qcCampos().map(function(c){return c[0];}).filter(function(c){return c!=='registro_id'&&c!=='lote_id';}));
  var f=[cols.concat(['perfil','taza','registro_cddm','marca_ico'])];
  qcFiltradas().forEach(function(m){
    var v=qcVinculo(m), s=qcResumenSensorial(qcCatasDe(m.id));
    f.push(cols.map(function(c){return typeof m[c]==='number'?String(m[c]).replace('.',','):m[c];}).concat([s.perfil,s.taza,v.registro?v.registro.ref_code:'',v.lote?v.lote.marca_ico:'']));});
  qcDescargar(new Blob([aCSV(f)],{type:'text/csv'}),'muestras_calidad_'+qcHoy()+'.csv');
}

// ── Formulario de muestra ──
function qcCampoHTML(c,v){
  var id='qc-f-'+c[0], val=v==null?'':v;
  return '<div class="field"><label for="'+id+'">'+escH(c[1])+'</label>'+(c[2]==='select'
    ?'<select id="'+id+'">'+Object.keys(c[3]).map(function(k){return '<option value="'+k+'"'+(k===val?' selected':'')+'>'+escH(c[3][k])+'</option>';}).join('')+'</select>'
    :'<input id="'+id+'" type="'+c[2]+'"'+(c[2]==='number'?' step="any" min="0" oninput="qcRecalcular()"':'')+' value="'+escH(val)+'" placeholder="'+escH(c[3]||'')+'">')+'</div>';
}
function qcNueva(m){
  var orgs=qcOrgsActivas(), card=qcEl('qc-form');
  qcEditando=m||null;
  var d=m||{tipo:'oferta',pais:'Colombia',moneda:'COP',fecha_recepcion:qcHoy(),org_id:currentUser.role==='super'?(orgs[0]||{}).id:currentUser.org_id};
  card.innerHTML='<div class="card-header"><div class="card-header-icon">☕</div><div><h2>'+(m?'Editar '+escH(m.codigo):'Nueva muestra')+'</h2><p>'+(m?'El código no cambia':'El código único se genera al guardarla')+'</p></div></div><div class="card-body">'+
    (!m&&currentUser.role==='super'?'<div class="field" style="margin-bottom:16px"><label for="qc-f-org">Empresa</label><select id="qc-f-org" onchange="qcPintarVinculos(this.value)">'+orgs.map(function(e){return '<option value="'+e.id+'">'+escH(e.nombre)+(e.sigla?'':' — sin sigla')+'</option>';}).join('')+'</select></div>':'')+
    QC_SECCIONES.map(function(s){
      return '<h3 style="font-size:14px;margin:18px 0 8px">'+escH(s[0])+'</h3><div class="form-grid" style="grid-template-columns:repeat(auto-fill,minmax('+(s[0].indexOf('Granul')===0?110:180)+'px,1fr))">'+s[1].map(function(c){return qcCampoHTML(c,d[c[0]]);}).join('')+'</div>'+
        (s[0].indexOf('Granul')===0?'<div id="qc-suma-mallas" style="font-size:12px;color:var(--ink3);margin-top:6px"></div>':'');}).join('')+
    '<h3 style="font-size:14px;margin:18px 0 8px">Trazabilidad</h3><div class="form-grid"><div class="field"><label for="qc-f-registro_id">Registro CDDM</label><select id="qc-f-registro_id" onchange="qcAutocompletar()"></select></div>'+
    '<div class="field"><label for="qc-f-lote_id">Lote ICO</label><select id="qc-f-lote_id"></select></div></div>'+
    '<div class="field" style="margin-top:16px"><label for="qc-f-notas">Notas internas (no salen en el reporte)</label><input type="text" id="qc-f-notas" value="'+escH(d.notas||'')+'"></div>'+
    '<div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap"><button class="btn btn-primary" id="qc-guardar" onclick="qcGuardar()">'+(m?'Guardar cambios':'Crear muestra')+'</button><button class="btn btn-secondary" onclick="qcCerrarForm()">Cancelar</button></div></div>';
  card.classList.add('visible');
  qcPintarVinculos(d.org_id,d); qcRecalcular();
  card.scrollIntoView({behavior:'smooth',block:'start'});
}
function qcCerrarForm(){qcEditando=null;qcEl('qc-form').innerHTML='';qcEl('qc-form').classList.remove('visible');}
function qcOpcionesLote(org,sel){
  return '<option value="">— Ninguno —</option>'+qcLotes.filter(function(l){return l.org_id===org;}).map(function(l){return '<option value="'+l.id+'"'+(l.id===sel?' selected':'')+'>'+escH(l.marca_ico)+' · '+escH((qcExps[l.exportacion_id]||{}).codigo||'')+'</option>';}).join('');
}
function qcOpcionesRegistro(org,sel){
  return '<option value="">— Ninguno —</option>'+qcRegs.filter(function(r){return r.org_id===org;}).map(function(r){return '<option value="'+r.id+'"'+(r.id===sel?' selected':'')+'>'+escH(r.ref_code)+' · '+escH(r.proveedor)+'</option>';}).join('');
}
function qcPintarVinculos(org,d){
  d=d||{};
  qcEl('qc-f-registro_id').innerHTML=qcOpcionesRegistro(org,d.registro_id);
  qcEl('qc-f-lote_id').innerHTML=qcOpcionesLote(org,d.lote_id);
}
function qcAutocompletar(){
  var r=qcRegs.find(function(x){return x.id===qcEl('qc-f-registro_id').value;}); if(!r) return;
  [['proveedor',r.proveedor],['municipio',r.municipio],['departamento',r.region]].forEach(function(p){var el=qcEl('qc-f-'+p[0]);if(!el.value.trim()) el.value=p[1]||'';});
}
// Merma y factor se calculan con los pesos (la BD hace el mismo cálculo al guardar)
function qcRecalcular(){
  var n=function(k){var x=parseFloat(qcEl('qc-f-'+k).value);return isFinite(x)&&x>0?x:null;};
  var p=n('peso_muestra_g'), t=n('almendra_total_g'), s=n('almendra_sana_g');
  [['merma_pct',p&&t?(p-t)*100/p:null],['factor_rendimiento',p&&s?70*p/s:null]].forEach(function(c){
    var el=qcEl('qc-f-'+c[0]); el.readOnly=c[1]!=null; if(c[1]!=null) el.value=c[1].toFixed(2);});
  var con=QC_MALLAS.filter(function(m){return qcEl('qc-f-'+m[0]).value!=='';}), suma=con.reduce(function(a,m){return a+(parseFloat(qcEl('qc-f-'+m[0]).value)||0);},0);
  var el=qcEl('qc-suma-mallas'), mal=con.length&&Math.abs(suma-100)>1;
  el.textContent=con.length?'Suma: '+qcNum(suma,2)+' %'+(mal?' · debería dar 100 %':''):''; el.style.color=mal?'var(--warn)':'var(--ink3)';
}
function qcLeerForm(){
  var d={};
  qcCampos().forEach(function(c){var v=qcEl('qc-f-'+c[0]).value.trim();d[c[0]]=v===''?null:c[2]==='number'?parseFloat(v):v;});
  return d;
}
async function qcGuardar(){
  var d=qcLeerForm(), db=getSupa(), b=qcEl('qc-guardar'), ed=qcEditando;
  if(!d.proveedor){showToast('Indique el proveedor','error');return;}
  if(!d.pais) d.pais='Colombia';
  var org=currentUser.role==='super'?(ed?ed.org_id:qcEl('qc-f-org').value):currentUser.org_id;
  b.disabled=true;
  try{
    var r=ed?await db.from('qc_muestras').update(d).eq('id',ed.id).select():await db.rpc('crear_muestra_qc',{p_org:org,p_datos:d});
    if(r.error) throw r.error;
    if(ed&&!(r.data||[]).length) throw new Error('No tiene permiso para editar esta muestra');
    if(!ed) qcSel=r.data.id;
    showToast(ed?'Muestra actualizada':'Muestra creada: '+r.data.codigo);
    qcCerrarForm(); await renderCalidad();
  }catch(e){qcError(e);b.disabled=false;}
}

// ── Sensorial ──
// Promedia los atributos y reúne el perfil de todas las cataciones de una muestra
function qcResumenSensorial(catas){
  if(!catas.length) return {n:0,atributos:{},perfil:'',taza:'',descriptores:[],descuento:0};
  var a={}, unicos=function(l){var v={};return l.filter(function(x){var k=String(x||'').trim().toLowerCase();if(!k||v[k]) return false;v[k]=1;return true;});};
  QC_ATRIBUTOS.forEach(function(t){a[t[0]]=catas.reduce(function(s,c){return s+ +c[t[0]];},0)/catas.length;});
  var veces={}, nombre={};
  catas.forEach(function(c){(c.descriptores||[]).forEach(function(x){var k=x.toLowerCase();veces[k]=(veces[k]||0)+1;nombre[k]=nombre[k]||x;});});
  var tazas=unicos(catas.map(function(c){return c.taza;})), malas=tazas.filter(function(t){return t.toLowerCase()!=='limpia';});
  return {n:catas.length,atributos:a,perfil:unicos(catas.map(function(c){return c.perfil;})).map(function(p){return p.trim().replace(/[.\s]+$/,'');}).join('. '),
    taza:(malas.length?malas:tazas).join(', '),descuento:catas.reduce(function(s,c){return s+ +c.descuento;},0)/catas.length,
    descriptores:Object.keys(veces).sort(function(x,y){return veces[y]-veces[x];}).slice(0,6).map(function(k){return nombre[k];})};
}
// Del perfil escrito a mano saca los descriptores de la rueda, sin las frases de acidez o residual
function qcDescriptoresDe(perfil){
  return String(perfil||'').split(/[,;.\n]+/).map(function(x){return x.trim().replace(/\s+/g,' ');})
    .filter(function(x){return x&&x.length<=24&&!/acidez|cuerpo|residual|limpi[oa]|balancead|complej/i.test(x);})
    .map(function(x){return x[0].toUpperCase()+x.slice(1);}).slice(0,6);
}
var QC_COLORES=[
  [/lim[oó]n|lima|naranja|mandarina|toronja|c[ií]tric|limonada|cidr/i,'#e3b505'],
  [/flor|jazm|azahar|rosa|manzanilla|jamaica|crisantemo|lavanda/i,'#c76b98'],
  [/mora|ar[aá]ndano|fresa|frambuesa|cereza|uva|agraz|grosella|baya|ciruela|pasas|d[aá]til/i,'#8e2f4f'],
  [/durazno|melocot|mango|maracuy|pi[ñn]a|lychee|guayaba|manzana|pera|mel[oó]n|banano|granada|tamarindo|mangostino|frut/i,'#e07a3f'],
  [/chocolate|cacao/i,'#5d3a26'],
  [/nuez|almendra|avellana|man[ií]|cereal|ma[ií]z|mantequilla/i,'#9a6a3c'],
  [/caramelo|miel|panela|az[uú]car|melaza|vainilla|maple|turr[oó]n|ca[ñn]a|dulce/i,'#d98e1f'],
  [/canela|clavo|especi|cardamomo|pimienta|regaliz|cilantro/i,'#a63d2f'],
  [/t[eé] |t[eé]$|herbal|verde|menta|vegetal|hierba|limoncillo/i,'#4d8a4a'],
  [/vino|avinado|ron|licor|ferment/i,'#6b2d5c'],
  [/sedoso|cremoso|delicado|jugos|redondo|almibarado/i,'#c9b083']
];
function qcColor(d,i){var c=QC_COLORES.find(function(x){return x[0].test(d);});return c?c[1]:['#1e4d2b','#7a6e60','#2f6f8f','#4a9e58','#c49a3c','#7a4f1a'][i%6];}
function qcClaro(hex,f){return 'rgb('+[1,3,5].map(function(i){var c=parseInt(hex.substr(i,2),16);return Math.round(c+(255-c)*f);}).join(',')+')';}
function qcRueda(descriptores){
  var S=720,c=document.createElement('canvas');c.width=c.height=S;
  var x=c.getContext('2d'),R=S/2-8,n=descriptores.length,paso=2*Math.PI/n;
  x.translate(S/2,S/2);x.textAlign='center';x.textBaseline='middle';
  descriptores.forEach(function(d,i){
    var a0=-Math.PI/2-paso/2+i*paso,a1=a0+paso,col=qcColor(d,i);
    x.beginPath();x.moveTo(0,0);x.arc(0,0,R,a0,a1);x.closePath();x.fillStyle=col;x.fill();
    x.beginPath();x.moveTo(0,0);x.arc(0,0,R*.62,a0,a1);x.closePath();x.fillStyle=qcClaro(col,.45);x.fill();
  });
  x.strokeStyle='#fff';x.lineWidth=5;
  if(n>1) for(var i=0;i<n;i++){var a=-Math.PI/2-paso/2+i*paso;x.beginPath();x.moveTo(0,0);x.lineTo(Math.cos(a)*R,Math.sin(a)*R);x.stroke();}
  // Texto curvo sobre el anillo; en la mitad inferior se invierte para que se lea derecho
  descriptores.forEach(function(d,i){
    var medio=-Math.PI/2+i*paso, abajo=Math.sin(medio)>.01, r=R*.81, px=52, ancho=function(){x.font='700 '+px+'px "DM Sans",Arial,sans-serif';return x.measureText(d).width;};
    while(ancho()>Math.min(paso,2.6)*r*.86&&px>18) px-=2;
    x.fillStyle='#fff';
    var ang=medio+(abajo?1:-1)*ancho()/r/2;
    d.split('').forEach(function(ch){
      var w=x.measureText(ch).width/r, m=ang+(abajo?-1:1)*w/2;
      x.save();x.rotate(m+(abajo?-Math.PI/2:Math.PI/2));x.translate(0,abajo?r:-r);x.fillText(ch,0,0);x.restore();
      ang+=(abajo?-1:1)*w;});
  });
  x.beginPath();x.arc(0,0,R*.27,0,7);x.fillStyle='#fff';x.fill();
  x.fillStyle='#1a1510';x.font='700 28px "DM Sans",Arial,sans-serif';x.fillText('PERFIL',0,-16);x.fillText('SENSORIAL',0,18);
  return c;
}
// Radar de los siete atributos que diferencian la taza, en escala de 6 a 10
function qcRadar(a){
  var W=860,H=720,c=document.createElement('canvas');c.width=W;c.height=H;
  var x=c.getContext('2d'),ks=['fragancia','sabor','residual','acidez','cuerpo','balance','general'],R=235,n=ks.length;
  var pt=function(i,v){var g=-Math.PI/2+i*2*Math.PI/n,r=R*Math.max(0,Math.min(1,(v-6)/4));return [Math.cos(g)*r,Math.sin(g)*r];};
  var poli=function(f){x.beginPath();ks.forEach(function(k,i){var p=f(k,i);x[i?'lineTo':'moveTo'](p[0],p[1]);});x.closePath();};
  x.translate(W/2,H/2+10);x.strokeStyle='#d5d0c4';x.lineWidth=2;
  [7,8,9,10].forEach(function(v){poli(function(k,i){return pt(i,v);});x.stroke();});
  ks.forEach(function(k,i){var p=pt(i,10);x.beginPath();x.moveTo(0,0);x.lineTo(p[0],p[1]);x.stroke();});
  poli(function(k,i){return pt(i,a[k]);});x.fillStyle='rgba(45,122,58,.28)';x.fill();x.strokeStyle='#1e4d2b';x.lineWidth=5;x.stroke();
  x.textBaseline='middle';
  ks.forEach(function(k,i){
    var g=-Math.PI/2+i*2*Math.PI/n,cx=Math.cos(g)*(R+26),cy=Math.sin(g)*(R+40);
    x.textAlign=Math.abs(Math.cos(g))<.1?'center':cx>0?'left':'right';
    x.fillStyle='#3d342a';x.font='600 27px "DM Sans",Arial,sans-serif';x.fillText(QC_ATRIBUTOS.find(function(t){return t[0]===k;})[1].replace('Fragancia / aroma','Fragancia').replace('Sabor residual','Residual'),cx,cy-15);
    x.fillStyle='#1e4d2b';x.font='700 27px "DM Sans",Arial,sans-serif';x.fillText(qcNum(a[k],2),cx,cy+16);});
  return c;
}

// ── Detalle ──
function qcAbrir(id){qcSel=id;qcCataEditando=null;qcCerrarForm();qcPintarDetalle();qcPintarLista();qcEl('qc-detalle').scrollIntoView({behavior:'smooth',block:'start'});}
function qcCerrarDetalle(){qcSel=null;qcEl('qc-detalle').innerHTML='';qcEl('qc-detalle').classList.remove('visible');qcPintarLista();}
function qcPintarDetalle(){
  var m=qcMuestra(qcSel), card=qcEl('qc-detalle'); if(!m) return;
  var cs=qcCatasDe(m.id), s=qcResumenSensorial(cs), cerrada=qcCerrada(m), v=qcVinculo(m);
  var dato=function(l,x){return '<div><div style="font-size:11px;color:var(--ink3)">'+l+'</div><div style="font-size:13px;font-weight:500">'+escH(x==null||x===''?'—':x)+'</div></div>';};
  var grid=function(h){return '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:12px;margin-bottom:8px">'+h+'</div>';};
  var h3=function(t){return '<h3 style="font-size:14px;margin:20px 0 8px">'+t+'</h3>';};
  var u=function(x,un){return x==null?null:qcNum(x)+' '+un;};
  var h='<div class="card-header" style="justify-content:space-between;flex-wrap:wrap;gap:10px"><div style="display:flex;gap:12px;align-items:center"><div class="card-header-icon">☕</div><div>'+
    '<div style="font-family:\'DM Mono\',monospace;font-size:20px;letter-spacing:1px">'+escH(m.codigo)+'</div><p>'+escH(qcEmpresa(m.org_id).nombre||'')+' · '+QC_ESTADOS[m.estado]+(m.puntaje!=null?' · '+qcNum(m.puntaje,2)+' puntos':'')+'</p></div></div>'+
    '<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-primary" id="qc-btn-pdf" onclick="qcDescargarReporte()">📄 Reporte PDF</button>'+
    '<button class="btn btn-secondary" onclick="copiarTexto(\''+escH(m.codigo)+'\')">📋 Copiar código</button>'+
    (cerrada?'':'<button class="btn btn-secondary" onclick="qcNueva(qcMuestra(qcSel))">✏️ Editar</button>')+
    '<button class="btn btn-secondary" aria-label="Cerrar" onclick="qcCerrarDetalle()">✕</button></div></div><div class="card-body">';
  h+=grid(dato('Su referencia',m.ref_externa)+dato('Tipo',QC_TIPOS[m.tipo])+dato('Proveedor',m.proveedor)+dato('Productor',m.productor)+dato('Finca',m.finca)+dato('Municipio',[m.municipio,m.departamento].filter(Boolean).join(', '))+
    dato('Altitud',m.altitud_msnm?m.altitud_msnm+' msnm':null)+dato('Variedad',m.variedad)+dato('Proceso',m.proceso)+dato('Análisis',qcFecha(m.fecha_analisis))+dato('Disponible CPS',u(m.kg_cps,'kg'))+dato('Disponible excelso',u(m.kg_exc,'kg'))+dato('Precio (interno)',m.precio_kg==null?null:qcNum(m.precio_kg)+' '+m.moneda+'/kg')+dato('Resultado comercial',QC_CONCEPTOS[m.concepto||''].replace(/—/g,'').trim()));
  h+=h3('Análisis físico')+grid(dato('Humedad',u(m.humedad_pct,'%'))+dato('Merma',u(m.merma_pct,'%'))+dato('Almendra sana',u(m.almendra_sana_g,'g'))+dato('Factor de rendimiento',m.factor_rendimiento==null?null:qcNum(m.factor_rendimiento))+dato('Broca',u(m.broca_pct,'%'))+dato('Pasilla',u(m.pasilla_pct,'%'))+dato('Defectos 1er grupo',u(m.grupo1_pct,'%')));
  if(QC_MALLAS.some(function(x){return m[x[0]]!=null;})){
    var max=Math.max.apply(null,QC_MALLAS.map(function(x){return +m[x[0]]||0;}))||1;
    h+='<div style="max-width:460px;margin-top:10px">'+QC_MALLAS.map(function(x){return '<div style="display:grid;grid-template-columns:56px 1fr 64px;gap:8px;align-items:center;font-size:12px;margin-bottom:3px"><span>'+escH(x[1])+'</span><span style="background:var(--surface2);border-radius:3px;height:10px"><span style="display:block;height:10px;border-radius:3px;background:var(--accent2);width:'+((+m[x[0]]||0)/max*100)+'%"></span></span><span style="text-align:right">'+(m[x[0]]==null?'—':qcNum(m[x[0]],2)+' %')+'</span></div>';}).join('')+'</div>';
  }
  h+=h3('Análisis sensorial');
  if(s.n) h+='<div style="font-size:13px;margin-bottom:10px">'+escH(s.perfil)+(s.perfil?'. ':'')+'<strong>Taza: '+escH(s.taza)+'</strong></div><div id="qc-graficas" style="display:flex;gap:16px;flex-wrap:wrap;align-items:center;margin-bottom:12px"></div>';
  h+=cs.length?'<div style="overflow-x:auto"><table class="records"><thead><tr><th>Catador</th><th>Fecha</th><th>Puntaje</th><th>Taza</th><th>Perfil</th><th></th></tr></thead><tbody>'+cs.map(function(c){
      return '<tr><td><strong>'+escH(c.catador)+'</strong></td><td style="font-size:12px">'+qcFecha(c.fecha)+'</td><td><strong>'+qcNum(c.puntaje,2)+'</strong></td><td>'+escH(c.taza)+'</td><td style="font-size:12px">'+escH(c.perfil||'—')+'</td><td style="white-space:nowrap">'+(cerrada?'':'<button class="btn-sm" onclick="qcFormCata(\''+c.id+'\')">Editar</button> <button class="btn-sm danger" onclick="qcBorrarCata(\''+c.id+'\')">Quitar</button>')+'</td></tr>';}).join('')+'</tbody></table></div>'
    :'<div style="font-size:13px;color:var(--ink3)">Sin cataciones todavía.</div>';
  if(!cerrada) h+='<div id="qc-cata" style="margin-top:12px"><button class="btn btn-secondary" onclick="qcFormCata()">＋ Agregar catación</button></div>';
  h+=h3('Trazabilidad')+'<div class="form-grid" style="align-items:end"><div class="field"><label for="qc-v-reg">Registro CDDM</label><select id="qc-v-reg"'+(v.lote?' disabled title="Lo define el lote ICO"':'')+'>'+qcOpcionesRegistro(m.org_id,m.registro_id)+'</select></div>'+
    '<div class="field"><label for="qc-v-lote">Lote ICO</label><select id="qc-v-lote">'+qcOpcionesLote(m.org_id,m.lote_id)+'</select></div><div><button class="btn btn-secondary" onclick="qcVincular()">Guardar vínculo</button></div></div>'+
    '<div style="font-size:12px;color:var(--ink3);margin-top:6px">'+(v.exportacion?'Va en la exportación <strong>'+escH(v.exportacion.codigo)+'</strong>. ':'')+'Las muestras aprobadas y vinculadas entran con su reporte en el paquete del importador.</div>';
  if(m.notas) h+=h3('Notas internas')+'<div style="font-size:13px">'+escH(m.notas)+'</div>';
  h+='<div style="border-top:1px solid var(--border);margin-top:20px;padding-top:14px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">'+(cerrada
    ?'<span style="font-size:13px">'+QC_ESTADOS[m.estado]+' el '+new Date(m.cerrada_en).toLocaleDateString('es-CO')+(m.cierre_nota?' · '+escH(m.cierre_nota):'')+'</span><button class="btn btn-secondary" onclick="qcEstado(\'reabrir\')">🔓 Reabrir</button>'
    :'<button class="btn btn-primary" onclick="qcEstado(\'aprobada\')"'+(cs.length?'':' disabled title="Registre al menos una catación"')+'>✔ Aprobar muestra</button><button class="btn btn-secondary" onclick="qcEstado(\'rechazada\')">⛔ Rechazar</button><button class="btn btn-secondary" onclick="qcEliminar()">🗑 Eliminar</button>')+'</div></div>';
  card.innerHTML=h; card.classList.add('visible');
  if(s.n){
    var g=qcEl('qc-graficas'), r=qcRadar(s.atributos);
    r.style.cssText='width:320px;max-width:100%;height:auto';r.setAttribute('role','img');r.setAttribute('aria-label','Atributos: '+QC_ATRIBUTOS.map(function(t){return t[1]+' '+qcNum(s.atributos[t[0]],2);}).join(', '));g.appendChild(r);
    if(s.descriptores.length){var w=qcRueda(s.descriptores);w.style.cssText='width:230px;max-width:100%;height:auto';w.setAttribute('role','img');w.setAttribute('aria-label','Perfil: '+s.descriptores.join(', '));g.appendChild(w);}
  }
}
async function qcAccion(prom,ok){
  try{var r=await prom;if(r.error) throw r.error;if(Array.isArray(r.data)&&!r.data.length) throw new Error('No tiene permiso o la muestra ya está cerrada');showToast(ok);await renderCalidad();return true;}
  catch(e){qcError(e);return false;}
}
async function qcEstado(est){
  var nota=null;
  if(est==='rechazada'){nota=prompt('Motivo del rechazo:');if(nota===null) return;}
  if(est==='aprobada'&&!confirm('¿Aprobar la muestra? Sus análisis quedan cerrados; para cambiarlos habrá que reabrirla.')) return;
  await qcAccion(getSupa().rpc('cambiar_estado_muestra_qc',{p_muestra:qcSel,p_estado:est,p_nota:nota}),est==='reabrir'?'Muestra reabierta':'Muestra '+est);
}
async function qcEliminar(){
  var m=qcMuestra(qcSel); if(!confirm('¿Eliminar la muestra '+m.codigo+' y sus cataciones? El código no se reutiliza.')) return;
  await qcAccion(getSupa().from('qc_muestras').delete().eq('id',m.id).select(),'Muestra eliminada');
}
async function qcVincular(){
  await qcAccion(getSupa().from('qc_muestras').update({registro_id:qcEl('qc-v-reg').value||null,lote_id:qcEl('qc-v-lote').value||null}).eq('id',qcSel).select(),'Vínculo guardado');
}

// ── Catación ──
function qcFormCata(id){
  var c=qcCatas.find(function(x){return x.id===id;}), d=c||{catador:(qcConfigs[qcMuestra(qcSel).org_id]||{}).firmante||currentUser.name,fecha:qcHoy(),taza:'Limpia',descuento:0,uniformidad:10,dulzor:10,taza_limpia:10};
  qcCataEditando=c||null;
  var campo=function(k,l,tipo,extra){return '<div class="field"><label for="qc-c-'+k+'">'+l+'</label><input id="qc-c-'+k+'" type="'+tipo+'" value="'+escH(d[k]==null?'':d[k])+'" '+(extra||'')+'></div>';};
  qcEl('qc-cata').innerHTML='<div style="border:1.5px solid var(--border);border-radius:var(--r2);padding:16px;background:#fff"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><strong>'+(c?'Editar catación':'Nueva catación')+'</strong><span style="font-size:20px;font-weight:700;color:var(--accent)" id="qc-c-total" aria-live="polite"></span></div>'+
    '<div class="form-grid" style="grid-template-columns:repeat(auto-fill,minmax(160px,1fr))">'+campo('catador','Catador','text')+campo('fecha','Fecha','date')+
    QC_ATRIBUTOS.map(function(a){return campo(a[0],a[1],'number','min="0" max="10" step="0.25" oninput="qcTotalCata()"');}).join('')+
    campo('descuento','Descuento por defectos','number','min="0" max="40" step="1" oninput="qcTotalCata()" title="Tazas con defecto × intensidad (2 leve, 4 grave)"')+
    campo('taza','Taza','text','list="qc-tazas"')+'</div><datalist id="qc-tazas">'+QC_TAZAS.map(function(t){return '<option value="'+t+'">';}).join('')+'</datalist>'+
    '<div class="field" style="margin-top:12px"><label for="qc-c-perfil">Perfil</label><input id="qc-c-perfil" type="text" value="'+escH(d.perfil||'')+'" placeholder="Caramelo, miel, avellana, acidez media, cuerpo sedoso" onchange="qcSugerirDescriptores()"></div>'+
    '<div class="field" style="margin-top:12px"><label for="qc-c-descriptores">Descriptores para la rueda (hasta 6, separados por coma)</label><input id="qc-c-descriptores" type="text" value="'+escH((d.descriptores||[]).join(', '))+'"></div>'+
    '<div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap"><button class="btn btn-primary" id="qc-c-guardar" onclick="qcGuardarCata()">Guardar catación</button><button class="btn btn-secondary" onclick="qcPintarDetalle()">Cancelar</button></div></div>';
  qcTotalCata();
}
function qcTotalCata(){
  var v=QC_ATRIBUTOS.map(function(a){return parseFloat(qcEl('qc-c-'+a[0]).value);}), falta=v.some(function(x){return !isFinite(x);});
  qcEl('qc-c-total').textContent=falta?'—':qcNum(v.reduce(function(s,x){return s+x;},0)-(parseFloat(qcEl('qc-c-descuento').value)||0),2)+' puntos';
}
function qcSugerirDescriptores(){var el=qcEl('qc-c-descriptores');if(!el.value.trim()) el.value=qcDescriptoresDe(qcEl('qc-c-perfil').value).join(', ');}
async function qcGuardarCata(){
  var d={muestra_id:qcSel,catador:qcEl('qc-c-catador').value.trim(),fecha:qcEl('qc-c-fecha').value||qcHoy(),taza:qcEl('qc-c-taza').value.trim()||'Limpia',perfil:qcEl('qc-c-perfil').value.trim()||null,descuento:parseFloat(qcEl('qc-c-descuento').value)||0};
  if(!d.catador){showToast('Indique el catador','error');return;}
  for(var i=0;i<QC_ATRIBUTOS.length;i++){
    var a=QC_ATRIBUTOS[i], v=parseFloat(qcEl('qc-c-'+a[0]).value);
    if(!isFinite(v)||v<0||v>10||v*4%1){showToast(a[1]+': escriba un valor de 0 a 10 en pasos de 0,25','error');return;}
    d[a[0]]=v;
  }
  d.descriptores=qcEl('qc-c-descriptores').value.split(',').map(function(x){return x.trim();}).filter(Boolean);
  if(d.descriptores.length>6){showToast('Use máximo 6 descriptores','error');return;}
  var t=getSupa().from('qc_cataciones'), b=qcEl('qc-c-guardar'); b.disabled=true;
  if(!await qcAccion(qcCataEditando?t.update(d).eq('id',qcCataEditando.id).select():t.insert(d).select(),'Catación guardada')) b.disabled=false;
}
async function qcBorrarCata(id){
  if(!confirm('¿Quitar esta catación?')) return;
  await qcAccion(getSupa().from('qc_cataciones').delete().eq('id',id).select(),'Catación quitada');
}

// ── Datos del reporte (logo y firma) ──
function qcAbrirConfig(org){
  var el=qcEl('qc-config'), orgs=qcOrgsActivas();
  org=org||(currentUser.role==='super'?(orgs[0]||{}).id:currentUser.org_id); if(!org) return;
  var c=qcConfigs[org]||{};
  var img=function(k,l){return '<div class="field"><label for="qc-k-'+k+'">'+l+' (PNG o JPG)</label><input id="qc-k-'+k+'" type="file" accept="image/png,image/jpeg">'+(c[k]?'<img src="'+escH(c[k])+'" alt="'+l+' actual" style="max-height:54px;max-width:180px;object-fit:contain;margin-top:6px">':'')+'</div>';};
  el.innerHTML='<div class="card-header"><div class="card-header-icon">🖋️</div><div><h2>Datos del reporte</h2><p>Logo y firma que salen en los reportes de calidad</p></div></div><div class="card-body">'+
    (currentUser.role==='super'?'<div class="field" style="margin-bottom:12px"><label for="qc-k-org">Empresa</label><select id="qc-k-org" onchange="qcAbrirConfig(this.value)">'+orgs.map(function(e){return '<option value="'+e.id+'"'+(e.id===org?' selected':'')+'>'+escH(e.nombre)+'</option>';}).join('')+'</select></div>':'')+
    '<div class="form-grid"><div class="field"><label for="qc-k-firmante">Nombre del firmante</label><input id="qc-k-firmante" type="text" value="'+escH(c.firmante||'')+'"></div><div class="field"><label for="qc-k-credenciales">Credenciales</label><input id="qc-k-credenciales" type="text" value="'+escH(c.credenciales||'')+'" placeholder="Ej: Q Grader"></div>'+img('logo','Logo')+img('firma','Firma')+'</div>'+
    '<div style="display:flex;gap:8px;margin-top:14px"><button class="btn btn-primary" onclick="qcGuardarConfig(\''+org+'\')">Guardar</button><button class="btn btn-secondary" onclick="qcCerrarConfig()">Cerrar</button></div></div>';
  el.classList.add('visible');el.scrollIntoView({behavior:'smooth',block:'start'});
}
function qcCerrarConfig(){qcEl('qc-config').innerHTML='';qcEl('qc-config').classList.remove('visible');}
// Reduce la imagen a 600 px como máximo para que el PDF pese poco
async function qcLeerImagen(input){
  var f=input.files[0]; if(!f) return null;
  var url=URL.createObjectURL(f);
  try{
    var im=await new Promise(function(ok,ko){var i=new Image();i.onload=function(){ok(i);};i.onerror=function(){ko(new Error('No se pudo leer la imagen '+f.name));};i.src=url;});
    var k=Math.min(1,600/Math.max(im.width,im.height)), c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(im.width*k));c.height=Math.max(1,Math.round(im.height*k));
    var x=c.getContext('2d');x.drawImage(im,0,0,c.width,c.height);
    var d=c.toDataURL('image/png');
    if(d.length>400000){x.globalCompositeOperation='destination-over';x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);d=c.toDataURL('image/jpeg',.85);}
    return d;
  }finally{URL.revokeObjectURL(url);}
}
async function qcGuardarConfig(org){
  try{
    var d={org_id:org,firmante:qcEl('qc-k-firmante').value.trim()||null,credenciales:qcEl('qc-k-credenciales').value.trim()||null,updated_at:new Date().toISOString()};
    var logo=await qcLeerImagen(qcEl('qc-k-logo')), firma=await qcLeerImagen(qcEl('qc-k-firma'));
    if(logo) d.logo=logo; if(firma) d.firma=firma;
    var r=await getSupa().from('qc_config').upsert(d,{onConflict:'org_id'}); if(r.error) throw r.error;
    showToast('Datos del reporte guardados'); qcCerrarConfig(); await renderCalidad();
  }catch(e){qcError(e);}
}

// ── Reporte PDF ──
// x = {muestra, catas, config, empresa, vinculo}. No incluye precio, resultado comercial ni notas internas.
function qcPdf(x){
  var J=window.jspdf.jsPDF, doc=new J({unit:'mm',format:'a4'}), m=x.muestra, c=x.config||{}, s=qcResumenSensorial(x.catas), v=x.vinculo, W=210, M=18, y=14;
  var verde=[30,77,43];
  function imagen(src,px,py,w,h,der){
    var p=doc.getImageProperties(src), k=Math.min(w/p.width,h/p.height), iw=p.width*k, ih=p.height*k;
    doc.addImage(src,p.fileType,der?px+w-iw:px,py+(h-ih)/2,iw,ih);
  }
  function salto(h){if(y+h>276){doc.addPage();y=18;}}
  function banda(t){salto(16);doc.setFillColor.apply(doc,verde);doc.rect(M,y,W-2*M,6.5,'F');doc.setTextColor(255);doc.setFont('helvetica','bold');doc.setFontSize(10);doc.text(t,W/2,y+4.5,{align:'center'});doc.setTextColor(0);y+=12;}
  function par(k,val,px,w,py){
    doc.setFontSize(9);doc.setFont('helvetica','bold');doc.setTextColor(0);doc.text(k,px,py);doc.setFont('helvetica','normal');
    var ls=doc.splitTextToSize(String(val==null||val===''?'—':val),w-doc.getTextWidth(k)-12);
    doc.text(ls,px+w,py,{align:'right'});return Math.max(1,ls.length)*4+1.6;
  }
  function pares(izq,der){
    var w=(W-2*M-12)/2;
    for(var i=0;i<Math.max(izq.length,der.length);i++){salto(8);
      y+=Math.max(izq[i]?par(izq[i][0],izq[i][1],M,w,y):0,der[i]?par(der[i][0],der[i][1],M+w+12,w,y):0);}
  }
  var pct=function(n){return n==null?null:qcNum(n,2)+' %';}, kg=function(n){return n==null?null:qcNum(n)+' kg';};

  if(c.logo) imagen(c.logo,M,y,46,18); else {doc.setFont('helvetica','bold');doc.setFontSize(12);doc.setTextColor.apply(doc,verde);doc.text(x.empresa.nombre||'Origen Verde',M,y+10);}
  doc.setTextColor(0);doc.setFont('helvetica','bold');doc.setFontSize(14);doc.text('Reporte de Calidad',W-M,y+7,{align:'right'});
  doc.setFont('courier','bold');doc.setFontSize(12);doc.setTextColor.apply(doc,verde);doc.text(m.codigo,W-M,y+13.5,{align:'right'});doc.setTextColor(0);
  y+=24;
  if(!qcCerrada(m)||m.estado==='rechazada'){
    var pre=!qcCerrada(m);doc.setFillColor.apply(doc,pre?[255,244,224]:[253,232,232]);doc.rect(M,y,W-2*M,7,'F');doc.setFontSize(9);doc.setTextColor.apply(doc,pre?[138,90,0]:[163,45,45]);
    doc.text(pre?'PRELIMINAR: la muestra aún no está aprobada':'MUESTRA RECHAZADA',W/2,y+4.8,{align:'center'});doc.setTextColor(0);y+=13;
  }
  pares([['Productor',m.productor||m.proveedor],['Cód. referencia',m.ref_externa],['Fecha de análisis',qcFecha(m.fecha_analisis)],['Variedad',m.variedad],['Proceso',m.proceso],['Tipo de muestra',QC_TIPOS[m.tipo]]],
    [['Cantidad ofertada excelso',kg(m.kg_exc)],['Departamento',m.departamento],['Municipio',m.municipio],['Finca',m.finca],['Altitud',m.altitud_msnm?m.altitud_msnm+' msnm':null],['País',m.pais]]);
  y+=2;banda('Análisis Físico');
  var asPct=m.almendra_sana_g!=null&&m.peso_muestra_g!=null?m.almendra_sana_g*100/m.peso_muestra_g:null;
  pares([['Humedad',pct(m.humedad_pct)],['Almendra sana',pct(asPct)],['Merma',pct(m.merma_pct)],['Broca',pct(m.broca_pct)],['Pasilla',pct(m.pasilla_pct)],['Defectos 1er grupo',pct(m.grupo1_pct)],['Factor de rendimiento',m.factor_rendimiento==null?null:qcNum(m.factor_rendimiento,2)]],
    QC_MALLAS.map(function(k){return [k[0]==='malla_0'?'Fondo (0/64")':'Malla '+k[1],pct(m[k[0]])];}));
  y+=2;banda('Análisis Sensorial');
  if(s.n){
    var txt=doc.setFont('helvetica','normal')&&doc.splitTextToSize((s.perfil?s.perfil+'. ':'')+'Taza: '+s.taza,W-2*M-24);
    doc.setFontSize(9);doc.setFont('helvetica','bold');doc.text('Perfil',M,y);doc.setFont('helvetica','normal');doc.text(txt,M+24,y);y+=txt.length*4+3;
    doc.setFont('helvetica','bold');doc.setFontSize(11);doc.text('Puntaje SCA',M,y+2);doc.setFontSize(16);doc.setTextColor.apply(doc,verde);doc.text(qcNum(m.puntaje,2),M+32,y+2.5);doc.setTextColor(0);
    doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor(110);doc.text(s.n>1?'Promedio de '+s.n+' catadores':'Un catador',W-M,y+2,{align:'right'});doc.setTextColor(0);y+=8;
    var filas=QC_ATRIBUTOS.map(function(a){return [a[1],s.atributos[a[0]]];}); if(s.descuento) filas.push(['Descuento por defectos',-s.descuento]);
    salto(56);
    doc.setFontSize(8.5);filas.forEach(function(f,i){var fy=y+3+i*4.6;doc.text(f[0],M,fy);doc.text(qcNum(f[1],2),M+44,fy,{align:'right'});});
    doc.addImage(qcRadar(s.atributos).toDataURL('image/png'),'PNG',M+48,y-3,66,55.3,undefined,'FAST');
    if(s.descriptores.length) doc.addImage(qcRueda(s.descriptores).toDataURL('image/png'),'PNG',M+122,y-1,50,50,undefined,'FAST');
    y+=56;
  } else {doc.setFontSize(9);doc.setFont('helvetica','normal');doc.text('Sin cataciones registradas.',M,y);y+=8;}
  if(v.registro||v.lote){
    salto(10);doc.setFontSize(8.5);doc.setFont('helvetica','bold');doc.text('Trazabilidad',M,y);doc.setFont('helvetica','normal');
    doc.text([v.registro?'Registro EUDR '+v.registro.ref_code:'',v.lote?'Lote ICO '+v.lote.marca_ico:'',v.exportacion?'Exportación '+v.exportacion.codigo:''].filter(Boolean).join('  ·  '),M+24,y);y+=6;
  }
  salto(26);
  if(c.firma) imagen(c.firma,M,y,46,13);
  y+=14;doc.setDrawColor(120);doc.line(M,y,M+70,y);y+=4;doc.setFontSize(9);doc.text(c.firmante||(x.catas[0]||{}).catador||'',M,y);
  if(c.credenciales){doc.setFontSize(7.5);doc.text(doc.splitTextToSize(c.credenciales,120),M,y+4);}
  var n=doc.getNumberOfPages();
  for(var i=1;i<=n;i++){doc.setPage(i);doc.setFont('helvetica','normal');doc.setFontSize(7.5);doc.setTextColor(120);doc.text(m.codigo+' · '+(x.empresa.nombre||'')+' · emitido '+qcFecha(qcHoy())+' · Pág. '+i+'/'+n,M,290);}
  return doc.output('arraybuffer');
}
async function qcDescargarReporte(){
  var m=qcMuestra(qcSel), b=qcEl('qc-btn-pdf'); b.disabled=true;
  try{
    await paqLibs();
    qcDescargar(new Blob([qcPdf({muestra:m,catas:qcCatasDe(m.id),config:qcConfigs[m.org_id],empresa:qcEmpresa(m.org_id),vinculo:qcVinculo(m)})],{type:'application/pdf'}),'Reporte de Calidad_'+(m.ref_externa?nombreArchivo(m.ref_externa)+'_':'')+m.codigo+'.pdf');
  }catch(e){qcError(e);}
  finally{b.disabled=false;}
}

// ── Exportaciones: calidad de los lotes y archivos para el paquete ──
// Muestras vinculadas a los lotes de la exportación, o a sus registros CDDM si aún no tienen lote.
// Sin el módulo activo devuelve una lista vacía y el paquete sale como antes.
async function qcMuestrasExportacion(e,lotes){
  if(!qcModuloActivo(qcModulos[e.org_id])||!lotes.length) return [];
  var r=await getSupa().from('qc_muestras').select('*').eq('org_id',e.org_id).order('created_at');
  if(r.error) throw new Error('No se pudo leer la calidad de los lotes: '+r.error.message);
  var ids=lotes.map(function(l){return l.id;}), regs=lotes.map(function(l){return l.registro_id;});
  return (r.data||[]).filter(function(m){return m.lote_id?ids.indexOf(m.lote_id)>=0:m.registro_id&&regs.indexOf(m.registro_id)>=0;});
}
async function qcPintarExportacion(expId){
  var el=qcEl('exp-calidad'), e=expMap[expId]; if(!el||!e) return;
  if(!qcModuloActivo(qcModulos[e.org_id])){el.innerHTML='';return;}
  var lotes=expTotales(expId).lotes, h='<h3 style="font-size:14px;margin:22px 0 8px">Calidad</h3>';
  try{
    var ms=await qcMuestrasExportacion(e,lotes); if(expSel!==expId) return;
    h+=ms.length?'<div style="overflow-x:auto"><table class="records"><thead><tr><th>Muestra</th><th>Lote / registro</th><th>Puntaje</th><th>Humedad</th><th>Estado</th></tr></thead><tbody>'+ms.map(function(m){
      var l=lotes.find(function(x){return x.id===m.lote_id;});
      return '<tr><td style="font-family:\'DM Mono\',monospace;font-size:12px;color:var(--accent)">'+escH(m.codigo)+'</td><td style="font-size:12px">'+escH(l?l.marca_ico:expRegistro(m.registro_id).ref_code||'—')+'</td><td><strong>'+qcNum(m.puntaje,2)+'</strong></td><td>'+(m.humedad_pct==null?'—':qcNum(m.humedad_pct)+' %')+'</td><td style="font-size:12px">'+QC_ESTADOS[m.estado]+'</td></tr>';}).join('')+'</tbody></table></div><div style="font-size:12px;color:var(--ink3);margin-top:6px">El paquete incluye los reportes de las muestras aprobadas.</div>'
      :'<div style="font-size:13px;color:var(--ink3)">Ninguna muestra vinculada. Vincúlelas a su lote ICO desde la pestaña Calidad.</div>';
  }catch(err){h+='<div style="font-size:13px;color:var(--warn)">'+escH(err.message)+'</div>';}
  if(expSel===expId&&qcEl('exp-calidad')) qcEl('exp-calidad').innerHTML=h;
}
function qcAvisosPaquete(ms){
  return ms.filter(function(m){return m.estado!=='aprobada';}).map(function(m){return 'La muestra de calidad '+m.codigo+(m.estado==='rechazada'?' fue rechazada':' no está aprobada')+': su reporte no va en el paquete.';});
}
async function qcArchivosPaquete(d,ms){
  var ok=ms.filter(function(m){return m.estado==='aprobada';}); if(!ok.length) return {archivos:[],resumen:[]};
  var db=getSupa(), q=await Promise.all([db.from('qc_cataciones').select('*').in('muestra_id',ok.map(function(m){return m.id;})).order('created_at'),db.from('qc_config').select('*').eq('org_id',d.exp.org_id)]);
  if(q[0].error) throw q[0].error; if(q[1].error) throw q[1].error;
  var csv=[['muestra','referencia','marca_ico','registro_cddm','fecha_analisis','puntaje_sca','taza','perfil','humedad_pct','factor_rendimiento','merma_pct','broca_pct','pasilla_pct']], archivos=[], resumen=[];
  ok.forEach(function(m){
    var l=d.lotes.find(function(x){return x.id===m.lote_id;})||null, r=d.regs.find(function(x){return x.id===m.registro_id;})||null;
    var cs=(q[0].data||[]).filter(function(c){return c.muestra_id===m.id;}), s=qcResumenSensorial(cs);
    archivos.push({nombre:'08_calidad/'+m.codigo+'.pdf',datos:qcPdf({muestra:m,catas:cs,config:(q[1].data||[])[0],empresa:d.empresa,vinculo:{lote:l,registro:r,exportacion:l?d.exp:null}}),tipo:'application/pdf'});
    csv.push([m.codigo,m.ref_externa,l&&l.marca_ico,r&&r.ref_code,m.fecha_analisis,m.puntaje,s.taza,s.perfil,m.humedad_pct,m.factor_rendimiento,m.merma_pct,m.broca_pct,m.pasilla_pct]);
    resumen.push({codigo:m.codigo,marca_ico:l?l.marca_ico:null,registro_cddm:r?r.ref_code:null,puntaje_sca:+m.puntaje});
  });
  archivos.push({nombre:'08_calidad/resumen_calidad.csv',datos:aCSV(csv),tipo:'text/csv'});
  return {archivos:archivos,resumen:resumen};
}
