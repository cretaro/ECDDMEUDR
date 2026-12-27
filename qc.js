// ══ MÓDULO DE CALIDAD (QC) ══
// Módulo aparte de EUDR: se activa por empresa en Config (tabla empresa_modulos).
// Mesas de cata con una o varias muestras (código único QC-CSU-2612-0042-d), análisis físico,
// cataciones SCA con guardado automático,
// reporte PDF por muestra y certificados de calidad en el paquete del importador.
// Usa los ayudantes de index.html: getSupa, currentUser, escH, showToast, paqLibs, aCSV...

var qcModulos={}, qcMuestras=[], qcCatas=[], qcRegs=[], qcLotes=[], qcExps={}, qcEmpresas=[], qcConfigs={};
var qcMesas=[], qcMesaMuestras=[], qcMesaSel=null, qcMuestraMesa=null, qcVista=null, qcVerCerradas=false;
var qcSel=null, qcEditando=null, qcFiltro='all', qcQuery='';

var QC_ESTADOS={recibida:'📥 Recibida',en_analisis:'🔬 En análisis',aprobada:'✅ Aprobada',rechazada:'⛔ Rechazada'};
var QC_TIPOS={oferta:'Oferta',preembarque:'Preembarque',embarque:'Embarque',llegada:'Llegada',interna:'Control interno'};
var QC_CONCEPTOS={'':'— Sin definir —',ofertable:'Ofertable',comprado:'Comprado',vendido:'Vendido',no_comprado:'No comprado',vencido:'Vencido'};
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
  Object.values(qcHojas).forEach(function(h){clearTimeout(h.timer);});qcHojas={};qcCatador='';
  Object.values(qcFisicos).forEach(function(h){clearTimeout(h.timer);});qcFisicos={};qcModo='cata';
  qcMesas=[];qcMesaMuestras=[];qcMesaSel=null;qcMuestraMesa=null;qcVista=null;qcVerCerradas=false;
  qcSel=null;qcEditando=null;qcQuery='';qcFiltro='all';
  qcEl('tab-qc').classList.add('hidden');
  ['qc-form','qc-detalle','qc-config','qc-mesa','qc-mesa-form'].forEach(function(id){qcEl(id).innerHTML='';qcEl(id).classList.remove('visible');});
  qcEl('qc-tbody').innerHTML='';qcEl('qc-mesas-tbody').innerHTML='';qcEl('qc-stats').innerHTML='';qcEl('qc-buscar').value='';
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
    db.from('qc_config').select('*'),
    db.from('qc_mesas').select('*').order('created_at',{ascending:false}),
    db.from('qc_mesa_muestras').select('*').order('posicion')
  ]);
  var err=q.map(function(r){return r.error;}).filter(Boolean)[0];
  if(err){av.textContent='No se pudieron cargar las muestras: '+err.message;av.style.display='block';return;}
  qcMuestras=q[0].data||[];qcCatas=q[1].data||[];qcRegs=q[2].data||[];qcLotes=q[3].data||[];
  qcExps={};(q[4].data||[]).forEach(function(e){qcExps[e.id]=e;});
  qcEmpresas=q[5].data||[];qcConfigs={};(q[6].data||[]).forEach(function(c){qcConfigs[c.org_id]=c;});
  qcMesas=q[7].data||[];qcMesaMuestras=q[8].data||[];
  // Al entrar: las mesas si hay una por catar; si no, la consulta por muestra
  if(!qcVista) qcVista=!qcMuestras.length||qcMesas.some(function(x){return x.estado==='abierta';})?'mesas':'muestras';
  qcPintarLista();qcPintarMesas();qcPintarSecciones();
  if(qcMesaSel){if(qcMesa(qcMesaSel)){qcCargarHojas(qcMesaSel);qcPintarMesa();}else qcSalirMesa();}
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

// Dentro de una mesa se ocultan las listas para dejar solo la evaluación
function qcPintarSecciones(){
  var m=!!qcMesaSel;
  ['qc-stats','qc-secciones','qc-cabecera'].forEach(function(id){qcEl(id).style.display=m?'none':'';});
  qcEl('qc-lista-mesas').style.display=!m&&qcVista==='mesas'?'':'none';
  qcEl('qc-lista-muestras').style.display=!m&&qcVista==='muestras'?'':'none';
  ['mesas','muestras'].forEach(function(v){var b=qcEl('qc-ver-'+v),on=qcVista===v;b.classList.toggle('active',on);b.setAttribute('aria-pressed',on);});
}
function qcVer(v){qcVista=v;if(v==='mesas') qcCerrarDetalle();qcPintarSecciones();}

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
    return '<tr'+(m.id===qcSel?' style="background:var(--accent-light)"':'')+'><td style="font-family:\'DM Mono\',monospace;font-size:12px;color:var(--accent);white-space:nowrap"><button class="qc-codigo" onclick="qcAbrir(\''+m.id+'\')">'+escH(m.codigo)+'</button>'+(m.ref_externa?'<div style="font-size:11px;color:var(--ink3)">'+escH(m.ref_externa)+'</div>':'')+'</td>'+
      '<td><strong>'+escH(m.proveedor)+'</strong><div style="font-size:11px;color:var(--ink3)">'+escH([m.finca,m.municipio,m.departamento].filter(Boolean).join(', '))+'</div></td>'+
      '<td>'+escH(m.variedad||'—')+'<div style="font-size:11px;color:var(--ink3)">'+escH(m.proceso||'')+'</div></td>'+
      '<td style="font-size:12px">'+qcFecha(m.fecha_analisis)+qcMesasDe(m.id).map(function(x){return '<div style="font-size:11px;color:var(--ink3);white-space:nowrap" title="'+escH(x.nombre)+'">'+escH(x.codigo)+'</div>';}).join('')+'</td><td><strong>'+qcNum(m.puntaje,2)+'</strong></td>'+
      '<td style="font-size:12px">'+(v.lote?escH(v.lote.marca_ico):v.registro?escH(v.registro.ref_code):'—')+'</td>'+
      '<td style="font-size:12px;white-space:nowrap">'+QC_ESTADOS[m.estado]+(m.concepto?'<div style="font-size:11px;color:var(--ink3)">'+QC_CONCEPTOS[m.concepto]+'</div>':'')+'</td><td><button class="btn-sm primary" onclick="qcAbrir(\''+m.id+'\')">Abrir</button></td></tr>';
  }).join(''):'<tr><td colspan="8" style="text-align:center;padding:22px;color:var(--ink3);font-style:italic">'+(qcMuestras.length?'Sin resultados.':'Aún no hay muestras. Se crean dentro de una mesa de cata.')+'</td></tr>';
}
function qcFiltradas(){
  var q=qcQuery.toLowerCase();
  return qcMuestras.filter(function(m){
    if(qcFiltro!=='all'&&m.estado!==qcFiltro) return false;
    var v=qcVinculo(m);
    return !q||[m.codigo,m.ref_externa,m.proveedor,m.productor,m.finca,m.municipio,m.departamento,m.variedad,m.proceso,QC_CONCEPTOS[m.concepto],v.lote&&v.lote.marca_ico,v.registro&&v.registro.ref_code].concat(qcMesasDe(m.id).map(function(x){return x.codigo+' '+x.nombre;})).some(function(x){return String(x||'').toLowerCase().includes(q);});
  });
}
function qcDescargar(blob,nombre){var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=nombre;a.click();setTimeout(function(){URL.revokeObjectURL(a.href);},10000);}
function qcExportarCSV(){
  var cols=['codigo','estado','puntaje'].concat(qcCampos().map(function(c){return c[0];}).filter(function(c){return c!=='registro_id'&&c!=='lote_id';}));
  var f=[cols.concat(['perfil','taza','mesas_de_cata','registro_cddm','marca_ico'])];
  qcFiltradas().forEach(function(m){
    var v=qcVinculo(m), s=qcResumenSensorial(qcCatasDe(m.id));
    f.push(cols.map(function(c){return typeof m[c]==='number'?String(m[c]).replace('.',','):m[c];}).concat([s.perfil,s.taza,qcMesasDe(m.id).map(function(x){return x.codigo;}).join(', '),v.registro?v.registro.ref_code:'',v.lote?v.lote.marca_ico:'']));});
  qcDescargar(new Blob([aCSV(f)],{type:'text/csv'}),'muestras_calidad_'+qcHoy()+'.csv');
}

// ── Formulario de muestra ──
function qcCampoHTML(c,v){
  var id='qc-f-'+c[0], val=v==null?'':v;
  return '<div class="field"><label for="'+id+'">'+escH(c[1])+'</label>'+(c[2]==='select'
    ?'<select id="'+id+'">'+Object.keys(c[3]).map(function(k){return '<option value="'+k+'"'+(k===val?' selected':'')+'>'+escH(c[3][k])+'</option>';}).join('')+'</select>'
    :'<input id="'+id+'" type="'+c[2]+'"'+(c[2]==='number'?' step="any" min="0" oninput="qcRecalcular()"':'')+' value="'+escH(val)+'" placeholder="'+escH(c[3]||'')+'">')+'</div>';
}
function qcSeccionHTML(s,d){
  var g=s[0].indexOf('Granul')===0;
  return '<h3 style="font-size:14px;margin:18px 0 8px">'+escH(s[0])+'</h3><div class="form-grid" style="grid-template-columns:repeat(auto-fill,minmax('+(g?110:180)+'px,1fr))">'+s[1].map(function(c){return qcCampoHTML(c,d[c[0]]);}).join('')+'</div>'+
    (g?'<div id="qc-suma-mallas" style="font-size:12px;color:var(--ink3);margin-top:6px"></div>':'');
}
function qcEditar(m){
  var card=qcEl('qc-form'), d=Object.assign({},m,(qcFisicos[m.id]||{}).datos);
  qcEditando=m;
  card.innerHTML='<div class="card-header"><div class="card-header-icon">☕</div><div><h2>Editar '+escH(m.codigo)+'</h2><p>El código no cambia</p></div></div><div class="card-body">'+
    QC_SECCIONES.map(function(s){return qcSeccionHTML(s,d);}).join('')+
    '<h3 style="font-size:14px;margin:18px 0 8px">Trazabilidad</h3><div class="form-grid"><div class="field"><label for="qc-f-registro_id">Registro CDDM</label><select id="qc-f-registro_id" onchange="qcAutocompletar()"></select></div>'+
    '<div class="field"><label for="qc-f-lote_id">Lote ICO</label><select id="qc-f-lote_id"></select></div></div>'+
    '<div class="field" style="margin-top:16px"><label for="qc-f-notas">Notas internas (no salen en el reporte)</label><input type="text" id="qc-f-notas" value="'+escH(d.notas||'')+'"></div>'+
    '<div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap"><button class="btn btn-primary" id="qc-guardar" onclick="qcGuardar()">Guardar cambios</button><button class="btn btn-secondary" onclick="qcCerrarForm()">Cancelar</button></div></div>';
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
  var d=qcLeerForm(), b=qcEl('qc-guardar');
  if(!d.proveedor){showToast('Indique el proveedor','error');return;}
  if(!d.pais) d.pais='Colombia';
  b.disabled=true;
  try{
    var r=await getSupa().from('qc_muestras').update(d).eq('id',qcEditando.id).select();
    if(r.error) throw r.error;
    if(!r.data.length) throw new Error('No tiene permiso para editar esta muestra');
    qcOlvidarFisico(qcEditando.id); showToast('Muestra actualizada'); qcCerrarForm(); await renderCalidad();
  }catch(e){qcError(e);b.disabled=false;}
}

// ── Sensorial ──
// Promedia los atributos y reúne el perfil de las cataciones completas de una muestra
function qcResumenSensorial(catas){
  catas=catas.filter(function(c){return c.puntaje!=null;});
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

// ── Detalle ──
function qcAbrir(id){qcSel=id;qcVista='muestras';qcPintarSecciones();qcCerrarForm();qcPintarDetalle();qcPintarLista();qcEl('qc-detalle').scrollIntoView({behavior:'smooth',block:'start'});}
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
    (cerrada?'':'<button class="btn btn-secondary" onclick="qcEditar(qcMuestra(qcSel))">✏️ Editar</button>')+
    '<button class="btn btn-secondary" aria-label="Cerrar" onclick="qcCerrarDetalle()">✕</button></div></div><div class="card-body">';
  h+=grid(dato('Su referencia',m.ref_externa)+dato('Tipo',QC_TIPOS[m.tipo])+dato('Proveedor',m.proveedor)+dato('Productor',m.productor)+dato('Finca',m.finca)+dato('Municipio',[m.municipio,m.departamento].filter(Boolean).join(', '))+
    dato('Altitud',m.altitud_msnm?m.altitud_msnm+' msnm':null)+dato('Variedad',m.variedad)+dato('Proceso',m.proceso)+dato('Análisis',qcFecha(m.fecha_analisis))+dato('Disponible CPS',u(m.kg_cps,'kg'))+dato('Disponible excelso',u(m.kg_exc,'kg'))+dato('Precio (interno)',m.precio_kg==null?null:qcNum(m.precio_kg)+' '+m.moneda+'/kg')+
    '<div><label for="qc-v-concepto" style="display:block;font-size:11px;color:var(--ink3)">Resultado comercial</label><select id="qc-v-concepto" onchange="qcCambiarConcepto(this.value)" style="width:100%;font-size:13px;padding:5px 8px">'+Object.keys(QC_CONCEPTOS).map(function(k){return '<option value="'+k+'"'+(k===(m.concepto||'')?' selected':'')+'>'+QC_CONCEPTOS[k]+'</option>';}).join('')+'</select></div>');
  h+=h3('Análisis físico')+grid(dato('Humedad',u(m.humedad_pct,'%'))+dato('Merma',u(m.merma_pct,'%'))+dato('Almendra sana',u(m.almendra_sana_g,'g'))+dato('Factor de rendimiento',m.factor_rendimiento==null?null:qcNum(m.factor_rendimiento))+dato('Broca',u(m.broca_pct,'%'))+dato('Pasilla',u(m.pasilla_pct,'%'))+dato('Defectos 1er grupo',u(m.grupo1_pct,'%')));
  if(QC_MALLAS.some(function(x){return m[x[0]]!=null;})){
    var max=Math.max.apply(null,QC_MALLAS.map(function(x){return +m[x[0]]||0;}))||1;
    h+='<div style="max-width:460px;margin-top:10px">'+QC_MALLAS.map(function(x){return '<div style="display:grid;grid-template-columns:56px 1fr 64px;gap:8px;align-items:center;font-size:12px;margin-bottom:3px"><span>'+escH(x[1])+'</span><span style="background:var(--surface2);border-radius:3px;height:10px"><span style="display:block;height:10px;border-radius:3px;background:var(--accent2);width:'+((+m[x[0]]||0)/max*100)+'%"></span></span><span style="text-align:right">'+(m[x[0]]==null?'—':qcNum(m[x[0]],2)+' %')+'</span></div>';}).join('')+'</div>';
  }
  h+=h3('Análisis sensorial');
  if(s.n) h+='<div style="font-size:13px;margin-bottom:10px">'+escH(s.perfil)+(s.perfil?'. ':'')+'<strong>Taza: '+escH(s.taza)+'</strong></div><div id="qc-graficas" style="display:flex;gap:16px;flex-wrap:wrap;align-items:center;margin-bottom:12px"></div>'+
    grid(QC_ATRIBUTOS.map(function(a){return dato(a[1],qcNum(s.atributos[a[0]],2));}).join('')+(s.descuento?dato('Descuento por defectos','−'+qcNum(s.descuento,2)):''));
  h+=cs.length?'<div style="overflow-x:auto"><table class="records"><thead><tr><th>Catador</th><th>Mesa de referencia</th><th>Fecha</th><th>Puntaje</th><th>Taza</th><th>Perfil</th></tr></thead><tbody>'+cs.map(function(c){
      return '<tr><td><strong>'+escH(c.catador)+'</strong></td><td style="font-size:12px">'+escH((qcMesa(c.mesa_id)||{}).nombre||'—')+'<div style="font-size:11px;color:var(--ink3);white-space:nowrap">'+escH((qcMesa(c.mesa_id)||{}).codigo||'')+'</div></td><td style="font-size:12px">'+qcFecha(c.fecha)+'</td><td>'+(c.puntaje==null?'Incompleta':'<strong>'+qcNum(c.puntaje,2)+'</strong>')+'</td><td>'+escH(c.taza)+'</td><td style="font-size:12px">'+escH(c.perfil||'—')+'</td></tr>';}).join('')+'</tbody></table></div>'
    :'<div style="font-size:13px;color:var(--ink3)">Sin cataciones todavía.</div>';
  var mesas=qcMesasDe(m.id);
  h+='<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">'+mesas.map(function(x){return '<button class="btn-sm primary" onclick="qcAbrirMesa(\''+x.id+'\',\''+m.id+'\')">☕ '+(x.estado==='abierta'&&!cerrada?'Catar en ':'Ver ')+escH(x.nombre)+'</button>';}).join('')+'</div>';
  h+=h3('Trazabilidad')+'<div class="form-grid" style="align-items:end"><div class="field"><label for="qc-v-reg">Registro CDDM</label><select id="qc-v-reg"'+(v.lote?' disabled title="Lo define el lote ICO"':'')+'>'+qcOpcionesRegistro(m.org_id,m.registro_id)+'</select></div>'+
    '<div class="field"><label for="qc-v-lote">Lote ICO</label><select id="qc-v-lote">'+qcOpcionesLote(m.org_id,m.lote_id)+'</select></div><div><button class="btn btn-secondary" onclick="qcVincular()">Guardar vínculo</button></div></div>'+
    '<div style="font-size:12px;color:var(--ink3);margin-top:6px">'+(v.exportacion?'Va en la exportación <strong>'+escH(v.exportacion.codigo)+'</strong>. ':'')+'Las muestras aprobadas y vinculadas entran con su reporte en el paquete del importador.</div>';
  if(m.notas) h+=h3('Notas internas')+'<div style="font-size:13px">'+escH(m.notas)+'</div>';
  h+='<div style="border-top:1px solid var(--border);margin-top:20px;padding-top:14px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">'+(cerrada
    ?'<span style="font-size:13px">'+QC_ESTADOS[m.estado]+' el '+new Date(m.cerrada_en).toLocaleDateString('es-CO')+(m.cierre_nota?' · '+escH(m.cierre_nota):'')+'</span><button class="btn btn-secondary" onclick="qcEstado(\'reabrir\')">🔓 Reabrir</button>'
    :'<button class="btn btn-primary" onclick="qcEstado(\'aprobada\')"'+(m.puntaje!=null?'':' disabled title="Complete al menos una catación"')+'>✔ Aprobar muestra</button><button class="btn btn-secondary" onclick="qcEstado(\'rechazada\')">⛔ Rechazar</button><button class="btn btn-secondary" onclick="qcEliminar()">🗑 Eliminar</button>')+'</div></div>';
  card.innerHTML=h; card.classList.add('visible');
  if(s.descriptores.length){
    var w=qcRueda(s.descriptores);w.style.cssText='width:230px;max-width:100%;height:auto';w.setAttribute('role','img');w.setAttribute('aria-label','Perfil: '+s.descriptores.join(', '));qcEl('qc-graficas').appendChild(w);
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
async function qcCambiarConcepto(v){
  if(!await qcAccion(getSupa().from('qc_muestras').update({concepto:v||null}).eq('id',qcSel).select(),'Resultado comercial guardado')) qcPintarDetalle();
}
async function qcVincular(){
  await qcAccion(getSupa().from('qc_muestras').update({registro_id:qcEl('qc-v-reg').value||null,lote_id:qcEl('qc-v-lote').value||null}).eq('id',qcSel).select(),'Vínculo guardado');
}

// ── Mesas de cata ──
// Flujo: crear mesa -> agregar una o varias muestras -> evaluarlas a la vez.
// Cada hoja (mesa + muestra + catador) vive en qcHojas mientras se evalúa. Al escribir se guarda
// enseguida en este equipo (localStorage) y un momento después en la base de datos, así que cambiar
// de muestra, recargar la página o quedarse sin internet no borra nada.
var qcHojas={}, qcCatador='';
var QC_DE_DOS={uniformidad:1,dulzor:1,taza_limpia:1};      // 2 puntos por taza, 5 tazas

function qcMesa(id){return qcMesas.find(function(x){return x.id===id;});}
function qcMuestrasDeMesa(id){
  return qcMesaMuestras.filter(function(x){return x.mesa_id===id;}).sort(function(a,b){return a.posicion-b.posicion;}).map(function(x){return qcMuestra(x.muestra_id);}).filter(Boolean);
}
// Mientras se cata se usa la referencia corta del cliente; con la mesa cerrada manda el código único
function qcNombreMuestra(m,mesa){return mesa&&mesa.estado==='cerrada'?m.codigo:m.ref_externa||m.codigo;}
function qcMesasDe(id){return qcMesaMuestras.filter(function(x){return x.muestra_id===id;}).map(function(x){return qcMesa(x.mesa_id);}).filter(Boolean);}

function qcPintarMesas(){
  var q=qcQuery.toLowerCase();
  var list=qcMesas.filter(function(x){return !q||[x.codigo,x.nombre].concat(qcMuestrasDeMesa(x.id).map(function(m){return m.codigo+' '+(m.ref_externa||'')+' '+m.proveedor;})).some(function(v){return v.toLowerCase().includes(q);});});
  var cerradas=q?0:list.filter(function(x){return x.estado==='cerrada';}).length;
  if(!q&&!qcVerCerradas) list=list.filter(function(x){return x.estado==='abierta';});
  qcEl('qc-mesas-tbody').innerHTML=list.length?list.map(function(x){
    var ms=qcMuestrasDeMesa(x.id), listas=ms.filter(function(m){return qcCatas.some(function(c){return c.mesa_id===x.id&&c.muestra_id===m.id&&c.puntaje!=null;});}).length;
    return '<tr><td style="font-family:\'DM Mono\',monospace;font-size:12px;color:var(--accent);white-space:nowrap">'+escH(x.codigo)+'</td><td><strong>'+escH(x.nombre)+'</strong>'+(currentUser.role==='super'?'<div style="font-size:11px;color:var(--ink3)">'+escH(qcEmpresa(x.org_id).nombre||'')+'</div>':'')+'</td><td style="font-size:12px">'+qcFecha(x.fecha)+'</td>'+
      '<td>'+ms.length+'</td><td>'+listas+' de '+ms.length+'</td><td style="font-size:12px;white-space:nowrap">'+(x.estado==='abierta'?'🟢 Abierta':'🔒 Cerrada')+'</td><td><button class="btn-sm primary" onclick="qcAbrirMesa(\''+x.id+'\')">'+(x.estado==='abierta'?'Catar':'Ver')+'</button></td></tr>';}).join('')
    :'<tr><td colspan="7" style="text-align:center;padding:22px;color:var(--ink3);font-style:italic">'+(q?'Sin resultados.':qcMesas.length?'No hay mesas abiertas. Los resultados de las cerradas se consultan en Muestras.':'Aún no hay mesas. Cree la primera con «Nueva mesa de cata».')+'</td></tr>';
  if(cerradas) qcEl('qc-mesas-tbody').insertAdjacentHTML('beforeend','<tr><td colspan="7" style="text-align:center"><button class="btn-sm" onclick="qcVerCerradas=!qcVerCerradas;qcPintarMesas()">'+(qcVerCerradas?'Ocultar mesas cerradas':'Ver mesas cerradas ('+cerradas+')')+'</button></td></tr>');
}

function qcNuevaMesa(){
  var el=qcEl('qc-mesa-form'), orgs=qcOrgsActivas();
  el.innerHTML='<div class="card-header"><div class="card-header-icon">☕</div><div><h2>Nueva mesa de cata</h2><p>Después agrega las muestras que se van a evaluar juntas</p></div></div><div class="card-body"><div class="form-grid">'+
    (currentUser.role==='super'?'<div class="field"><label for="qc-m-org">Empresa</label><select id="qc-m-org">'+orgs.map(function(e){return '<option value="'+e.id+'">'+escH(e.nombre)+(e.sigla?'':' — sin sigla')+'</option>';}).join('')+'</select></div>':'')+
    '<div class="field"><label for="qc-m-nombre">Nombre de la mesa</label><input id="qc-m-nombre" type="text" maxlength="80" value="Mesa '+qcFecha(qcHoy())+'"></div><div class="field"><label for="qc-m-fecha">Fecha de cata</label><input id="qc-m-fecha" type="date" value="'+qcHoy()+'"></div></div>'+
    '<div style="display:flex;gap:8px;margin-top:16px"><button class="btn btn-primary" id="qc-m-crear" onclick="qcCrearMesa()">Crear mesa</button><button class="btn btn-secondary" onclick="qcCerrarFormMesa()">Cancelar</button></div></div>';
  el.classList.add('visible'); el.scrollIntoView({behavior:'smooth',block:'start'}); qcEl('qc-m-nombre').select();
}
function qcCerrarFormMesa(){qcEl('qc-mesa-form').innerHTML='';qcEl('qc-mesa-form').classList.remove('visible');}
async function qcCrearMesa(){
  var n=qcEl('qc-m-nombre').value.trim(), b=qcEl('qc-m-crear'); if(!n){showToast('Escriba el nombre de la mesa','error');return;}
  b.disabled=true;
  try{
    var r=await getSupa().rpc('crear_mesa_qc',{p_org:currentUser.role==='super'?qcEl('qc-m-org').value:currentUser.org_id,p_nombre:n,p_fecha:qcEl('qc-m-fecha').value||null});
    if(r.error) throw r.error;
    showToast('Mesa creada: '+r.data.codigo); qcCerrarFormMesa();
    qcMesas.unshift(r.data); qcAbrirMesa(r.data.id); await renderCalidad();
  }catch(e){qcError(e);b.disabled=false;}
}

// ── Hojas y guardado automático ──
function qcClave(mesa,muestra){return mesa+'|'+muestra+'|'+qcCatador;}
function qcHojaVacia(){var d={uniformidad:10,dulzor:10,taza_limpia:10,descuento:0,taza:'Limpia',perfil:'',descriptores:[]};QC_ATRIBUTOS.forEach(function(a){if(!(a[0] in d)) d[a[0]]=null;});return d;}
function qcHoja(mesa,muestra){
  var k=qcClave(mesa,muestra);
  return qcHojas[k]=qcHojas[k]||{mesa:mesa,muestra:muestra,catador:qcCatador,datos:qcHojaVacia(),v:0,sucio:false,existe:false,error:null};
}
function qcFaltan(d){return QC_ATRIBUTOS.filter(function(a){return d[a[0]]==null;}).length;}
function qcTotal(d){return qcFaltan(d)?null:QC_ATRIBUTOS.reduce(function(s,a){return s+ +d[a[0]];},0)-(+d.descuento||0);}
function qcPendientes(mesa){return Object.values(qcHojas).filter(function(h){return h.sucio&&(!mesa||h.mesa===mesa);});}
// Copia en este equipo de lo que todavía no confirma la base de datos
function qcRespaldar(mesa){
  var p=qcPendientes(mesa), k='qc-pendiente-'+mesa;
  try{
    if(p.length) localStorage.setItem(k,JSON.stringify(p.map(function(h){return {muestra:h.muestra,catador:h.catador,datos:h.datos};})));
    else localStorage.removeItem(k);
  }catch(e){console.warn('[calidad] sin respaldo local',e);}
}
function qcCargarHojas(mesa){
  qcCatas.forEach(function(c){
    if(c.mesa_id!==mesa) return;
    var k=mesa+'|'+c.muestra_id+'|'+c.catador, h=qcHojas[k];
    if(h&&(h.sucio||h.enviando)) return;            // lo que se está escribiendo manda
    var d=qcHojaVacia(); Object.keys(d).forEach(function(x){d[x]=c[x];}); d.perfil=c.perfil||'';
    qcHojas[k]={mesa:mesa,muestra:c.muestra_id,catador:c.catador,datos:d,v:0,sucio:false,existe:true,error:null};
  });
  var g=[]; try{g=JSON.parse(localStorage.getItem('qc-pendiente-'+mesa)||'[]');}catch(e){}
  qcMuestrasDeMesa(mesa).forEach(function(m){qcCargarFisico(m.id);});
  g.forEach(function(p){
    var k=mesa+'|'+p.muestra+'|'+p.catador; if(qcHojas[k]&&qcHojas[k].sucio) return;
    qcHojas[k]={mesa:mesa,muestra:p.muestra,catador:p.catador,datos:Object.assign(qcHojaVacia(),p.datos),v:1,sucio:true,existe:!!qcHojas[k],error:null};
    qcEnviarHoja(k);
  });
}
function qcCambio(k){
  var h=qcHojas[k]; h.v++; h.sucio=true; h.error=null;
  qcRespaldar(h.mesa); qcEstadoGuardado();
  clearTimeout(h.timer); h.timer=setTimeout(function(){qcEnviarHoja(k);},700);
}
async function qcEnviarHoja(k){
  var h=qcHojas[k]; if(!h||!h.sucio) return;
  clearTimeout(h.timer);
  if(h.enviando){await h.enviando; return qcEnviarHoja(k);}
  var v=h.v, mesa=qcMesa(h.mesa);
  h.enviando=(async function(){
    try{
      var d=Object.assign({},h.datos,{mesa_id:h.mesa,muestra_id:h.muestra,catador:h.catador,perfil:h.datos.perfil||null,taza:h.datos.taza||'Limpia'});
      if(mesa) d.fecha=mesa.fecha;
      var r=await getSupa().from('qc_cataciones').upsert(d,{onConflict:'mesa_id,muestra_id,catador'}).select();
      if(r.error) throw r.error;
      if(!r.data||!r.data.length) throw {code:'sin_permiso',message:'no tiene permiso sobre esta mesa'};
      qcCatas=qcCatas.filter(function(c){return c.id!==r.data[0].id;}).concat(r.data);
      h.existe=true; h.error=null; if(h.v===v) h.sucio=false;
    }catch(e){h.error=e;}
  })();
  await h.enviando; h.enviando=null;
  if(qcHojas[k]!==h) return;                         // se cerró la sesión mientras guardaba
  qcRespaldar(h.mesa); qcEstadoGuardado(); qcPintarResumenMesa();
  if(!h.sucio) return;
  if(!h.error) return qcEnviarHoja(k);                // se siguió escribiendo durante el envío
  if(!h.error.code) h.timer=setTimeout(function(){qcEnviarHoja(k);},15000);  // sin red: reintenta
}
function qcEnviarPendientes(mesa){
  return Promise.all(Object.keys(qcHojas).filter(function(k){return qcHojas[k].sucio&&(!mesa||qcHojas[k].mesa===mesa);}).map(qcEnviarHoja)
    .concat(qcFisicosPendientes(mesa).map(qcEnviarFisico)));
}

// ── Análisis físico ──
// Es de la muestra, no de la mesa ni del catador: se ve igual en todas las mesas donde esté y
// se puede registrar aunque la mesa esté cerrada. Se guarda solo, igual que las cataciones.
var qcFisicos={}, qcModo='cata';                     // lo escrito que la base de datos no ha confirmado, por muestra
var QC_FISICO=QC_SECCIONES.slice(-2), QC_CAMPOS_FISICO=QC_FISICO.reduce(function(a,s){return a.concat(s[1]);},[]);
function qcFisicosPendientes(mesa){var ms=mesa?qcMuestrasDeMesa(mesa).map(function(m){return m.id;}):null;return Object.keys(qcFisicos).filter(function(id){return !ms||ms.indexOf(id)>=0;});}
function qcOlvidarFisico(id){if(qcFisicos[id]) clearTimeout(qcFisicos[id].timer);delete qcFisicos[id];try{localStorage.removeItem('qc-fisico-'+id);}catch(e){}}
function qcCargarFisico(id){
  if(qcFisicos[id]) return;
  try{var d=JSON.parse(localStorage.getItem('qc-fisico-'+id)||'null');if(d){qcFisicos[id]={datos:d,v:1,error:null};qcEnviarFisico(id);}}catch(e){}
}
function qcCambioFisico(id){
  var h=qcFisicos[id]=qcFisicos[id]||{v:0}, d={};
  QC_CAMPOS_FISICO.forEach(function(c){var v=parseFloat(qcEl('qc-f-'+c[0]).value);d[c[0]]=isFinite(v)?v:null;});
  h.datos=d; h.v++; h.error=null;
  try{localStorage.setItem('qc-fisico-'+id,JSON.stringify(d));}catch(e){}
  qcPintarTabs(); qcEstadoGuardado();
  clearTimeout(h.timer); h.timer=setTimeout(function(){qcEnviarFisico(id);},700);
}
function qcErrorFisico(d){
  var cero=['peso_muestra_g','almendra_total_g','almendra_sana_g','factor_rendimiento'].find(function(k){return d[k]!=null&&d[k]<=0;});
  if(cero) return 'los pesos y el factor deben ser mayores que cero';
  if(d.almendra_total_g!=null&&d.peso_muestra_g!=null&&d.almendra_total_g>d.peso_muestra_g) return 'la almendra total pesa más que el pergamino';
  var tope=d.almendra_total_g!=null?d.almendra_total_g:d.peso_muestra_g;
  if(d.almendra_sana_g!=null&&tope!=null&&d.almendra_sana_g>tope) return 'la almendra sana pesa más que la almendra total';
  var pct=QC_CAMPOS_FISICO.find(function(c){return /_pct$|^malla_/.test(c[0])&&d[c[0]]!=null&&(d[c[0]]<0||d[c[0]]>100);});
  return pct?pct[1]+' debe estar entre 0 y 100':null;
}
async function qcEnviarFisico(id){
  var h=qcFisicos[id]; if(!h) return;
  clearTimeout(h.timer);
  if(h.enviando){await h.enviando; return qcEnviarFisico(id);}
  var v=h.v, mal=qcErrorFisico(h.datos), listo=false;
  if(mal){h.error={code:'dato',message:mal};qcEstadoGuardado();return;}
  h.enviando=(async function(){
    try{
      var r=await getSupa().from('qc_muestras').update(h.datos).eq('id',id).select();
      if(r.error) throw r.error;
      if(!r.data||!r.data.length) throw {code:'sin_permiso',message:'no tiene permiso sobre esta muestra'};
      if(qcMuestra(id)) Object.assign(qcMuestra(id),r.data[0]);
      h.error=null; listo=h.v===v;
    }catch(e){h.error=e;}
  })();
  await h.enviando; h.enviando=null;
  if(qcFisicos[id]!==h) return;
  if(listo) qcOlvidarFisico(id);
  qcPintarTabs(); qcEstadoGuardado();
  if(listo) return;
  if(!h.error) return qcEnviarFisico(id);
  if(!h.error.code) h.timer=setTimeout(function(){qcEnviarFisico(id);},15000);
}
function qcVerModo(modo){qcModo=modo;qcEnviarPendientes(qcMesaSel);qcPintarHoja();qcPintarResumenMesa();}
function qcFisicoHTML(m){
  var d=Object.assign({},m,(qcFisicos[m.id]||{}).datos);
  return '<div style="font-size:12px;color:var(--ink3)">Análisis físico de '+escH(qcNombreMuestra(m))+'. Es de la muestra: vale para todas las mesas en las que se cate.</div>'+
    '<div oninput="qcCambioFisico(\''+m.id+'\')"><fieldset style="border:0;padding:0;margin:0;min-width:0"'+(qcCerrada(m)?' disabled':'')+'>'+QC_FISICO.map(function(s){return qcSeccionHTML(s,d);}).join('')+'</fieldset></div>';
}
window.addEventListener('online',function(){qcEnviarPendientes();});
function qcEstadoGuardado(){
  var el=qcEl('qc-guardado'); if(!el||!qcMesaSel) return;
  var p=qcPendientes(qcMesaSel).concat(qcFisicosPendientes(qcMesaSel).map(function(id){return qcFisicos[id];})), err=p.filter(function(h){return h.error;})[0];
  el.style.color=err?'var(--warn)':'var(--ink3)';
  el.innerHTML=!p.length?'✓ Todo guardado':!err?'Guardando…':
    (err.error.code?'No se pudo guardar: '+escH(err.error.message)+'. ':'Sin conexión. ')+'Los datos siguen en este equipo. <button class="btn-sm" onclick="qcEnviarPendientes(qcMesaSel)">Reintentar</button>';
}

// ── Pantalla de la mesa ──
function qcAbrirMesa(id,muestra){
  qcMesaSel=id; qcSel=null; qcCerrarForm(); qcEl('qc-detalle').innerHTML=''; qcEl('qc-detalle').classList.remove('visible');
  if(!qcCatador) qcCatador=(qcConfigs[(qcMesa(id)||{}).org_id]||{}).firmante||currentUser.name;
  var ms=qcMuestrasDeMesa(id); qcMuestraMesa=muestra||(ms[0]||{}).id||null;
  qcCargarHojas(id); qcPintarMesa(); qcPintarSecciones(); window.scrollTo({top:0});
}
async function qcSalirMesa(){
  qcEnviarPendientes(qcMesaSel); qcMesaSel=null; qcMuestraMesa=null; qcCerrarForm();
  qcEl('qc-mesa').innerHTML=''; qcEl('qc-mesa').classList.remove('visible'); qcPintarSecciones(); await renderCalidad();
}
function qcPintarMesa(){
  var x=qcMesa(qcMesaSel), el=qcEl('qc-mesa'); if(!x) return;
  var ms=qcMuestrasDeMesa(x.id), abierta=x.estado==='abierta';
  if(!ms.some(function(m){return m.id===qcMuestraMesa;})) qcMuestraMesa=(ms[0]||{}).id||null;
  var nombres=qcCatas.filter(function(c){return c.mesa_id===x.id;}).map(function(c){return c.catador;}).filter(function(n,i,a){return a.indexOf(n)===i;});
  // Las filas que se estaban llenando sobreviven a la recarga de datos
  var filas=el.dataset.mesa===x.id?qcEl('qc-agregar'):null; el.dataset.mesa=x.id;
  document.documentElement.style.setProperty('--qc-top',document.querySelector('header').offsetHeight+'px');
  el.innerHTML='<div class="card-header" style="justify-content:space-between;flex-wrap:wrap;gap:10px"><div style="display:flex;gap:12px;align-items:center"><div class="card-header-icon">☕</div><div><h2>'+escH(x.nombre)+'</h2><p><span style="font-family:\'DM Mono\',monospace">'+escH(x.codigo)+'</span> · '+qcFecha(x.fecha)+' · '+(abierta?'🟢 Abierta':'🔒 Cerrada')+'</p></div></div>'+
    '<div style="display:flex;gap:6px;flex-wrap:wrap">'+(abierta?(ms.length?'<button class="btn btn-secondary" onclick="qcEstadoMesa(\'cerrada\')">🔒 Cerrar mesa</button>':'<button class="btn btn-secondary" onclick="qcEliminarMesa()">🗑 Eliminar</button>'):'<button class="btn btn-secondary" onclick="qcEstadoMesa(\'abierta\')">🔓 Reabrir mesa</button>')+
    '<button class="btn btn-secondary" onclick="qcSalirMesa()">← Mesas</button></div></div><div class="card-body">'+
    (ms.length?'<div style="display:flex;gap:14px;align-items:end;justify-content:space-between;flex-wrap:wrap;margin-bottom:12px"><div class="field" style="min-width:220px"><label for="qc-catador">Catador</label><input id="qc-catador" type="text" list="qc-catadores" value="'+escH(qcCatador)+'" onchange="qcCambiarCatador(this.value)"><datalist id="qc-catadores">'+nombres.map(function(n){return '<option value="'+escH(n)+'">';}).join('')+'</datalist></div><div id="qc-guardado" role="status" style="font-size:12px"></div></div>'+
      '<div id="qc-tabs-muestras" class="qc-tabs" role="tablist" aria-label="Muestras de la mesa"></div><div id="qc-hoja"></div><div id="qc-resumen-mesa"></div>':'')+
    (abierta?'<details id="qc-agregar" style="margin-top:20px;border-top:1px solid var(--border);padding-top:14px"'+(ms.length?'':' open')+'><summary style="cursor:pointer;font-weight:600;font-size:14px">＋ Agregar muestras a la mesa</summary><div id="qc-filas" style="margin-top:12px"></div>'+
      '<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn btn-secondary" onclick="qcAgregarFila()">＋ Otra muestra</button><button class="btn btn-primary" id="qc-crear-muestras" onclick="qcCrearMuestras()">Crear muestras</button></div><div id="qc-existentes"></div></details>':'')+'</div>';
  el.classList.add('visible');
  if(abierta){if(filas) qcEl('qc-agregar').replaceWith(filas);else qcAgregarFila();qcPintarExistentes();}
  if(ms.length){qcPintarHoja();qcPintarResumenMesa();qcEstadoGuardado();}
}
function qcCambiarCatador(n){
  n=n.trim(); if(!n){qcEl('qc-catador').value=qcCatador;return;}
  qcEnviarPendientes(qcMesaSel); qcCatador=n; qcPintarHoja(); qcPintarResumenMesa(); qcEstadoGuardado();
}

// Alta rápida: una fila por muestra. El análisis físico se registra después en cada muestra.
var QC_FILA=[['ref_externa','Su código','CDDM0092'],['proveedor','Proveedor *',''],['finca','Finca',''],['variedad','Variedad',''],['proceso','Proceso','Lavado']];
function qcAgregarFila(){
  var c=qcEl('qc-filas'), ant=c.lastElementChild, f=document.createElement('div'), n=Date.now()+'-'+c.children.length;
  f.className='qc-fila';
  f.innerHTML=QC_FILA.map(function(x){return '<div class="field"><label for="qc-n-'+x[0]+n+'">'+x[1]+'</label><input type="text" id="qc-n-'+x[0]+n+'" data-k="'+x[0]+'" placeholder="'+x[2]+'"></div>';}).join('')+'<button class="btn-sm" aria-label="Quitar fila" onclick="if(qcEl(\'qc-filas\').children.length>1) this.parentNode.remove()">✕</button>';
  c.appendChild(f);
  if(ant){['proveedor','finca'].forEach(function(k){f.querySelector('[data-k='+k+']').value=ant.querySelector('[data-k='+k+']').value;});f.querySelector('input').focus();}
}
async function qcCrearMuestras(){
  var filas=Array.from(qcEl('qc-filas').children).map(function(f){var d={fecha_recepcion:qcHoy()},algo=false;f.querySelectorAll('input').forEach(function(i){var v=i.value.trim();if(v){d[i.dataset.k]=v;algo=true;}});return algo?d:null;}).filter(Boolean);
  if(!filas.length||filas.some(function(d){return !d.proveedor;})){showToast('Indique el proveedor de cada muestra','error');return;}
  var b=qcEl('qc-crear-muestras'), mesa=qcMesaSel; b.disabled=true;
  try{
    var r=await getSupa().rpc('crear_muestras_mesa_qc',{p_mesa:mesa,p_muestras:filas}); if(r.error) throw r.error;
    showToast(filas.length===1?'Muestra creada':filas.length+' muestras creadas'); if(qcMesaSel===mesa) qcEl('qc-agregar').remove(); await renderCalidad();
  }catch(e){qcError(e);b.disabled=false;}
}
function qcPintarExistentes(){
  var x=qcMesa(qcMesaSel), ya=qcMuestrasDeMesa(x.id), otras=qcMuestras.filter(function(m){return m.org_id===x.org_id&&!qcCerrada(m)&&ya.indexOf(m)<0;});
  qcEl('qc-existentes').innerHTML=!otras.length?'':'<div style="display:flex;gap:8px;align-items:end;margin-top:14px;flex-wrap:wrap"><div class="field" style="flex:1;min-width:220px"><label for="qc-existente">O traer una muestra ya registrada</label><select id="qc-existente">'+otras.map(function(m){return '<option value="'+m.id+'">'+escH(m.codigo+(m.ref_externa?' · '+m.ref_externa:'')+' · '+m.proveedor)+'</option>';}).join('')+'</select></div><button class="btn btn-secondary" onclick="qcTraerMuestra()">Agregar</button></div>';
}
async function qcTraerMuestra(){await qcAccion(getSupa().rpc('agregar_muestra_mesa_qc',{p_mesa:qcMesaSel,p_muestra:qcEl('qc-existente').value}),'Muestra agregada a la mesa');}

// ── Evaluación ──
// Actualiza el HTML sin reemplazar los elementos que ya están: si se reemplazaran entre que se
// presiona y se suelta el botón (al guardar o al salir de un campo), se perdería el toque.
function qcActualizar(viejo,nuevo){
  if(viejo.nodeName!==nuevo.nodeName||viejo.childNodes.length!==nuevo.childNodes.length){viejo.replaceWith(nuevo);return;}
  if(viejo.nodeType===3){if(viejo.data!==nuevo.data) viejo.data=nuevo.data;return;}
  Array.from(viejo.attributes).forEach(function(a){if(!nuevo.hasAttribute(a.name)) viejo.removeAttribute(a.name);});
  Array.from(nuevo.attributes).forEach(function(a){if(viejo.getAttribute(a.name)!==a.value) viejo.setAttribute(a.name,a.value);});
  var n=Array.from(nuevo.childNodes);
  Array.from(viejo.childNodes).forEach(function(c,i){qcActualizar(c,n[i]);});
}
function qcPoner(el,html){
  var t=el.cloneNode(false); t.innerHTML=html;
  if(t.childNodes.length!==el.childNodes.length) el.innerHTML=html; else qcActualizar(el,t);
}
function qcPintarTabs(){
  var el=qcEl('qc-tabs-muestras'); if(!el) return;
  qcPoner(el,qcMuestrasDeMesa(qcMesaSel).map(function(m,i){
    var d=(qcHojas[qcClave(qcMesaSel,m.id)]||{}), t=d.datos?qcTotal(d.datos):null, on=m.id===qcMuestraMesa;
    var llenos=d.datos?QC_ATRIBUTOS.length-qcFaltan(d.datos):0;
    var texto=t!=null?qcNum(t,2):d.existe||d.sucio?llenos+' de '+QC_ATRIBUTOS.length:'Sin catar', ok=t!=null;
    if(qcModo==='fisico'){
      var f=(qcFisicos[m.id]||{}).datos||m; ok=QC_CAMPOS_FISICO.some(function(c){return f[c[0]]!=null;});
      texto=f.factor_rendimiento!=null?'Factor '+qcNum(f.factor_rendimiento,2):ok?'En registro':'Sin análisis';
    }
    return '<button role="tab" aria-selected="'+on+'" class="qc-tab'+(on?' on':'')+(ok?' ok':'')+'" onclick="qcIrMuestra(\''+m.id+'\')"><span>'+(i+1)+'. '+escH(qcNombreMuestra(m,qcMesa(qcMesaSel)))+'</span><small>'+(qcCerrada(m)?'🔒 ':'')+texto+'</small></button>';}).join(''));
}
function qcIrMuestra(id){
  var ant=qcClave(qcMesaSel,qcMuestraMesa); if(qcHojas[ant]) qcEnviarHoja(ant);
  if(qcFisicos[qcMuestraMesa]) qcEnviarFisico(qcMuestraMesa);
  qcMuestraMesa=id; qcPintarHoja(); qcPintarResumenMesa();
  var t=document.querySelector('.qc-tab.on'); if(t) t.scrollIntoView({block:'nearest',inline:'center'});
}
// ── Sugerencias ──
// Salen de cataciones completas de otras mesas de la misma empresa, hasta la fecha de esta mesa.
// Se usa el grupo más parecido que tenga datos. Las de esta mesa no cuentan, para que un catador
// no vea lo que puso otro. Nada se llena solo: el catador decide si toca la sugerencia.
function qcSugerencias(m,mesa){
  var norm=function(x){return String(x||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();};
  var igual=function(o,ks){return ks.every(function(k){return norm(m[k])&&norm(m[k])===norm(o[k]);});};
  var previas=qcCatas.filter(function(c){return c.mesa_id!==mesa.id&&c.org_id===m.org_id&&c.puntaje!=null&&c.fecha<=mesa.fecha;})
    .map(function(c){return {c:c,m:qcMuestra(c.muestra_id)};}).filter(function(p){return p.m;});
  var grupos=[[function(o){return o.id===m.id;},'esta misma muestra']].concat([['finca','variedad','proceso'],['variedad','proceso'],['variedad'],['finca']].map(function(ks){
    return [function(o){return igual(o,ks);},ks.map(function(k){return m[k];}).join(' · ')];}));
  var r={n:0,de:'',valores:{},notas:[]}, veces={}, texto={}, vistas=[];
  grupos.forEach(function(g){
    var ps=previas.filter(function(p){return g[0](p.m);}); if(!ps.length) return;
    if(!r.n){
      r.n=ps.length; r.de=g[1];
      QC_ATRIBUTOS.forEach(function(a){r.valores[a[0]]=Math.round(ps.reduce(function(s,p){return s+ +p.c[a[0]];},0)/ps.length*4)/4;});
    }
    // Las notas del grupo más parecido van primero; los demás completan la lista
    var nuevas={};
    ps.forEach(function(p){
      if(vistas.indexOf(p.c)>=0) return; vistas.push(p.c);
      qcNotas(p.c.perfil).forEach(function(t){var k=norm(t);if(!veces[k]){veces[k]=1;texto[k]=t;nuevas[k]=1;}else if(nuevas[k]) veces[k]++;});
    });
    r.notas=r.notas.concat(Object.keys(nuevas).sort(function(a,b){return veces[b]-veces[a];}).map(function(k){return texto[k];}));
  });
  r.notas=r.notas.slice(0,10);
  return r;
}
function qcNotas(perfil){return String(perfil||'').split(/[,;.\n]+/).map(function(x){x=x.trim().replace(/\s+/g,' ');return x.charAt(0).toUpperCase()+x.slice(1);}).filter(function(x){return x&&x.length<=30;});}
function qcPintarSugerencias(){
  var m=qcMuestra(qcMuestraMesa), x=qcMesa(qcMesaSel), el=qcEl('qc-sugeridas'); if(!m||!el) return;
  var abierta=x.estado==='abierta'&&!qcCerrada(m), s=abierta?qcSugerencias(m,x):{n:0,notas:[],valores:{}};
  var d=(qcHojas[qcClave(x.id,m.id)]||{datos:qcHojaVacia()}).datos;
  qcEl('qc-sug-base').textContent=s.n?'Sugerencias según '+s.n+(s.n===1?' catación anterior':' cataciones anteriores')+' de '+s.de:'';
  QC_ATRIBUTOS.forEach(function(a){
    var b=qcEl('qc-s-'+a[0]), v=s.valores[a[0]];
    b.style.display=s.n?'':'none'; b.style.visibility=d[a[0]]==null?'visible':'hidden'; b.textContent=s.n?'Sugerido '+qcNum(v,2):''; b.dataset.v=v;
  });
  var ya=qcNotas(d.perfil).map(function(t){return t.toLowerCase();});
  var notas=s.notas.filter(function(t){return ya.indexOf(t.toLowerCase())<0;});
  qcPoner(el,notas.map(function(t){return '<button type="button" class="qc-nota" data-v="'+escH(t)+'" onclick="qcUsarNota(this.dataset.v)">+ '+escH(t)+'</button>';}).join(''));
}
function qcUsarValor(k,v){qcEscribir(k,v);qcAjustar(k);qcEl('qc-c-'+k).focus();}
function qcUsarNota(t){
  var h=qcHoja(qcMesaSel,qcMuestraMesa), p=(h.datos.perfil||'').trim().replace(/[,;.\s]+$/,''), aMano=h.datos.descriptores.join()!==qcDescriptoresDe(h.datos.perfil).join();
  p=p?p+', '+t.charAt(0).toLowerCase()+t.slice(1):t.charAt(0).toUpperCase()+t.slice(1);
  if(aMano){var l=h.datos.descriptores.concat(qcDescriptoresDe(t)).slice(0,6).join(', ');qcEscribir('descriptores',l);qcEl('qc-c-descriptores').value=l;}
  qcEscribir('perfil',p); qcEl('qc-c-perfil').value=p;
}
function qcVecina(paso){var ms=qcMuestrasDeMesa(qcMesaSel), i=ms.findIndex(function(m){return m.id===qcMuestraMesa;});return ms[i+paso];}
function qcPintarHoja(){
  var m=qcMuestra(qcMuestraMesa), x=qcMesa(qcMesaSel), el=qcEl('qc-hoja'); if(!m||!el) return;
  var h=qcHojas[qcClave(x.id,m.id)]||{datos:qcHojaVacia()}, d=h.datos, no=x.estado!=='abierta'||qcCerrada(m)?' disabled':'';
  var a=qcVecina(-1), s=qcVecina(1);
  var nav=function(v,t){return '<button class="btn btn-secondary"'+(v?' onclick="qcIrMuestra(\''+v.id+'\')"':' disabled')+'>'+t+'</button>';};
  var texto=function(k,l,v,ex){return '<div class="field" style="margin-top:12px"><label for="qc-c-'+k+'">'+l+'</label><input id="qc-c-'+k+'" type="text" value="'+escH(v||'')+'" oninput="qcEscribir(\''+k+'\',this.value)" '+(ex||'')+no+'></div>';};
  el.innerHTML='<div class="qc-hoja"><div style="display:flex;justify-content:space-between;gap:10px;align-items:start;flex-wrap:wrap;margin-bottom:14px"><div><strong style="font-size:16px">'+escH(qcNombreMuestra(m,x))+'</strong><div style="font-size:12px;color:var(--ink3)">'+escH([m.ref_externa?(x.estado==='cerrada'?'Su referencia: '+m.ref_externa:m.codigo):'',m.proveedor,m.finca,m.variedad,m.proceso].filter(Boolean).join(' · '))+'</div>'+
      '<div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap"><button class="btn-sm" onclick="qcAbrirDesdeMesa(\''+m.id+'\')">📄 Ficha y reporte</button>'+(no?'':'<button class="btn-sm danger" onclick="qcQuitarDeMesa()">Quitar de la mesa</button>')+'</div></div>'+
      '<div style="font-size:26px;font-weight:700;color:var(--accent)" id="qc-c-total" aria-live="polite"></div></div>'+
    '<div class="qc-segmento" role="group" aria-label="Qué registrar de esta muestra" style="margin-bottom:14px">'+[['cata','☕ Catación'],['fisico','⚖️ Análisis físico']].map(function(v){var on=qcModo===v[0];return '<button'+(on?' class="active"':'')+' aria-pressed="'+on+'" onclick="qcVerModo(\''+v[0]+'\')">'+v[1]+'</button>';}).join('')+'</div>'+
    (qcModo==='fisico'?qcFisicoHTML(m):
    '<div id="qc-sug-base" style="font-size:12px;color:var(--ink3);margin-bottom:10px"></div><div class="qc-attrs">'+QC_ATRIBUTOS.map(function(t){var k=t[0];
      return '<div class="qc-attr"><label for="qc-c-'+k+'">'+t[1]+'</label><div><button type="button" aria-label="Bajar '+t[1]+'" onclick="qcPaso(\''+k+'\',-1)"'+no+'>−</button><input id="qc-c-'+k+'" type="number" inputmode="decimal" min="0" max="10" step="0.25" value="'+(d[k]==null?'':d[k])+'" oninput="qcEscribir(\''+k+'\',this.value)" onchange="qcAjustar(\''+k+'\')"'+no+'><button type="button" aria-label="Subir '+t[1]+'" onclick="qcPaso(\''+k+'\',1)"'+no+'>+</button></div><button type="button" class="qc-sug" id="qc-s-'+k+'" style="display:none" title="Usar este valor en '+t[1]+'" onclick="qcUsarValor(\''+k+'\',this.dataset.v)"></button></div>';}).join('')+
    '<div class="qc-attr"><label for="qc-c-descuento" title="Tazas con defecto × intensidad (2 leve, 4 grave)">Descuento por defectos</label><div><button type="button" aria-label="Bajar descuento" onclick="qcPaso(\'descuento\',-1)"'+no+'>−</button><input id="qc-c-descuento" type="number" min="0" max="40" value="'+(+d.descuento||0)+'" oninput="qcEscribir(\'descuento\',this.value)" onchange="qcAjustar(\'descuento\')"'+no+'><button type="button" aria-label="Subir descuento" onclick="qcPaso(\'descuento\',1)"'+no+'>+</button></div></div></div>'+
    texto('taza','Taza',d.taza,'list="qc-tazas"')+'<datalist id="qc-tazas">'+QC_TAZAS.map(function(t){return '<option value="'+t+'">';}).join('')+'</datalist>'+
    texto('perfil','Perfil',d.perfil,'placeholder="Caramelo, miel, avellana, acidez media, cuerpo sedoso"')+'<div id="qc-sugeridas" class="qc-notas" role="group" aria-label="Notas sugeridas"></div>'+
    texto('descriptores','Descriptores para la rueda (hasta 6, separados por coma)',(d.descriptores||[]).join(', ')))+
    '<div style="display:flex;justify-content:space-between;gap:8px;margin-top:16px">'+nav(a,'← Anterior')+nav(s,'Siguiente →')+'</div></div>';
  var fisico=qcModo==='fisico'; if(fisico) qcRecalcular();
  qcEl('qc-catador').parentNode.style.visibility=qcEl('qc-c-total').style.visibility=fisico?'hidden':'';   // son de la catación
  qcTotalHoja(); qcPintarTabs(); qcPintarSugerencias();
}
function qcTotalHoja(){
  var h=qcHojas[qcClave(qcMesaSel,qcMuestraMesa)], d=h?h.datos:qcHojaVacia(), t=qcTotal(d), n=qcFaltan(d);
  qcEl('qc-c-total').innerHTML=t==null?'<span style="font-size:13px;font-weight:600;color:var(--ink3)">Faltan '+n+' atributo'+(n===1?'':'s')+'</span>':qcNum(t,2);
}
// Solo se aceptan valores que la base de datos admite: 0 a 10 en pasos de 0,25
function qcValor(k,v){
  var x=parseFloat(String(v).replace(',','.')); if(!isFinite(x)) return k==='descuento'?0:null;
  return k==='descuento'?Math.min(40,Math.max(0,x)):Math.round(Math.min(10,Math.max(0,x))*4)/4;
}
function qcEscribir(k,v){
  var h=qcHoja(qcMesaSel,qcMuestraMesa);
  // Los descriptores siguen al perfil hasta que se editan a mano
  if(k==='perfil'&&h.datos.descriptores.join()===qcDescriptoresDe(h.datos.perfil).join()){h.datos.descriptores=qcDescriptoresDe(v);qcEl('qc-c-descriptores').value=h.datos.descriptores.join(', ');}
  h.datos[k]=k==='taza'||k==='perfil'?v:k==='descriptores'?v.split(',').map(function(x){return x.trim();}).filter(Boolean).slice(0,6):qcValor(k,v);
  qcTotalHoja(); qcPintarTabs(); qcPintarSugerencias(); qcCambio(qcClave(qcMesaSel,qcMuestraMesa));
}
function qcAjustar(k){var h=qcHojas[qcClave(qcMesaSel,qcMuestraMesa)], v=h&&h.datos[k];qcEl('qc-c-'+k).value=v==null?'':v;}
function qcPaso(k,s){
  var h=qcHojas[qcClave(qcMesaSel,qcMuestraMesa)], v=h?h.datos[k]:qcHojaVacia()[k];
  qcEscribir(k,v==null?8:+v+s*(k==='descuento'||QC_DE_DOS[k]?2:.25)); qcAjustar(k);
}
// Todas las muestras lado a lado; al tocar una se abre su hoja
function qcPintarResumenMesa(){
  var el=qcEl('qc-resumen-mesa'); if(!el||!qcMesaSel) return;
  var ms=qcMuestrasDeMesa(qcMesaSel); if(ms.length<2||qcModo==='fisico'){el.innerHTML='';return;}
  var d=ms.map(function(m){return (qcHojas[qcClave(qcMesaSel,m.id)]||{}).datos;});
  var prom=ms.map(function(m){var c=qcCatas.filter(function(x){return x.mesa_id===qcMesaSel&&x.muestra_id===m.id&&x.puntaje!=null;});return c.length?{p:c.reduce(function(s,x){return s+ +x.puntaje;},0)/c.length,n:c.length}:null;});
  var fila=function(t,cs,b){return '<tr'+(b?' style="font-weight:700"':'')+'><th scope="row">'+t+'</th>'+cs.map(function(c,i){return '<td'+(ms[i].id===qcMuestraMesa?' class="on"':'')+'>'+c+'</td>';}).join('')+'</tr>';};
  qcPoner(el,'<h3 style="font-size:14px;margin:22px 0 8px">Comparar muestras</h3><div style="overflow-x:auto"><table class="qc-comparar"><thead><tr><th></th>'+ms.map(function(m,i){return '<th scope="col"><button onclick="qcIrMuestra(\''+m.id+'\')">'+(i+1)+'. '+escH(qcNombreMuestra(m,qcMesa(qcMesaSel)))+'</button></th>';}).join('')+'</tr></thead><tbody>'+
    QC_ATRIBUTOS.map(function(a){return fila(a[1],d.map(function(x){return x&&x[a[0]]!=null?qcNum(x[a[0]],2):'—';}));}).join('')+
    fila('Su puntaje',d.map(function(x){var t=x?qcTotal(x):null;return t==null?'—':qcNum(t,2);}),1)+fila('Promedio de la mesa',prom.map(function(p){return p?qcNum(p.p,2)+' <small>('+p.n+')</small>':'—';}),1)+'</tbody></table></div>');
}
async function qcAbrirDesdeMesa(id){await qcEnviarPendientes(qcMesaSel);qcSel=id;await qcSalirMesa();qcAbrir(id);}
async function qcEstadoMesa(est){
  var mesa=qcMesaSel;
  if(est==='cerrada'){
    await qcEnviarPendientes(mesa);
    if(qcPendientes(mesa).length){showToast('Hay evaluaciones sin guardar en la base de datos: reintente antes de cerrar','error');return;}
    var ms=qcMuestrasDeMesa(mesa), inc=qcCatas.filter(function(c){return c.mesa_id===mesa&&c.puntaje==null;}).length, sin=ms.filter(function(m){return !qcCatas.some(function(c){return c.mesa_id===mesa&&c.muestra_id===m.id;});}).length;
    if(!confirm('¿Cerrar la mesa? Las evaluaciones quedan bloqueadas hasta que la reabra.'+(inc?'\n\n'+inc+' evaluación(es) incompleta(s) no cuentan en el puntaje.':'')+(sin?'\n'+sin+' muestra(s) sin catar.':''))) return;
  }
  var ok=await qcAccion(getSupa().rpc('cambiar_estado_mesa_qc',{p_mesa:mesa,p_estado:est}),est==='cerrada'?'Mesa cerrada. Consulte los resultados por muestra':'Mesa reabierta');
  if(ok&&est==='cerrada'){                            // de aquí en adelante se consulta por muestra
    var codigo=qcMesa(mesa).codigo;
    await qcSalirMesa(); qcFiltro='all'; qcQuery=codigo; qcEl('qc-buscar').value=codigo;
    qcPintarLista(); qcPintarMesas(); qcVer('muestras');
  }
}
async function qcQuitarDeMesa(){
  var m=qcMuestra(qcMuestraMesa), mesa=qcMesaSel, n=qcCatas.filter(function(c){return c.mesa_id===mesa&&c.muestra_id===m.id;}).length;
  if(!confirm('¿Quitar '+qcNombreMuestra(m)+' de la mesa?'+(n?' Se borran sus '+n+' evaluación(es) en esta mesa.':'')+' La muestra sigue en la lista de muestras.')) return;
  var r=await getSupa().from('qc_mesa_muestras').delete().eq('mesa_id',mesa).eq('muestra_id',m.id).select();
  if(r.error||!r.data.length){qcError(r.error||'No se pudo quitar la muestra');return;}
  Object.keys(qcHojas).forEach(function(k){if(k.indexOf(mesa+'|'+m.id+'|')===0){clearTimeout(qcHojas[k].timer);delete qcHojas[k];}});
  qcRespaldar(mesa); showToast('Muestra quitada de la mesa'); await renderCalidad();
}
async function qcEliminarMesa(){
  if(!confirm('¿Eliminar esta mesa vacía?')) return;
  if(await qcAccion(getSupa().from('qc_mesas').delete().eq('id',qcMesaSel).select(),'Mesa eliminada')) qcSalirMesa();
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
    doc.setFontSize(8.5);filas.forEach(function(f,i){var fy=y+3+i*4.6;doc.text(f[0],M,fy);doc.text(qcNum(f[1],2),M+60,fy,{align:'right'});});
    if(s.descriptores.length) doc.addImage(qcRueda(s.descriptores).toDataURL('image/png'),'PNG',M+98,y-2,54,54,undefined,'FAST');
    y+=56;
  } else {doc.setFontSize(9);doc.setFont('helvetica','normal');doc.text('Sin cataciones registradas.',M,y);y+=8;}
  if(v.registro||v.lote){
    salto(10);doc.setFontSize(8.5);doc.setFont('helvetica','bold');doc.text('Trazabilidad',M,y);doc.setFont('helvetica','normal');
    doc.text([v.registro?'Registro EUDR '+v.registro.ref_code:'',v.lote?'Lote ICO '+v.lote.marca_ico:'',v.exportacion?'Exportación '+v.exportacion.codigo:''].filter(Boolean).join('  ·  '),M+24,y);y+=6;
  }
  salto(26);
  if(c.firma) imagen(c.firma,M,y,46,13);
  y+=14;doc.setDrawColor(120);doc.line(M,y,M+70,y);y+=4;doc.setFontSize(9);doc.text(c.firmante||(x.catas.find(function(k){return k.puntaje!=null;})||{}).catador||'',M,y);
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
