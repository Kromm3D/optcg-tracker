# Rama `feature/image-download-throughput` — por qué existe

> Creada el 2026-10-17 desde `feature/prefetch-queue` (la cola continua de 16
> descargas, commit `644cc160`). **No parte de `feature/web-mvp`**: este tema es
> solo de la app móvil y no debe arrastrar los commits de la web.

## Problema

El "Offline image pack" (Ajustes, `app/src/lib/imagePrefetch.ts` +
`app/src/lib/imageStore.ts`) descarga las ~4672 variantes de carta desde
`image_source` (sitio oficial, `en.onepiece-cardgame.com`) a
`Paths.document/cards/<SET>/…`. En el móvil de Eloi (Xiaomi 2311DRK48G) va
"absurdamente lento": tarda horas y a veces se queda parado.

## Qué se midió (y qué NO)

Medido el 2026-10-17, build debug, wifi con señal mediocre:

| Dato | Valor |
|---|---|
| Velocidad observada en el móvil (cola de 16, límite de OkHttp en 5) | ~0,9 img/s al empezar, ~3–4 img/s después |
| Desde el PC con 16 conexiones | ~8,8 img/s |
| Un PNG de prueba (`OP03-010.png`) desde el PC | 226 KB, ~1,5 s (≈150 KB/s por conexión) |
| Archivos `.part` a medias en el móvil | hasta ~1,8 MB cada uno |
| Tráfico real recibido por `wlan0` durante la descarga (parcheado a 16) | ~200 KB/s en total |
| Primer intento (wifi caído) | 4422 fallos de DNS seguidos, todos marcados como fallidos |
| Servidor | Tokio, HTTP/1.1 (una conexión por descarga) |

**No medido todavía:** el tamaño medio real de las 4672 imágenes (hay que hacer
`HEAD`/`Content-Length` sobre una muestra) y la velocidad con buena señal wifi
o datos móviles.

## Hipótesis y por qué cambió

1. *Primera hipótesis (incorrecta como causa única):* `expo-file-system`
   (Android) usa un `OkHttpClient()` compartido (`FileSystemDownload.kt`,
   `sharedHttpClient`) cuyo `Dispatcher` deja solo **5 peticiones por host**,
   así que los 16 workers de `CONCURRENCY` se encolan de 5 en 5.
2. *Prueba:* se parcheó a `maxRequestsPerHost = 16` con `patch-package`
   (receta abajo). Resultado: **no mejoró**. Aparecieron
   `SocketTimeoutException: timeout` y la descarga se quedó parada en ~680
   archivos con ~200 KB/s de tráfico total.
3. *Conclusión provisional:* el cuello de botella es el **ancho de banda**
   (imágenes grandes, enlace del móvil ~200 KB/s), no el número de conexiones.
   Con 16 conexiones compitiendo por un canal estrecho, cada una recibe tan
   poco que algunas superan el `readTimeout` de 10 s de OkHttp y fallan.
   El parche se descartó y se revirtió; **no está en el repo**.

Tampoco hace falta "cachear los links": las URLs ya están en `index.json`; no
hay consulta previa que ahorrar.

## Restricciones

- **Copyright (CLAUDE.md, "Card art"):** en móvil el arte NO puede servirse
  desde infraestructura propia. No vale subir copias a un bucket/CDN y bajarlas
  de ahí (eso es solo para la web, ver `docs/WEB_DEPLOY.md`).
- Sin dependencias nuevas sin preguntar.
- `expo-file-system` no expone el `Dispatcher` ni el `readTimeout`; cambiarlos
  exige parchear la librería nativa (y recompilar).

## Qué se quiere conseguir

1. **Medir bien primero:** tamaño medio/total real del pack, y velocidad con
   buena señal (móvil junto al router y/o datos móviles).
2. **Concurrencia más baja y adaptativa** (≈6, no 16) si el enlace es el
   límite: menos timeouts, mismo caudal total.
3. **Manejo de fallos en `imagePrefetch.ts`:** parar y avisar tras N fallos
   seguidos (p. ej. sin red/DNS) en vez de marcar miles de imágenes como
   fallidas; reintento con backoff; que "Reanudar" retome solo lo que falte.
4. **Progreso honesto:** mostrar MB descargados / totales y velocidad, para que
   el usuario sepa si va a tardar 10 minutos o 3 horas.
5. Valorar descargar **solo lo que el usuario necesita** (sets que posee o
   busca) en vez de las 4672 variantes de golpe.

## Receta del parche descartado (por si hace falta repetirlo)

En `node_modules/expo-file-system/android/src/main/java/expo/modules/filesystem/FileSystemDownload.kt`:

```kotlin
import okhttp3.Dispatcher
// …
private val sharedHttpClient = OkHttpClient.Builder()
  .dispatcher(Dispatcher().apply {
    maxRequestsPerHost = 16
    maxRequests = 64
  })
  .build()
```

Se generaba con `npx patch-package expo-file-system` (`patch-package` ya está en
`postinstall`) y requiere `npx expo run:android` para surtir efecto. **Solo
tiene sentido** si se demuestra que el límite de 5 es el problema con un enlace
bueno; con el enlace actual empeoraba (timeouts).

## Cómo probar en el móvil

```bash
# desde app/ (terminal con Docker NO necesario aquí)
npx expo run:android
# contar archivos ya descargados (adb de Android SDK platform-tools):
adb exec-out run-as com.kromm.horohorotcg sh -c 'find files/cards -type f ! -name "*.part" | wc -l'
# tráfico recibido por wifi (dos lecturas separadas 5 s; diferencia = bytes):
adb shell "cat /proc/net/dev | grep wlan0"
```

Móvil de pruebas: serie `ORCYSGQCT4AATGF6`; paquete `com.kromm.horohorotcg`.

## Estado

Rama creada, **sin cambios de código todavía**. Primer paso: medir (punto 1).
