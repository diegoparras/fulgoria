// Arranque sin configurar (hostings como PikaPods o Railway): SESSION_SECRET y DOCS_CLAVE se generan
// la primera vez, se guardan en DATA_DIR y se reusan; lo del entorno manda; una base que ya existía
// sin cifrado no pasa a tener clave.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

const require = createRequire(import.meta.url);
const { secretosIniciales } = require("../server/secretos.js");
const nuevoDir = () => mkdtempSync(join(tmpdir(), "fulgoria-sec-"));

test("instalación nueva: genera las dos claves, las guarda privadas y las reusa", () => {
  const dir = nuevoDir();
  const a = secretosIniciales({ dataDir: dir, env: {}, persistencia: true });
  assert.match(a.sessionSecret, /^[0-9a-f]{64}$/);
  assert.match(a.docsClave, /^[0-9a-f]{64}$/);
  assert.deepEqual(a.generados.sort(), ["docs_clave", "session_secret"]);
  assert.equal(statSync(join(dir, ".secretos", "docs_clave")).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, ".secretos")).mode & 0o777, 0o700);
  const b = secretosIniciales({ dataDir: dir, env: {}, persistencia: true });
  assert.deepEqual([b.sessionSecret, b.docsClave, b.generados], [a.sessionSecret, a.docsClave, []]);
});

test("lo del entorno manda, y no se guarda nada", () => {
  const dir = nuevoDir();
  const r = secretosIniciales({ dataDir: dir, env: { SESSION_SECRET: "s".repeat(64), DOCS_CLAVE: "d".repeat(64) }, persistencia: true });
  assert.deepEqual([r.sessionSecret, r.docsClave, r.generados], ["s".repeat(64), "d".repeat(64), []]);
  assert.ok(!existsSync(join(dir, ".secretos")));
});

test("una base que ya existía sin cifrado no pasa a tener clave; sin persistencia, tampoco", () => {
  const dir = nuevoDir();
  writeFileSync(join(dir, "fulgoria.sqlite"), "");
  const r = secretosIniciales({ dataDir: dir, env: {}, persistencia: true });
  assert.equal(r.docsClave, "");
  assert.match(r.sessionSecret, /^[0-9a-f]{64}$/);
  assert.equal(secretosIniciales({ dataDir: nuevoDir(), env: {}, persistencia: false }).docsClave, "");
});

test("el servidor arranca solo con usuario y contraseña (como en un hosting) y cifra los documentos", async () => {
  const dir = nuevoDir();
  const env = { ...process.env, PORT: "0", DATA_DIR: dir, PERSISTENCIA: "on", AUTH_ENABLED: "true", AUTH_USER: "admin", AUTH_PASSWORD: "clave-de-prueba", BACKUP_HORAS: "0" };
  for (const k of ["SESSION_SECRET", "DOCS_CLAVE"]) delete env[k];
  const hijo = spawn(process.execPath, ["server.js"], { cwd: new URL("..", import.meta.url).pathname, env, stdio: ["ignore", "pipe", "pipe"] });
  let salida = "";
  hijo.stdout.on("data", (d) => (salida += d)); hijo.stderr.on("data", (d) => (salida += d));
  try {
    await new Promise((ok, mal) => {
      const t = setTimeout(() => mal(new Error("no arrancó: " + salida.slice(-500))), 15000);
      hijo.stdout.on("data", () => { if (/escuchando/.test(salida)) { clearTimeout(t); ok(); } });
      hijo.on("exit", (c) => { clearTimeout(t); mal(new Error(`salió con ${c}: ${salida.slice(-500)}`)); });
    });
    assert.match(salida, /Generé (session_secret y docs_clave|docs_clave y session_secret)/);
    assert.match(salida, /documentos en disco \(cifrados\)/);
    assert.ok(!salida.includes(readFileSync(join(dir, ".secretos", "docs_clave"), "utf8").trim()), "la clave no aparece en los registros");
  } finally { hijo.kill(); }
});
