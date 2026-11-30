# Fulgoria ↔ ARCANUM

La conciliación fiscal cruza lo que el banco cobró (SIRCREB, percepciones de IVA, IIBB y Ganancias,
impuesto ley 25.413) contra lo que el agente informó a ARCA. Los registros llegan de dos maneras:

1. **A mano.** Se suelta el archivo exportado de ARCA (Mis Retenciones → Consultar → exportar CSV o
   Excel) o el reporte de SIRCREB, junto con el extracto. Fulgoria reconoce las columnas por sus
   encabezados. Si no las reconoce, se indican una vez y quedan como plantilla del estudio.
2. **Con ARCANUM.** Con la conexión configurada, cada mes muestra **Traer de ARCA**. Fulgoria pide
   las retenciones del CUIT del cliente para el mes abierto. Las guarda como un CSV más del mes
   (queda la evidencia de lo que ARCA informaba ese día) y las cruza igual que un archivo subido.

Todo es lectura: Fulgoria nunca presenta ni modifica nada en ARCA.

## Configuración

Un admin la hace desde **Conciliar → Ajustes → ARCANUM**: dirección y clave de API (queda cifrada
con `DOCS_CLAVE` y no se vuelve a mostrar). También se puede desde el `.env`:

```
ARCANUM_URL=https://arcanum.tu-estudio.com
ARCANUM_API_KEY=…
```

- **La clave de API de ARCANUM:** con rol `lectura` alcanza para traer lo que ARCANUM ya bajó. Para
  que Fulgoria le pida bajar un mes, hace falta `operador` (con los CUIT de los clientes) o `admin`.
- **El CUIT de cada cliente** se carga en sus datos (al crearlo, o la primera vez que se toca "Traer de ARCA").
- **En ARCANUM, cada cliente tiene que tener su clave fiscal cargada** (Mis Comprobantes → credencial
  del CUIT): es con la que ARCANUM entra a ARCA. Con qué CUIT se entra lo decide esa credencial.

## Cómo funciona

1. "Traer de ARCA" le pide a ARCANUM las retenciones del mes y qué parte del mes tiene bajada.
2. Si ARCANUM tiene el mes completo, Fulgoria las importa y las guarda como un CSV del mes.
3. Si no lo tiene, Fulgoria no importa a medias. Ofrece **Bajarlo ahora**: ARCANUM entra a ARCA con
   su robot (Fisherboy), y a los pocos minutos se vuelve a tocar "Traer de ARCA". Si ARCA pide un
   captcha, alguien lo resuelve desde la vista en vivo de ARCANUM. Si la última vez falló, Fulgoria
   muestra por qué.

## Qué se cruza con el banco

- **Por código de impuesto**: ARCANUM 2.6 trae los datos de la API de ARCA, con el impuesto como
  código. 30, 216 y 767 (SICORE) son IVA; 10, 11, 217, 218 y 787 son Ganancias.
- **Anulaciones**: llegan en negativo y restan.
- **Lo que Mis Retenciones no informa**: Ingresos Brutos (provincial: con SIRCREB) y la ley 25.413.
  Lo que el banco cobró de esos impuestos queda "sin registro para controlar", no "a reclamar".
- **Otros agentes**: lo que retuvo un cliente o percibió un proveedor no pasa por el banco. Se
  cruzan con el extracto los registros de agentes que son bancos (los que coincidieron con algún
  débito, o con "banco" en el nombre). Si no se puede saber, las retenciones van aparte y las
  percepciones se cruzan. Lo de otros agentes se muestra aparte y va al papel de trabajo.

## Contrato (ARCANUM 2.5.0)

```
GET  {ARCANUM_URL}/api/mis-retenciones/{cuit}?desde=AAAA-MM-DD&hasta=AAAA-MM-DD
POST {ARCANUM_URL}/api/mis-retenciones/{cuit}/sincronizar   { "desde": "…", "hasta": "…" }  → 202
X-API-Key: {clave}
```

Respuesta del `GET`:

```json
{
  "ok": true,
  "retenciones": [
    {
      "fecha": "2026-06-05",
      "impuesto": "767 - SICORE - IVA",
      "codigoImpuesto": 767,
      "regimen": "493 - Percepción IVA RG 2408",
      "codigoRegimen": 493,
      "tipo": "Percepción",
      "importe": 1500.00,
      "cuitAgente": "30314159264",
      "agente": "BANCO DEL RIO SA",
      "certificado": "000123",
      "comprobante": "0001-00012345",
      "fechaComprobante": "2026-06-05"
    }
  ],
  "cobertura": { "cubre": true, "faltan": [], "enCurso": null, "ultimaCorrida": { "corrida": 4, "estado": "terminado", "error": null }, "credencial": true }
}
```

Fulgoria también acepta los nombres de ARCA en camelCase (`fechaRetencionPercepcion`,
`importeRetenidoPercibido`, `denominacionAgente`, `numeroCertificado`…), un arreglo directo, `items`
o `data`.

Errores:

| Código | Significado |
|---|---|
| `401` | La clave de API no sirve. |
| `403` | La clave no tiene ese CUIT, o no tiene permiso para pedir una bajada. |
| `404` | Esa versión de ARCANUM todavía no tiene Mis Retenciones (hace falta la 2.5.0); Fulgoria sugiere subir el archivo a mano. |
| `409` | Ya hay una bajada en curso para ese CUIT, o ARCA rechazó la clave fiscal. |

Prueba de conexión: `GET {ARCANUM_URL}/api/health` (sin clave).

## Del lado de ARCANUM

Mis Retenciones se baja con la misma clave fiscal y las mismas corridas que Mis Comprobantes (ver el
README de ARCANUM). La receta tiene su propio editor en el panel de ARCANUM (Fisherboy y Mis
Comprobantes).

**Hay que mirar la primera corrida real.** El login y la apertura del servicio son los de Mis
Comprobantes, ya verificados. Los pasos dentro de Mis Retenciones (fechas, Consultar, Exportar)
todavía no se probaron contra ARCA. Conviene lanzar la primera desde el panel de ARCANUM ("Mis
Retenciones" en qué sincronizar) y mirarla en vivo; si un paso falla, se ajusta en la receta.
