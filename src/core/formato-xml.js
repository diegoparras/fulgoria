// Formatos de asientos en XML, aprendidos de un ejemplo (como los de planilla o texto).
//
// Del ejemplo se deduce la estructura: qué elemento se repite por asiento, cuál por línea (cuenta e
// importe), y qué campos lleva cada uno (atributos o elementos hoja). Esos campos se pasan como una
// tabla a aprenderFormato (formato-asientos.js), que reconoce fechas, importes, cuentas y numeración
// igual que en una planilla. Para generar, se reproduce el mismo XML (declaración, raíz, sangría) con
// un asiento por elemento y una línea por elemento.
//
// Lo que no es un campo del asiento ni de la línea (por ejemplo, <Empresa>001</Empresa> en la raíz)
// queda fijo en el molde y se muestra antes de guardar. Las fechas sueltas fuera de los asientos
// (una "fecha de exportación") se reemplazan por la fecha del día.
//
// Lector propio y chico: sin DTD ni entidades externas (un DOCTYPE se rechaza), así no hay XXE.

// ---------------------------------------------------------------- leer
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const desescapar = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m);
export const escaparXml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Texto XML → { decl, raiz: { nombre, attrs: [[k, v]], hijos: [], texto } }. */
export function parsearXml(texto) {
  let i = 0, decl = null;
  const src = String(texto).replace(/^﻿/, "");
  const pila = [], err = (m) => { throw new Error(`El XML no se puede leer: ${m}.`); };
  let raiz = null;
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    const trozo = lt < 0 ? src.slice(i) : src.slice(i, lt);
    if (pila.length && trozo) pila[pila.length - 1].texto += desescapar(trozo);
    else if (!pila.length && trozo.trim()) err("hay texto fuera del elemento raíz");
    if (lt < 0) break;
    if (src.startsWith("<?", lt)) {
      const fin = src.indexOf("?>", lt); if (fin < 0) err("instrucción sin cerrar");
      if (/^<\?xml\s/i.test(src.slice(lt, lt + 6)) && !decl) decl = src.slice(lt, fin + 2);
      i = fin + 2; continue;
    }
    if (src.startsWith("<!--", lt)) { const fin = src.indexOf("-->", lt); if (fin < 0) err("comentario sin cerrar"); i = fin + 3; continue; }
    if (src.startsWith("<![CDATA[", lt)) {
      const fin = src.indexOf("]]>", lt); if (fin < 0) err("CDATA sin cerrar");
      if (pila.length) pila[pila.length - 1].texto += src.slice(lt + 9, fin);
      i = fin + 3; continue;
    }
    if (src.startsWith("<!", lt)) err("no se aceptan DOCTYPE ni declaraciones");
    const fin = src.indexOf(">", lt); if (fin < 0) err("etiqueta sin cerrar");
    const tag = src.slice(lt + 1, fin);
    i = fin + 1;
    if (tag.startsWith("/")) {
      const nombre = tag.slice(1).trim(), n = pila.pop();
      if (!n || n.nombre !== nombre) err(`se cierra <${nombre}> sin abrirlo`);
      continue;
    }
    const auto = tag.endsWith("/");
    const m = (auto ? tag.slice(0, -1) : tag).match(/^([^\s/>]+)([\s\S]*)$/);
    if (!m) err("etiqueta vacía");
    const attrs = [];
    for (const a of m[2].matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs.push([a[1], desescapar(a[3] ?? a[4])]);
    const nodo = { nombre: m[1], attrs, hijos: [], texto: "", ...(auto ? { auto: true } : {}) };
    if (pila.length) pila[pila.length - 1].hijos.push(nodo);
    else if (raiz) err("hay más de un elemento raíz"); else raiz = nodo;
    if (!auto) pila.push(nodo);
  }
  if (pila.length) err(`falta cerrar <${pila[pila.length - 1].nombre}>`);
  if (!raiz) err("no tiene elementos");
  return { decl, raiz };
}

// ---------------------------------------------------------------- entender la estructura
const esHoja = (n) => !n.hijos.length;
const NUM = /^-?\d+([.,]\d{1,4})?$/;
const FECHA = /^(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{8})(T[\d:.]+Z?)?$/;

/** Campos de un elemento: atributos y hojas (también dentro de hijos que no se repiten), sin `excluir`. */
function campos(n, excluir, prefijo = "") {
  const out = n.attrs.map(([k, v]) => ({ clave: `${prefijo}@${k}`, valor: v }));
  const cuenta = {};
  for (const h of n.hijos) cuenta[h.nombre] = (cuenta[h.nombre] || 0) + 1;
  for (const h of n.hijos) {
    if (excluir?.has(h)) continue;
    if (esHoja(h)) { if (cuenta[h.nombre] === 1) out.push({ clave: `${prefijo}${h.nombre}`, valor: h.texto.trim() }); out.push(...h.attrs.map(([k, v]) => ({ clave: `${prefijo}${h.nombre}@${k}`, valor: v }))); }
    else if (cuenta[h.nombre] === 1) out.push(...campos(h, excluir, `${prefijo}${h.nombre}/`));
  }
  return out;
}
function recorrer(n, f, padre = null, prof = 0) { f(n, padre, prof); for (const h of n.hijos) recorrer(h, f, n, prof + 1); }

/**
 * Del árbol del ejemplo: el elemento que es la línea (se repite y tiene un importe) y el que es el
 * asiento (el ancestro más cercano, que no sea la raíz, con campos propios). Sin asiento: líneas sueltas.
 */
export function estructuraXml(raiz) {
  const porNombre = new Map(), padres = new Map();
  recorrer(raiz, (n, p) => { padres.set(n, p); if (p) { const k = n.nombre; if (!porNombre.has(k)) porNombre.set(k, []); porNombre.get(k).push(n); } });
  let mejor = null;
  for (const [nombre, nodos] of porNombre) {
    if (nodos.length < 2) continue;
    const vals = nodos.flatMap((n) => campos(n, null).map((c) => c.valor));
    const importes = vals.filter((v) => NUM.test(v) && /[.,]\d{2}$|^\d+$/.test(v)).length;
    if (!importes) continue;
    // Preferir el más profundo con importes (la línea, no el asiento que también los "contiene").
    const prof = nodos.reduce((s, n) => { let d = 0, x = n; while ((x = padres.get(x))) d++; return s + d; }, 0) / nodos.length;
    const puntaje = prof * 1000 + nodos.length;
    if (!mejor || puntaje > mejor.puntaje) mejor = { nombre, nodos, puntaje };
  }
  if (!mejor) throw new Error("No encontré en el XML un elemento que se repita con un importe (una línea de asiento).");
  const lineas = mejor.nodos;
  // Asiento: subiendo desde la línea, el primer ancestro (no raíz) con campos propios fuera de las líneas.
  let asiento = null;
  for (let x = padres.get(lineas[0]); x && x !== raiz; x = padres.get(x)) {
    const delMismoTipo = porNombre.get(x.nombre) || [x];
    if (delMismoTipo.some((a) => campos(a, new Set(lineas)).some((c) => c.valor !== "" || c.clave.includes("@")))) { asiento = x.nombre; break; }
  }
  return { linea: mejor.nombre, asiento };
}

/**
 * Lee un ejemplo XML → el mismo "ej" que leerEjemplo (filas para aprenderFormato) + el molde.
 * @param {string} texto
 */
export function leerEjemploXml(texto, base = {}) {
  const { decl, raiz } = parsearXml(texto);
  const { linea, asiento } = estructuraXml(raiz);
  const nodosA = [], nodosL = [];
  recorrer(raiz, (n) => { if (n.nombre === asiento && n !== raiz) nodosA.push(n); if (n.nombre === linea) nodosL.push(n); });
  const setL = new Set(nodosL);
  // Claves en el orden en que aparecen (unión de todos los asientos y todas las líneas).
  const orden = (lista) => { const ks = []; for (const x of lista) for (const c of x) if (!ks.includes(c.clave)) ks.push(c.clave); return ks; };
  // En un asiento, sus campos son los que no están dentro de las líneas.
  const camposA = nodosA.map((a) => campos(a, setL));
  const camposL = nodosL.map((l) => campos(l, null));
  const clavesA = orden(camposA), clavesL = orden(camposL);
  const titulo = (k) => k.split(/[/@]/).filter(Boolean).pop().replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ");
  const rows = [[...clavesA.map(titulo), ...clavesL.map(titulo)]];
  const fila = (cs, claves, antes, despues) => { const m = new Map(cs.map((c) => [c.clave, c.valor])); return [...Array(antes).fill(""), ...claves.map((k) => m.get(k) ?? ""), ...Array(despues).fill("")]; };
  if (asiento) {
    nodosA.forEach((a, k) => {
      rows.push(fila(camposA[k], clavesA, 0, clavesL.length));
      for (const l of nodosL.filter((x) => contiene(a, x))) rows.push(fila(campos(l, null), clavesL, clavesA.length, 0));
    });
  } else for (const cs of camposL) rows.push(fila(cs, clavesL, 0, 0));
  return {
    // La codificación es la que declara el XML (sin declaración, UTF-8: es la norma).
    archivo: { ...base, codificacion: /encoding\s*=\s*["'](iso-8859-1|latin-?1|windows-1252|cp1252)["']/i.test(decl || "") ? "latin1" : "utf-8", tipo: "xml", ext: base.ext || "xml", molde: molde(raiz, { asiento, linea }), decl, sangria: sangria(texto), claves: [...clavesA, ...clavesL], nivel: [...clavesA.map(() => "asiento"), ...clavesL.map(() => "linea")], estructuraXml: { asiento, linea } },
    rows, tipos: null, vacias: [],
  };
}
function contiene(a, x) { let hit = false; recorrer(a, (n) => { if (n === x) hit = true; }); return hit; }
function sangria(texto) {
  const m = String(texto).match(/>\r?\n([ \t]+)</);
  return { eol: /\r\n/.test(texto) ? "\r\n" : "\n", paso: m ? m[1] : "", bonito: /\n\s*</.test(texto) };
}

/**
 * El molde: el árbol con UN asiento y UNA línea (marcados para repetirse) y sin los valores del
 * ejemplo en sus campos. Lo de afuera queda como está (fijo), salvo fechas sueltas → fecha del día.
 */
function molde(raiz, { asiento, linea }) {
  const objetivo = asiento || linea;
  const conv = (n, dentro) => {
    const m = { ...(n.auto ? { auto: 1 } : {}), n: n.nombre, a: n.attrs.map(([k, v]) => [k, dentro ? null : FECHA.test(v.trim()) ? { hoy: patronDe(v.trim()) } : v]), h: [], t: null };
    if (n.nombre === asiento) m.repetir = "asiento";
    if (n.nombre === linea) m.repetir = "linea";
    const vistos = new Set();
    for (const h of n.hijos) {
      // De lo que se repite (asientos o líneas) queda uno solo como modelo.
      if ((h.nombre === objetivo || h.nombre === linea) && vistos.has(h.nombre)) continue;
      vistos.add(h.nombre);
      m.h.push(conv(h, dentro || h.nombre === objetivo || h.nombre === linea));
    }
    if (esHoja(n)) { const t = n.texto.trim(); m.t = dentro ? null : FECHA.test(t) ? { hoy: patronDe(t) } : t; }
    return m;
  };
  return conv(raiz, false);
}
function patronDe(v) {
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return "AAAA-MM-DD";
  if (/^\d{8}$/.test(v)) return "AAAAMMDD";
  return "DD/MM/AAAA";
}

/** Valores fijos que quedan en el molde fuera de los asientos (para mostrarlos antes de guardar). */
export function fijosDelMolde(m, ruta = "") {
  const out = [], aqui = ruta ? `${ruta}/${m.n}` : m.n;
  if (m.repetir) return out;
  for (const [k, v] of m.a) if (typeof v === "string" && v) out.push(`${aqui}@${k} = ${v}`);
  if (typeof m.t === "string" && m.t) out.push(`${aqui} = ${m.t}`);
  for (const h of m.h) out.push(...fijosDelMolde(h, aqui));
  return out;
}

// ---------------------------------------------------------------- generar
/**
 * @param {object} a formato.archivo (tipo xml)
 * @param {Array<{cab: any[], lineas: any[][]}>} asientos valores por columna (en el orden de a.claves)
 * @param {(v:any)=>string} txt convierte un valor a texto
 */
export function generarXml(a, asientos, txt, hoy = new Date().toISOString().slice(0, 10)) {
  const { eol, paso, bonito } = a.sangria || { eol: "\n", paso: "  ", bonito: true };
  const fechaHoy = (p) => (p === "AAAAMMDD" ? hoy.replace(/-/g, "") : p === "AAAA-MM-DD" ? hoy : hoy.split("-").reverse().join("/"));
  const de = (vals, clave) => { const i = a.claves.indexOf(clave); return i < 0 || !vals ? "" : txt(vals[i]); };
  const fijo = (v) => (v && typeof v === "object" ? fechaHoy(v.hoy) : v ?? "");
  const out = [];
  if (a.decl) out.push(a.decl);
  // c: null fuera de los asientos (todo sale del molde); dentro, { vals, as, P (prefijo de los hijos),
  // attrBase (prefijo de los atributos de este nodo), texto (clave del texto de este nodo) }.
  const emitir = (m, prof, c) => {
    if (m.repetir === "asiento" && !c) { for (const as of asientos) emitir({ ...m, repetir: null }, prof, { vals: as.cab, as, P: "", attrBase: "" }); return; }
    if (m.repetir === "linea") {
      const lista = c?.as ? c.as.lineas : asientos.flatMap((x) => x.lineas);
      for (const vals of lista) emitir({ ...m, repetir: null }, prof, { vals, as: c?.as, P: "", attrBase: "" });
      return;
    }
    const ind = bonito ? paso.repeat(prof) : "";
    const attrs = m.a.map(([k, v]) => ` ${k}="${escaparXml(c ? de(c.vals, `${c.attrBase}@${k}`) : fijo(v))}"`).join("");
    if (!m.h.length) {
      const t = c ? (m.auto ? "" : de(c.vals, c.texto)) : fijo(m.t);
      out.push(m.auto && !t ? `${ind}<${m.n}${attrs}/>` : `${ind}<${m.n}${attrs}>${escaparXml(t)}</${m.n}>`);
      return;
    }
    out.push(`${ind}<${m.n}${attrs}>`);
    for (const h of m.h) {
      if (!c || h.repetir) emitir(h, prof + 1, h.repetir ? c : null);
      else if (!h.h.length) emitir(h, prof + 1, { ...c, attrBase: `${c.P}${h.n}`, texto: `${c.P}${h.n}` });
      else emitir(h, prof + 1, { ...c, P: `${c.P}${h.n}/`, attrBase: `${c.P}${h.n}/` });
    }
    out.push(`${ind}</${m.n}>`);
  };
  emitir(a.molde, 0, null);
  return out.join(bonito ? eol : "") + (bonito ? eol : "");
}
