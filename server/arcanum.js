// Conexión con ARCANUM (la pasarela del estudio a ARCA). Fulgoria le pide las retenciones y
// percepciones que ARCA tiene informadas para un CUIT (Mis Retenciones) y las cruza contra lo que el
// banco cobró. Todo es lectura: nunca se presenta ni se modifica nada en ARCA.
//
// Configuración (el admin desde Conciliar → Ajustes → ARCANUM, o el .env):
//   ARCANUM_URL       p. ej. https://arcanum.tu-estudio.com
//   ARCANUM_API_KEY   una clave de ARCANUM con permiso de lectura (va en X-API-Key)
//   ARCANUM_CUIT      CUIT representante (el del estudio, el que tiene la delegación en ARCA)
//
// Contrato del endpoint (docs/ARCANUM.md):
//   GET {url}/api/mis-retenciones/{cuit}?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&cuit={representante}
//   → { retenciones: [{ fecha, impuesto, regimen, tipo, importe, cuitAgente, agente, certificado }] }
"use strict";

const TIMEOUT_MS = 90_000; // ARCA a veces tarda; la receta de ARCANUM puede necesitar un rato
const MAX_BYTES = 5 * 1024 * 1024;
const CUIT_RE = /^\d{11}$/;
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

const soloDigitos = (s) => String(s ?? "").replace(/\D/g, "");
/** CUIT con dígito verificador válido. */
function cuitValido(c) {
  const s = soloDigitos(c);
  if (!CUIT_RE.test(s)) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = w.reduce((a, k, i) => a + k * Number(s[i]), 0);
  let dv = 11 - (sum % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) dv = 9;
  return dv === Number(s[10]);
}
function urlValida(u) {
  try {
    const x = new URL(String(u || "").trim());
    if (!["https:", "http:"].includes(x.protocol) || x.username || x.password) return null;
    return x.origin + x.pathname.replace(/\/+$/, "");
  } catch { return null; }
}

function crearArcanum(persistencia, env = process.env) {
  const p = persistencia;
  const desdeEnv = () => (env.ARCANUM_URL ? { url: urlValida(env.ARCANUM_URL), representante: soloDigitos(env.ARCANUM_CUIT), apiKey: env.ARCANUM_API_KEY || "", origen: "env" } : null);
  /** La config en uso: la del panel (si hay) o la del .env. */
  function actual() {
    const g = p?.ajuste("arcanum");
    if (g?.url) return { url: g.url, representante: g.representante || "", apiKey: g.claveCifrada ? p.descifrarSecreto(g.claveCifrada) : env.ARCANUM_API_KEY || "", claveFin: g.claveFin || null, origen: "panel" };
    return desdeEnv();
  }
  function vista() {
    const a = actual();
    return {
      disponible: !!(a?.url && a.apiKey),
      origen: a?.origen || "ninguno",
      url: a?.url || "",
      representante: a?.representante || "",
      clave: a?.claveFin ? `…${a.claveFin}` : a?.apiKey ? "la del .env" : null,
      puedeGuardarClave: !!p?.puedeGuardarSecretos,
    };
  }
  async function pedir(cfg, ruta, { autenticado = true } = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(cfg.url + ruta, { headers: { accept: "application/json", ...(autenticado ? { "x-api-key": cfg.apiKey } : {}) }, signal: ctrl.signal, redirect: "error" });
      const largo = Number(r.headers.get("content-length") || 0);
      if (largo > MAX_BYTES) throw Object.assign(new Error("ARCANUM devolvió una respuesta demasiado grande."), { status: 502 });
      const texto = await r.text();
      if (texto.length > MAX_BYTES) throw Object.assign(new Error("ARCANUM devolvió una respuesta demasiado grande."), { status: 502 });
      let body = null;
      try { body = texto ? JSON.parse(texto) : null; } catch { /* no es JSON */ }
      return { status: r.status, body };
    } catch (e) {
      if (e.status) throw e;
      throw Object.assign(new Error(e.name === "AbortError" ? "ARCANUM no respondió a tiempo." : `No se pudo conectar con ARCANUM (${cfg.url}).`), { status: 502 });
    } finally { clearTimeout(t); }
  }
  const err = (status, m) => Object.assign(new Error(m), { status });
  function mensajeDe(status, body) {
    const m = typeof body?.error === "string" ? body.error : typeof body?.message === "string" ? body.message : typeof body?.mensaje === "string" ? body.mensaje : "";
    if (status === 401 || status === 403) return "ARCANUM rechazó la clave (o no tiene permiso para este CUIT).";
    if (status === 404) return "Esta versión de ARCANUM todavía no ofrece Mis Retenciones. Mientras tanto, exportá el archivo desde ARCA y subilo.";
    return `ARCANUM respondió ${status}${m ? `: ${m.slice(0, 200)}` : ""}.`;
  }
  return {
    vista,
    disponible: () => vista().disponible,
    /** Valida lo pedido por el admin y devuelve lo que se guarda (la clave nueva, cifrada). */
    armar(b = {}, previa = p?.ajuste("arcanum")) {
      const url = urlValida(b.url);
      if (!url) throw err(400, "La dirección de ARCANUM tiene que ser http(s)://…");
      const representante = soloDigitos(b.representante);
      if (representante && !cuitValido(representante)) throw err(400, "El CUIT representante no es válido.");
      const nueva = typeof b.apiKey === "string" ? b.apiKey.trim().slice(0, 500) : "";
      let claveCifrada = previa?.claveCifrada || null, claveFin = previa?.claveFin || null;
      if (nueva) {
        if (!p.puedeGuardarSecretos) throw err(409, "Para guardar una clave de API hace falta DOCS_CLAVE en el servidor.");
        claveCifrada = p.cifrarSecreto(nueva); claveFin = nueva.slice(-4);
      }
      if (!claveCifrada && !env.ARCANUM_API_KEY) throw err(400, "Falta la clave de API de ARCANUM.");
      return { guardar: { url, representante, claveCifrada, claveFin }, apiKey: nueva || (claveCifrada ? p.descifrarSecreto(claveCifrada) : env.ARCANUM_API_KEY) };
    },
    /** Probar con lo del formulario (antes de guardar) o con lo guardado. */
    async probar(cfg = actual()) {
      if (!cfg?.url) throw err(400, "ARCANUM no está configurado.");
      const h = await pedir(cfg, "/api/health", { autenticado: false });
      if (h.status !== 200) throw err(502, `ARCANUM no respondió bien en ${cfg.url}/api/health (${h.status}).`);
      return { ok: true, version: typeof h.body?.version === "string" ? h.body.version.slice(0, 40) : null };
    },
    /** Retenciones y percepciones de un CUIT en un rango de fechas, tal como las devuelve ARCANUM. */
    async misRetenciones({ cuit, desde, hasta }) {
      const cfg = actual();
      if (!cfg?.url || !cfg.apiKey) throw err(409, "ARCANUM no está configurado: el admin lo configura en Conciliar → Ajustes → ARCANUM.");
      const c = soloDigitos(cuit);
      if (!cuitValido(c)) throw err(400, "El cliente no tiene un CUIT válido: cargalo en los datos del cliente.");
      if (!FECHA_RE.test(desde || "") || !FECHA_RE.test(hasta || "")) throw err(400, "Fechas inválidas.");
      const qs = new URLSearchParams({ desde, hasta, ...(cfg.representante ? { cuit: cfg.representante } : {}) });
      const r = await pedir(cfg, `/api/mis-retenciones/${c}?${qs}`);
      if (r.status !== 200) throw err(r.status === 404 ? 404 : 502, mensajeDe(r.status, r.body));
      const lista = Array.isArray(r.body) ? r.body : r.body?.retenciones || r.body?.items || r.body?.data;
      if (!Array.isArray(lista)) throw err(502, "ARCANUM devolvió algo que no es una lista de retenciones.");
      return { retenciones: lista.slice(0, 5000) };
    },
  };
}

module.exports = { crearArcanum, cuitValido, urlValida };
