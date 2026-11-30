# Alertas

Fulgoria marca lo que está esperando a alguien del estudio en toda la cartera. Las alertas se
calculan en el momento y desaparecen solas cuando se resuelve lo que las causa.

| Tipo | Nivel | Cuándo |
|---|---|---|
| `diferencia` | rojo | El mes tiene diferencia no explicada y no está cerrado |
| `por_revisar` | amarillo | Preparado: falta que lo revise alguien |
| `sin_cerrar` | amarillo | Un mes anterior al pasado que todavía no se cerró |
| `fiscal` | amarillo | Retenciones o percepciones que el banco cobró y el agente no informó |
| `pendientes_viejos` | amarillo | En el último mes de la cuenta, partidas de hace más de 90 días |
| `respuesta_cliente` | info | El cliente contestó un pedido y nadie volvió a trabajar ese mes |

En la pantalla aparecen con un contador en **Tablero** y como lista arriba del tablero. Tocar una
alerta abre ese mes. En el celular, el tablero se ve como tarjetas con los últimos tres meses de cada
cuenta.

API: `GET /api/v1/alertas` → `{ alertas: [{ clave, tipo, nivel, texto, cliente, cuenta, periodo, cents? }], webhook }`.

## Webhook (n8n u otro)

Un admin lo configura desde **Conciliar → Ajustes → Alertas por webhook**: la dirección, un secreto
opcional para firmar (queda cifrado con `DOCS_CLAVE` y no se vuelve a mostrar) y qué eventos mandar.
**Mandar una prueba** envía un evento `prueba` y muestra qué respondió el webhook. Lo configurado ahí
manda sobre el `.env` (`ALERTAS_WEBHOOK` y `ALERTAS_WEBHOOK_SECRETO`); dejar la dirección vacía lo
apaga.

Con el webhook activo, Fulgoria manda un `POST` con JSON:

- `alerta.nueva`: una alerta que no estaba en la revisión anterior. Fulgoria revisa cada 15 minutos
  y unos segundos después de cada cambio (guardar un mes, una respuesta del cliente). La primera
  revisión después de arrancar solo toma nota de lo que ya había, para no mandar todo de golpe.
- `mes.estado`: un mes pasó a preparado, revisado o cerrado, o se reabrió.

```json
{ "app": "fulgoria", "evento": "alerta.nueva", "fecha": "2026-11-30T12:00:00.000Z",
  "alerta": { "clave": "diferencia:…:2026-10", "tipo": "diferencia", "nivel": "rojo", "texto": "Diferencia no explicada",
              "cliente": "Ferretería El Tornillo SRL", "cuenta": "Banco del Río cc", "periodo": "2026-10", "cents": 1234500 } }
```

```json
{ "app": "fulgoria", "evento": "mes.estado", "fecha": "…", "accion": "cerrar", "estado": "cerrado",
  "usuario": "ana", "cliente": "…", "cuenta": "…", "cuentaId": "…", "periodo": "2026-10", "diferencia": 0 }
```

Con `ALERTAS_WEBHOOK_SECRETO`, cada pedido lleva `X-Fulgoria-Firma: sha256=<hex>`: el HMAC-SHA256 del
cuerpo tal como llegó. En n8n se verifica con un nodo Crypto (HMAC, SHA256, hex) sobre el body crudo.
