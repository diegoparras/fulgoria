# Núcleo de conciliación (`src/core/`)

Motor de conciliación bancaria de Fulgoria: toma el **extracto** (lo que ya lee el extractor,
verificado con la regla del saldo) y el **mayor de la cuenta Banco** (de cualquier sistema
contable, en CSV), los empareja, explica cada partida pendiente y arma el papel de trabajo.

JS puro (ESM), sin DOM ni dependencias: corre igual en el navegador y en Node.

## Principios

- **Centavos enteros** en todo el núcleo (`cents`). Nada de coma flotante en las sumas.
- **Un solo signo** para los dos lados: `cents > 0` = entra plata a la cuenta, `< 0` = sale.
  En el extracto, crédito > 0; en el mayor de Banco, Debe > 0. Contrapartidas = mismo número.
- **Semáforo**: verde = probado sin ambigüedad (se confirma solo); amarillo = propuesta que
  necesita un clic; rojo = necesita a una persona. Nunca se pinta de verde algo que tenga una
  alternativa igual de buena.
- **Diferencia no explicada = 0** o la conciliación no está terminada. No existe "varios".
- **Cada decisión dice por qué** (`motivos` en cada emparejamiento, `motivo` en cada pendiente).
- **Evidencia**: cada movimiento sabe de dónde salió (página y altura en el PDF, fila del CSV).

## Flujo

```
extract() (PDF) ──fromExtract──▶ Mov[] banco ─┐
                                              ├─ reconcile() ─▶ matches, pendientes, ajustes,
parseLedgerCsv() (mayor) ───────▶ Mov[] libros┘                 bandeja, diferenciaNoExplicada
                                                                    │
                     papelSaldoASaldo() ─▶ papelToMarkdown / papelToCsv / asientosToCsv
                     arrastreSiguiente() ─▶ pendientes que pasan al período siguiente
```

## Módulos

| Archivo | Qué hace |
|---|---|
| `money.js` | centavos: parseo tolerante de planillas, formato es-AR |
| `dates.js` | fechas ISO, diferencias en días |
| `text.js` | normalización y similitud de descripciones |
| `entities.js` | CUIT (con dígito verificador), CBU, nº de cheque/ECHEQ, comprobante, VEP |
| `model.js` | `Mov` y conversión desde el resultado del extractor |
| `ledger.js` | lector de mayores: detecta columnas por encabezado, apertura, totales, control del saldo |
| `classify.js` | clasificador determinista del ruido bancario AR (ley 25.413, SIRCREB, percepciones, comisiones, IVA, intereses, VEP, tarjetas, MP…) con control de plausibilidad del 0,6% |
| `match.js` | cascada de emparejamiento: referencia → exacto (asignación global) → agrupado N:1/1:N → tolerancia |
| `reconcile.js` | pendientes por tipo, ecuación de cierre, apertura vs. arrastre, asientos propuestos, bandeja, continuidad entre extractos |
| `workpaper.js` | papel de trabajo saldo a saldo (Markdown/CSV) y asientos (CSV) |
| `config.js` | los "mandos" con sus valores por defecto; se pisan por capas (estudio → cliente → cuenta) |

## Los mandos (modo deportivo)

Todo lo que el motor decide sale de `config.js` y se puede pisar:

```js
import { resolveConfig } from "./src/core/index.js";
const cfg = resolveConfig(
  { cuentas: { banco: "1.1.02.001 Banco Galicia CC" } },         // estudio: plan de cuentas
  { cliente: { pagoACuenta25413: 100 } },                         // cliente MiPyME
  { match: { toleranciaCents: 100, ventanaDias: { despues: 10 } } } // esta cuenta
);
```

Reglas de clasificación propias del cliente: `reconcile({ ..., reglas: [{ tipo, grupo, re }] })`
(se evalúan antes que las de fábrica).

## Interfaz (`conciliar.html` + `src/conciliar.js`)

En la app: botón **Conciliar** de la portada, o menú ⋮ → Secciones → **Conciliar** (desde cualquier pantalla), o `/conciliar`. Todo corre en el navegador.

- **Automático**: soltás el extracto (PDF/imagen) y el mayor (CSV). Reusa las plantillas que
  guardó el Extractor; si no hay, auto-detecta. Muestra el estado general (semáforo, saldos,
  diferencia no explicada) y la **bandeja**: lo rojo y amarillo abierto, lo verde plegado.
  Acciones: *Pedir al cliente* (arma el mensaje con las partidas sin identificar), *Confirmar* /
  *No es esto* en las propuestas, *Descargar asientos*, *Ver en el extracto* (recorte del PDF
  con la fila marcada).
- **Deportivo**: lo mismo + panel de **mandos** en vivo (ventanas, tolerancia, agrupados,
  % pago a cuenta 25.413, plan de cuentas, fecha de cierre; se guardan en el navegador) +
  **mesa de conciliación** para emparejar a mano.
- **Columnas del mayor**: si no se reconocen (o para corregirlas), se indican a mano con vista
  previa en vivo ("los saldos cierran") y se guardan como **plantilla de mayor** del sistema
  contable; la próxima vez se reconoce sola. Se descarga/importa como JSON (soltándolo en la página).
- **Papel de trabajo** con exportes: Markdown, CSV, asientos CSV, JSON y *Pendientes para el mes
  siguiente* (un JSON que se suelta junto con los archivos del mes siguiente para el arrastre).

## Probar

```bash
npm test                                   # tests del extractor y del núcleo
cd tools && npm install && cd ..           # una vez (pdfjs para leer el PDF desde Node)
node tools/conciliar.mjs samples/banco-rio-cc.pdf samples/mayor-banco-rio-cc.csv
node tools/conciliar.mjs extracto.pdf mayor.csv --config mandos.json --out salida/
```

`samples/mayor-banco-rio-cc.csv` es un mayor sintético armado para el extracto de ejemplo, con
partidas conocidas: un depósito que agrupa dos cobranzas, un cheque pendiente, un depósito en
tránsito, cuatro gastos/impuestos sin registrar y un crédito que el cliente no registró.

## Modo estudio (persistencia)

Con `PERSISTENCIA=on` (ver `docs/DEPLOY.md`, sección 4) la pantalla Conciliar trabaja por **cliente →
cuenta → mes**: los documentos se suben al servidor del estudio o a su bucket R2/S3 (cifrados si hay
`DOCS_CLAVE`), todo se autoguarda, cada mes trae solo los pendientes del anterior y pasa por
**borrador → preparado → revisado → cerrado** (cerrar exige diferencia no explicada = 0 y deja el mes en
solo lectura; cambiar documentos o decisiones de un mes preparado lo vuelve a borrador). Hay
**tablero de cartera**, plantillas de banco y de mayor **compartidas por el estudio**, mandos por cuenta,
control de concurrencia (si dos personas editan el mismo mes, la segunda recibe lo último) y un
registro de auditoría. Código: `server/persistencia.js` (SQLite con `node:sqlite`), `server/blobs.js`
(disco / S3 con firma SigV4 vía `aws4fetch`, cifrado AES-256-GCM), `server/api.js` (`/api/v1`).

## Roles

`server/roles.js`: lector → preparador → revisor → admin. Standalone (usuarios en la base, el del
`.env` es admin) o federado con Lockatus (`LOCKATUS_ROLES`). La API controla cada acción
(`exige(permiso)`), la pantalla muestra solo lo que el rol puede hacer y `REVISION_INDEPENDIENTE=on`
impide revisar lo propio.

## IA para bancos nuevos

`src/ia.js` arma un esqueleto anónimo del PDF (posiciones y tipos de celda, importes y fechas como
patrón) y elige entre las propuestas del modelo con la regla del saldo (`evaluarColumnas`);
`server/ia.js` sanea el esqueleto otra vez y llama al proveedor: Claude con el SDK oficial (salida
estructurada, fallback del servidor) o GPT / OpenRouter / local por la API compatible con OpenAI. Una
propuesta que cierra queda guardada como plantilla del banco. Verificado sobre los 148 casos del
dataset: ninguna fuga de datos en el esqueleto y, con una propuesta correcta y una equivocada, la
regla del saldo eligió siempre la correcta.

## Dataset sintético y benchmark

`datasets/conciliacion-sintetica/` tiene 148 casos con la respuesta correcta (ver su README), entre
ellos un set **adversarial** de trampas, y `node tools/dataset/bench.mjs` mide el lector y el motor
contra ellos (`RESULTADOS.md`). Lo que el dataset encontró y se corrigió:

| | Antes | Después |
|---|---:|---:|
| Extractos leídos exactos, con plantilla | 56% | 100% |
| Extractos leídos exactos, sin plantilla (auto-detección) | 64% | 99,4% |
| Pares encontrados (sin contar el set adversarial) | 65,3% | 99,7% |
| Verdes incorrectos en el set adversarial | 62 | 0 |
| Verdes incorrectos en todo el dataset | 0 / 1 sin plantilla | 0 / 0 |
| Falsos ajustes (operaciones tomadas por gastos del banco) | 21 | 0 |

- Lector: rol **Signo (D/H)**; saldo inicial/final tomado de los rótulos cuando no hay saldo
  corrido; fechas sin año (DD/MM) con el año del encabezado (`docYear`).
- **Auto-detección verificada**: prueba varias lecturas de las columnas (con o sin saldo,
  débito/crédito o al revés, columna D/H, agrupando importes por solapamiento o por borde derecho) y
  la regla del saldo elige la que cierra. Los rótulos con importe ("Saldo inicial al…: $ …") ya no
  se confunden con celdas de importe.
- Motor: estrategias **consolidado** (asiento mensual = N líneas del banco), **neto** (venta bruta −
  arancel − IVA = acreditación), **ampliado** (importe exacto con fecha lejana, en amarillo),
  agrupados de hasta 8 partidas y desempate por nombre en importes repetidos.
- **Conflicto de identidad**: si cheque, VEP o CUIT no coinciden, el par no se confirma ni se
  propone; si solo no coincide el nombre de la contraparte (en transferencias y sueldos), se propone
  en amarillo con el motivo. El comprobante no cuenta como conflicto (factura vs. recibo de la misma
  cobranza). El motor sigue buscando la alternativa correcta (por ejemplo, el agrupado del mismo cliente).
- Regla: si la lectura de un documento no está verificada, **nada se confirma solo**.
- Clasificador: el débito automático de un seguro ya no se toma por comisión del banco.
- Entidades: número de cheque con palabras en el medio ("CHEQUE CAMARA NRO …"); todos los
  comprobantes que cita una operación, no solo el primero.

## Papel de trabajo en PDF y Excel

"Papel (PDF)" arma el papel de trabajo para archivar (`src/core/papel-pdf.js`, con un generador de
PDF propio, sin dependencias: `src/core/pdf.js`): encabezado con cliente, cuenta, banco, período y
estado; del saldo del banco al de libros; el detalle de cada sección con fecha, origen (página o
fila), antigüedad y nota; los asientos propuestos con Debe y Haber; y las firmas de quién preparó,
revisó y cerró (con fecha), con número de página. "Papel (Excel)" trae lo mismo en dos hojas
(Conciliación y Asientos) con números y fechas reales.

## Reglas del estudio ("enseñar")

Cuando una leyenda no se reconoce (o se reconoce mal), "enseñar" en la partida propone el texto
("DB AUT SEGURO…") y el contador elige qué es: gasto o comisión del banco, impuesto ley 25.413,
retención o percepción, interés, una **cuenta de su plan**, o "no es del banco: hay que
identificarlo". Antes de guardar se ve a cuántos movimientos del mes toca. Las reglas se aplican
antes que las de fábrica, se guardan como texto (no como expresión regular) y en modo estudio son
de todo el estudio (crearlas: preparador; borrarlas: revisor).

Si hay IA configurada, el mismo diálogo ofrece **Sugerir con IA**: se manda solo la leyenda sin
números (CUIT, CBU, importes y fechas quedan como `#`) y si es débito o crédito. El texto exacto se
ve y se puede editar antes de preguntar (si quedó un nombre, se borra). La IA propone el tipo y la
parte fija de la leyenda; el contador revisa y guarda.

Cuando una regla nueva o editada toca un mes ya preparado o revisado, ese mes vuelve a borrador.

## Transferencias entre cuentas del mismo cliente

En modo estudio, al abrir un mes llegan los pendientes del banco de las **otras cuentas del mismo
cliente** en ese mes. Un débito de una cuenta y el crédito de otra, por el mismo importe y a pocos
días, se reconocen como **transferencia propia** (por ejemplo, el retiro de Mercado Pago al banco).
La cuenta que recibe propone el asiento (Banco a la otra cuenta); la que envía queda explicada sin
asiento, para no duplicarlo.

## Conciliación fiscal

Las retenciones y percepciones que cobra el banco (SIRCREB, percepciones de IVA, IIBB y Ganancias,
impuesto ley 25.413) solo se pueden computar si el agente las informó. `src/core/fiscal.js` las
cruza contra los registros:

- **Mis Retenciones** de ARCA (exportado en CSV o Excel) o el reporte de **SIRCREB**. Se reconocen
  por sus encabezados; si no, se indican las columnas una vez (plantilla del estudio). También se
  pueden traer directo de ARCA con **ARCANUM** (ver `docs/ARCANUM.md`).
- Cruce partida por partida: mismo impuesto, mismo importe, hasta 5 días. En ley 25.413 vale el
  total o el 33 % computable. Lo que queda se compara por impuesto y mes, porque hay agentes que
  informan un total mensual.
- Resultado: **coinciden**; **cobradas y no informadas** (no se pueden computar: hay que
  reclamarlas al agente); **informadas sin débito en este extracto** (otra cuenta, otro período o un
  error del agente). Va a la pantalla, al PDF y a la hoja Fiscal del Excel.

## Alertas y celular

Ver `docs/ALERTAS.md`: contador en el Tablero, lista de alertas y webhook opcional (n8n). En el
celular la conciliación entra en el ancho de la pantalla y el tablero se ve como tarjetas.

## Diagnóstico anónimo

Con un extracto o un mayor cargado aparece **"Descargá un diagnóstico anónimo"**
(`src/core/diagnostico.js`). Es un JSON con la forma de lo que pasó, para mandarlo cuando algo no
se lee o no concilia bien:

- formato, tipos de celda de las primeras filas, encabezados y columnas reconocidas;
- conteos de movimientos, clasificación y estrategias de emparejamiento;
- estado de la conciliación y de la conciliación fiscal, y errores.

No lleva importes, fechas, nombres de archivo, CUIT ni descripciones. Optativo: las leyendas que
ninguna regla reconoció, sin números. Antes de descargarlo se ve entero.

## Liquidaciones de tarjetas

El banco acredita un **neto** por liquidación (o varias juntas); la liquidación de la procesadora
explica de dónde sale. Se suelta la planilla que exporta la procesadora (Excel o CSV) junto con el
extracto y el mayor, y Fulgoria (`src/core/tarjetas.js`):

- la reconoce por sus encabezados (fecha de pago, nº de liquidación, tarjeta, ventas brutas,
  arancel, IVA, costo financiero, retenciones y percepciones, neto). Si no, se indican las columnas
  una vez y queda como plantilla de esa procesadora (compartida con el estudio);
- suma los cupones de una misma liquidación si la planilla viene por cupón;
- verifica cada liquidación: **bruto − descuentos = neto** (la regla del saldo de la liquidación);
- busca, para cada crédito del banco que el libro no tiene, la liquidación con ese neto (o varias
  pagadas el mismo día que suman ese neto), a no más de 4 días de la fecha de pago. Si el banco
  nombra otra tarjeta, o la liquidación no cierra, queda en amarillo para revisar;
- propone el asiento: **Banco** (neto) + arancel, IVA crédito fiscal, costo financiero, retenciones
  y percepciones **a Tarjetas a cobrar** (bruto). Si la venta bruta ya estaba registrada en el libro
  del banco, se empareja con ella y el asiento es solo el de los descuentos (a Banco).

Las cuentas están en el plan de cuentas (modo Deportivo): Tarjetas de crédito a cobrar, Aranceles
y comisiones de tarjetas, Retenciones IVA / Ganancias / IIBB (tarjetas), además de las existentes.

## Asientos para cada sistema contable

### El formato de tu sistema, aprendido de un ejemplo

En "Descargar asientos" → **Agregar el formato de mi sistema**, el contador sube un archivo de
importación de asientos que su sistema contable acepta (Excel, CSV, TXT con separadores o de ancho
fijo; uno o dos asientos alcanzan). Fulgoria (`src/core/formato-asientos.js`) deduce:

- el tipo de archivo, separador, codificación (UTF‑8 o Windows/Latin‑1), BOM y saltos de línea;
- si tiene títulos, y qué es cada columna: fecha, número de asiento, cuenta, Debe, Haber, importe
  con D/H aparte o pegado ("1980.00D"), importe con signo, concepto, detalle, valores fijos (los que
  se repiten en todas las filas de su tipo, como un circuito o una sucursal) y columnas opcionales;
- el formato de fecha (DD/MM/AAAA, AAAAMMDD, D/M/AA…), de importes (decimales, miles, cero vacío o
  "0,00", negativos), de cuenta (código con o sin puntos, nombre, o ambos) y la numeración
  (correlativa o por fecha, con ceros a la izquierda);
- si cada asiento lleva una fila de cabecera (fecha y concepto) seguida de las cuentas, o repite
  los datos en cada línea, y si hay una línea en blanco entre asientos.

El contador ve lo que se entendió, corrige cualquier columna, mira una **vista previa con los
asientos del mes** y le pone el nombre que quiera. El formato se guarda (y en modo estudio se
comparte con el estudio, como las plantillas) **sin ningún dato del ejemplo**: solo la forma, los
títulos y los valores fijos.

### Por qué no hay formatos de sistemas armados de antemano

Fulgoria no trae el formato de ningún sistema contable escrito a mano: si el sistema lo cambia, el
formato armado deja de servir sin que nadie se entere. Cada estudio lo aprende de un ejemplo de su
propio sistema (y si el sistema cambia, sube un ejemplo nuevo). Además está el CSV genérico
(asiento, fecha, cuenta, debe, haber, concepto, origen) para revisar o para sistemas que leen
planillas.

En el plan de cuentas (modo Deportivo) cada cuenta se puede escribir como **"código nombre"**
(`1.1.2.01 Banco Río`): cada formato toma el código o el nombre según lo que use el sistema.

### XML y dos archivos

- **XML** (`src/core/formato-xml.js`): del ejemplo se deduce qué elemento es el asiento y cuál la
  línea (el que se repite con un importe), y qué campos lleva cada uno (atributos o elementos hoja,
  también anidados como `<Importe><Debe>`). Se reconocen igual que las columnas de una planilla y se
  genera el mismo XML: declaración y codificación, raíz, sangría y elementos autocerrados. Lo que
  está fuera de los asientos (por ejemplo, `<Empresa>001</Empresa>`) queda fijo y se muestra antes
  de guardar; una fecha suelta fuera de los asientos pasa a ser la del día. Sin DTD ni entidades
  externas: un `DOCTYPE` se rechaza.
- **Dos archivos** (cabeceras y movimientos): se eligen los dos juntos. Fulgoria reconoce cuál es la
  cabecera y por qué columna se unen (el número de asiento), aprende cada uno con su forma (separador,
  ancho fijo, Excel, codificación) y genera los dos con los mismos nombres, juntos en un `.zip`.
- **Número de renglón**: una columna 1, 2, 3… que vuelve a 1 en cada asiento se reconoce y se
  genera sola.

## Pendiente

- IA también en el Extractor (hoy se ofrece en Conciliar).
- Traducciones de la pantalla de conciliación (hoy solo en español).
- Mis Retenciones en ARCANUM (la receta y el endpoint del lado de ARCANUM).
