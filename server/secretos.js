// Secretos que Fulgoria genera sola la primera vez, para que un hosting (PikaPods, Railway, Coolify,
// EasyPanel…) la levante sin pedirle a nadie que corra `openssl rand -hex 32`:
//
//   SESSION_SECRET  firma la cookie de sesión. Si no viene en el entorno, se genera y se guarda.
//   DOCS_CLAVE      cifra los documentos y las claves de API guardadas. Si no viene en el entorno, se
//                   genera SOLO en una instalación nueva (sin base todavía): en una base que ya existe
//                   sin cifrado, aparecer con clave mezclaría documentos cifrados y sin cifrar.
//
// Se guardan en <DATA_DIR>/.secretos/ (carpeta 0700, archivos 0600) y nunca se muestran ni se
// registran. Lo que venga en el entorno siempre manda. Ojo: la clave queda en el mismo volumen que los
// datos; para separarla (o si los documentos van a S3), pasá DOCS_CLAVE por el entorno.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function leer(archivo) {
  try { return fs.readFileSync(archivo, "utf8").trim() || null; } catch { return null; }
}
function guardar(dir, archivo, valor) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // wx: si otro proceso lo creó recién, no se pisa (se lee el suyo).
  try { fs.writeFileSync(archivo, valor + "\n", { mode: 0o600, flag: "wx" }); } catch (e) { if (e.code !== "EEXIST") throw e; }
  return leer(archivo);
}

/**
 * @param {{ dataDir: string, env?: object, persistencia?: boolean }} o
 * @returns {{ sessionSecret: string, docsClave: string, generados: string[], avisos: string[] }}
 */
function secretosIniciales({ dataDir, env = process.env, persistencia = false }) {
  const dir = path.join(dataDir, ".secretos");
  const generados = [], avisos = [];
  const uno = (nombre, desdeEnv, puedeGenerar) => {
    if (desdeEnv) return desdeEnv;
    const archivo = path.join(dir, nombre);
    const previo = leer(archivo);
    if (previo) return previo;
    if (!puedeGenerar) return "";
    try {
      const v = guardar(dir, archivo, crypto.randomBytes(32).toString("hex"));
      generados.push(nombre);
      return v || "";
    } catch (e) {
      avisos.push(`No pude guardar ${nombre} en ${dir} (${e.code || e.message}).`);
      return "";
    }
  };
  const sessionSecret = uno("session_secret", String(env.SESSION_SECRET || "").trim(), true);
  const baseNueva = !fs.existsSync(path.join(dataDir, "fulgoria.sqlite"));
  const docsClave = uno("docs_clave", String(env.DOCS_CLAVE || "").trim(), persistencia && baseNueva);
  return { sessionSecret, docsClave, generados, avisos };
}

module.exports = { secretosIniciales };
