// Avisos a otro sistema (p. ej. un flujo de n8n) por webhook. Opcional: sin webhook no se manda nada
// y las alertas se ven solo en el tablero.
//
// Configuración: el admin desde Conciliar → Ajustes → Alertas (queda en la base, con el secreto
// cifrado con DOCS_CLAVE, y manda sobre el .env), o el .env:
//   ALERTAS_WEBHOOK          URL que recibe un POST con JSON por cada aviso
//   ALERTAS_WEBHOOK_SECRETO  si está, cada POST lleva X-Fulgoria-Firma: sha256=<HMAC del cuerpo>
//
// Eventos:
//   alerta.nueva   una alerta que no estaba en la revisión anterior (diferencia, por revisar,
//                  sin cerrar, fiscal, pendientes viejos, respuesta del cliente)
//   mes.estado     un mes pasó a preparado, revisado, cerrado o reabierto
//   prueba         el botón "Probar" de la configuración
// Cuerpo: { app: "fulgoria", evento, fecha, ...datos }. Ver docs/ALERTAS.md.
"use strict";
const crypto = require("node:crypto");

const CADA_MS = 15 * 60_000, TIMEOUT_MS = 10_000, MAX_POR_VUELTA = 50;
const EVENTOS = ["alerta.nueva", "mes.estado"];

function urlWebhook(v) {
  try {
    const u = new URL(String(v || "").trim());
    return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password ? u.toString() : null;
  } catch { return null; }
}
const err = (status, m) => Object.assign(new Error(m), { status });

function crearAvisos(persistencia, env = process.env, { log = console } = {}) {
  const p = persistencia;
  let timer = null, pronto = null, enCurso = Promise.resolve();

  /** La configuración en uso: la del panel (si hay) o la del .env. */
  function actual() {
    const g = p?.ajuste?.("avisos.config");
    if (g) {
      if (!g.url) return { url: null, secreto: "", eventos: EVENTOS, origen: "panel" }; // apagado desde el panel
      return { url: urlWebhook(g.url), secreto: g.secretoCifrado ? p.descifrarSecreto(g.secretoCifrado) : "", secretoFin: g.secretoFin || null, eventos: Array.isArray(g.eventos) ? g.eventos : EVENTOS, origen: "panel" };
    }
    const url = urlWebhook(env.ALERTAS_WEBHOOK);
    return url ? { url, secreto: env.ALERTAS_WEBHOOK_SECRETO || "", eventos: EVENTOS, origen: "env" } : { url: null, secreto: "", eventos: EVENTOS, origen: "ninguno" };
  }

  async function postear(cfg, evento, datos) {
    const cuerpo = JSON.stringify({ app: "fulgoria", evento, fecha: new Date().toISOString(), ...datos });
    const headers = { "content-type": "application/json", "user-agent": "fulgoria-avisos" };
    if (cfg.secreto) headers["x-fulgoria-firma"] = "sha256=" + crypto.createHmac("sha256", cfg.secreto).update(cuerpo).digest("hex");
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(cfg.url, { method: "POST", headers, body: cuerpo, signal: ctrl.signal, redirect: "error" });
      return { ok: r.ok, status: r.status };
    } catch (e) {
      return { ok: false, status: 0, error: e.name === "AbortError" ? "no respondió en 10 segundos" : "no se pudo conectar" };
    } finally { clearTimeout(t); }
  }

  async function enviar(evento, datos = {}) {
    const cfg = actual();
    if (!cfg.url || (EVENTOS.includes(evento) && !cfg.eventos.includes(evento))) return false;
    const r = await postear(cfg, evento, datos);
    if (!r.ok) log.warn?.(`[avisos] ${evento}: ${r.error || `el webhook respondió ${r.status}`}`);
    return r.ok;
  }

  /** Compara las alertas de ahora con las de la vuelta anterior y avisa las nuevas. */
  function revisar() {
    if (!actual().url) return Promise.resolve(0);
    enCurso = enCurso.then(async () => {
      const ahora = p.alertas();
      const antes = p.ajuste("avisos.alertas");
      const vistas = new Set(Array.isArray(antes) ? antes : []);
      const nuevas = antes == null ? [] : ahora.filter((a) => !vistas.has(a.clave)); // la primera vez solo toma nota
      for (const a of nuevas.slice(0, MAX_POR_VUELTA)) await enviar("alerta.nueva", { alerta: a });
      p.guardarAjuste("sistema", "avisos.alertas", ahora.map((a) => a.clave));
      return nuevas.length;
    }).catch((e) => { log.warn?.(`[avisos] ${e.message}`); return 0; });
    return enCurso;
  }
  /** Después de un cambio (guardar un mes, una respuesta del cliente): revisar en unos segundos. */
  function revisarPronto(ms = 5000) {
    if (!actual().url) return;
    clearTimeout(pronto);
    pronto = setTimeout(revisar, ms);
    pronto.unref?.();
  }
  return {
    get activo() { return !!actual().url; },
    enviar, revisar, revisarPronto,
    /** Para la pantalla: nunca devuelve el secreto. */
    vista() {
      const a = actual();
      return {
        activo: !!a.url, origen: a.origen, url: a.url || "", eventos: a.eventos,
        secreto: a.secretoFin ? `…${a.secretoFin}` : a.secreto ? "el del .env" : null,
        hayEnv: !!urlWebhook(env.ALERTAS_WEBHOOK), puedeGuardarSecreto: !!p?.puedeGuardarSecretos,
      };
    },
    /** Lo pedido por el admin → lo que se guarda. url vacía = apagado. Secreto: nuevo, el guardado o ninguno. */
    armar(b = {}) {
      const previa = p.ajuste("avisos.config");
      const crudo = String(b.url ?? "").trim();
      const url = crudo ? urlWebhook(crudo) : "";
      if (crudo && !url) throw err(400, "La dirección del webhook tiene que ser http(s)://…");
      const eventos = Array.isArray(b.eventos) ? EVENTOS.filter((e) => b.eventos.includes(e)) : EVENTOS;
      let secretoCifrado = b.quitarSecreto ? null : previa?.secretoCifrado || null, secretoFin = b.quitarSecreto ? null : previa?.secretoFin || null;
      const nuevo = typeof b.secreto === "string" ? b.secreto.trim().slice(0, 200) : "";
      if (nuevo) {
        if (!p.puedeGuardarSecretos) throw err(409, "Para guardar un secreto hace falta DOCS_CLAVE en el servidor.");
        secretoCifrado = p.cifrarSecreto(nuevo); secretoFin = nuevo.slice(-4);
      }
      return { url, eventos, secretoCifrado, secretoFin };
    },
    /** Manda un evento "prueba" con lo del formulario (o lo guardado) y dice qué respondió. */
    async probar(b = null) {
      let cfg = actual();
      if (b?.url) {
        const g = this.armar(b);
        cfg = { url: g.url, secreto: typeof b.secreto === "string" && b.secreto.trim() ? b.secreto.trim() : g.secretoCifrado ? p.descifrarSecreto(g.secretoCifrado) : "" };
      }
      if (!cfg.url) throw err(400, "No hay webhook configurado.");
      const r = await postear(cfg, "prueba", { mensaje: "Prueba del webhook de alertas de Fulgoria." });
      if (!r.ok) throw err(502, r.error ? `El webhook ${r.error}.` : `El webhook respondió ${r.status}.`);
      return { ok: true, status: r.status, firmado: !!cfg.secreto };
    },
    iniciar() {
      if (timer) return;
      timer = setInterval(revisar, CADA_MS); timer.unref?.(); // si no hay webhook, cada vuelta no hace nada
      revisarPronto(30_000);
    },
    detener() { clearInterval(timer); clearTimeout(pronto); timer = null; },
  };
}

module.exports = { crearAvisos, EVENTOS };
