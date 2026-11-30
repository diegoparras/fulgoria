// Conciliación fiscal: lo que el banco cobró (SIRCREB, percepciones, ley 25.413) contra Mis
// Retenciones de ARCA y SIRCREB.
import test from "node:test";
import assert from "node:assert/strict";
import { leerRegistrosFiscales, detectarColumnasFiscal, conciliarFiscal, impuestoDe, classifyAll, makeMov, clasificarPlanilla, registrosDeArcanum } from "../src/core/index.js";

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
  assert.deepEqual(r.soloRegistro.map((x) => x.impuesto).sort(), ["IIBB"]);
  // La retención de Ganancias de "OTRO AGENTE SA" no pasa por el banco: va aparte, no es diferencia.
  assert.deepEqual(r.otrosAgentes.map((x) => x.impuesto), ["GANANCIAS"]);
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
  // Solo con SIRCREB, la percepción de IVA no tiene contra qué controlarse: no es "reclamar".
  assert.ok(f.rows.some((r) => r[0] === "Sin registro para controlar" && r[1] === "IVA"));
  assert.ok(!f.rows.some((r) => r[0] === "Solo en el banco (reclamar)"));
  assert.ok(f.rows.some((r) => r[0] === "Coincide" && r[1] === "Ingresos Brutos"));
});

test("lo que manda ARCANUM (API de Mis Retenciones): código de impuesto, anulaciones y lo que Mis Retenciones no informa", () => {
  // Como lo devuelve GET /api/mis-retenciones/{cuit} de ARCANUM 2.6: el impuesto con su código y una
  // descripción que no dice "IVA" (767 SICORE), y una anulación en negativo.
  const body = { retenciones: [
    { fecha: "2026-06-05", impuesto: "767 - SICORE - Retenciones y percepciones", codigoImpuesto: 767, regimen: "493", tipo: "Percepción", importe: 1500, cuitAgente: "30314159264", certificado: "1" },
    { fecha: "2026-06-12", impuesto: "767 - SICORE - Retenciones y percepciones", codigoImpuesto: 767, regimen: "493", tipo: "Percepción", importe: 200, cuitAgente: "30314159264", certificado: "2" },
    { fecha: "2026-06-20", impuesto: "767 - SICORE - Retenciones y percepciones", codigoImpuesto: 767, regimen: "493", tipo: "Percepción", importe: -200, cuitAgente: "30314159264", certificado: "3" },
    { fecha: "2026-06-28", impuesto: "217 - Ganancias", codigoImpuesto: 217, regimen: "110", tipo: "Retención", importe: 4000.5, cuitAgente: "30271828183", certificado: "4" },
  ] };
  const regs = registrosDeArcanum(body);
  assert.deepEqual(regs.map((r) => [r.impuesto, r.cents]), [["IVA", 150000], ["IVA", 20000], ["IVA", -20000], ["GANANCIAS", 400050]]);
  assert.equal(impuestoDe("767 - SICORE - Retenciones y percepciones"), "IVA");
  assert.equal(impuestoDe("217"), "GANANCIAS");
  const banco = [
    B("B1", "2026-06-05", -150000, "PERCEPCION IVA RG 2408"),
    B("B2", "2026-06-03", -80000, "SIRCREB REGIMEN RECAUDACION"),
    B("B3", "2026-06-10", -60000, "IMP LEY 25413 DEBITO"),
  ];
  const r = conciliarFiscal({ banco, clasificacion: Object.fromEntries(classifyAll(banco)), registros: regs, periodo: { desde: "2026-06-01", hasta: "2026-06-30" } });
  assert.deepEqual(r.coinciden.map((c) => c.banco.id), ["B1"]);
  // La anulación neta: IVA informado = 1.500 + 200 − 200.
  assert.equal(r.porImpuesto.IVA.registro, 150000);
  // IIBB y 25.413 no están en Mis Retenciones: no se piden reclamar, quedan "sin registro para controlar".
  assert.deepEqual(r.sinControl.map((b) => b.impuesto).sort(), ["IIBB", "LEY25413"]);
  assert.ok(!r.soloBanco.length);
  assert.equal(r.porImpuesto.IIBB.sinRegistro, true);
  assert.equal(r.porImpuesto.IIBB.diferencia, 0);
  // La retención de Ganancias la hizo un cliente (otro agente): no se cruza con el banco ni es diferencia.
  assert.deepEqual(r.otrosAgentes.map((x) => x.impuesto), ["GANANCIAS"]);
  assert.ok(!r.soloRegistro.some((x) => x.impuesto === "GANANCIAS"));
  // La anulación de IVA es del mismo agente que coincidió (el banco): sí queda para mirar.
  assert.deepEqual(r.soloRegistro.map((x) => x.cents).sort(), [-20000, 20000]);
});

test("archivo a mano: una anulación resta; un reporte todo en negativo se da vuelta", () => {
  const conAnulacion = [["Fecha", "Impuesto", "Importe retenido"], ["05/06/2026", "IVA", "1.500,00"], ["20/06/2026", "IVA", "-200,00"]];
  assert.deepEqual(leerRegistrosFiscales(conAnulacion, { doc: "a" }).registros.map((r) => r.cents), [150000, -20000]);
  const todoNegativo = [["Fecha", "Impuesto", "Importe retenido"], ["05/06/2026", "IVA", "-1.500,00"], ["20/06/2026", "IVA", "-200,00"]];
  assert.deepEqual(leerRegistrosFiscales(todoNegativo, { doc: "a" }).registros.map((r) => r.cents), [150000, 20000]);
  // Lo que trajo ARCANUM va tal cual (una sola anulación sigue siendo negativa).
  assert.deepEqual(leerRegistrosFiscales([["Fecha", "Impuesto", "Importe retenido"], ["20/06/2026", "IVA", "-200,00"]], { doc: "a", signoTalCual: true }).registros.map((r) => r.cents), [-20000]);
});
