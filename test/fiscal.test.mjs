// Conciliación fiscal: lo que el banco cobró (SIRCREB, percepciones, ley 25.413) contra Mis
// Retenciones de ARCA y SIRCREB.
import test from "node:test";
import assert from "node:assert/strict";
import { leerRegistrosFiscales, detectarColumnasFiscal, conciliarFiscal, impuestoDe, classifyAll, makeMov, clasificarPlanilla } from "../src/core/index.js";

const B = (id, fecha, cents, descripcion) => makeMov({ id, lado: "banco", fecha, cents, descripcion });
const misRetenciones = [
  ["Mis Retenciones - Consulta"],
  ["CUIT Agente", "Denominación Agente", "Impuesto", "Régimen", "Fecha Retención/Percepción", "Número Certificado", "Importe Retenido/Percibido"],
  ["30314159264", "BANCO DEL RIO SA", "IVA", "Percepción IVA RG 2408", "05/06/2026", "000123", "1.500,00"],
  ["30314159264", "BANCO DEL RIO SA", "Impuesto sobre los débitos y créditos", "Ley 25413", "10/06/2026", "", "198,00"],
  ["30999999991", "OTRO AGENTE SA", "Ganancias", "Retención Ganancias RG 830", "20/06/2026", "000999", "4.000,00"],
  ["", "", "", "", "", "Total", "5.698,00"],
];
const sircreb = [["SIRCREB - Recaudaciones bancarias"], ["Fecha", "CUIT Entidad", "Entidad", "Importe recaudado"], ["03/06/2026", "30314159264", "Banco del Río", "800,00"], ["17/06/2026", "30314159264", "Banco del Río", "650,00"]];

test("impuesto desde el texto", () => {
  assert.equal(impuestoDe("Percepción IVA RG 2408"), "IVA");
  assert.equal(impuestoDe("Impuesto sobre los débitos y créditos"), "LEY25413");
  assert.equal(impuestoDe("Retención Ganancias"), "GANANCIAS");
  assert.equal(impuestoDe("SIRCREB"), "IIBB");
});

test("lee Mis Retenciones y SIRCREB por encabezados", () => {
  const det = detectarColumnasFiscal(misRetenciones);
  assert.equal(det.headerRow, 1);
  const { registros } = leerRegistrosFiscales(misRetenciones, { doc: "mis-retenciones.csv" });
  assert.deepEqual(registros.map((r) => [r.fecha, r.cents, r.impuesto, r.tipo]), [["2026-06-05", 150000, "IVA", "percepcion"], ["2026-06-10", 19800, "LEY25413", "percepcion"], ["2026-06-20", 400000, "GANANCIAS", "retencion"]]);
  const s = leerRegistrosFiscales(sircreb, { doc: "sircreb.xlsx" });
  assert.deepEqual(s.registros.map((r) => [r.fecha, r.cents, r.impuesto]), [["2026-06-03", 80000, "IIBB"], ["2026-06-17", 65000, "IIBB"]]);
  assert.equal(clasificarPlanilla(misRetenciones).tipo, "fiscal");
});

test("cruce: coinciden, solo banco (reclamar) y solo registro", () => {
  const banco = [
    B("B1", "2026-06-03", -80000, "SIRCREB REGIMEN RECAUDACION"),
    B("B2", "2026-06-05", -150000, "PERCEPCION IVA RG 2408"),
    B("B3", "2026-06-10", -60000, "IMP LEY 25413 DEBITO"), // pago a cuenta 33% = 198,00
    B("B4", "2026-06-17", -70000, "SIRCREB REGIMEN RECAUDACION"), // SIRCREB dice 650,00 → no coincide
    B("B5", "2026-06-25", -12000, "PERCEPCION IVA RG 2408"), // no figura en ARCA
    B("B6", "2026-06-12", -500000, "PAGO PROVEEDOR"),
  ];
  const clasificacion = Object.fromEntries(classifyAll(banco));
  const registros = [...leerRegistrosFiscales(misRetenciones, { doc: "a" }).registros, ...leerRegistrosFiscales(sircreb, { doc: "s" }).registros.map((r) => ({ ...r, id: "S" + r.id }))];
  const r = conciliarFiscal({ banco, clasificacion, registros, periodo: { desde: "2026-06-01", hasta: "2026-06-30" } });
  assert.deepEqual(r.coinciden.map((c) => c.banco.id).sort(), ["B1", "B2", "B3"]);
  assert.deepEqual(r.soloBanco.map((b) => b.id).sort(), ["B4", "B5"]);
  assert.deepEqual(r.soloRegistro.map((x) => x.impuesto).sort(), ["GANANCIAS", "IIBB"]);
  assert.equal(r.porImpuesto.IVA.diferencia, 12000);
  assert.equal(r.porImpuesto.LEY25413.diferencia, 0); // ARCA informó el 33% computable: coincide
  assert.equal(r.ok, false);
});

test("un agente que informa el total del mes concilia por total", () => {
  const banco = [B("B1", "2026-06-03", -30000, "SIRCREB"), B("B2", "2026-06-18", -20000, "SIRCREB")];
  const clasificacion = Object.fromEntries(classifyAll(banco));
  const r = conciliarFiscal({ banco, clasificacion, registros: [{ id: "F1", fecha: "2026-06-30", cents: 50000, impuesto: "IIBB", tipo: "retencion" }] });
  assert.deepEqual(r.coincidenPorTotal, ["IIBB"]);
  assert.equal(r.ok, true);
});

test("la conciliación fiscal va al papel de trabajo (PDF y hoja Fiscal en Excel)", async () => {
  const { reconcile, resolveConfig, papelSaldoASaldo, papelToPdf, papelToHojas, escribirXlsx, leerXlsx } = await import("../src/core/index.js");
  const banco = [B("B1", "2026-06-03", -80000, "SIRCREB REGIMEN RECAUDACION"), B("B2", "2026-06-25", -12000, "PERCEPCION IVA RG 2408")];
  const rec = reconcile({ banco, libros: [], cfg: resolveConfig(), periodo: { desde: "2026-06-01", hasta: "2026-06-30" }, saldos: { bancoApertura: 0, bancoCierre: -92000, librosApertura: 0, librosCierre: 0 }, lectura: { banco: true, libros: true } });
  const fiscal = conciliarFiscal({ banco, clasificacion: rec.clasificacion, registros: leerRegistrosFiscales(sircreb, { doc: "sircreb.xlsx" }).registros });
  const papel = papelSaldoASaldo(rec, {});
  const pdf = Buffer.from(papelToPdf(papel, { fiscal })).toString("latin1");
  assert.ok(pdf.includes(Buffer.from("Conciliaci").toString("hex") + "f3" + Buffer.from("n fiscal").toString("hex")));
  const { hojas } = await leerXlsx(escribirXlsx(papelToHojas(papel, { fiscal })));
  const f = hojas.find((h) => h.nombre === "Fiscal");
  assert.ok(f);
  assert.ok(f.rows.some((r) => r[0] === "Solo en el banco (reclamar)" && r[1] === "IVA"));
  assert.ok(f.rows.some((r) => r[0] === "Coincide" && r[1] === "Ingresos Brutos"));
});
