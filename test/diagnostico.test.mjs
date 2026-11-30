// Diagnóstico anónimo: la forma de lo que pasó, nunca los datos.
import test from "node:test";
import assert from "node:assert/strict";
import { diagnostico, formaDeFilas, errorAnonimo, reconcile, makeMov, resolveConfig, parseLedgerRows, detectLedgerColumns } from "../src/core/index.js";

const B = (id, fecha, cents, descripcion) => makeMov({ id, lado: "banco", fecha, cents, descripcion });
test("el diagnóstico no lleva importes, fechas, nombres de archivo, CUIT ni descripciones", () => {
  const banco = [B("B1", "2026-06-02", 18734500, "TRANSF RECIBIDA CONSTRUCTORA SUR CUIT 30712345671"), B("B2", "2026-06-10", -987654, "DEBITO RARO ZETA 4455"), B("B3", "2026-06-11", -4500, "COMISION MANTENIMIENTO")];
  const filasMayor = [["Mayor de Ferretería El Tornillo SRL"], ["Fecha", "Concepto", "Debe", "Haber", "Saldo"], ["02/06/2026", "Cobranza Constructora Sur", "187.345,00", "", "187.345,00"]];
  const det = detectLedgerColumns(filasMayor);
  const led = parseLedgerRows(filasMayor, { headerRow: det.headerRow, map: det.map });
  const rec = reconcile({ banco, libros: led.movs, cfg: resolveConfig(), periodo: { desde: "2026-06-01", hasta: "2026-06-30" }, saldos: { bancoApertura: 0, bancoCierre: 17742346, librosApertura: 0, librosCierre: 18734500 }, lectura: { banco: true, libros: true } });
  const extracto = { name: "Ferretería El Tornillo - junio.xlsx", tabla: "extracto", banco: "Banco del Río", data: { movs: banco }, check: { globalOk: true }, rows: [["Fecha", "Concepto", "Débito"], ["02/06/2026", "TRANSF RECIBIDA CONSTRUCTORA SUR", "187.345,00"]], avisos: [] };
  const mayor = { name: "mayor tornillo.xlsx", rows: filasMayor, led, lectura: { headerRow: det.headerRow, map: det.map }, plantilla: null };
  const d = diagnostico({ version: "1.7.0", extracto, mayor, rec, errores: ["Fila 12: no entiendo «187.345,0x» de CONSTRUCTORA"], leyendas: false });
  const txt = JSON.stringify(d);
  for (const prohibido of ["187", "345", "Tornillo", "TORNILLO", "CONSTRUCTORA", "Constructora", "30712345671", "2026-06-02", "02/06", "junio", "ZETA"]) assert.ok(!txt.includes(prohibido), `no debe incluir ${prohibido}: ${txt}`);
  assert.equal(d.extracto.archivo, "xlsx");
  assert.equal(d.extracto.movimientos, 3);
  assert.deepEqual(d.mayor.encabezados, ["FECHA", "CONCEPTO", "DEBE", "HABER", "SALDO"]);
  assert.equal(d.mayor.forma[2], "FT$·$");
  assert.ok(d.conciliacion.clasificacion.desconocido >= 1);
  // Con leyendas (elegido por el contador): solo las no reconocidas, sin números.
  const d2 = diagnostico({ extracto, mayor, rec, leyendas: true });
  assert.ok(d2.leyendasNoReconocidas.some((l) => l.leyenda === "DEBITO RARO ZETA #" && l.signo === "D"));
  assert.ok(!JSON.stringify(d2.leyendasNoReconocidas).includes("COMISION"));
});

test("forma de filas y errores sin datos", () => {
  assert.deepEqual(formaDeFilas([["01/06/2026", "Pago", "1.234,56", "", "12"]]), ["FT$·#"]);
  assert.equal(errorAnonimo('Fila 12: importe «1.234,5x» y "Juan"'), "Fila ##: importe «…» y «…»");
});
