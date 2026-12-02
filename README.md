# MiAsistencia360 REQ checker

Automatización Playwright para consultar REQ, detectar respuestas de agentes y extraer enlaces visibles de adjuntos.

## Requisitos

- Node.js y pnpm.
- Acceso de red a MiAsistencia360.
- Navegador de Playwright instalado: `pnpm exec playwright install chromium`.

## Autenticación

```bash
pnpm run auth
```

Inicia sesión en el navegador. Cuando aparezca el catálogo, vuelve a la terminal y presiona Enter e indica el usuario del portal. Repite `pnpm run auth` o usa **Cuentas** en el tablero para agregar otra cuenta. Si ingresas el mismo usuario, solo se renueva esa cuenta. El nombre guardado es una etiqueta local, no una identidad verificada.

Las sesiones nuevas se guardan por cuenta junto a `AUTH_FILE` (por defecto `playwright/.auth/miasistencia.json`). Si ya existe la sesión anterior, se conserva. Nunca agregues los archivos de sesión ni las preferencias de REQ a Git; sus carpetas son privadas y la contraseña no se guarda.

La consulta manual y el monitor prueban otra cuenta si el portal informa que la REQ no aparece o la sesión expiró. Cuando encuentran la REQ, recuerdan la cuenta para futuras consultas y descargas de sus adjuntos. Un error indeterminado, como un fallo de red, no equivale a que la REQ no exista.

Al agregar REQ desde el tablero o la API, se consultan automáticamente solo las nuevas y se guardan sus datos para el tablero. Si hay otra operación en curso, esperan a que termine; si todavía no hay una sesión guardada, esperan al inicio de sesión desde **Cuentas**. Esta primera consulta no envía alertas a Teams ni cambia el horario del monitoreo habitual.

## Consultar una REQ

```bash
pnpm check-req --req REQ000007780445
```

También puedes usar una variable de entorno:

```bash
REQ_NUMBER=REQ000007780445 pnpm check-req
```

## Consultar varias REQ

Crea un archivo con una REQ por línea:

```text
REQ000007780445
REQ000007780446
```

Ejecuta:

```bash
pnpm check-req --file reqs.txt
```

El resultado se guarda en `artifacts/req-responses.json`. Usa `--output ruta.json` para cambiarlo y `--headed` para ver el navegador.

## Criterio de respuesta

El estado oficial del portal tiene prioridad: cuando está `Finalizado` (o `Completed`/`Finalized` en inglés), la conversación queda `Finalizada`. Para solicitudes abiertas, si el último comentario de Operaciones contiene `en validación` o `en proceso de validación`, queda `En validación` y no genera una alerta de acción requerida. En los demás casos, la automatización identifica el comentario más reciente de Operaciones como el primer comentario cuyo autor es distinto del solicitante. Cuando «Petición para» incluye además inicial, ID y correo, usa el nombre identificado en el encabezado si coincide exactamente con una línea de esa tarjeta; si no puede identificarlo, no atribuye comentarios a Operaciones. La conversación queda `Respondida` cuando existe al menos un comentario o adjunto del solicitante posterior a ese comentario de Operaciones. Si Operaciones comentó y el solicitante todavía no contestó, queda `Pendiente de respuesta`. Los resultados guardados antes de esta corrección requieren una nueva consulta para actualizar su clasificación; no se modifican automáticamente.

El estado original del portal se conserva en `status`. El estado calculado se entrega en `conversationStatus`, junto con `latestOperationsComment` y `requesterRepliesAfterOperations`.

Cada resultado incluye estado, solicitante, comentarios, respuestas de agentes, respuesta más reciente y adjuntos. Algunos enlaces de descarga son temporales o requieren la sesión autenticada.

En el menú de acciones de una REQ, debajo de **Abrir en el portal**, aparecen los enlaces directos a los pull requests de Azure DevOps registrados para esa solicitud. Si la descripción solo contiene los campos `Url azure` y `Código de pullrequest`, el tablero puede armar el enlace a partir de ambos. En **Información de la REQ → Datos de la solicitud → Editar enlace del PR**, puedes corregir los enlaces del menú en este navegador, sin cambiar la solicitud en MiAsistencia360 ni las notificaciones.

Por defecto, **Solo la última REQ por microservicio y tipo** oculta solicitudes anteriores según la fecha de creación dentro de la misma combinación. Una REQ con varios microservicios se mantiene si es la más reciente para al menos uno de ese tipo. Las REQ sin fecha de creación, microservicio o tipo, y las empatadas en la fecha más reciente, no se ocultan por esta opción. Desactívala o usa **Limpiar filtros** para ver el historial completo. Esto no cambia qué REQ monitorea el servicio.

## Notificaciones opcionales en Microsoft Teams

En el tablero local, abre **Configuración → Notificaciones** para agregar, editar o eliminar hasta diez webhooks de Microsoft Teams o Workflows, que se muestran como una lista con su servidor y su estado. Eliminar el último deja la lista vacía de forma persistente (las alertas no se envían hasta agregar otro). Cada eliminación pide confirmación en la propia fila. Cada alerta se intenta en todos los destinos; guardar no envía un mensaje de prueba. Las URLs se guardan en el servidor y permanecen ocultas por defecto. Si algún destino falla, la alerta queda pendiente y una revisión posterior puede repetirla en los destinos que ya la recibieron.

Usa **Mostrar URL** en la fila de cada destino, en el tablero local, para consultarla. Las URLs se ocultan al cerrar la configuración y no se incluyen en la respuesta general del tablero. Mantén el puerto publicado por Docker limitado a `127.0.0.1`. Solo el Compose local habilita la conexión desde el gateway de Docker; no habilites esa confianza detrás de un proxy ni con un puerto publicado externamente.

Sin destinos configurados, el monitor guarda resultados normalmente, pero no envía alertas. La variable `TEAMS_WEBHOOK_URL` sigue siendo compatible como destino inicial y para el CLI independiente. La lista guardada desde el tablero tiene prioridad:

```bash
export TEAMS_WEBHOOK_URL="https://..."
```

También puedes crear un `.env` local, ignorado por Git:

```dotenv
TEAMS_WEBHOOK_URL=https://...
```

Para usar el monitor desde la terminal, crea `reqs.txt` con una REQ por línea (como en «Consultar varias REQ»). En Docker puedes agregarlas desde la interfaz web, sin preparar ese archivo. Ejecuta el monitor local:

```bash
pnpm monitor-req
```

Para ejecutar solo algunas REQ desde la terminal, indica `--req` una vez por número (no se combina con `--file`):

```bash
pnpm monitor-req --req REQ123 --req REQ456
```

Las REQ no seleccionadas conservan sus resultados y su estado previo de alertas.

El monitor consulta las REQ y notifica cuando una conversación entra en `Pendiente de respuesta`, cuando detecta un comentario nuevo de Operaciones aunque el portal siga en «Pendiente» o no se pueda confirmar el orden de los comentarios, y cuando el estado oficial cambia a `Finalizada`. Una fecha recuperada de un comentario ya conocido no genera otra alerta; un comentario idéntico adicional se distingue cuando se conoce la lista de comentarios. No reenvía comentarios históricos ya conocidos al actualizar la aplicación. Las alertas pendientes usan color rojo y los comentarios nuevos sin certeza de acción requerida tienen una tarjeta informativa. Para una REQ finalizada, el resultado del cierre se muestra por separado del estado del portal: verde solo con aprobación explícita en el último comentario de Operaciones; ámbar si el comentario indica cierre por falta de información o documentación; neutro si falta evidencia o hay mensajes contradictorios. El tablero muestra el mismo resultado, incluso para resultados históricos guardados, sin modificar el estado original del portal. La tarjeta conserva el comentario y el enlace a la REQ. El cierre y su comentario vigente se notifican una vez, no como dos alertas simultáneas. Guarda el estado y la huella del comentario en `artifacts/req-status.json` para no repetir alertas; un envío fallido no confirma la entrega.

Un cierre con «se realiza la aprobación del pull request» o «se aprobó el pull request» en la última respuesta de Operaciones se considera aprobado. También se reconoce la confirmación de una validación correcta de la documentación seguida de la confirmación de que se completó el pull request solicitado. Una frase negada, hipotética o citada no confirma la aprobación. El tablero recalcula el resultado de cierre de las REQ históricas al leer los datos guardados, sin sobrescribir el archivo de resultados.

Si Operaciones confirma que la REQ se cerró por SLA sin respuesta del solicitante, o que el pull request no fue aprobado, el resultado es «Cerrada con observaciones». El estado literal del portal no cambia.

En solicitudes de análisis de código estático finalizadas, también se considera exitoso el resultado cuando Operaciones confirma que realizó el análisis, no identificó ninguna vulnerabilidad y puede darse continuidad al proceso. Un puntaje aislado, una posibilidad hipotética o una indicación contradictoria no bastan para confirmar el cierre exitoso.

Los recordatorios y avisos de plazo próximo incluyen el título, proyecto, microservicios, estado y último comentario de Operaciones cuando están disponibles, además del plazo y el enlace a la REQ. Esto no modifica la frecuencia ni las reglas de entrega.

El nombre de quien revisó puede figurar en una línea `--Revisa: Nombre` dentro del comentario de Operaciones. En ese caso el historial, el resultado manual y los mensajes nuevos muestran ese nombre en lugar del titular del perfil; los comentarios y las claves de deduplicación guardados no cambian. Si no hay firma válida, se conserva el nombre registrado por el portal.

Si una REQ sigue pendiente y el plazo vigente solo indica una fecha (incluso si después dice `_ 72 horas`), la tabla muestra «Vence hoy» durante esa fecha en Colombia. Teams incluye el aviso una sola vez por ciclo, en la primera revisión de ese día que lo pueda entregar; si ya toca notificar un cambio de estado o un comentario nuevo, el aviso de plazo va en esa misma tarjeta. Las fechas con vigencia sin confirmar no generan este aviso. Si no se identifica ningún plazo y el último comentario de Operaciones tiene fecha confiable, la tabla muestra un **plazo estimado** de tres días hábiles de Colombia (sin contar sábados, domingos ni festivos); la estimación no activa avisos de Teams ni modifica los resultados guardados.

La tabla muestra el **plazo indicado** como `AAAA-MM-DD HH:mm` en hora de Colombia cuando el comentario incluye una hora; si solo hay fecha, muestra `AAAA-MM-DD` sin inventar una hora. No es una fecha de cierre confirmada. Si no se puede confirmar el orden de los comentarios, la tabla lo advierte en el estado de conversación. Cuando una fecha indicada sin hora ya pasó y su vigencia no está confirmada, aparece «Fecha indicada ya pasó · vigencia sin confirmar», no «Plazo vencido». No se envían recordatorios automáticos por fechas sin hora. Sin fecha explícita aparece «Sin plazo indicado», y tras una respuesta confirmada o finalización, «Plazo inactivo». Cuando queda menos de 24 horas para un plazo activo con hora, la tabla indica «Vence en menos de 24 horas»; cuando ese plazo ya pasó sin respuesta, indica «Plazo vencido». El monitor prepara una sola alerta de «Plazo próximo» por ciclo para Teams si las notificaciones están habilitadas. Una alerta de estado o un comentario nuevo de Operaciones tiene prioridad; el aviso de proximidad no duplica el recordatorio matutino de ese día. Fuera de ese aviso, mientras la REQ sigue pendiente y tiene un plazo con hora, el monitor envía como máximo un recordatorio por ciclo y día entre las 08:00 y las 11:59 de Colombia. Una alerta nueva del mismo ciclo sustituye el recordatorio de esa mañana. Ejecuciones manuales fuera de esa ventana no envían recordatorios ordinarios; `--dry-run` no registra entregas.
La columna «Última actividad» muestra la última respuesta con fecha y hora `AAAA-MM-DD HH:mm` y su autor, cuando están disponibles. En «Seguimiento y plazos», el panel de detalle conserva las fechas individuales del usuario y de Operaciones, así como la fecha de envío y revisión. Para el usuario exige que el autor coincida con el solicitante y que sus comentarios tengan fechas comparables (incluido el formato del portal `día/mes/año, hora a. m./p. m.`). Si no se puede determinar la fecha, muestra «Fecha no disponible»; si no existe respuesta, «Sin respuesta registrada». La **última revisión del monitor** aparece en el encabezado, incluso fuera del horario de consulta. El tablero no consulta el portal automáticamente para completar fechas ausentes.

Prueba sin enviar ni modificar estado:

```bash
pnpm monitor-req --dry-run
```

Prueba solamente el webhook (requiere `TEAMS_WEBHOOK_URL`):

```bash
pnpm monitor-req --test-notification
```

El monitor envía una Adaptive Card con el proyecto observado, cuando está disponible, los microservicios detectados y las URLs de Pull Request encontradas en `Descripción Detallada de la Solicitud`. Para solicitudes de análisis de código estático sin microservicios explícitos, también puede tomar los nombres de paquetes de código adjuntos (`.7z`, `.zip`, `.rar`, `.tar.gz`), sin usar informes PDF ni inferir el proyecto. Si el archivo termina con un espacio y un número antes de la extensión (por ejemplo, `OrdersApi 1.7z`), se usa el nombre base (`OrdersApi`). El botón `Abrir REQ` usa el enlace compartible oficial de MiAsistencia360 y dirige al detalle específico después de autenticarse. Un HTTP `202 Accepted` confirma que Power Automate recibió la solicitud; confirma la publicación en Teams desde el historial de ejecuciones del workflow.

En solicitudes de creación y configuración de repositorios/pipelines, si faltan etiquetas explícitas de microservicio, se reconocen pares `Nombre:` seguido de `Proyecto:` en la descripción cuando esta menciona repositorios. La tabla puede mostrar esos nombres también para resultados ya guardados, sin reescribir el archivo ni consultar el portal; las notificaciones históricas no se modifican.

### Ejecución programada

Scheduler interno ejecuta cada 15 minutos, alineado al reloj de Colombia (`America/Bogota`), únicamente:

- Lunes a viernes.
- De 08:00 a 12:00, incluyendo 12:00.
- De 14:00 a 18:00, incluyendo 18:00.
- Días que no sean festivos oficiales de Colombia.

Ejecución al iniciar, scheduler y botón `Ejecutar monitor` respetan calendario. Consulta individual de una REQ está disponible a cualquier hora y no modifica lista monitoreada ni envía alertas.

## API para administrar REQ

Inicia API local:

```bash
pnpm monitor-api
```

Listar REQ:

```bash
curl http://127.0.0.1:8787/api/reqs
```

Reemplazar lista completa:

```bash
curl -X PUT http://127.0.0.1:8787/api/reqs \
  -H 'Content-Type: application/json' \
  -d '{"reqs":["REQ000007780316","REQ000007780445"]}'
```

Protección anti-pérdida: por defecto, `PUT /api/reqs` no reduce la lista actual; si envías menos REQ de las existentes, combina ambas listas para evitar que desaparezcan del monitoreo por accidente. Para reemplazo total intencional usa `replace=true`:

```bash
curl -X PUT 'http://127.0.0.1:8787/api/reqs?replace=true' \
  -H 'Content-Type: application/json' \
  -d '{"reqs":["REQ000007780316","REQ000007780445"]}'
```

Agregar o eliminar una REQ:

```bash
curl -X POST http://127.0.0.1:8787/api/reqs \
  -H 'Content-Type: application/json' \
  -d '{"req":"REQ000007780295"}'

curl -X DELETE http://127.0.0.1:8787/api/reqs/REQ000007780295
```


Ejecutar monitor y consultar estado:

```bash
curl -X POST http://127.0.0.1:8787/api/monitor/run
curl http://127.0.0.1:8787/api/monitor/status
```

Para una ejecución manual parcial, envía `{"reqs":["REQ123","REQ456"]}` a `POST /api/monitor/run`. La API rechaza selecciones vacías, REQ que no estén en la lista monitoreada y REQ bloqueadas. Una solicitud sin `reqs` ejecuta todas las REQ disponibles (no bloqueadas). Las ejecuciones programadas aplican el mismo bloqueo. Cualquier REQ se puede bloquear o desbloquear desde Acciones; el bloqueo manual se conserva tras recargar y hasta que se desbloquee, y se elimina si la REQ se borra de la lista. Una REQ cuyo estado literal del portal sea `Finalizado` también queda bloqueada automáticamente hasta que se desbloquee desde Acciones; ese desbloqueo permite una nueva revisión aunque continúe `Finalizado`. Si esa revisión vuelve a devolver `Finalizado`, queda bloqueada otra vez.

Cuando una REQ previamente notificada como «Pendiente de respuesta» pasa a «Respondida», se envía una tarjeta nueva con la etiqueta «REQ respondida» en el color de acento de Teams, en lugar del verde de «Cierre aprobado». Las tarjetas muestran los datos principales como campos etiquetados y separan comentarios y adjuntos del botón para abrir la REQ. Los webhooks de Teams no modifican tarjetas enviadas anteriormente; las tarjetas históricas permanecen como registro del estado anterior.

Por defecto, la API local no usa token y debe permanecer publicada exclusivamente en `127.0.0.1`.

### Modo multiusuario

Para usar cuentas individuales, ejecuta **una sola instancia** del monitor detrás de un proxy HTTPS de confianza, con el servidor de la app accesible solo desde ese proxy. Configura `MONITOR_USER_DATA_DIR` en un directorio privado y persistente, propiedad del usuario del servicio (permisos `0700`), y `MONITOR_PUBLIC_ORIGIN` con el origen HTTPS exacto del tablero, sin barra final. No uses el mismo directorio que los datos del modo local. La app no importa las REQ ni los webhooks anteriores.

1. Crea cada cuenta en el servidor como el usuario del servicio. En Bash, lee la contraseña sin mostrarla ni pasarla como argumento:

   ```bash
   export MONITOR_USER_DATA_DIR=runtime/users
   export MONITOR_PUBLIC_ORIGIN=https://monitor.example.com
   read -rsp 'Contraseña de la aplicación: ' password; printf '\n'
   printf '%s\n' "$password" | pnpm app-user add ana
   unset password
   ```

2. Ejecuta `pnpm monitor-api` con esas mismas variables y abre la URL HTTPS. Usa la cuenta de la aplicación para entrar; luego cualquiera de las cuentas autorizadas puede usar **Acceso al portal** para renovar la sesión común con el único usuario de MiAsistencia360 acordado. Cerrar sesión en el tablero no cierra el portal.
3. Agrega tus REQ y configura tus destinos de Teams en **Configuración**. Para compartir una REQ, abre su menú **Más acciones → Compartir REQ** e ingresa los usuarios autorizados. Los destinatarios ven el último resultado guardado y sus adjuntos, sin editarlo, monitorearlo ni recibir alertas. Quita sus nombres para revocar el acceso.

Cada REQ tiene un solo propietario. Las cuentas deben ser de confianza: pueden dar de alta REQ no asignadas que la cuenta común del portal pueda consultar. Usa cuentas individuales en el equipo, no expongas el directorio de datos y no reutilices nombres de cuentas eliminadas. Las sesiones de la app caducan a las ocho horas o al reiniciar el servicio. El intervalo de monitoreo es global y se configura con `MONITOR_INTERVAL_MINUTES`; se conserva el horario laboral. Para comprobar la sintaxis del comando de alta, usa `pnpm app-user --help`.

## Interfaz web

Con API activa, abre `http://127.0.0.1:8787`. La interfaz permite:

- Usar la franja de seguimiento para ver y filtrar el total monitoreado, los pendientes, las respuestas con fecha registrada en los últimos siete días y los plazos activos vencidos o que vencen en menos de 24 horas. Los totales se calculan antes de aplicar los filtros; cada filtro activo se puede quitar por separado.
- Cuando una REQ está por vencer, la tabla destaca la fila en ámbar y muestra un reloj junto al plazo. Las REQ vencidas conservan el indicador rojo.
- Buscar por número de REQ, proyecto o microservicio con el buscador general (ya no hay filtros aparte por REQ ni un segundo filtro de estado del portal, ni filtros en los encabezados de la tabla: eran duplicados). «Tipo de REQ», conversación y estado del portal están en la barra de filtros rápidos. **Filtros avanzados** abre un panel flotante, sin mover la tabla, con proyecto, microservicio (para combinar criterios exactos), bloqueo y fechas, y cuenta cuántos filtros aplicados contiene; se cierra con Escape o al hacer clic fuera. Las preferencias guardadas que mencionen filtros eliminados se limpian solas; la tabla conserva la paginación y selección.
- Abrir el detalle en un panel lateral para revisar el historial, los datos guardados y los adjuntos disponibles. El menú de tres puntos reúne la consulta, el enlace al portal, el bloqueo y la eliminación. Pulsa el número de REQ para copiarlo o el nombre del microservicio para copiarlo. Si hay varios microservicios en la fila, se copian juntos, separados por comas.
- «Consulta directa» abre un panel sin quitar espacio a la tabla. **Configuración** es una ventana propia con categorías a la izquierda (Apariencia y vista, Monitoreo, Notificaciones y Copias de seguridad) y solo muestra la categoría elegida; en pantallas pequeñas las categorías pasan arriba. Navegás con Tab o con las flechas, Inicio y Fin sobre la lista de categorías; cada categoría indica su estado (por ejemplo «Activo · cada 15 min» o «Sin configurar»). Los interruptores indican «Activado/Desactivado» con texto, y las explicaciones extra aparecen en el lugar con el ícono de ayuda. Los cambios de Monitoreo y Copias quedan pendientes hasta pulsar **Guardar cambios** (o **Descartar**); mientras haya cambios sin guardar, cerrar la ventana o cambiar de categoría se bloquea y se señala cómo resolverlos. Apariencia y vista guarda sus cambios al instante. El tablero siempre usa el tema oscuro. La opción **Solo la última REQ por microservicio y tipo** está en **Filtros avanzados**.
- La tabla muestra por separado el estado de conversación calculado y el estado literal observado en el portal; si este último falta, indica «Estado no disponible». Ambos también aparecen en «Ver detalles»; el estado de conversación sigue rigiendo alertas y recordatorios.
- El proyecto observado se extrae de una línea explícita `Proyecto:` en la descripción detallada del portal. Si falta, la tabla puede mostrar un proyecto **inferido** cuando el microservicio coincide con el de otra REQ configurada que sí tiene proyecto; «Ver detalles» identifica el valor inferido. Ante proyectos distintos o ninguna coincidencia, permanece «Proyecto no disponible». La inferencia no cambia los resultados guardados, la consulta manual ni las tarjetas de Teams. Para obtener nuevos datos del portal, ejecuta el monitor; la tabla recarga datos locales automáticamente.
- En **Ver detalles → Editar proyecto**, podés asignar o corregir el proyecto de cualquier REQ que monitoreás, incluso si está bloqueada o todavía no se consultó. El valor manual tiene prioridad en tu tabla y sus filtros, sin modificar el portal ni las notificaciones. Dejá el campo vacío y guardá para volver al valor automático.
- El título de la solicitud aparece en una sola línea debajo del número de REQ, dentro de la columna de identidad; la columna «Detalle» ya no ocupa espacio por separado. El título sigue disponible para buscar y filtrar, y «Ver detalles» muestra el texto completo sin recortarlo.
- «Crear REQ» abre una ventana con los tipos disponibles. «Análisis de código estático» muestra los siete parámetros de configuración obligatorios (sede, tipo de operación, servicio, tipo de solicitud, tipo de cliente, dirección IP y cantidad de usuarios), el mensaje sugerido con botones para editar la plantilla y copiar el texto guardado, y la instrucción de adjuntar un archivo en 7zip. Los cambios de plantilla se guardan solo en el navegador actual y permanecen al recargar. La solicitud se crea manualmente en el portal.
- En **Crear REQ → Validación de SSD & Código**, ingresá el microservicio, el código del pull request y el proyecto. Elegí `API MANAGEMENT`, `WHATSAPP` o `SALESFORCE_MS` para generar la URL del repositorio de Azure con el nombre del microservicio. Elegí `NestJS`, `Go` o `Quarkus` como tecnología y agregá una nota si hace falta. La descripción usa el saludo según la hora de Bogotá (cambia a mediodía) e incluye la rama `qa`. Copiá el texto, abrí el formulario oficial y adjuntá el HLS y, si corresponde, los avales de consumo a legados antes de enviar.
- La nota predefinida **Solo cambios en variables de entorno** se puede combinar con una nota libre. Usala únicamente si describe todo el alcance real del cambio.
- El [script de Tampermonkey para SSD](userscripts/ssd-code-req.user.js) usa la descripción que copiás del tablero y completa también Sede, Tipo de Operación, Aplicación, Tipo de Solicitud y Tipo de Cliente (`Cliente Interno`). No modifica los datos de contacto, no adjunta archivos y no envía la solicitud.
- En **Crear REQ**, abrí el tipo de solicitud y buscá **Tampermonkey** dentro de su guía. Podés copiar el código directamente o descargar el archivo `.user.js` correspondiente. Ninguna opción ejecuta el script.
- «Ver detalles» despliega únicamente datos ya guardados: descripción, instrucciones, historial de conversación, metadatos, solicitante y fechas disponibles. Los datos personales permanecen ocultos hasta abrir el panel; los campos ausentes se indican como no disponibles. El revisor de Operaciones se muestra en «Seguimiento»: tiene prioridad la firma `--Revisa:` del último comentario y, si no existe una firma válida, se usa su autor registrado. «Error de consulta» solo aparece cuando el resultado guardado contiene un error real. Abrir el panel no realiza una consulta adicional al portal. Los mensajes de Operaciones ocupan todo el ancho disponible, separan las líneas con espacio y omiten solo las comillas externas; las comillas internas se conservan.
- Pegar una o varias REQ, separadas por comas, espacios o saltos de línea, para agregarlas al monitoreo en una sola operación sin iniciar su análisis; también se pueden eliminar de `runtime/reqs.txt`. El scheduler independiente podrá analizarlas en su siguiente ciclo permitido.
- En **Configuración → Monitoreo** (engranaje junto a **Cuentas**), activar o pausar el **Monitor automático** con un interruptor y, mientras esté activo, elegir su intervalo de 1 a 1440 minutos (pausarlo guarda `0`, igual que antes). Elegir entre **Solo en horario laboral** y **En cualquier horario**. Se guarda en `runtime/settings.json`, se aplica al próximo ciclo sin iniciar uno inmediato y prevalece sobre `MONITOR_INTERVAL_MINUTES`; los monitoreos manuales siguen disponibles.
- Seleccionar en la tabla qué REQ disponibles ejecutar con **Ejecutar selección**; sin selección, el botón no inicia nada. Las REQ bloqueadas con estado del portal `Finalizado` no se ejecutan ni manual ni automáticamente, sin eliminarlas de la lista ni borrar sus resultados.
- La casilla de la cabecera de selección, a la izquierda de «Proyecto / Microservicio / REQ», marca o desmarca todas las REQ no bloqueadas, incluso las ocultas por filtros o en otras páginas.
- La tabla muestra «Enviado» (fecha de presentación de la REQ en el portal) y se ordena inicialmente por esa fecha, de la más reciente a la más antigua. Al abrirla, muestra las REQ revisadas hoy en la zona horaria de Bogotá, incluidas las bloqueadas; la fecha de revisión procede de «Última revisión», no de la respuesta de Operaciones. Mientras no edites ni limpies ese filtro, sigue el día actual al actualizarse el tablero. Los filtros «Fecha de revisión» y «Fecha de creación» aceptan un día exacto y se pueden combinar. Una REQ sin fecha para el filtro elegido no coincide. «Limpiar filtros» quita ambas fechas y muestra todas las REQ, incluidas las bloqueadas, sin cambiar el orden, la selección ni los resultados guardados. Los filtros por proyecto, microservicio, número de REQ, tipo de REQ y estado del portal ofrecen listas compactas de valores disponibles entre las REQ monitoreadas. Los proyectos inferidos comparten la opción del proyecto observado; la fila conserva la marca «inferido» para indicar su origen. Podés escribir parte del texto o recorrer las opciones con las flechas, elegir con Intro y cerrar con Escape; las listas se actualizan con los resultados del tablero. El control de REQ bloqueadas permite mostrar todas, solo las bloqueadas u ocultarlas sin cambiar su estado. Elegí una fecha (envío, respuesta del usuario, respuesta de Operaciones, revisión o plazo) y pulsá el botón de orden junto a Proyecto, Microservicio u Ordenar por fecha para alternar el sentido en la tabla. Cada botón recuerda su propio sentido para cada fecha; los filtros REQ, Tipo de REQ, Estado del portal y REQ bloqueadas no tienen botón de orden. Las fechas ausentes no se inventan. El contador de resultados incluye las coincidencias de todas las páginas.
- Al seleccionar o escribir un proyecto, las opciones de Microservicio, REQ y Tipo de REQ se limitan a las REQ monitoreadas de ese proyecto, incluidas las que tienen el proyecto inferido. «Limpiar filtros» restablece todas las opciones. Las selecciones ya escritas en otros filtros no se borran automáticamente.
- Las REQ no bloqueadas con respuesta de Operaciones aparecen primero, seguidas de las demás no bloqueadas y, al final, las bloqueadas. Dentro de cada grupo se conserva el orden elegido. El orden se aplica antes de paginar y no cambia qué filas coinciden con los filtros.
- El navegador del monitor consulta MiAsistencia con la zona horaria de Bogotá (America/Bogota) para que las horas presentadas por el portal coincidan con las que ve el usuario. Los resultados guardados antes de este ajuste conservarán su hora anterior hasta la siguiente consulta; el tablero no altera las horas almacenadas.
- La columna «Conversación» muestra una sola señal por REQ: «Te toca responder» cuando Operaciones respondió y espera al solicitante, o «Ya respondiste» en azul cuando este ya contestó después. El verde distingue el estado «Finalizada» en esta columna. Si no hay fechas suficientes para ordenar los comentarios, indica «Orden de mensajes sin confirmar». La columna «Portal» conserva el estado literal y distingue el resultado del cierre. El detalle mantiene el historial completo.
- **Ejecutar todas (N)** ejecuta todas las REQ monitoreadas no bloqueadas, sin importar los filtros ni la selección, y no modifica la selección. Las dos acciones están siempre en el mismo lugar y con el mismo tamaño: **Ejecutar selección** queda deshabilitado hasta marcar filas y muestra «(N)»; procesa solo esas REQ, aunque haya filtros. El contador «N seleccionadas» y la X para quitar la selección aparecen en un espacio reservado, sin mover la tabla. Si hay filtros que reducen la tabla, el contador aclara que «Ejecutar todas» los ignora. Cada botón muestra su propio indicador de carga, ambos se bloquean mientras hay una ejecución y la carga se limpia si falla.
- **Cuentas** abre un menú anclado al botón (Escape, clic fuera o clic en el botón lo cierran) con las cuentas guardadas, **Renovar sesión** y **Agregar cuenta**. Una sesión guardada no se marca como activa: su vigencia solo se conoce al consultar el portal.
- El indicador del monitor (Monitor activo, en revisión, no disponible, fuera de horario, con errores) muestra la última revisión al pasar el cursor, enfocarlo o pulsarlo.
- **Configuración → Apariencia y vista** (también desde **Filtros → Personalizar filtros rápidos**) permite fijar, ocultar y reordenar los filtros de la barra principal y los indicadores del resumen. Se guarda automáticamente en el navegador (`req-monitor:view:v1`) y se puede restablecer. Los filtros aplicados siempre aparecen como chips.
- Si una consulta falla, la fila conserva la última información válida con la marca «No se pudo actualizar»; el texto técnico está en «Ver detalle del error».
- El candado en **Acciones** permite bloquear o desbloquear cualquier REQ, incluso sin resultado previo. Las bloqueadas no participan en ejecuciones manuales ni programadas. Para una REQ `Finalizado`, el desbloqueo permite una nueva revisión incluso si sigue con ese estado; si la revisión vuelve a devolver `Finalizado`, se bloquea automáticamente. La fila coloreada identifica la REQ que está en revisión, sin texto adicional junto al número.
- Consultar una REQ específica sin agregarla al monitoreo ni enviar alertas a Teams.
- Descargar adjuntos mediante sesión autenticada del backend, sin abrir enlaces REST expirados.
- Consultar desde `Cuentas` las cuentas locales guardadas sin exponer contraseña ni cookies. El estado local no garantiza acceso al portal; `GET /api/auth/status` devuelve `localSessionAvailable`, `username` y, si hay cuentas agregadas, sus etiquetas en `accounts`.
- Iniciar sesión manualmente desde `Cuentas` cuando el portal solicite nuevamente la contraseña. La contraseña se borra del formulario después del intento o al cerrarlo; no se guarda.
- Si el monitor detecta que la sesión venció o falta, y Teams está configurado, envía un aviso para renovarla aunque el tablero esté cerrado. Una entrega aceptada no se repite para la misma sesión, incluso si el servicio se reinicia. Si el envío falla, se vuelve a intentar en una ejecución posterior que detecte el problema.

Los resultados en `artifacts/monitor-results.json` (o la ruta `--output`) contienen datos personales del solicitante en texto claro. Guarda ese archivo y sus copias solo en almacenamiento local protegido, limita el acceso a la API local (`127.0.0.1`) y no compartas resultados ni capturas del panel. Los detalles abiertos se eliminan del DOM al cerrarlos o al recargar los datos de la tabla; la interfaz actualiza los datos guardados cada 15 segundos y no consulta el portal al hacerlo. Para obtener información nueva del portal, ejecuta el monitor o consulta una REQ manualmente; un campo no observado continúa como no disponible.

Consulta manual equivalente por API:

```bash
curl -X POST http://127.0.0.1:8787/api/reqs/query \
  -H 'Content-Type: application/json' \
  -d '{"req":"REQ000007780445"}'
```

## Copias de seguridad

Desde **Configuración → Copias de seguridad** (con su resumen de última copia, programación y destino) se crean, programan y restauran copias cifradas. No requieren servicios adicionales ni dependencias nuevas.

**Qué incluye una copia:** la lista de REQ (`reqs.txt`), `settings.json` (incluye los destinos de Teams), los resultados y el estado del monitor en `artifacts/` (sin `monitor.log` ni el progreso) y todo el directorio de sesiones del portal (`playwright/.auth`, con las cuentas agregadas y sus preferencias). Las preferencias de vista del navegador no forman parte de la copia.

**Seguridad:** el archivo `.rmbk` se comprime y se cifra con AES-256-GCM; la clave se deriva con scrypt de la **clave de recuperación**, que se genera la primera vez (`backups/config.json`, modo `0600`). Nada sensible sale ni se guarda sin cifrar. **Guardá la clave fuera del servidor**: si se pierde el servidor y la clave, ninguna copia puede abrirse. Las credenciales de Google Drive viven en `backups/config.json` y nunca se incluyen dentro de las copias.

**Dónde se guardan:** en `backups/` junto a `reqs.txt` (`runtime/backups`, dentro del volumen ya persistente) o en la ruta de `BACKUP_DIR`. Cada copia se puede descargar desde el historial. Si configurás Google Drive, también se sube a una carpeta propia de tu Drive.

**Automáticas y retención:** activá las copias automáticas y elegí la frecuencia (1 a 720 horas). Se conservan las últimas N copias (por defecto 7) en el servidor y en Drive; las preventivas se limitan a 3 aparte. Un intento automático fallido se reintenta a la hora. El historial muestra fecha, tipo, estado (correcta, solo local o con error), tamaño y estado de Drive.

**Google Drive (opcional):** en Google Cloud creá un proyecto, activá *Google Drive API*, configurá la pantalla de consentimiento y **publicala en producción** (en modo de prueba el acceso vence a los 7 días), y creá un *ID de cliente de OAuth* de tipo «TV y dispositivos de entrada limitada». Pegá el ID y el secreto en el diálogo y pulsá **Conectar**: se muestra un código para autorizar en la página de Google. Se usa solo el permiso `drive.file`, así que la aplicación únicamente ve la carpeta y los archivos que ella crea.

**Restaurar:** elegí **Restaurar** en una copia del historial, o subí un archivo `.rmbk` con su clave (por ejemplo en un servidor nuevo, donde también hay que subir primero el archivo). Antes de tocar nada se descifra y se valida la integridad (SHA-256 por archivo) y la compatibilidad de versión; una copia de un formato más nuevo se rechaza. Después se crea una copia preventiva y se reemplazan los datos; si algo falla, se vuelve automáticamente al estado anterior. La restauración no corre mientras hay una consulta o revisión en curso.

**Futuras versiones:** cada copia declara su `formatVersion`; las versiones anteriores se actualizan mediante migraciones al abrirlas.

API local (solo desde el tablero): `GET /api/backups`, `PUT /api/backups/settings`, `POST /api/backups/run`, `GET /api/backups/:id/download`, `POST /api/backups/upload` (cabecera `X-Backup-Key`), `POST /api/backups/:id/inspect` y `POST /api/backups/:id/restore` (`{"confirm": true}`).

## Compilación del frontend

Después de instalar las dependencias con `pnpm install`, ejecuta `pnpm typecheck` y `pnpm build` antes de iniciar la API local. Vite compila `web/app.ts` en `dist/app.js`; la API conserva la ruta `/app.js` y el HTML existente. `pnpm test` compila el frontend y ejecuta las pruebas. Docker Compose compila el frontend dentro de la imagen.

## Docker Compose

El contenedor ejecuta API y scheduler interno. No necesita cron dentro del contenedor ni un archivo `.env` para iniciar sin alertas de Teams.

```bash
install -d -m 700 runtime artifacts playwright/.auth
docker compose up -d --build --wait monitor
docker compose ps
```

Abre `http://127.0.0.1:8787` y agrega las REQ a monitorear desde la interfaz; no necesitas `reqs.txt.example`. Configura Teams desde el tablero local o proporciona `TEAMS_WEBHOOK_URL` en el `.env` local como destino inicial.

Para actualizar el servicio, ejecuta el mismo comando: reconstruye la imagen con el código actual, recrea el contenedor si cambió y espera a que esté saludable. `runtime`, `artifacts` y `playwright/.auth` permanecen montados fuera de la imagen; no montes archivos fuente ni el bundle sobre `/app`, porque ocultarían el código recién construido. El comando no hace backups automáticos ni desbloquea las REQ finalizadas.

Configuración predeterminada:

- Consulta cada 15 minutos dentro de ventanas laborales de Colombia, excluyendo fines de semana y festivos.
- API publicada solo en `127.0.0.1:8787` del servidor.
- `./runtime` montado en `/data`: REQ persistidas en `runtime/reqs.txt`.
- `./artifacts` montado en `/app/artifacts`: resultados y estado persistidos.
- `./playwright/.auth` montado en `/app/playwright/.auth`: sesión Playwright persistida con escritura para renovarla desde la interfaz.

Comandos operativos:

```bash
docker compose logs -f monitor
docker compose restart monitor
docker compose down
```

### Acceso mediante túnel SSH y Nginx

La API no incluye autenticación propia. Mantén Docker en `127.0.0.1:8787` y Nginx en `127.0.0.1:8088`; **no** publiques ninguno de esos puertos. SSH controla quién puede abrir el túnel. No cambies el sitio Nginx existente que atiende el puerto 80.

Desde la raíz del proyecto en el servidor, instala el sitio separado (requiere privilegios de administrador):

```bash
sudo install -m 644 deploy/nginx-ssh-tunnel.conf /etc/nginx/sites-available/req-monitor-ssh
sudo ln -s /etc/nginx/sites-available/req-monitor-ssh /etc/nginx/sites-enabled/req-monitor-ssh
sudo nginx -t && sudo systemctl reload nginx
curl -fsS http://127.0.0.1:8088/health
```

Desde tu computadora, abre el túnel con una cuenta SSH autorizada para esta máquina (sustituye `usuario@servidor` por tu conexión habitual):

```bash
ssh -N -L 127.0.0.1:8088:127.0.0.1:8088 usuario@servidor
```

Mientras esa conexión esté abierta, visita `http://127.0.0.1:8088` **en tu computadora**. Si el puerto 8088 está ocupado allí, cambia solo el primer `8088` del comando SSH y usa ese mismo puerto en el navegador. El túnel cifra el transporte; no convierte el panel en un servicio público ni reemplaza la protección de tu cuenta SSH.

El monitor intenta reutilizar el estado local primero; un archivo presente no garantiza una sesión vigente ni implica renovación automática. Si el portal exige iniciar sesión, usa `Acceso` y proporciona la contraseña manualmente. Los errores de red no demuestran que la sesión haya expirado. La sesión Playwright y la etiqueta de usuario ingresado persisten en el volumen `playwright/.auth`; la contraseña no. La API no tiene autenticación propia: mantenla exclusivamente en el loopback local y protege el directorio montado como credencial.
- Para preparar **Análisis de código estático** en tu navegador, creá un script en Tampermonkey y pegá [`userscripts/static-analysis-req.user.js`](userscripts/static-analysis-req.user.js). Abrí el formulario del portal con tu sesión habitual y pulsá «Completar formulario»: el asistente usa la descripción predeterminada de la guía. Revisá los datos, adjuntá el `.7z` y enviá manualmente. El script no usa la sesión del VPS ni guarda credenciales.
