// Formatos de asientos en XML y en dos archivos (cabeceras + movimientos), aprendidos de un ejemplo.
import test from "node:test";
import assert from "node:assert/strict";
import { leerEjemplo, leerEjemplos, aprenderFormato, generarArchivo, describirFormato } from "../src/core/formato-asientos.js";
import { parsearXml } from "../src/core/formato-xml.js";

const ajustes = [
  { fecha: "2026-06-05", concepto: "Impuesto ley 25.413 & otros", origen: ["B3"], lineas: [{ cuenta: "5.2.01 Impuesto débitos y créditos", debe: 1650, haber: 0 }, { cuenta: "1.1.2.01 Banco Río", debe: 0, haber: 1650 }] },
  { fecha: "2026-06-30", concepto: "Intereses", origen: ["B9"], lineas: [{ cuenta: "1.1.2.01 Banco Río", debe: 11200, haber: 0 }, { cuenta: "4.3.01 Intereses ganados", debe: 0, haber: 11200 }] },
];
const te = new TextEncoder(), td = new TextDecoder();
const roles = (f) => f.columnas.map((c) => c.rol);

const XML_ANIDADO = `<?xml version="1.0" encoding="UTF-8"?>
<Importacion version="2" generado="2026-01-15">
  <Empresa>001</Empresa>
  <Asientos>
    <Asiento numero="15">
      <Fecha>2026-01-10</Fecha>
      <Concepto>Venta contado</Concepto>
      <Lineas>
        <Linea><Cuenta>1.1.1.01</Cuenta><Debe>1500.00</Debe><Haber>0.00</Haber></Linea>
        <Linea><Cuenta>4.1.1.01</Cuenta><Debe>0.00</Debe><Haber>1500.00</Haber></Linea>
      </Lineas>
    </Asiento>
    <Asiento numero="16">
      <Fecha>2026-01-11</Fecha>
      <Concepto>Pago a Pérez &amp; Cía</Concepto>
      <Lineas>
        <Linea><Cuenta>2.1.1.01</Cuenta><Debe>800.50</Debe><Haber>0.00</Haber></Linea>
        <Linea><Cuenta>1.1.2.01</Cuenta><Debe>0.00</Debe><Haber>800.50</Haber></Linea>
      </Lineas>
    </Asiento>
  </Asientos>
</Importacion>
`;

test("XML con asientos y líneas anidadas: se aprende y se genera igual", async () => {
  const fmt = aprenderFormato(await leerEjemplo("modelo.xml", te.encode(XML_ANIDADO)), { nombre: "XML" });
  assert.equal(fmt.estructura, "cabecera");
  assert.deepEqual(roles(fmt), ["asiento", "fecha", "concepto", "cuenta", "debe", "haber"]);
  assert.equal(fmt.fecha.patron, "AAAA-MM-DD");
  assert.equal(fmt.cuenta.modo, "codigo");
  // Lo del ejemplo no queda guardado (salvo lo fijo del archivo, que se muestra).
  const guardado = JSON.stringify(fmt);
  for (const x of ["Venta contado", "Pérez", "1500", "800.50", "2026-01-10"]) assert.ok(!guardado.includes(x), x);
  assert.ok(describirFormato(fmt).some((l) => /Empresa = 001/.test(l)));
  const out = generarArchivo(fmt, ajustes);
  assert.equal(out.ext, "xml");
  const xml = td.decode(out.bytes);
  const { raiz } = parsearXml(xml); // lo generado es XML válido
  assert.equal(raiz.nombre, "Importacion");
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<Importacion version="2" generado="\d{4}-\d{2}-\d{2}">\n  <Empresa>001<\/Empresa>/);
  assert.match(xml, /<Asiento numero="1">\n      <Fecha>2026-06-05<\/Fecha>\n      <Concepto>Impuesto ley 25.413 &amp; otros<\/Concepto>\n      <Lineas>\n        <Linea>\n          <Cuenta>5.2.01<\/Cuenta>\n          <Debe>16.50<\/Debe>\n          <Haber>0.00<\/Haber>/);
  assert.equal((xml.match(/<Asiento /g) || []).length, 2);
  assert.equal((xml.match(/<Linea>/g) || []).length, 4);
});

test("XML de líneas sueltas con atributos (sin elemento asiento)", async () => {
  const x = `<asientos><mov nro="7" fecha="10/01/2026" cuenta="Caja" importe="1500,00" dh="D" leyenda="Venta"/><mov nro="7" fecha="10/01/2026" cuenta="Ventas" importe="1500,00" dh="H" leyenda="Venta"/><mov nro="8" fecha="11/01/2026" cuenta="Proveedores" importe="800,50" dh="D" leyenda="Pago"/><mov nro="8" fecha="11/01/2026" cuenta="Caja" importe="800,50" dh="H" leyenda="Pago"/></asientos>`;
  const fmt = aprenderFormato(await leerEjemplo("export.xml", te.encode(x)), { nombre: "Movs" });
  assert.equal(fmt.estructura, "linea");
  assert.deepEqual(roles(fmt), ["asiento", "fecha", "cuenta", "importe", "signo", "detalle"]);
  const xml = td.decode(generarArchivo(fmt, ajustes).bytes);
  assert.equal(xml, `<asientos><mov nro="1" fecha="05/06/2026" cuenta="Impuesto débitos y créditos" importe="16,50" dh="D" leyenda="Impuesto ley 25.413 &amp; otros"/><mov nro="1" fecha="05/06/2026" cuenta="Banco Río" importe="16,50" dh="H" leyenda="Impuesto ley 25.413 &amp; otros"/><mov nro="2" fecha="30/06/2026" cuenta="Banco Río" importe="112,00" dh="D" leyenda="Intereses"/><mov nro="2" fecha="30/06/2026" cuenta="Intereses ganados" importe="112,00" dh="H" leyenda="Intereses"/></asientos>`);
});

test("XML: DOCTYPE rechazado (sin entidades externas)", async () => {
  await assert.rejects(leerEjemplo("x.xml", te.encode(`<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>`)), /DOCTYPE/);
});

test("dos archivos: cabeceras y movimientos unidos por el número de asiento, salen en un .zip", async () => {
  const cab = "NroAsiento;Fecha;Concepto\r\n15;10/01/2026;Venta contado\r\n16;11/01/2026;Pago proveedor\r\n";
  const mov = "NroAsiento;Renglon;Cuenta;Debe;Haber\r\n15;1;1.1.1.01;1500,00;0,00\r\n15;2;4.1.1.01;0,00;1500,00\r\n16;1;2.1.1.01;800,50;0,00\r\n16;2;1.1.2.01;0,00;800,50\r\n";
  // En cualquier orden: Fulgoria reconoce cuál es la cabecera.
  const ej = await leerEjemplos([{ nombre: "MOVIMIENTOS.TXT", bytes: te.encode(mov) }, { nombre: "CABECERAS.TXT", bytes: te.encode(cab) }]);
  const fmt = aprenderFormato(ej, { nombre: "Dos" });
  assert.equal(fmt.archivo.tipo, "dos");
  assert.deepEqual(fmt.archivo.partes.map((p) => p.nombre), ["CABECERAS.TXT", "MOVIMIENTOS.TXT"]);
  assert.equal(fmt.estructura, "cabecera");
  assert.deepEqual(roles(fmt), ["asiento", "fecha", "concepto", "asiento", "renglon", "cuenta", "debe", "haber"]);
  const out = generarArchivo(fmt, ajustes);
  assert.equal(out.ext, "zip");
  const [c, m] = out.archivos.map((a) => td.decode(a.bytes));
  assert.equal(c, "NroAsiento;Fecha;Concepto\r\n1;05/06/2026;Impuesto ley 25.413 & otros\r\n2;30/06/2026;Intereses\r\n");
  assert.match(m, /^NroAsiento;Renglon;Cuenta;Debe;Haber\r\n1;[^;]*;5\.2\.01;16,50;0,00\r\n1;[^;]*;1\.1\.2\.01;0,00;16,50\r\n2;/);
  assert.ok(describirFormato(fmt)[0].includes("dos archivos"));
  // El .zip empieza como un zip.
  assert.equal(out.bytes[0], 0x50); assert.equal(out.bytes[1], 0x4b);
});

test("XML en ISO-8859-1: se genera en la misma codificación", async () => {
  const x = `<?xml version="1.0" encoding="ISO-8859-1"?>\n<Asientos>\n  <Asiento Numero="1" Fecha="20260110">\n    <Item Cuenta="Caja" Debe="1500.00" Haber="0.00"/>\n    <Item Cuenta="Ventas" Debe="0.00" Haber="1500.00"/>\n  </Asiento>\n  <Asiento Numero="2" Fecha="20260111">\n    <Item Cuenta="Proveedores" Debe="80.50" Haber="0.00"/>\n    <Item Cuenta="Caja" Debe="0.00" Haber="80.50"/>\n  </Asiento>\n</Asientos>\n`;
  const fmt = aprenderFormato(await leerEjemplo("a.xml", new Uint8Array([...x].map((c) => c.charCodeAt(0)))), { nombre: "Latin" });
  assert.equal(fmt.archivo.codificacion, "latin1");
  assert.equal(fmt.fecha.patron, "AAAAMMDD");
  const out = generarArchivo(fmt, ajustes);
  const txt = new TextDecoder("windows-1252").decode(out.bytes);
  assert.match(txt, /<Asiento Numero="1" Fecha="20260605">\n    <Item Cuenta="Impuesto débitos y créditos" Debe="16.50" Haber="0.00"\/>/);
  assert.ok(out.bytes.includes(0xe9)); // "é" en Latin-1, no en UTF-8
});
