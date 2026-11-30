// Conciliación fiscal: las retenciones y percepciones que cobró el banco (lo que el clasificador
// reconoce en el extracto: SIRCREB, percepciones de IVA, IIBB y Ganancias, ley 25.413) contra lo
// que figura en los registros fiscales del contribuyente: Mis Retenciones de ARCA (a mano o vía
// ARCANUM) y las recaudaciones de SIRCREB.
//
// Lo que importa: lo que el banco cobró y NO figura (no se puede computar: hay que reclamarlo) y lo
// que figura y no está en el extracto (otra cuenta, otro período, o un error del agente).
import { parseMoneyCents } from "./money.js";
import { toISO, daysBetween } from "./dates.js";
import { normText } from "./text.js";

const normH = (s) => normText(String(s ?? "")).replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

export const IMPUESTOS = { IVA: "IVA", GANANCIAS: "Ganancias", IIBB: "Ingresos Brutos", LEY25413: "Ley 25.413 (débitos y créditos)", OTRO: "Otro" };
export const ROLES_FISCAL = { fecha: "Fecha de la retención/percepción", importe: "Importe retenido/percibido", impuesto: "Impuesto", regimen: "Régimen", tipo: "Retención o percepción", agente: "Agente (nombre)", agenteCuit: "CUIT del agente", certificado: "Nº de certificado", ignorar: "Ignorar" };
const SINONIMOS = {
  fecha: ["FECHA RETENCION PERCEPCION", "FECHA RETENCION", "FECHA PERCEPCION", "FECHA DE RETENCION", "FECHA DE PERCEPCION", "FECHA RET PERC", "FECHA DE LA OPERACION", "FECHA OPERACION", "FECHA", "FECHA RECAUDACION", "FECHA DE RECAUDACION", "FECHA ACREDITACION"],
  importe: ["IMPORTE RETENIDO PERCIBIDO", "IMPORTE RET PERC", "IMPORTE RETENIDO", "IMPORTE PERCIBIDO", "IMPORTE RETENCION", "IMPORTE PERCEPCION", "MONTO RETENIDO", "IMPORTE RECAUDADO", "MONTO RECAUDADO", "RECAUDACION", "IMPORTE", "MONTO"],
  impuesto: ["IMPUESTO", "DESCRIPCION IMPUESTO", "DESCRIPCION DEL IMPUESTO", "DESC IMPUESTO", "TRIBUTO"],
  regimen: ["REGIMEN", "DESCRIPCION REGIMEN", "DESCRIPCION DEL REGIMEN", "DESC REGIMEN", "CODIGO REGIMEN", "COD REGIMEN"],
  tipo: ["TIPO", "TIPO OPERACION", "TIPO DE OPERACION", "RETENCION PERCEPCION", "TIPO RETENCION PERCEPCION"],
  agente: ["DENOMINACION AGENTE", "DENOMINACION DEL AGENTE", "AGENTE", "RAZON SOCIAL AGENTE", "AGENTE DE RETENCION", "ENTIDAD", "BANCO", "ENTIDAD FINANCIERA"],
  agenteCuit: ["CUIT AGENTE", "CUIT DEL AGENTE", "CUIT AGENTE RETENCION", "CUIT ENTIDAD", "CUIT AGENTE DE RETENCION"],
  certificado: ["NUMERO CERTIFICADO", "NRO CERTIFICADO", "N CERTIFICADO", "CERTIFICADO", "NUMERO DE CERTIFICADO", "NRO DE CERTIFICADO"],
};

// Códigos de impuesto de ARCA (los de Mis Retenciones). La API de Mis Retenciones manda solo el
// código: 767 (SICORE) es IVA aunque su descripción no lo diga.
const POR_CODIGO = { 30: "IVA", 216: "IVA", 767: "IVA", 10: "GANANCIAS", 11: "GANANCIAS", 217: "GANANCIAS", 218: "GANANCIAS", 787: "GANANCIAS" };
/** Lo que cada registro permite controlar: Mis Retenciones no informa IIBB ni la ley 25.413. */
const CUBRE = { arca: ["IVA", "GANANCIAS", "OTRO"], sircreb: ["IIBB"] };

/** Impuesto a partir de un texto (descripción del impuesto o del régimen, o el código de ARCA). */
export function impuestoDe(texto) {
  const cod = String(texto ?? "").trim().match(/^(\d{1,4})(?:\s*[-–:]|\s*$)/);
  if (cod && POR_CODIGO[Number(cod[1])]) return POR_CODIGO[Number(cod[1])];
  const t = normText(String(texto || ""));
  if (/25\.?413|DEBITOS? Y CREDITOS|CREDITOS? Y DEBITOS|IMP(UESTO)? S(OBRE)? (LOS )?(DEB|CRED)/.test(t)) return "LEY25413";
  if (/SIRCREB|INGRESOS BRUTOS|\bIIBB\b|\bI\.?B\.?\b|CONVENIO MULTILATERAL|RECAUDACION BANCARIA/.test(t)) return "IIBB";
  if (/GANANCIA/.test(t) || /^(10|11|217)$/.test(t)) return "GANANCIAS";
  if (/\bIVA\b|VALOR AGREGADO/.test(t) || /^(30|767)$/.test(t)) return "IVA";
  return "OTRO";
}
/** Lo que el clasificador del extracto reconoce → (impuesto, tipo). */
const DESDE_BANCO = {
  retencion_iibb: ["IIBB", "retencion"], percepcion_iibb: ["IIBB", "percepcion"], percepcion_iva: ["IVA", "percepcion"],
  percepcion_ganancias: ["GANANCIAS", "percepcion"], impuesto_25413: ["LEY25413", "percepcion"],
};

/** Columnas de un archivo de retenciones/percepciones → { headerRow, map } o null. */
export function detectarColumnasFiscal(rows) {
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const map = {};
    rows[r].forEach((cell, i) => { const h = normH(cell); for (const [rol, syns] of Object.entries(SINONIMOS)) if (map[rol] == null && syns.includes(h)) { map[rol] = i; break; } });
    // Hace falta fecha, importe y algo que diga que es fiscal (impuesto, régimen, agente o certificado).
    if (map.fecha != null && map.importe != null && (map.impuesto != null || map.regimen != null || map.agenteCuit != null || map.certificado != null)) return { headerRow: r, map };
  }
  return null;
}

/**
 * Registros fiscales (Mis Retenciones, SIRCREB…) → [{ id, fecha, cents, impuesto, tipo, agente, certificado, regimen }].
 * @param {{ origen?: string, impuestoPorDefecto?: string }} opts origen: "arca" | "sircreb" (SIRCREB es siempre IIBB)
 */
export function leerRegistrosFiscales(rows, { headerRow, map, doc, origen = "arca", impuestoPorDefecto, signoTalCual = false } = {}) {
  if (!map) {
    const det = detectarColumnasFiscal(rows);
    if (!det) throw new Error("No reconocí las columnas (fecha, importe e impuesto, régimen, agente o certificado). Indicalas una vez y queda guardado.");
    ({ headerRow, map } = det);
  }
  const titulo = normText(rows.slice(0, headerRow).map((r) => r.join(" ")).join(" ") + " " + (doc || ""));
  const porDefecto = impuestoPorDefecto || (origen === "sircreb" || /SIRCREB/.test(titulo) ? "IIBB" : null);
  const val = (r, k) => (map[k] != null ? String(r[map[k]] ?? "").trim() : "");
  const out = [], avisos = [];
  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r.some((c) => String(c || "").trim())) continue;
    const fecha = toISO(val(r, "fecha")), c = parseMoneyCents(val(r, "importe"));
    if (!fecha || !c) { if (/TOTAL/.test(normText(r.join(" ")))) continue; if (c) avisos.push(`Fila ${i + 1} sin fecha: ignorada.`); continue; }
    const imp = porDefecto || impuestoDe(`${val(r, "impuesto")} ${val(r, "regimen")}`);
    const tipoT = normText(`${val(r, "tipo")} ${val(r, "regimen")} ${val(r, "impuesto")}`);
    out.push({
      id: "F" + (out.length + 1), fecha, cents: c, impuesto: imp, fuente: porDefecto === "IIBB" ? "sircreb" : "arca",
      tipo: /PERCEP/.test(tipoT) ? "percepcion" : /RETEN|SIRCREB|RECAUD/.test(tipoT) || imp === "IIBB" ? "retencion" : "percepcion",
      agente: val(r, "agente"), agenteCuit: val(r, "agenteCuit").replace(/\D/g, ""), certificado: val(r, "certificado"), regimen: val(r, "regimen"),
      evidencia: { doc, row: i + 1 },
    });
  }
  // Una anulación viene en negativo y resta. Si TODO el archivo viene en negativo, es la forma de
  // mostrar del reporte (débitos): se dan vuelta. Lo que trajo ARCANUM va siempre tal cual.
  if (!signoTalCual && out.length && out.every((r) => r.cents < 0)) for (const r of out) r.cents = -r.cents;
  return { registros: out, avisos, mapeo: map };
}

/**
 * Cruce. Primero partida por partida (mismo impuesto, mismo importe, hasta 5 días); lo que queda se
 * compara por impuesto y mes (algunos agentes informan un total mensual).
 * @param {{ banco: Array, clasificacion: Record<string,{tipo:string}>, registros: Array, cfg?: object, periodo?: {desde,hasta} }} p
 */
export function conciliarFiscal({ banco, clasificacion, registros, cfg, periodo }) {
  const pac = cfg?.cliente?.pagoACuenta25413 ?? 33;
  const enPeriodo = (f) => !periodo || ((!periodo.desde || f >= periodo.desde) && (!periodo.hasta || f <= periodo.hasta));
  const delBanco = banco.map((m) => ({ m, x: DESDE_BANCO[clasificacion[m.id]?.tipo] })).filter((o) => o.x && enPeriodo(o.m.fecha))
    // El banco cobra con signo negativo; una devolución (positiva) resta.
    .map(({ m, x }) => ({ id: m.id, fecha: m.fecha, cents: Math.abs(m.cents), impuesto: x[0], tipo: x[1], descripcion: m.descripcion, signo: m.cents < 0 ? 1 : -1, evidencia: m.evidencia }));
  const regs = registros.filter((r) => enPeriodo(r.fecha));
  // Qué impuestos se pueden controlar con lo cargado: Mis Retenciones no informa Ingresos Brutos ni la
  // ley 25.413. Lo que el banco cobró de un impuesto sin registro no es "no informado": no se controló.
  const cubiertos = new Set(regs.map((r) => r.impuesto));
  for (const r of regs) for (const k of CUBRE[r.fuente || "arca"] || []) cubiertos.add(k);
  const usadosR = new Set(), coinciden = [];
  for (const b of delBanco) {
    // Ley 25.413: Mis Retenciones puede informar el total o solo la parte computable como pago a cuenta.
    const objetivos = b.impuesto === "LEY25413" ? [b.cents, Math.round((b.cents * pac) / 100)] : [b.cents];
    const r = regs.filter((x) => !usadosR.has(x.id) && x.impuesto === b.impuesto && objetivos.some((o) => Math.abs(o - x.cents) <= 1) && Math.abs(daysBetween(x.fecha, b.fecha) ?? 99) <= 5)
      .sort((a, c) => Math.abs(daysBetween(a.fecha, b.fecha)) - Math.abs(daysBetween(c.fecha, b.fecha)))[0];
    if (r) { usadosR.add(r.id); coinciden.push({ banco: b, registro: r }); }
  }
  const usadosB = new Set(coinciden.map((c) => c.banco.id));
  const sinControl = delBanco.filter((b) => !cubiertos.has(b.impuesto));
  const soloBanco = delBanco.filter((b) => !usadosB.has(b.id) && cubiertos.has(b.impuesto));
  // Mis Retenciones trae todo lo informado: también lo que retuvo un cliente al pagar o percibió un
  // proveedor en una factura, que nunca pasa por el banco. Contra el extracto solo se cruza lo de
  // agentes que son bancos: los que coincidieron con un débito o se llaman "banco". Si no se puede
  // saber, las retenciones van aparte (el banco percibe; retiene SIRCREB, que es otro registro).
  const agentesBanco = new Set(coinciden.map((c) => c.registro.agenteCuit).filter(Boolean));
  const esDelBanco = (r) => r.fuente === "sircreb" || r.impuesto === "IIBB" || r.impuesto === "LEY25413" || (r.agenteCuit && agentesBanco.has(r.agenteCuit)) || /\bB(AN)?CO\b|BANK|BANCARI/.test(normText(r.agente || ""))
    || (!agentesBanco.size && r.tipo !== "retencion");
  const libresR0 = regs.filter((r) => !usadosR.has(r.id));
  const soloRegistro = libresR0.filter(esDelBanco), otrosAgentes = libresR0.filter((r) => !esDelBanco(r));
  // Por impuesto: totales (un agente que informa el total del mes concilia acá).
  const porImpuesto = {};
  for (const k of new Set([...delBanco.map((b) => b.impuesto), ...regs.map((r) => r.impuesto)])) {
    const banco = delBanco.filter((b) => b.impuesto === k).reduce((s, b) => s + b.signo * b.cents, 0);
    const registro = regs.filter((r) => r.impuesto === k && !otrosAgentes.includes(r)).reduce((s, r) => s + r.cents, 0);
    const libresB = soloBanco.filter((b) => b.impuesto === k).reduce((s, b) => s + b.signo * b.cents, 0);
    const libresR = soloRegistro.filter((r) => r.impuesto === k).reduce((s, r) => s + r.cents, 0);
    // La diferencia es lo que no se explicó (en ley 25.413 ARCA puede informar solo el 33% computable).
    if (!banco && !registro && !libresB && !libresR) continue; // solo de otros agentes: nada que cruzar
    const sinRegistro = !cubiertos.has(k);
    porImpuesto[k] = { nombre: IMPUESTOS[k], banco, registro, diferencia: sinRegistro ? 0 : libresB - libresR, totalCoincide: !sinRegistro && libresB !== 0 && libresB === libresR, sinRegistro };
  }
  // Si el total del mes coincide, lo "suelto" de ese impuesto no es un problema: va como coincidencia por total.
  const porTotal = new Set(Object.entries(porImpuesto).filter(([, v]) => v.totalCoincide).map(([k]) => k));
  return {
    coinciden, porImpuesto,
    soloBanco: soloBanco.filter((b) => !porTotal.has(b.impuesto)),
    soloRegistro: soloRegistro.filter((r) => !porTotal.has(r.impuesto)),
    coincidenPorTotal: [...porTotal],
    sinControl, // cobrado por el banco, sin registro con qué controlarlo (p. ej. IIBB sin SIRCREB)
    otrosAgentes, // informado por agentes que no son el banco (clientes, proveedores): no se cruza con el extracto
    ok: soloBanco.every((b) => porTotal.has(b.impuesto)) && soloRegistro.every((r) => porTotal.has(r.impuesto)),
  };
}

/** Columnas indicadas a mano → plantilla (solo nombres de encabezados, ningún dato). */
export function crearPlantillaFiscal({ nombre, rows, headerRow, map, origen = "arca" }) {
  const enc = rows[headerRow] || [];
  const mapeo = {};
  for (const [rol, i] of Object.entries(map)) if (i != null && i >= 0 && ROLES_FISCAL[rol] && rol !== "ignorar") mapeo[rol] = String(enc[i] ?? "");
  if (mapeo.fecha == null || mapeo.importe == null) throw new Error("Hacen falta al menos la fecha y el importe.");
  return { fulgoria_plantilla_fiscal: 1, nombre: String(nombre || "Retenciones").slice(0, 60), origen: origen === "sircreb" ? "sircreb" : "arca", mapeo };
}
export function reconocerPlantillaFiscal(rows, plantillas = []) {
  for (const tpl of plantillas.filter((t) => t?.fulgoria_plantilla_fiscal)) {
    for (let r = 0; r < Math.min(rows.length, 40); r++) {
      const cells = rows[r].map(normH), map = {};
      if (Object.entries(tpl.mapeo).every(([rol, nombre]) => { const i = cells.indexOf(normH(nombre)); if (i < 0) return false; map[rol] = i; return true; })) return { plantilla: tpl, headerRow: r, map };
    }
  }
  return null;
}

/**
 * Respuesta de ARCANUM (GET /api/mis-retenciones/{cuit}) → registros. Se acepta la forma
 * { retenciones: [...] } o un arreglo, con los campos con nombres de ARCA o en camelCase.
 */
export function registrosDeArcanum(body) {
  const lista = Array.isArray(body) ? body : body?.retenciones || body?.items || body?.data || [];
  const pick = (o, ...ks) => { for (const k of ks) if (o?.[k] != null && o[k] !== "") return o[k]; return ""; };
  const out = [];
  for (const o of lista) {
    const fecha = toISO(String(pick(o, "fecha", "fechaRetencion", "fechaRetencionPercepcion", "fecha_retencion")));
    const imp = pick(o, "importe", "importeRetenido", "importeRetenidoPercibido", "monto");
    const cents = typeof imp === "number" ? Math.round(imp * 100) : parseMoneyCents(String(imp));
    if (!fecha || !cents) continue;
    const impT = `${pick(o, "impuesto", "descripcionImpuesto", "codigoImpuesto")} ${pick(o, "regimen", "descripcionRegimen", "codigoRegimen")}`;
    const tipoT = normText(`${pick(o, "tipo", "tipoOperacion", "descripcionOperacion")} ${impT}`);
    const codigo = Number(pick(o, "codigoImpuesto", "impuestoRetenido"));
    const impuesto = POR_CODIGO[codigo] || impuestoDe(String(pick(o, "impuesto", "descripcionImpuesto")) || impT);
    out.push({
      // El signo va tal cual: una anulación (negativa) resta.
      id: "A" + (out.length + 1), fecha, cents, impuesto, fuente: "arca",
      tipo: /PERCEP/.test(tipoT) ? "percepcion" : /RETEN/.test(tipoT) || impuesto === "IIBB" ? "retencion" : "percepcion",
      agente: String(pick(o, "agente", "denominacionAgente", "razonSocialAgente")).slice(0, 80), agenteCuit: String(pick(o, "cuitAgente", "agenteCuit", "cuitAgenteRetencion")).replace(/\D/g, ""),
      certificado: String(pick(o, "certificado", "numeroCertificado")).slice(0, 30), regimen: String(pick(o, "regimen", "descripcionRegimen")).slice(0, 80),
      evidencia: { doc: "ARCA (vía ARCANUM)" },
    });
  }
  return out;
}
