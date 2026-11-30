// Avisos a otro sistema (p. ej. un flujo de n8n) por webhook. Opcional: sin ALERTAS_WEBHOOK no se
// manda nada y las alertas se ven solo en el tablero.
//
//   ALERTAS_WEBHOOK          URL que recibe un POST con JSON por cada aviso
//   ALERTAS_WEBHOOK_SECRETO  si está, cada POST lleva X-Fulgoria-Firma: sha256=<HMAC del cuerpo>
//
// Eventos:
//   alerta.nueva   una alerta que no estaba en la revisión anterior (diferencia, por revisar,
//                  sin cerrar, fiscal, pendientes viejos, respuesta del cliente)
//   mes.estado     un mes pasó a preparado, revisado, cerrado o reabierto
// Cuerpo: { app: "fulgoria", evento, fecha, ...datos }. Ver docs/ALERTAS.md.
"use strict";
const crypto = require("node:crypto");

const CADA_MS = 15 * 60_000, TIMEOUT_MS = 10_000, MAX_POR_VUELTA = 50;

function crearAvisos(persistencia, env = process.env, { log = console } = {}) {
  let url = null;
  try { const u = new URL(String(env.ALERTAS_WEBHOOK || "").trim()); if (["http:", "https:"].includes(u.protocol)) url = u.toString(); } catch { /* sin webhook */ }
  const secreto = env.ALERTAS_WEBHOOK_SECRETO || "";
  let timer = null, pronto = null, enCurso = Promise.resolve();

  async function enviar(evento, datos = {}) {
    if (!url) return false;
    const cuerpo = JSON.stringify({ app: "fulgoria", evento, fecha: new Date().toISOString(), ...datos });
    const headers = { "content-type": "application/json", "user-agent": "fulgoria-avisos" };
    if (secreto) headers["x-fulgoria-firma"] = "sha256=" + crypto.createHmac("sha256", secreto).update(cuerpo).digest("hex");
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(url, { method: "POST", headers, body: cuerpo, signal: ctrl.signal, redirect: "error" });
      if (!r.ok) log.warn?.(`[avisos] el webhook respondió ${r.status} a ${evento}`);
      return r.ok;
    } catch (e) {
      log.warn?.(`[avisos] no se pudo avisar ${evento}: ${e.name === "AbortError" ? "sin respuesta" : e.message}`);
      return false;
    } finally { clearTimeout(t); }
  }

  /** Compara las alertas de ahora con las de la vuelta anterior y avisa las nuevas. */
  function revisar() {
    if (!url) return Promise.resolve(0);
    enCurso = enCurso.then(async () => {
      const actuales = persistencia.alertas();
      const antes = persistencia.ajuste("avisos.alertas");
      const vistas = new Set(Array.isArray(antes) ? antes : []);
      const nuevas = antes == null ? [] : actuales.filter((a) => !vistas.has(a.clave)); // la primera vez solo toma nota
      for (const a of nuevas.slice(0, MAX_POR_VUELTA)) await enviar("alerta.nueva", { alerta: a });
      persistencia.guardarAjuste("sistema", "avisos.alertas", actuales.map((a) => a.clave));
      return nuevas.length;
    }).catch((e) => { log.warn?.(`[avisos] ${e.message}`); return 0; });
    return enCurso;
  }
  /** Después de un cambio (guardar un mes, una respuesta del cliente): revisar en unos segundos. */
  function revisarPronto(ms = 5000) {
    if (!url) return;
    clearTimeout(pronto);
    pronto = setTimeout(revisar, ms);
    pronto.unref?.();
  }
  return {
    activo: !!url,
    enviar, revisar, revisarPronto,
    iniciar() {
      if (!url || timer) return;
      timer = setInterval(revisar, CADA_MS); timer.unref?.();
      revisarPronto(30_000);
    },
    detener() { clearInterval(timer); clearTimeout(pronto); timer = null; },
  };
}

module.exports = { crearAvisos };
