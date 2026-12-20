# Ayuntamientos con convenio (Fase 6)

Un archivo `<id>.json` por ciudad. El backend los carga al arrancar (`MUNICIPAL_CITIES_DIR` cambia la carpeta). Los `*.example.json` no se cargan nunca: `villaejemplo.example.json` es una ciudad ficticia de muestra.

El esquema está en `src/providers/municipal/schema.ts` (zod). Si un JSON no es válido o le falta una variable de entorno, esa ciudad queda desactivada y `/health` (campo `official`) dice por qué. El resto sigue funcionando.

## Campos

| Campo | Qué es |
|---|---|
| `id`, `name` | Identificador (minúsculas y guiones) y nombre. El proveedor se llama `municipal:<id>`. |
| `enabled` | `false` la desactiva sin borrar el archivo. |
| `agreement` | Referencia del convenio (opcional, informativo). |
| `auth` | `none`, `bearer` (`tokenEnv`), `header` (`header` + `valueEnv`) o `basic` (`userEnv` + `passwordEnv`; en MQTT es el usuario y la contraseña). **Solo nombres de variables de entorno, nunca el secreto.** |
| `transport` | `rest` (`url`/`urlEnv`, `pollMs` ≥ 250, por defecto 1000), `mqtt` (`url`/`urlEnv`, `topics`, `clientIdEnv`, `reconnectMs`) o `websocket` (`url`/`urlEnv`, `subscribeMessage`, `reconnectMs`). Si la URL es privada, usa `urlEnv`. |
| `format` | `j2735` (SPaT/MAP J2735 en JSON) o `fields` (campos propios, ver abajo). |
| `topology` | `inline` (cruces escritos aquí), `rest` (`url`/`urlEnv`, `refreshMin`; MAP J2735 o formato simple) o `feed` (MAP por el mismo canal; solo con `j2735`). |

### Formato `fields`

- `itemsPath`: dónde está la lista de grupos semafóricos (`"datos.grupos"`; `""` = la raíz).
- `intersectionId`, `signalGroup`, `state`: rutas con puntos dentro de cada elemento.
- `stateMap`: valor del feed → `green` / `amber` / `red` / `unknown`. **Un valor que no esté en el mapa se trata como `unknown`**: nunca se adivina un color.
- `likelyEndTime` (obligatorio), `minEndTime` y `maxEndTime` (opcionales): fin de la fase. Si no se mapean min y max, el fin probable se toma como exacto.
- `timeUnit`: `epoch_ms`, `epoch_s`, `iso`, `seconds_left` o `tenths_left`. Los dos últimos cuentan desde `timestamp` o, si no hay, desde que llega el mensaje.
- `timestamp` + `timestampUnit`: hora a la que se generó el dato. Se usa para la regla de los 3 s; un dato que llega con retraso ya llega envejecido.

### Topología `inline` / simple

```json
{ "id": "C-101", "lat": 40.41678, "lon": -3.70379,
  "approaches": [ { "heading": 90, "signalGroups": [2, 3], "straightGroup": 2 } ] }
```

- `heading` es el rumbo **de llegada** al cruce (0 = se llega yendo hacia el norte), como en el catálogo de la app.
- Un semáforo de OSM se asocia al cruce si está a ≤ 40 m de `lat`/`lon` y su rumbo de llegada coincide con el de un brazo (±45°).
- Si un brazo tiene varios grupos y no se indica `straightGroup`, solo se da dato cuando todos los grupos dicen lo mismo.
- Con `format: "j2735"`, el `id` es `"región:id"`; un número se toma como región 0.

## Reglas que aplica el backend

- Dato oficial sin actualizar durante más de 3 s: `unknown`. El agregador pasa a la siguiente fuente (colaborativo), o el semáforo sale gris.
- Prioridad: oficial (100) > colaborativo (50) > simulador (0).
- En producción las URLs deben ir cifradas (`https`, `wss`, `mqtts`).
