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

Un admin la hace desde **Conciliar → Ajustes → ARCANUM**: dirección, clave de API y, opcionalmente, el CUIT
representante. La clave queda cifrada con `DOCS_CLAVE` y no se vuelve a mostrar. También se puede
configurar desde el `.env`:

```
ARCANUM_URL=https://arcanum.tu-estudio.com
ARCANUM_API_KEY=…      # una clave de ARCANUM con permiso de lectura
ARCANUM_CUIT=…         # opcional
```

El CUIT de cada cliente se carga en sus datos (al crearlo o editándolo).

## Contrato del endpoint

```
GET {ARCANUM_URL}/api/mis-retenciones/{cuit}?desde=AAAA-MM-DD&hasta=AAAA-MM-DD[&cuit={representante}]
X-API-Key: {clave}
```

Respuesta `200`:

```json
{
  "retenciones": [
    {
      "fecha": "2026-06-05",
      "impuesto": "IVA",
      "regimen": "Percepción IVA RG 2408",
      "tipo": "Percepción",
      "importe": 1500.00,
      "cuitAgente": "30500010912",
      "agente": "BANCO DEL RIO SA",
      "certificado": "000123"
    }
  ]
}
```

- `fecha`: AAAA-MM-DD o DD/MM/AAAA.
- `importe`: número, o texto con formato argentino (`1.500,00`).
- `impuesto` y `regimen`: la descripción de ARCA. De ahí sale el impuesto: IVA, Ganancias, Ingresos
  Brutos o ley 25.413.
- Los nombres de ARCA en camelCase también valen (`fechaRetencionPercepcion`,
  `importeRetenidoPercibido`, `denominacionAgente`, `numeroCertificado`…). También se acepta un
  arreglo directo, `items` o `data`.

Errores: `401`/`403` se leen como "la clave no sirve o no tiene permiso para ese CUIT". `404` se lee
como "esta versión de ARCANUM todavía no ofrece Mis Retenciones", y Fulgoria sugiere subir el archivo
a mano.

Prueba de conexión: `GET {ARCANUM_URL}/api/health` (sin clave).

## Estado

El endpoint `/api/mis-retenciones` **todavía no existe en ARCANUM**. ARCANUM ya obtiene Mis
Comprobantes con una receta del navegador (Fisherboy), y Mis Retenciones se haría de la misma
manera: receta, parser del CSV que exporta ARCA y la ruta de arriba. Mientras tanto, la importación
manual cubre todo.
