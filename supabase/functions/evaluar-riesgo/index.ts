// Edge Function: evaluar-riesgo
// POST { exportacion_id }          → evalúa las fincas de una exportación y guarda la evaluación
// POST { modo: "registro", registro_id } → evalúa las fincas de un solo registro CDDM (consulta individual)
// POST { modo: "calibracion" }     → (solo super) evalúa las fincas ya revisadas en GeoRoots y
//                                    compara el nivel automático con la revisión manual
// Requiere el secreto WHISP_API_KEY. Usa SUPABASE_URL, SUPABASE_ANON_KEY y
// SUPABASE_SERVICE_ROLE_KEY, que Supabase define solo.
import { createClient } from "jsr:@supabase/supabase-js@2";

// ══ Método de riesgo (OV-riesgo) ══
// Método de riesgo de Origen Verde ("OV-riesgo 1.3", calibrado con 53 fincas revisadas en GeoRoots).
// Convierte las columnas de Whisp (unitType = percent) en métricas por finca,
// un puntaje de 0 a 100 y un nivel: despreciable, revisar o bloqueado.
// Módulo puro: sin red ni base de datos, para poder probarlo y versionarlo.

const METODO_VERSION = "OV-riesgo 1.3";

const PARAMETROS = {
  // Pesos del puntaje R (suman 100)
  peso_perdida: 60, // P21: pérdida o alerta posterior al 31/12/2020
  peso_bosque: 20, // B20: bosque en 2020 (JRC GFC 2020 = EUFO_2020)
  peso_protegida: 15, // AP: área protegida (no disponible en Whisp: queda en 0 en la v1.0)
  peso_desacuerdo: 5, // 1 - AC: desacuerdo entre mapas de bosque 2020
  // Saturaciones
  perdida_saturacion_ha: 0.5,
  protegida_saturacion_pct: 10,
  // Reglas de nivel
  bloqueo_perdida_ha: 0.1,
  bloqueo_perdida_pct: 10, // para fincas declaradas como punto, el área es la declarada
  // 1.1: la pérdida solo bloquea si JRC ve bosque en 2020 (B20) o si se perdió la mayor parte de la finca;
  // pérdida de cobertura arbórea sin bosque 2020 (p. ej. poda de sombra en café) pasa a revisar.
  // 1.3: con los puntos analizados como círculo, las alertas de GeoRoots tienen 1,5–37 % de pérdida y las
  // fincas sin alerta como máximo 7,2 %: se bloquea desde 15 %.
  bloqueo_perdida_sin_bosque_pct: 15,
  bloqueo_protegida_pct: 1,
  revisar_desde: 20,
  revisar_bosque_pct: 10,
  // 1.2: una finca declarada como punto se analiza como un círculo de su área declarada (Whisp mira
  // solo un píxel en un punto) y cada finca se analiza también en su entorno inmediato.
  entorno_m: 100, // margen alrededor de la finca
  // 1.3: la pérdida en el entorno solo se informa (no cambia el nivel): en la calibración no detectó ninguna
  // alerta adicional y mandaba a revisar 20 fincas sin alerta.
  area_minima_punto_ha: 0.1,
  umbral_presencia_pct: 10, // un mapa "dice sí" si cubre más de este % de la finca
};

// Fuentes de Whisp usadas (nombres de columna)
const FUENTES = {
  bosque_2020_ref: "EUFO_2020", // JRC Global Forest Cover 2020 V4 (referencia UE)
  bosque_2020_otras: ["GLAD_Primary", "TMF_undist", "GFC_TC_2020", "Forest_FDaP", "ESA_TC_2020"],
  perdida_prefijos: ["GFC_loss_year_", "TMF_def_", "TMF_deg_", "RADD_year_", "GLAD-L_year_", "GLAD-S2_year_", "MODIS_fire_"],
  anio_corte: 2020,
};

type Nivel = "despreciable" | "revisar" | "bloqueado";

interface Metricas {
  B20: number; // % de la finca con bosque 2020 (EUFO)
  P21_pct: number; // % de la finca con pérdida o alerta posterior a 2020
  P21_ha: number; // ha con pérdida o alerta posterior a 2020
  P21_entorno_pct: number | null; // % del entorno (finca + margen) con pérdida posterior a 2020
  P21_entorno_ha: number | null;
  AP: number | null; // % en área protegida (null: sin fuente)
  AC: number; // acuerdo entre mapas de bosque 2020 (0..1)
  CG: "valida" | "invalida";
  fuentes_perdida: Record<string, number>; // columna -> % (solo > 0)
  whisp_risk_pcrop: string | null;
  whisp_ind: Record<string, string | null>;
  commodity_2020: boolean; // Ind_02 (cultivo en 2020, p. ej. café bajo sombra)
}

interface ResultadoFinca {
  metricas: Metricas;
  puntaje: number;
  nivel: Nivel;
  motivos: string[];
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : 0;
};

// Pérdida posterior a 2020: por fuente se suma por años; se toma la fuente con mayor valor
function perdida(props: Record<string, unknown>): { P21_pct: number; fuentes_perdida: Record<string, number> } {
  const porFuente: Record<string, number> = {};
  const fuentes_perdida: Record<string, number> = {};
  for (const [k, v] of Object.entries(props)) {
    const pref = FUENTES.perdida_prefijos.find((x) => k.startsWith(x));
    if (!pref) continue;
    const anio = parseInt(k.slice(pref.length), 10);
    if (!(anio > FUENTES.anio_corte)) continue;
    const val = num(v);
    if (val <= 0) continue;
    fuentes_perdida[k] = Math.round(val * 100) / 100;
    const f = pref.replace(/_$/, "");
    porFuente[f] = (porFuente[f] || 0) + val;
  }
  let P21_pct = 0;
  for (const [k, v] of Object.entries(porFuente)) {
    if (k === "MODIS_fire") continue; // el fuego solo se informa
    P21_pct = Math.max(P21_pct, Math.min(100, v));
  }
  return { P21_pct, fuentes_perdida };
}

function metricas(
  props: Record<string, unknown>,
  areaHa: number,
  geometriaValida = true,
  entorno?: { props: Record<string, unknown>; areaHa: number },
): Metricas {
  const p = PARAMETROS;
  const B20 = Math.min(100, num(props[FUENTES.bosque_2020_ref]));
  const { P21_pct, fuentes_perdida } = perdida(props);
  const P21_ha = (P21_pct / 100) * Math.max(0, areaHa);
  const entPct = entorno ? perdida(entorno.props).P21_pct : null;
  const entHa = entorno && entPct != null ? (entPct / 100) * entorno.areaHa : null;
  // Acuerdo entre mapas de bosque 2020
  const ref = B20 > p.umbral_presencia_pct;
  const otras = FUENTES.bosque_2020_otras.filter((c) => c in props);
  const coinciden = otras.filter((c) => (num(props[c]) > p.umbral_presencia_pct) === ref).length;
  const AC = otras.length ? coinciden / otras.length : 1;
  const ind = (k: string) => (props[k] == null ? null : String(props[k]));
  return {
    B20: Math.round(B20 * 100) / 100,
    P21_pct: Math.round(P21_pct * 100) / 100,
    P21_ha: Math.round(P21_ha * 10000) / 10000,
    P21_entorno_pct: entPct == null ? null : Math.round(entPct * 100) / 100,
    P21_entorno_ha: entHa == null ? null : Math.round(entHa * 10000) / 10000,
    AP: null,
    AC: Math.round(AC * 100) / 100,
    CG: geometriaValida ? "valida" : "invalida",
    fuentes_perdida,
    whisp_risk_pcrop: ind("risk_pcrop"),
    whisp_ind: {
      Ind_01_treecover: ind("Ind_01_treecover"),
      Ind_02_commodities: ind("Ind_02_commodities"),
      Ind_03_disturbance_before_2020: ind("Ind_03_disturbance_before_2020"),
      Ind_04_disturbance_after_2020: ind("Ind_04_disturbance_after_2020"),
    },
    commodity_2020: ind("Ind_02_commodities") === "yes",
  };
}

function evaluarFinca(m: Metricas): ResultadoFinca {
  const p = PARAMETROS;
  const AP = m.AP ?? 0;
  const R = Math.min(
    100,
    p.peso_perdida * Math.min(1, m.P21_ha / p.perdida_saturacion_ha) +
      p.peso_bosque * (m.B20 / 100) +
      p.peso_protegida * Math.min(1, AP / p.protegida_saturacion_pct) +
      p.peso_desacuerdo * (1 - m.AC),
  );
  const puntaje = Math.round(R);
  const motivos: string[] = [];
  let nivel: Nivel = "despreciable";
  if (m.CG === "invalida") motivos.push("geometría inválida");
  const bosque2020 = m.B20 >= p.revisar_bosque_pct;
  if (bosque2020 && m.P21_ha >= p.bloqueo_perdida_ha) motivos.push(`pérdida posterior a 2020 en bosque de 2020: ${m.P21_ha.toFixed(2)} ha`);
  else if (bosque2020 && m.P21_pct >= p.bloqueo_perdida_pct) motivos.push(`pérdida posterior a 2020 en bosque de 2020: ${m.P21_pct.toFixed(1)} % de la finca`);
  else if (m.P21_pct >= p.bloqueo_perdida_sin_bosque_pct) motivos.push(`pérdida de cobertura arbórea posterior a 2020 en el ${m.P21_pct.toFixed(0)} % de la finca (${m.P21_ha.toFixed(2)} ha)`);
  if (AP >= p.bloqueo_protegida_pct) motivos.push(`${AP.toFixed(1)} % dentro de un área protegida`);
  if (motivos.length) nivel = "bloqueado";
  else {
    if (puntaje >= p.revisar_desde) motivos.push(`puntaje ${puntaje} ≥ ${p.revisar_desde}`);
    if (m.P21_pct > 0) motivos.push(`pérdida de cobertura arbórea posterior a 2020 en el ${m.P21_pct.toFixed(1)} % (${m.P21_ha.toFixed(2)} ha)${bosque2020 ? "" : " sin bosque JRC en 2020: verificar si es poda de sombra o renovación"}`);
    if (m.B20 >= p.revisar_bosque_pct) motivos.push(`bosque en 2020 en el ${m.B20.toFixed(0)} % de la finca${m.commodity_2020 ? " (Whisp ve cultivo en 2020: posible café bajo sombra)" : ""}`);
    if (m.whisp_risk_pcrop === "high") motivos.push("Whisp marca riesgo alto para cultivos perennes");
    if (motivos.length) nivel = "revisar";
  }
  return { metricas: m, puntaje, nivel, motivos };
}

const ORDEN: Record<Nivel, number> = { despreciable: 0, revisar: 1, bloqueado: 2 };

// Nivel de la exportación: el peor de sus fincas. Puntaje: media ponderada por kg
// (si no hay kg, por área).
function agregar(fincas: { resultado: ResultadoFinca; peso: number }[]): { puntaje: number; nivel: Nivel } {
  if (!fincas.length) return { puntaje: 0, nivel: "despreciable" };
  let nivel: Nivel = "despreciable";
  let suma = 0, pesos = 0;
  for (const f of fincas) {
    if (ORDEN[f.resultado.nivel] > ORDEN[nivel]) nivel = f.resultado.nivel;
    const w = f.peso > 0 ? f.peso : 0;
    suma += f.resultado.puntaje * w;
    pesos += w;
  }
  const puntaje = pesos > 0 ? Math.round(suma / pesos) : Math.round(fincas.reduce((s, f) => s + f.resultado.puntaje, 0) / fincas.length);
  return { puntaje, nivel };
}

// ══ Geometría y utilidades ══
// Construye y valida la geometría de una parcela con las reglas de TRACES.
// Misma lógica que validarParcela() en index.html.

interface Parcela {
  id: string;
  registro_id: string;
  nombre: string | null;
  productor: string | null;
  area_ha: number | string | null;
  centroid_lat: number | string | null;
  centroid_lng: number | string | null;
  puntos: unknown;
}

const f6 = (n: unknown) => Math.round(parseFloat(String(n)) * 1e6) / 1e6;

function puntosDe(p: Parcela): { lat: number; lng: number }[] {
  let x: unknown = p.puntos;
  if (typeof x === "string") { try { x = JSON.parse(x); } catch { x = []; } }
  if (!Array.isArray(x)) return [];
  return x
    .map((q: any) => ({ lat: parseFloat(q?.lat), lng: parseFloat(q?.lng) }))
    .filter((q) => Number.isFinite(q.lat) && Number.isFinite(q.lng));
}

function cruzan(a: number[], b: number[], c: number[], d: number[]) {
  const o = (p: number[], q: number[], r: number[]) => {
    const v = (q[1] - p[1]) * (r[0] - q[0]) - (q[0] - p[0]) * (r[1] - q[1]);
    return v > 0 ? 1 : v < 0 ? -1 : 0;
  };
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  return o1 !== o2 && o3 !== o4 && !!o1 && !!o2 && !!o3 && !!o4;
}

function featureDeParcela(p: Parcela, productor: string, pais: string | null) {
  const area = parseFloat(String(p.area_ha ?? 0)) || 0;
  const errores: string[] = [];
  let ring = puntosDe(p).map((q) => [f6(q.lng), f6(q.lat)]);
  ring = ring.filter((c, i) => i === 0 || c[0] !== ring[i - 1][0] || c[1] !== ring[i - 1][1]);
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
  let geometry: { type: string; coordinates: unknown };
  if (ring.length >= 3) {
    outer: for (let i = 0; i < ring.length; i++) {
      for (let j = i + 2; j < ring.length; j++) {
        if (i === 0 && j === ring.length - 1) continue;
        if (cruzan(ring[i], ring[(i + 1) % ring.length], ring[j], ring[(j + 1) % ring.length])) {
          errores.push("el polígono se cruza a sí mismo");
          break outer;
        }
      }
    }
    geometry = { type: "Polygon", coordinates: [[...ring, ring[0].slice()]] };
  } else {
    const c = ring.length === 1 ? ring[0] : [f6(p.centroid_lng), f6(p.centroid_lat)];
    if (!Number.isFinite(c[0]) || !Number.isFinite(c[1]) || (c[0] === 0 && c[1] === 0)) errores.push("sin coordenadas");
    if (area > 4) errores.push(`tiene ${area.toFixed(2)} ha: TRACES exige polígono para más de 4 ha`);
    geometry = { type: "Point", coordinates: c };
  }
  return {
    feature: {
      type: "Feature",
      properties: {
        plotId: p.id,
        ProducerName: productor || "",
        ProducerCountry: pais || "",
        ProductionPlace: p.nombre || "",
        Area: Math.round(area * 1e4) / 1e4,
      },
      geometry,
    },
    errores,
    area,
  };
}

const PAISES: Record<string, string> = { colombia: "CO", brasil: "BR", brazil: "BR", "perú": "PE", peru: "PE", ecuador: "EC", bolivia: "BO", guatemala: "GT", honduras: "HN", "méxico": "MX", mexico: "MX" };
function paisISO(p: unknown): string | null {
  const s = String(p ?? "").trim();
  if (/^[A-Z]{2}$/.test(s)) return s;
  return PAISES[s.toLowerCase()] ?? null;
}

async function sha256Hex(texto: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function normalizar(s: unknown): string {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

// ══ Función ══

const WHISP_URL = "https://whisp.openforis.org";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function llamarWhisp(fc: unknown, apiKey: string): Promise<{ features: any[]; crudo: unknown }> {
  const headers = { "Content-Type": "application/json", "x-api-key": apiKey };
  const body = { ...(fc as object), analysisOptions: { externalIdColumn: "plotId", unitType: "percent", nationalCodes: ["CO"], async: false } };
  let r = await fetch(`${WHISP_URL}/api/submit/geojson`, { method: "POST", headers, body: JSON.stringify(body) });
  if (r.status !== 200 && r.status !== 202) throw new Error(`Whisp respondió ${r.status}: ${(await r.text()).slice(0, 300)}`);
  let res: any = await r.json();
  const limite = Date.now() + 110_000;
  while (["analysis_processing", "analysis_queued"].includes(res?.code)) {
    const token = res?.data?.token;
    if (!token) throw new Error("Whisp no devolvió un token de seguimiento");
    if (Date.now() > limite) throw new Error("Whisp tardó demasiado; vuelva a intentarlo en unos minutos");
    await new Promise((ok) => setTimeout(ok, 3000));
    r = await fetch(`${WHISP_URL}${res.data.statusUrl || `/api/status/${token}`}`, { headers });
    if (r.status === 429) continue;
    if (r.status !== 200 && r.status !== 202) throw new Error(`Whisp (estado) respondió ${r.status}`);
    res = await r.json();
  }
  if (res?.code && res.code !== "analysis_completed" && !res?.data?.features) {
    throw new Error(`Whisp: ${res.code} ${JSON.stringify(res?.data ?? "").slice(0, 300)}`);
  }
  const features = res?.data?.features ?? res?.features ?? [];
  return { features, crudo: res };
}

// Geometrías solo para el análisis (el GeoJSON del paquete no cambia)
function circulo(lng: number, lat: number, radioM: number, n = 32): number[][][] {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
  const anillo: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    anillo.push([f6(lng + (radioM * Math.cos(a)) / kx), f6(lat + (radioM * Math.sin(a)) / ky)]);
  }
  anillo.push(anillo[0].slice());
  return [anillo];
}
function geometriasAnalisis(geometry: { type: string; coordinates: any }, areaHa: number) {
  const p = PARAMETROS;
  if (geometry.type === "Point") {
    const [lng, lat] = geometry.coordinates as number[];
    const area = Math.max(areaHa, p.area_minima_punto_ha);
    const r = Math.sqrt((area * 1e4) / Math.PI);
    const rE = r + p.entorno_m;
    return {
      analisis: { type: "Polygon", coordinates: circulo(lng, lat, r) },
      areaAnalisisHa: area,
      entorno: { type: "Polygon", coordinates: circulo(lng, lat, rE) },
      areaEntornoHa: (Math.PI * rE * rE) / 1e4,
    };
  }
  const anillo = (geometry.coordinates as number[][][])[0].slice(0, -1);
  const lng0 = anillo.reduce((a, c) => a + c[0], 0) / anillo.length;
  const lat0 = anillo.reduce((a, c) => a + c[1], 0) / anillo.length;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540;
  const R = Math.max(...anillo.map((c) => Math.hypot((c[0] - lng0) * kx, (c[1] - lat0) * ky)));
  const rE = R + p.entorno_m;
  return {
    analisis: geometry,
    areaAnalisisHa: areaHa,
    entorno: { type: "Polygon", coordinates: circulo(lng0, lat0, rE) },
    areaEntornoHa: (Math.PI * rE * rE) / 1e4,
  };
}

function propsPorPlot(features: any[]): Map<string, Record<string, unknown>> {
  const m = new Map<string, Record<string, unknown>>();
  for (const f of features) {
    const p = f?.properties ?? {};
    const id = String(p.external_id ?? p.plotId ?? "");
    if (id) m.set(id, p);
  }
  return m;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    let apiKey = (Deno.env.get("WHISP_API_KEY") ?? "").trim().replace(/^["']|["']$/g, "");
    const enCurl = apiKey.match(/x-api-key:\s*([^\s"']+)/i);
    if (enCurl) apiKey = enCurl[1];
    if (!apiKey) return json({ error: "Falta el secreto WHISP_API_KEY en Supabase (Edge Functions → Secrets)." }, 500);
    if (/\s/.test(apiKey) || /YOUR_API_KEY/i.test(apiKey)) {
      return json({ error: "El secreto WHISP_API_KEY no tiene una clave válida: debe contener solo la clave de Whisp, sin el ejemplo curl ni espacios." }, 500);
    }
    const auth = req.headers.get("Authorization") ?? "";
    const url = Deno.env.get("SUPABASE_URL")!;
    const usuario = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: perfil } = await usuario.rpc("mi_perfil");
    if (!perfil?.activo || !["super", "admin"].includes(perfil.rol)) return json({ error: "Sin permiso" }, 403);
    const entrada = await req.json().catch(() => ({}));

    // ── Qué fincas se evalúan ──
    let exp: any = null;
    let reg: any = null;
    let registros: any[] = [];
    let lotes: any[] = [];
    if (entrada.modo === "calibracion") {
      if (perfil.rol !== "super") return json({ error: "La calibración es solo para el superadministrador" }, 403);
      const r = await admin.from("eudr_registros").select("*").neq("verificacion_deforestacion", "sin_verificar");
      if (r.error) throw r.error;
      registros = r.data ?? [];
    } else if (entrada.modo === "registro") {
      // La lectura con el cliente del usuario aplica RLS: si no lo ve, no lo evalúa
      const r = await usuario.from("eudr_registros").select("*").eq("id", entrada.registro_id).maybeSingle();
      if (r.error || !r.data) return json({ error: "Registro no encontrado o sin permiso" }, 404);
      if (perfil.rol !== "super" && r.data.org_id !== perfil.org_id) return json({ error: "Sin permiso sobre este registro" }, 403);
      reg = r.data;
      registros = [reg];
    } else {
      // La lectura con el cliente del usuario aplica RLS: si no la ve, no la evalúa
      const e = await usuario.from("exportaciones").select("*").eq("id", entrada.exportacion_id).maybeSingle();
      if (e.error || !e.data) return json({ error: "Exportación no encontrada o sin permiso" }, 404);
      exp = e.data;
      const l = await admin.from("exportacion_lotes").select("*").eq("exportacion_id", exp.id);
      if (l.error) throw l.error;
      lotes = l.data ?? [];
      if (!lotes.length) return json({ error: "La exportación no tiene lotes ICO" }, 400);
      const ids = [...new Set(lotes.map((x) => x.registro_id))];
      const r = await admin.from("eudr_registros").select("*").in("id", ids);
      if (r.error) throw r.error;
      registros = r.data ?? [];
    }
    const regIds = registros.map((r) => r.id);
    const pq = regIds.length ? await admin.from("eudr_parcelas").select("*").in("registro_id", regIds) : { data: [], error: null };
    if (pq.error) throw pq.error;
    const parcelas = (pq.data ?? []) as Parcela[];
    if (!parcelas.length) return json({ error: "No hay parcelas para evaluar" }, 400);

    // ── GeoJSON evaluado (orden estable) ──
    const regPorId = new Map(registros.map((r) => [r.id, r]));
    parcelas.sort((a, b) => (a.registro_id + a.id).localeCompare(b.registro_id + b.id));
    const construidas = parcelas.map((p) => {
      const r = regPorId.get(p.registro_id);
      return { p, r, ...featureDeParcela(p, p.productor || r?.proveedor || "", paisISO(r?.pais)) };
    });
    const geojson = { type: "FeatureCollection", features: construidas.map((c) => c.feature) };
    const geojsonTexto = JSON.stringify(geojson);
    const geojsonSha = await sha256Hex(geojsonTexto);

    // ── Whisp ──
    const validas = construidas.filter((c) => !c.errores.length).map((c) => ({ ...c, g: geometriasAnalisis(c.feature.geometry, c.area) }));
    const analisis = [
      ...validas.map((c) => ({ ...c.feature, properties: { ...c.feature.properties, plotId: c.p.id }, geometry: c.g.analisis })),
      ...validas.map((c) => ({ ...c.feature, properties: { ...c.feature.properties, plotId: c.p.id + "|entorno" }, geometry: c.g.entorno })),
    ];
    const whisp = validas.length ? await llamarWhisp({ type: "FeatureCollection", features: analisis }, apiKey) : { features: [], crudo: null };
    const porPlot = propsPorPlot(whisp.features);

    // Peso de cada finca: kg del registro en la exportación repartidos por área
    const kgPorRegistro = new Map<string, number>();
    for (const l of lotes) kgPorRegistro.set(l.registro_id, (kgPorRegistro.get(l.registro_id) || 0) + (parseFloat(l.kg) || 0));
    const areaPorRegistro = new Map<string, number>();
    for (const c of construidas) areaPorRegistro.set(c.p.registro_id, (areaPorRegistro.get(c.p.registro_id) || 0) + c.area);

    // Si Whisp no devolvió el identificador externo, se empareja por orden
    const porOrden = porPlot.size === 0 && whisp.features.length === 2 * validas.length;
    const fincas = construidas.map((c) => {
      const iv = validas.findIndex((v) => v.p.id === c.p.id);
      const v = iv >= 0 ? validas[iv] : null;
      const props = porPlot.get(c.p.id) ?? (porOrden && iv >= 0 ? whisp.features[iv]?.properties : undefined);
      const propsEnt = porPlot.get(c.p.id + "|entorno") ?? (porOrden && iv >= 0 ? whisp.features[validas.length + iv]?.properties : undefined);
      let resultado: ResultadoFinca;
      if (c.errores.length || !props) {
        const m = metricas({}, c.area, false);
        resultado = evaluarFinca(m);
        resultado.motivos = [...(c.errores.length ? c.errores : ["Whisp no devolvió resultado para esta finca"]), ...resultado.motivos.filter((x) => x !== "geometría inválida")];
      } else {
        resultado = evaluarFinca(metricas(props, v!.g.areaAnalisisHa, true, propsEnt ? { props: propsEnt, areaHa: v!.g.areaEntornoHa } : undefined));
      }
      const kgReg = kgPorRegistro.get(c.p.registro_id) || 0;
      const areaReg = areaPorRegistro.get(c.p.registro_id) || 0;
      const peso = kgReg > 0 ? kgReg * (areaReg > 0 ? c.area / areaReg : 1) : c.area;
      return {
        parcela_id: c.p.id,
        registro_id: c.p.registro_id,
        ref_code: c.r?.ref_code ?? null,
        finca: c.p.nombre,
        productor: c.feature.properties.ProducerName,
        area_ha: c.area,
        geometria: c.feature.geometry.type,
        peso: Math.round(peso * 100) / 100,
        ...resultado,
      };
    });
    const total = agregar(fincas.map((f) => ({ resultado: f, peso: f.peso })));

    // ── Calibración: comparar con la revisión de GeoRoots ──
    let calibracion: unknown = null;
    if (entrada.modo === "calibracion") {
      const filas = fincas.map((f) => {
        const r = regPorId.get(f.registro_id);
        let etiqueta = "sin_alerta";
        if (r?.verificacion_deforestacion === "alerta") {
          const nota = normalizar(r.verificacion_nota);
          const nombre = normalizar(f.finca);
          etiqueta = nombre && nota.includes(nombre) ? "alerta" : "sin_alerta";
        }
        return { ref_code: f.ref_code, finca: f.finca, georoots: etiqueta, geometria: f.geometria, registro_georoots: r?.verificacion_deforestacion, nota: r?.verificacion_nota ?? null, nivel: f.nivel, puntaje: f.puntaje, P21_ha: f.metricas.P21_ha, P21_pct: f.metricas.P21_pct, P21_entorno_ha: f.metricas.P21_entorno_ha, B20: f.metricas.B20, AC: f.metricas.AC, whisp_risk_pcrop: f.metricas.whisp_risk_pcrop, motivos: f.motivos };
      });
      const c = { alerta_bloqueado: 0, alerta_revisar: 0, alerta_despreciable: 0, sin_alerta_bloqueado: 0, sin_alerta_revisar: 0, sin_alerta_despreciable: 0 } as Record<string, number>;
      for (const f of filas) c[`${f.georoots}_${f.nivel}`]++;
      calibracion = { matriz: c, filas };
    }

    // ── Guardar (registro inmutable) ──
    const ins = await admin.from("evaluaciones_riesgo").insert({
      tipo: entrada.modo === "calibracion" ? "calibracion" : entrada.modo === "registro" ? "registro" : "exportacion",
      exportacion_id: exp?.id ?? null,
      registro_id: reg?.id ?? null,
      org_id: exp?.org_id ?? reg?.org_id ?? null,
      metodo_version: METODO_VERSION,
      parametros: PARAMETROS,
      fuentes: { whisp: WHISP_URL, columnas: FUENTES, unitType: "percent", fecha_consulta: new Date().toISOString(), analisis: `puntos como círculo del área declarada; entorno de ${PARAMETROS.entorno_m} m alrededor de cada finca` },
      geojson,
      geojson_sha256: geojsonSha,
      puntaje: total.puntaje,
      nivel: total.nivel,
      fincas,
      calibracion,
      respuesta_fuente: whisp.crudo,
      creado_por: perfil.id ?? null,
    }).select("id, codigo, metodo_version, puntaje, nivel, created_at").single();
    if (ins.error) throw ins.error;

    return json({ evaluacion: ins.data, fincas, calibracion });
  } catch (err) {
    console.error(err);
    return json({ error: String((err as Error)?.message ?? err) }, 500);
  }
});
