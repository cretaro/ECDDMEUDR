// Construye y valida la geometría de una parcela con las reglas de TRACES.
// Misma lógica que validarParcela() en index.html.

export interface Parcela {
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

export function featureDeParcela(p: Parcela, productor: string, pais: string | null) {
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
export function paisISO(p: unknown): string | null {
  const s = String(p ?? "").trim();
  if (/^[A-Z]{2}$/.test(s)) return s;
  return PAISES[s.toLowerCase()] ?? null;
}

export async function sha256Hex(texto: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function normalizar(s: unknown): string {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}
