// Avisos por webhook (n8n): solo las alertas nuevas, firmadas con HMAC si hay secreto.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { createHmac } from "node:crypto";
const require = createRequire(import.meta.url);
const { crearAvisos } = require("../server/avisos.js");

test("webhook: la primera vuelta toma nota; después avisa solo lo nuevo, firmado", async () => {
  const llegaron = [];
  const srv = createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { llegaron.push({ b, firma: req.headers["x-fulgoria-firma"] }); res.end("ok"); }); }).listen(0);
  try {
    const ajustes = new Map();
    let alertas = [{ clave: "diferencia:c1:2026-06", tipo: "diferencia", cliente: "X" }];
    const p = { alertas: () => alertas, ajuste: (k) => ajustes.get(k) ?? null, guardarAjuste: (u, k, v) => ajustes.set(k, v) };
    const av = crearAvisos(p, { ALERTAS_WEBHOOK: `http://127.0.0.1:${srv.address().port}/hook`, ALERTAS_WEBHOOK_SECRETO: "s3cr3t" }, { log: { warn() {} } });
    assert.equal(av.activo, true);
    assert.equal(await av.revisar(), 0); // primera vez: no inunda con lo que ya estaba
    alertas = [...alertas, { clave: "fiscal:c1:2026-06", tipo: "fiscal", cliente: "X" }];
    assert.equal(await av.revisar(), 1);
    assert.equal(await av.revisar(), 0);
    assert.equal(llegaron.length, 1);
    const cuerpo = JSON.parse(llegaron[0].b);
    assert.equal(cuerpo.evento, "alerta.nueva");
    assert.equal(cuerpo.alerta.tipo, "fiscal");
    assert.equal(llegaron[0].firma, "sha256=" + createHmac("sha256", "s3cr3t").update(llegaron[0].b).digest("hex"));
    assert.equal(await av.enviar("mes.estado", { accion: "cerrar" }), true);
    av.detener();
  } finally { srv.close(); }
});

test("sin ALERTAS_WEBHOOK no se manda nada", async () => {
  const av = crearAvisos({ alertas: () => { throw new Error("no debería"); } }, {});
  assert.equal(av.activo, false);
  assert.equal(await av.enviar("x"), false);
  assert.equal(await av.revisar(), 0);
});
