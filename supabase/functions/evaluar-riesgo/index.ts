// Edge Function: evaluar-riesgo
// POST { exportacion_id }          → evalúa las fincas de una exportación y guarda la evaluación
// POST { modo: "calibracion" }     → (solo super) evalúa las fincas ya revisadas en GeoRoots y
//                                    compara el nivel automático con la revisión manual
// Requiere el secreto WHISP_API_KEY. Usa SUPABASE_URL, SUPABASE_ANON_KEY y
// SUPABASE_SERVICE_ROLE_KEY, que Supabase define solo.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { agregar, evaluarFinca, FUENTES, METODO_VERSION, metricas, PARAMETROS, type ResultadoFinca } from "../_shared/riesgo.ts";
import { featureDeParcela, normalizar, paisISO, sha256Hex, type Parcela } from "../_shared/geo.ts";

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
    const apiKey = Deno.env.get("WHISP_API_KEY");
    if (!apiKey) return json({ error: "Falta el secreto WHISP_API_KEY en Supabase" }, 500);
    const auth = req.headers.get("Authorization") ?? "";
    const url = Deno.env.get("SUPABASE_URL")!;
    const usuario = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: perfil } = await usuario.rpc("mi_perfil");
    if (!perfil?.activo || !["super", "admin"].includes(perfil.rol)) return json({ error: "Sin permiso" }, 403);
    const entrada = await req.json().catch(() => ({}));

    // ── Qué fincas se evalúan ──
    let exp: any = null;
    let registros: any[] = [];
    let lotes: any[] = [];
    if (entrada.modo === "calibracion") {
      if (perfil.rol !== "super") return json({ error: "La calibración es solo para el superadministrador" }, 403);
      const r = await admin.from("eudr_registros").select("*").neq("verificacion_deforestacion", "sin_verificar");
      if (r.error) throw r.error;
      registros = r.data ?? [];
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
    const validas = construidas.filter((c) => !c.errores.length);
    const whisp = validas.length ? await llamarWhisp({ type: "FeatureCollection", features: validas.map((c) => c.feature) }, apiKey) : { features: [], crudo: null };
    const porPlot = propsPorPlot(whisp.features);

    // Peso de cada finca: kg del registro en la exportación repartidos por área
    const kgPorRegistro = new Map<string, number>();
    for (const l of lotes) kgPorRegistro.set(l.registro_id, (kgPorRegistro.get(l.registro_id) || 0) + (parseFloat(l.kg) || 0));
    const areaPorRegistro = new Map<string, number>();
    for (const c of construidas) areaPorRegistro.set(c.p.registro_id, (areaPorRegistro.get(c.p.registro_id) || 0) + c.area);

    // Si Whisp no devolvió el identificador externo, se empareja por orden
    const porOrden = porPlot.size === 0 && whisp.features.length === validas.length;
    const fincas = construidas.map((c) => {
      const props = porPlot.get(c.p.id) ?? (porOrden ? whisp.features[validas.indexOf(c)]?.properties : undefined);
      let resultado: ResultadoFinca;
      if (c.errores.length || !props) {
        const m = metricas({}, c.area, false);
        resultado = evaluarFinca(m);
        resultado.motivos = [...(c.errores.length ? c.errores : ["Whisp no devolvió resultado para esta finca"]), ...resultado.motivos.filter((x) => x !== "geometría inválida")];
      } else {
        resultado = evaluarFinca(metricas(props, c.area, true));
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
        return { ref_code: f.ref_code, finca: f.finca, georoots: etiqueta, registro_georoots: r?.verificacion_deforestacion, nota: r?.verificacion_nota ?? null, nivel: f.nivel, puntaje: f.puntaje, P21_ha: f.metricas.P21_ha, P21_pct: f.metricas.P21_pct, B20: f.metricas.B20, AC: f.metricas.AC, whisp_risk_pcrop: f.metricas.whisp_risk_pcrop, motivos: f.motivos };
      });
      const c = { alerta_bloqueado: 0, alerta_revisar: 0, alerta_despreciable: 0, sin_alerta_bloqueado: 0, sin_alerta_revisar: 0, sin_alerta_despreciable: 0 } as Record<string, number>;
      for (const f of filas) c[`${f.georoots}_${f.nivel}`]++;
      calibracion = { matriz: c, filas };
    }

    // ── Guardar (registro inmutable) ──
    const ins = await admin.from("evaluaciones_riesgo").insert({
      tipo: entrada.modo === "calibracion" ? "calibracion" : "exportacion",
      exportacion_id: exp?.id ?? null,
      org_id: exp?.org_id ?? null,
      metodo_version: METODO_VERSION,
      parametros: PARAMETROS,
      fuentes: { whisp: WHISP_URL, columnas: FUENTES, unitType: "percent", fecha_consulta: new Date().toISOString() },
      geojson,
      geojson_sha256: geojsonSha,
      puntaje: total.puntaje,
      nivel: total.nivel,
      fincas,
      calibracion,
      respuesta_fuente: whisp.crudo,
      creado_por: perfil.id ?? null,
    }).select("id, codigo, puntaje, nivel, created_at").single();
    if (ins.error) throw ins.error;

    return json({ evaluacion: ins.data, fincas, calibracion });
  } catch (err) {
    console.error(err);
    return json({ error: String((err as Error)?.message ?? err) }, 500);
  }
});
