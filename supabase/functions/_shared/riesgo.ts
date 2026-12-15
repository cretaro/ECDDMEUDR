// Método de riesgo de Origen Verde ("OV-riesgo 1.0").
// Convierte las columnas de Whisp (unitType = percent) en métricas por finca,
// un puntaje de 0 a 100 y un nivel: despreciable, revisar o bloqueado.
// Módulo puro: sin red ni base de datos, para poder probarlo y versionarlo.

export const METODO_VERSION = "OV-riesgo 1.0";

export const PARAMETROS = {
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
  bloqueo_protegida_pct: 1,
  revisar_desde: 20,
  revisar_bosque_pct: 10,
  revisar_acuerdo_min: 0.5,
  umbral_presencia_pct: 10, // un mapa "dice sí" si cubre más de este % de la finca
};

// Fuentes de Whisp usadas (nombres de columna)
export const FUENTES = {
  bosque_2020_ref: "EUFO_2020", // JRC Global Forest Cover 2020 V4 (referencia UE)
  bosque_2020_otras: ["GLAD_Primary", "TMF_undist", "GFC_TC_2020", "Forest_FDaP", "ESA_TC_2020"],
  perdida_prefijos: ["GFC_loss_year_", "TMF_def_", "TMF_deg_", "RADD_year_", "GLAD-L_year_", "GLAD-S2_year_", "MODIS_fire_"],
  anio_corte: 2020,
};

export type Nivel = "despreciable" | "revisar" | "bloqueado";

export interface Metricas {
  B20: number; // % de la finca con bosque 2020 (EUFO)
  P21_pct: number; // % de la finca con pérdida o alerta posterior a 2020
  P21_ha: number; // ha con pérdida o alerta posterior a 2020
  AP: number | null; // % en área protegida (null: sin fuente)
  AC: number; // acuerdo entre mapas de bosque 2020 (0..1)
  CG: "valida" | "invalida";
  fuentes_perdida: Record<string, number>; // columna -> % (solo > 0)
  whisp_risk_pcrop: string | null;
  whisp_ind: Record<string, string | null>;
  commodity_2020: boolean; // Ind_02 (cultivo en 2020, p. ej. café bajo sombra)
}

export interface ResultadoFinca {
  metricas: Metricas;
  puntaje: number;
  nivel: Nivel;
  motivos: string[];
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : 0;
};

export function metricas(props: Record<string, unknown>, areaHa: number, geometriaValida = true): Metricas {
  const p = PARAMETROS;
  const B20 = Math.min(100, num(props[FUENTES.bosque_2020_ref]));
  // Pérdida posterior a 2020: por fuente se suma por años; se toma la fuente con mayor valor
  const porFuente: Record<string, number> = {};
  for (const [k, v] of Object.entries(props)) {
    const pref = FUENTES.perdida_prefijos.find((x) => k.startsWith(x));
    if (!pref) continue;
    const anio = parseInt(k.slice(pref.length), 10);
    if (!(anio > FUENTES.anio_corte)) continue;
    const val = num(v);
    if (val > 0) porFuente[pref.replace(/_$/, "")] = (porFuente[pref.replace(/_$/, "")] || 0) + val;
    if (val > 0) (porFuente as Record<string, number>)["_det_" + k] = val;
  }
  const fuentes_perdida: Record<string, number> = {};
  let P21_pct = 0;
  for (const [k, v] of Object.entries(porFuente)) {
    if (k.startsWith("_det_")) { fuentes_perdida[k.slice(5)] = Math.round(v * 100) / 100; continue; }
    if (k === "MODIS_fire") continue; // el fuego solo se informa
    P21_pct = Math.max(P21_pct, Math.min(100, v));
  }
  const P21_ha = (P21_pct / 100) * Math.max(0, areaHa);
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

export function evaluarFinca(m: Metricas): ResultadoFinca {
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
  if (m.P21_ha >= p.bloqueo_perdida_ha) motivos.push(`pérdida o alerta posterior a 2020: ${m.P21_ha.toFixed(2)} ha`);
  else if (m.P21_pct >= p.bloqueo_perdida_pct) motivos.push(`pérdida o alerta posterior a 2020 en el ${m.P21_pct.toFixed(1)} % de la finca`);
  if (AP >= p.bloqueo_protegida_pct) motivos.push(`${AP.toFixed(1)} % dentro de un área protegida`);
  if (motivos.length) nivel = "bloqueado";
  else {
    if (puntaje >= p.revisar_desde) motivos.push(`puntaje ${puntaje} ≥ ${p.revisar_desde}`);
    if (m.P21_pct > 0) motivos.push(`pérdida o alerta menor posterior a 2020 (${m.P21_pct.toFixed(1)} %)`);
    if (m.B20 >= p.revisar_bosque_pct) motivos.push(`bosque en 2020 en el ${m.B20.toFixed(0)} % de la finca${m.commodity_2020 ? " (Whisp ve cultivo en 2020: posible café bajo sombra)" : ""}`);
    if (m.AC < p.revisar_acuerdo_min) motivos.push(`los mapas de bosque 2020 no coinciden (acuerdo ${m.AC})`);
    if (m.whisp_risk_pcrop === "high") motivos.push("Whisp marca riesgo alto para cultivos perennes");
    if (motivos.length) nivel = "revisar";
  }
  return { metricas: m, puntaje, nivel, motivos };
}

const ORDEN: Record<Nivel, number> = { despreciable: 0, revisar: 1, bloqueado: 2 };

// Nivel de la exportación: el peor de sus fincas. Puntaje: media ponderada por kg
// (si no hay kg, por área).
export function agregar(fincas: { resultado: ResultadoFinca; peso: number }[]): { puntaje: number; nivel: Nivel } {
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
