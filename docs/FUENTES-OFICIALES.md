# Fuentes oficiales (Fase 6): DGT 3.0 y ayuntamientos

Código: `backend/src/providers/official/` (común), `dgt30/` y `municipal/`. Tests: `backend/test/official.test.ts`, `dgt30.test.ts` y `municipal.test.ts`. Usan un broker MQTT (aedes) y servidores REST y WebSocket locales, sin endpoints ni credenciales reales.

## Cómo encaja

```
MQTT/REST/WS ─► transporte ─► traductor ─► OfficialSignalStore ─► agregador (prioridad 100)
                (reconecta)    (J2735 o     (topología + fases,     (oficial > colaborativo 50
                               campos)       lastUpdate)             > simulador 0)
```

- **Asociación con OSM.** Un semáforo de OSM se une a un cruce oficial si está a ≤ 40 m de su punto de referencia y su rumbo de llegada coincide con un brazo de entrada (±45°). Los brazos salen del MAP: carriles de entrada de vehículos, agrupados por rumbo. No hace falta una tabla de equivalencias a mano.
- **Grupo de cada brazo.** Si el MAP marca un único grupo para el movimiento recto, se usa ese. Si no, solo hay dato cuando todos los grupos del brazo dicen lo mismo.
- **Nunca se inventa.** Se descartan, y la aproximación cae a la siguiente fuente o a "sin datos":
  - estados apagado, intermitente y sin dato;
  - valores que no estén en el `stateMap`;
  - fases sin `maxEndTime`.
- **3 s.** `lastUpdate` es la hora de recepción, o la del propio mensaje si es más vieja. El agregador aplica la regla común: más de 3 s sin actualizar → `unknown`.
- **En la app.** Lo oficial se muestra siempre con número sólido (el `likelyTime` de la central), sin "≈" ni etiqueta. Esto cambia lo decidido en la Fase 4, donde un oficial con margen llevaba "≈". Lo estimado sigue llevando siempre "≈".
- **`/health`.** El campo `official` lista cada fuente: `active`, `connected`, `reason`, `lastMessageAt`, `intersections` y `badMessages`. `providers` solo incluye las activas.

## DGT 3.0: qué es público y qué se supone

Publicado en la wiki para desarrolladores de DGT 3.0 (github `dgt30-eng/General`, páginas MQTT y API):

- MQTT sobre TLS (puerto 8883), con usuario y contraseña que da la plataforma. La IP de origen tiene que estar registrada.
- REST con certificado X509 de cliente (.pfx, válido 1 año). `GET {base}/v1/token` devuelve `{ issuedAt, expiration, token: "Bearer …" }`.
- Un token caducado devuelve HTTP 400 con `code: 6`. Hay que pedir otro.

No está publicado, y por eso se supone:

| Supuesto | Dónde se cambia |
|---|---|
| Los mensajes de semáforos son SPaT/MAP de SAE J2735 (perfil ETSI) **en JSON**. Se aceptan MessageFrame, SPATEM/MAPEM o el cuerpo directo, y nombres con guion o camelCase. | `dgt30/translator.ts` (+ `official/j2735.ts`) |
| Los temas MQTT no se conocen: se configuran (`DGT30_SPAT_TOPICS`, `DGT30_MAP_TOPICS`). | entorno |
| La topología se pide por REST en una ruta configurable (`DGT30_TOPOLOGY_PATH`) y llega como MAP J2735 o en el formato simple. | `dgt30/translator.ts` |
| El token se pide con GET. `expiration` puede venir en epoch s, epoch ms o ISO. | `dgt30/rest.ts` |
| La clave del cruce es `región:id` (IntersectionReferenceID). | `official/j2735.ts` |

Si la DGT entrega UPER binario, DATEX II o un JSON propio, solo hay que cambiar `translateDgtMessage` y `translateDgtTopology`. Un mensaje binario hoy se cuenta en `badMessages` y se ignora.

## Ayuntamientos

Un JSON por ciudad en `backend/config/cities/`. El esquema y los campos están en `backend/config/cities/README.md`, y hay un ejemplo ficticio en `villaejemplo.example.json`. Transportes: REST (sondeo), MQTT o WebSocket. Formatos: J2735 o campos propios con `stateMap`. Topología: escrita en el JSON, por REST o por el propio feed (MAP).

## Qué tiene que conseguir el usuario para activarlo

1. **DGT 3.0:** alta como consumidor de datos en la plataforma ("Forma parte de la DGT 3.0", dgt.es). Te dan:
   - usuario y contraseña MQTT, broker y client ID;
   - registro de la IP fija del servidor;
   - certificado .pfx con su contraseña para la REST;
   - **los nombres de los temas y el formato de los mensajes de semáforos (SPaT/MAP)**, y la ruta de la topología.
   
   Hay que confirmar que el caso de uso de semáforos está disponible y para qué ciudades.
2. **Ayuntamientos:** un convenio con cada uno, que dé:
   - la URL del feed SPaT y su transporte;
   - el formato o diccionario de campos;
   - la topología de los cruces (MAP, o una lista con posición, brazos y grupos);
   - el token o el usuario y la contraseña.
   
   Con eso se escribe su `<ciudad>.json`; sin tocar código, salvo que el formato sea binario.
3. En el servidor, poner las variables de `backend/.env.example` (sección Fase 6) y montar el .pfx fuera de la imagen.

## Sin probar

- Ningún endpoint real (DGT ni ayuntamientos). Los formatos reales pueden diferir de los supuestos.
- TLS mutuo con un .pfx real: los tests usan HTTP local sin certificado.
- Mensajes J2735 en UPER binario.
