// Diagnóstico anónimo: para la prueba con datos reales. Cuando algo no se lee o no concilia bien, el
// contador descarga este archivo y lo manda. Tiene la FORMA de lo que pasó (qué se reconoció, qué
// columnas, cuántos movimientos, qué estrategia emparejó, qué quedó sin clasificar) y nunca los datos:
// ni importes, ni fechas, ni nombres de archivo, ni CUIT, ni descripciones (salvo que se elija
// incluir las leyendas no reconocidas, sin números). Se arma campo por campo: nada se copia entero.
import { leyendaAnonima } from "./classify.js";
import { toISO } from "./dates.js";
import { detectarColumnasFiscal } from "./fiscal.js";

/** Tipo de cada celda, sin su contenido: F fecha, $ importe, # número, T texto, · vacía. */
export function formaDeFilas(rows, max = 15) {
  return (rows || []).slice(0, max).map((r) => (r || []).map((c) => {
    const s = String(c ?? "").trim();
    if (!s) return "·";
    if (/\d/.test(s) && toISO(s)) return "F";
    if (/^[-+(]?\s*\$?\s*[\d.,\s]+\)?\s*-?$/.test(s) && /\d/.test(s)) return /[.,]\d{2}\)?\s*-?$/.test(s) ? "$" : "#";
    return "T";
  }).join(""));
}
const extension = (n) => (String(n || "").match(/\.([a-z0-9]{1,5})$/i)?.[1] || "").toLowerCase();
/** Un mensaje de error sin lo que pueda venir del documento (números, textos citados). */
// Los mensajes de Fulgoria van en minúscula: una palabra en MAYÚSCULAS viene del documento y se saca.
export const errorAnonimo = (s) => (s ? String(s).replace(/«[^»]*»|"[^"]*"|'[^']*'/g, "«…»").replace(/\b[A-ZÁÉÍÓÚÑ]{3,}\b/g, "…").replace(/\d/g, "#").slice(0, 300) : null);
const encabezados = (rows, i) => (i == null || !rows?.[i] ? null : rows[i].map((c) => leyendaAnonima(c)).slice(0, 30));
const contar = (lista, clave) => lista.reduce((o, x) => { const k = clave(x); if (k != null) o[k] = (o[k] || 0) + 1; return o; }, {});

/**
 * @param {{ version?: string, extracto?: object, mayor?: object, liquidaciones?: Array, fiscales?: Array,
 *           rec?: object, fiscal?: object, esqueleto?: object, leyendas?: boolean, errores?: string[] }} e
 */
export function diagnostico({ version = "", extracto: x, mayor: m, liquidaciones = [], fiscales = [], rec, fiscal, esqueleto, leyendas = false, errores = [] }) {
  const out = { fulgoria_diagnostico: 1, version, generado: new Date().toISOString().slice(0, 10) };
  if (x) out.extracto = {
    formato: x.tabla || "pdf", archivo: extension(x.name), banco: x.banco ? leyendaAnonima(x.banco) : null,
    error: errorAnonimo(x.error), movimientos: x.data?.movs?.length ?? null,
    lecturaVerificada: !!x.check?.globalOk, sinControl: !!x.check?.sinControl,
    plantilla: x.plantilla === "ia" ? "ia" : !!x.plantilla, ocr: !!x.pdf?.scanned, paginas: x.pdf?.pages?.length ?? null,
    segmentos: x.ext?.segments?.length ?? null, avisos: x.avisos?.length ?? 0,
    forma: x.rows ? formaDeFilas(x.rows) : null,
    ...(esqueleto ? { esqueleto } : {}),
  };
  if (m) out.mayor = {
    archivo: extension(m.name), error: errorAnonimo(m.error), registros: m.led?.movs?.length ?? null,
    saldoVerificado: m.led?.control?.ok ?? null, filasQueNoCierran: m.led?.control?.filasConError?.length ?? 0, avisos: m.led?.avisos?.length ?? 0,
    plantilla: !!m.plantilla, filaEncabezados: m.lectura?.headerRow ?? null, columnas: m.lectura?.map ? Object.keys(m.lectura.map) : null,
    encabezados: encabezados(m.rows, m.lectura?.headerRow), forma: formaDeFilas(m.rows),
  };
  if (liquidaciones.length) out.liquidaciones = liquidaciones.map((l) => ({
    archivo: extension(l.name), error: errorAnonimo(l.error), cantidad: l.data?.liquidaciones?.length ?? 0, verificadas: !!l.data?.control?.ok,
    plantilla: !!l.plantilla, columnas: l.data?.mapeo ? Object.keys(l.data.mapeo) : null, forma: formaDeFilas(l.rows, 8),
  }));
  if (fiscales.length) out.fiscales = fiscales.map((f) => ({
    archivo: extension(f.name), arcanum: !!f.arcanum, error: errorAnonimo(f.error), registros: f.data?.registros?.length ?? 0,
    plantilla: !!f.plantilla, columnas: f.data?.mapeo ? Object.keys(f.data.mapeo) : null, impuestos: contar(f.data?.registros || [], (r) => r.impuesto),
    encabezados: f.rows ? encabezados(f.rows, detectarColumnasFiscal(f.rows)?.headerRow) : null, forma: formaDeFilas(f.rows, 8),
  }));
  if (rec) {
    const banco = Object.values(rec.movimientos || {}).filter((v) => v.lado === "banco");
    out.conciliacion = {
      estado: rec.resumen?.estado ?? null, cierra: rec.diferenciaNoExplicada === 0,
      movimientosBanco: rec.resumen?.movimientosBanco ?? null, registrosLibros: Object.values(rec.movimientos || {}).filter((v) => v.lado === "libros").length,
      emparejados: contar(rec.matches || [], (p) => `${p.estrategia || "?"}:${p.certeza || "?"}`),
      pendientes: contar(rec.pendientes || [], (p) => p.tipo),
      clasificacion: contar(Object.values(rec.clasificacion || {}), (c) => c.tipo),
      arrastre: banco.filter((v) => v.arrastre).length,
      bandeja: (rec.bandeja || []).map((t) => `${t.clave}:${t.certeza}:${t.cantidad ?? 0}`),
    };
    if (leyendas) {
      // Solo lo que ninguna regla reconoció: la leyenda sin números, agrupada.
      const grupos = {};
      for (const v of banco) {
        if (rec.clasificacion?.[v.id]?.tipo !== "desconocido") continue;
        const k = `${v.cents < 0 ? "D" : "C"} ${leyendaAnonima(v.descripcion)}`;
        grupos[k] = (grupos[k] || 0) + 1;
      }
      out.leyendasNoReconocidas = Object.entries(grupos).sort((a, b) => b[1] - a[1]).slice(0, 100).map(([k, n]) => ({ leyenda: k.slice(2), signo: k[0], veces: n }));
    }
  }
  if (fiscal) out.fiscal = { coinciden: fiscal.coinciden.length, soloBanco: contar(fiscal.soloBanco, (b) => b.impuesto), soloRegistro: contar(fiscal.soloRegistro, (r) => r.impuesto), porTotal: fiscal.coincidenPorTotal };
  if (errores.length) out.errores = errores.slice(-10).map(errorAnonimo);
  return out;
}
