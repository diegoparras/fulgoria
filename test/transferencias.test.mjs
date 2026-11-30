// Transferencias entre cuentas del mismo cliente: un débito de una cuenta y el crédito de otra,
// mismo importe, fechas cercanas. El asiento se propone una sola vez (en la que recibe).
import test from "node:test";
import assert from "node:assert/strict";
import { reconcile, makeMov, resolveConfig, arrastreSiguiente } from "../src/core/index.js";

const cfg = resolveConfig();
const B = (id, fecha, cents, descripcion) => makeMov({ id, lado: "banco", fecha, cents, descripcion });
const conciliar = (banco, otrasCuentas, cuentaPropia = "Banco Río cuenta corriente") => {
  const sb = banco.reduce((s, m) => s + m.cents, 0);
  return reconcile({ banco, libros: [], otrasCuentas, cuentaPropia, cfg, periodo: { desde: "2026-06-01", hasta: "2026-06-30" }, saldos: { bancoApertura: 0, bancoCierre: sb, librosApertura: 0, librosCierre: 0 }, lectura: { banco: true, libros: true } });
};
const MP = { cuentaId: "c-mp", nombre: "Mercado Pago", banco: "", cuentaContable: "1.1.05 Mercado Pago", pendientes: [{ id: "2026-06:B4", fecha: "2026-06-12", cents: -8000000, descripcion: "Retiro de dinero a cuenta bancaria" }] };

test("la cuenta que recibe: transferencia propia con su asiento", () => {
  const rec = conciliar([B("B1", "2026-06-12", 8000000, "TRANSF RECIBIDA CUIT 30712345671 PROPIA")], [MP]);
  const p = rec.pendientes.find((x) => x.id === "B1");
  assert.equal(p.tipo, "transferencia_propia");
  assert.equal(p.certeza, "verde");
  assert.match(p.motivo, /vino de Mercado Pago/);
  const a = rec.ajustes.find((x) => x.tipo === "transferencia_propia");
  assert.deepEqual(a.lineas.map((l) => [l.cuenta, l.debe, l.haber]), [["Banco Río cuenta corriente", 8000000, 0], ["1.1.05 Mercado Pago", 0, 8000000]]);
  assert.equal(rec.diferenciaNoExplicada, 0);
  assert.ok(rec.bandeja.some((t) => t.clave === "transferencias_propias" && t.accion === "generar_asientos"));
  assert.ok(!rec.pendientes.some((x) => x.tipo === "credito_no_identificado"));
});

test("la cuenta que envía: explicada, sin asiento (no se duplica)", () => {
  const banco = { cuentaId: "c-rio", nombre: "Banco Río cuenta corriente", pendientes: [{ id: "2026-06:B1", fecha: "2026-06-12", cents: 8000000, descripcion: "TRANSF RECIBIDA" }] };
  const rec = conciliar([B("B4", "2026-06-12", -8000000, "Retiro de dinero a cuenta bancaria")], [banco], "1.1.05 Mercado Pago");
  const p = rec.pendientes.find((x) => x.id === "B4");
  assert.equal(p.tipo, "transferencia_propia");
  assert.match(p.motivo, /fue a Banco Río cuenta corriente.*se propone en la conciliación de la cuenta que recibe/);
  assert.ok(!rec.ajustes.some((x) => x.tipo === "transferencia_propia"));
  assert.ok(rec.bandeja.some((t) => t.clave === "transferencias_propias" && t.accion === "ninguna"));
  // Ya explicada: no pasa al mes siguiente como pendiente.
  assert.deepEqual(arrastreSiguiente(rec, ["B4"]), []);
});

test("sin leyenda de transferencia o con días de distancia: amarillo; lejos o del banco: no", () => {
  const otra = (fecha, desc = "PAGO") => [{ ...MP, pendientes: [{ id: "x", fecha, cents: -8000000, descripcion: desc }] }];
  assert.equal(conciliar([B("B1", "2026-06-12", 8000000, "CREDITO VARIOS")], otra("2026-06-12")).pendientes[0].certeza, "amarillo");
  assert.equal(conciliar([B("B1", "2026-06-15", 8000000, "TRANSF RECIBIDA")], otra("2026-06-12")).pendientes[0].certeza, "amarillo");
  assert.equal(conciliar([B("B1", "2026-06-20", 8000000, "TRANSF RECIBIDA")], otra("2026-06-12")).pendientes[0].tipo, "credito_no_identificado");
  // Un impuesto del banco no es una transferencia aunque coincida el importe.
  const imp = conciliar([B("B1", "2026-06-12", -48000, "IMP LEY 25413 S/DEB")], [{ ...MP, pendientes: [{ id: "y", fecha: "2026-06-12", cents: 48000, descripcion: "TRANSF" }] }]);
  assert.equal(imp.pendientes[0].tipo, "ajuste_bancario");
});
