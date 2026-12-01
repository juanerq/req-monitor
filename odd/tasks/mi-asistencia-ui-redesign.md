# Mi Asistencia 360 workspace redesign
Objective: make attention, conversation and activity actionable without changing the monitoring contract.
Branch: feat/req-missing-tags (pre-existing working changes); local work units only, ask-on-risk delivery; estimated >400 authored lines. Verification: pnpm typecheck, pnpm test, and local Chromium fixtures.

## Specs

### S1

1. Referencias de diseño

Toma como inspiración estas interfaces:

- Linear: https://linear.app
- Linear Design Refresh: https://linear.app/now/behind-the-latest-design-refresh
- shadcn/ui Dashboard: https://ui.shadcn.com/blocks/dashboard

Quiero una combinación del estilo visual de Linear con la organización de componentes de shadcn/ui.

Utiliza estas referencias como orientación, sin copiar literalmente sus interfaces.

El resultado debe sentirse como una aplicación profesional de gestión y seguimiento de solicitudes, no como un panel administrativo genérico.


### S2

2. Nueva identidad visual

Actualmente la aplicación utiliza demasiados tonos azul verdoso, bordes visibles y bloques con fondos similares. Esto hace que sea difícil distinguir la información importante.

Quiero que cambies completamente esa apariencia.

- Utiliza una paleta moderna, con fondos neutros y colores de acento bien seleccionados.
- Mantén la posibilidad de utilizar modo oscuro, pero con tonos más equilibrados y mejor contraste.
- Propón también un modo claro, si es viable dentro de la arquitectura actual.
- Usa colores para resaltar estados, alertas, botones importantes y acciones principales.
- Reduce los bordes innecesarios. Utiliza espacios, cambios sutiles de fondo y separadores para organizar el contenido.
- Mejora la tipografía, los tamaños de letra y la jerarquía visual.
- Utiliza iconos modernos y consistentes, preferiblemente Lucide.
- Evita degradados exagerados, sombras pesadas y efectos decorativos que no aporten nada.
- Usa esquinas redondeadas de forma moderada y consistente.

La aplicación debe resultar más llamativa sin convertirse en una interfaz saturada de colores.


### S3

3. Reestructurar la pantalla principal de monitoreo

Esta es una de las partes más importantes del rediseño.

Actualmente se muestra un formulario para agregar REQ, una gran cantidad de filtros, varios botones y una tabla bastante cargada.

Quiero reorganizar toda esta pantalla para que el usuario pueda identificar rápidamente qué solicitudes necesitan atención.

Encabezado

Crea un encabezado compacto donde se encuentre el título de la sección y las acciones principales:

- Agregar REQ.
- Ejecutar monitoreo.
- Ejecutar todas, si corresponde a una acción diferente.
- Configuración del monitoreo.

No quiero que estos botones tengan todos el mismo protagonismo. Define una acción principal y utiliza botones secundarios para las demás.

Resumen de solicitudes

Agrega una pequeña sección con indicadores, calculados a partir de los datos reales disponibles:

- Total de REQ monitoreadas.
- Pendientes de respuesta.
- Con respuesta reciente.
- Con plazo vencido o próximo a vencer.

Los indicadores deben ser compactos y permitir filtrar la tabla cuando tenga sentido.

No quiero tarjetas gigantes ocupando media pantalla.


### S4

4. Rediseño completo de la tabla

La tabla actual necesita una reorganización importante.

El problema es que se mezclan demasiados datos dentro de cada celda y la información termina siendo difícil de leer.

Quiero una tabla moderna, tomando como referencia las listas de solicitudes de Linear.

Propuesta de columnas principales:

1. REQ / Microservicio: número de REQ como identificador y nombre del microservicio destacado. El proyecto y el tipo de solicitud pueden mostrarse como información secundaria.
2. Conversación: indicar si está pendiente de respuesta, respondida o en otro estado real del sistema.
3. Portal: mostrar el estado registrado en el portal, diferenciándolo del estado de conversación.
4. Plazo: fecha límite con una indicación visual cuando esté próximo a vencer o vencido.
5. Última actividad: fecha de la última respuesta y quién respondió, cuando esa información esté disponible.
6. Acciones: controles para consultar detalles, actualizar, abrir la REQ, bloquear o eliminar, según las funciones existentes.

No es obligatorio mantener exactamente estas columnas si encuentras una organización mejor.

Comportamiento de la tabla:

- Resalta los datos importantes y reduce los textos secundarios.
- Evita repetir etiquetas innecesarias en cada fila.
- Utiliza indicadores de estado fáciles de identificar, con colores moderados.
- Permite ordenar por fechas, estados y actividad.
- Usa filas con una altura cómoda, sin desperdiciar demasiado espacio.
- Añade un efecto de selección o hover discreto.
- Mantén la paginación y la selección múltiple.
- Permite copiar fácilmente el número de una REQ.
- Agrupa las acciones secundarias en un menú contextual de tres puntos cuando sea conveniente.
- Agrega tooltips y nombres accesibles a los botones con iconos.
- Si una REQ necesita atención, debe poder identificarse rápidamente.
- Asegura que los datos largos se puedan consultar sin romper el diseño.
- Ofrece una opción de densidad cómoda o compacta si resulta útil.

Quiero que al abrir la página se puedan revisar varias REQ sin necesidad de recorrer enormes bloques de información.


### S5

5. Reorganizar los filtros

Actualmente hay demasiados selectores visibles y ocupan bastante espacio vertical.

Quiero una barra de filtros más compacta.

Mantén accesibles los filtros más utilizados y organiza el resto dentro de un botón de filtros avanzados.

Incluye:

- Buscador general por REQ, proyecto o microservicio.
- Filtros por estado de conversación y estado del portal.
- Tipo de REQ.
- REQ bloqueadas.
- Ordenamiento por fechas.
- Opción para limpiar los filtros.

Los filtros aplicados deben aparecer de forma clara y poder eliminarse individualmente.

Evita colocar grandes formularios que reduzcan el espacio disponible para la tabla.


### S6

6. Rediseñar la información detallada de una REQ

Actualmente, al abrir una REQ se muestra una ventana modal muy larga con numerosos bloques.

Quiero replantear esta experiencia.

Evalúa reemplazar el modal actual por un panel lateral de detalles (drawer) similar al que utilizan las aplicaciones modernas de gestión de tareas.

Este panel debe permitir consultar información sin perder de vista completamente la tabla principal.

Organiza la información por secciones:

Resumen inicial

Mostrar inmediatamente:

- Número de REQ.
- Microservicio y proyecto.
- Tipo de solicitud.
- Estado de conversación.
- Estado del portal.
- Fecha límite.
- Última actividad.

Información adicional

Organizar mediante secciones o pestañas:

- Datos de la solicitud.
- Seguimiento y plazos.
- Historial de conversación.
- Archivos adjuntos.
- Faltantes y observaciones.

No es necesario mostrar todos los campos al mismo tiempo.

El historial de conversación debería tener una apariencia similar a una línea de tiempo o conversación, diferenciando visualmente las intervenciones del solicitante y del equipo de Operaciones.

Los mensajes largos deben ser fáciles de leer. Respeta los saltos de línea, listas, enlaces y archivos.

Los archivos adjuntos deben presentarse con iconos apropiados, nombre, tamaño y acción de descarga.

Los faltantes deben poder marcarse de forma sencilla y guardar su estado, conservando el funcionamiento actual.


### S7

7. Mejorar la consulta directa y la configuración

Actualmente estas dos funcionalidades aparecen como grandes tarjetas que ocupan bastante espacio.

Quiero que busques una distribución más práctica.

La consulta directa de una REQ debe tener un campo de búsqueda claro y un botón de acción.

Al consultar, el resultado debe organizarse visualmente para destacar primero el estado, el microservicio, la fecha de consulta y las observaciones recientes.

La configuración del monitoreo puede ubicarse en una sección independiente o en un panel de configuración accesible desde el encabezado.

Evita que elementos de configuración que se utilizan ocasionalmente ocupen espacio permanente en la pantalla de seguimiento.


### S8

8. Mejorar la creación de REQ

Rediseña también el flujo de creación de solicitudes.

Actualmente la aplicación muestra ventanas con formularios, mensajes predefinidos y parámetros de configuración.

Quiero:

- Formularios más ordenados.
- Separación clara entre datos obligatorios y opcionales.
- Mensajes generados dentro de un bloque fácil de leer y copiar.
- Botones de edición y copia mejor ubicados.
- Parámetros agrupados por secciones.
- Mejor distribución de las plantillas.
- Indicadores visuales de los pasos cuando el proceso tenga varias etapas.

Mantén los datos y funcionalidades actuales.


### S9

9. Adaptabilidad y accesibilidad

La interfaz debe funcionar correctamente en distintos tamaños de pantalla.

Prioriza el diseño para computadores de escritorio, ya que se trata principalmente de una herramienta de trabajo.

Sin embargo, también debe adaptarse a pantallas pequeñas.

Evita desplazamientos horizontales innecesarios, textos demasiado pequeños y botones difíciles de identificar.

Utiliza tamaños de letra legibles, buen contraste, navegación por teclado y estados de foco visibles.


### S10

10. Requisitos técnicos

Antes de modificar el código:

1. Revisa la estructura del proyecto y el framework utilizado.
2. Identifica los componentes, estilos y funcionalidades actuales.
3. Define una propuesta de diseño consistente para toda la aplicación.
4. Reutiliza los componentes existentes cuando sea conveniente.
5. Crea componentes compartidos para botones, campos, tablas, badges, modales, paneles y otros elementos repetidos.
6. Utiliza variables o tokens de diseño para mantener consistentes los colores, espacios, tipografía y bordes.

No cambies el framework ni agregues dependencias grandes únicamente para conseguir el estilo de las referencias. Adapta el diseño a la tecnología existente.

Muy importante: esta tarea es una reestructuración visual y de experiencia de usuario. No debes eliminar funcionalidades, cambiar reglas de negocio, modificar contratos de API ni alterar el comportamiento del monitoreo automático o las alertas a Teams.


### S11

11. Forma de trabajo

No quiero que simplemente cambies unas clases CSS y consideres terminado el rediseño.

Analiza primero las pantallas actuales e identifica qué información tiene mayor prioridad para el usuario.

Después implementa una nueva organización visual.

Empieza por la pantalla de monitoreo y su tabla, porque es la parte central de la aplicación. Continúa con los detalles de REQ, la consulta directa, la configuración y la creación de solicitudes.

Mantén un mismo lenguaje visual en toda la aplicación.

Comprueba que las tablas, los filtros, las ventanas, los formularios y las acciones sigan funcionando después de los cambios.

Resultado esperado

Quiero que Mi Asistencia 360 se vea como una aplicación moderna de gestión de solicitudes, con una calidad visual cercana a Linear.

Al entrar, el usuario debe poder identificar rápidamente cuáles REQ están pendientes, cuáles necesitan atención y cuáles tienen actividad reciente.

La información debe ser fácil de consultar, los colores deben ayudar a comprender los estados y los elementos secundarios no deben competir visualmente con lo importante.

Toma decisiones de diseño cuando sea necesario. No te limites a reproducir la distribución actual ni a conservar componentes que dificultan la lectura.

Prioriza una experiencia de usuario realmente mejor, no solamente una apariencia diferente.

## Tasks
- [x] T1 — S1–S5, S9–S11 | inline | monitoring workspace, visual tokens, request triage and filters | locally verified
- [ ] T2 — S6, S9–S11 | inline | request detail and conversation | partial: local checks passed; independent execution unavailable; no existing missing-tag workflow
- [x] T3 — S7, S9–S11 | inline | direct lookup and monitor settings | locally verified
- [x] T4 — S8–S11 | inline | request creation | locally verified

## Log

### L1 — Original request

Quiero que realices un rediseño completo de la interfaz de usuario (UI/UX) de mi aplicación Mi Asistencia 360, tomando como referencia las capturas actuales y el código del proyecto.

El objetivo es conseguir una aplicación mucho más moderna, atractiva, organizada y fácil de utilizar. No quiero simplemente cambiar los colores o redondear los bordes. Necesito que analices la distribución actual de la información y propongas una mejor estructura visual.

1. Referencias de diseño

Toma como inspiración estas interfaces:

- Linear: https://linear.app
- Linear Design Refresh: https://linear.app/now/behind-the-latest-design-refresh
- shadcn/ui Dashboard: https://ui.shadcn.com/blocks/dashboard

Quiero una combinación del estilo visual de Linear con la organización de componentes de shadcn/ui.

Utiliza estas referencias como orientación, sin copiar literalmente sus interfaces.

El resultado debe sentirse como una aplicación profesional de gestión y seguimiento de solicitudes, no como un panel administrativo genérico.

2. Nueva identidad visual

Actualmente la aplicación utiliza demasiados tonos azul verdoso, bordes visibles y bloques con fondos similares. Esto hace que sea difícil distinguir la información importante.

Quiero que cambies completamente esa apariencia.

- Utiliza una paleta moderna, con fondos neutros y colores de acento bien seleccionados.
- Mantén la posibilidad de utilizar modo oscuro, pero con tonos más equilibrados y mejor contraste.
- Propón también un modo claro, si es viable dentro de la arquitectura actual.
- Usa colores para resaltar estados, alertas, botones importantes y acciones principales.
- Reduce los bordes innecesarios. Utiliza espacios, cambios sutiles de fondo y separadores para organizar el contenido.
- Mejora la tipografía, los tamaños de letra y la jerarquía visual.
- Utiliza iconos modernos y consistentes, preferiblemente Lucide.
- Evita degradados exagerados, sombras pesadas y efectos decorativos que no aporten nada.
- Usa esquinas redondeadas de forma moderada y consistente.

La aplicación debe resultar más llamativa sin convertirse en una interfaz saturada de colores.

3. Reestructurar la pantalla principal de monitoreo

Esta es una de las partes más importantes del rediseño.

Actualmente se muestra un formulario para agregar REQ, una gran cantidad de filtros, varios botones y una tabla bastante cargada.

Quiero reorganizar toda esta pantalla para que el usuario pueda identificar rápidamente qué solicitudes necesitan atención.

Encabezado

Crea un encabezado compacto donde se encuentre el título de la sección y las acciones principales:

- Agregar REQ.
- Ejecutar monitoreo.
- Ejecutar todas, si corresponde a una acción diferente.
- Configuración del monitoreo.

No quiero que estos botones tengan todos el mismo protagonismo. Define una acción principal y utiliza botones secundarios para las demás.

Resumen de solicitudes

Agrega una pequeña sección con indicadores, calculados a partir de los datos reales disponibles:

- Total de REQ monitoreadas.
- Pendientes de respuesta.
- Con respuesta reciente.
- Con plazo vencido o próximo a vencer.

Los indicadores deben ser compactos y permitir filtrar la tabla cuando tenga sentido.

No quiero tarjetas gigantes ocupando media pantalla.

4. Rediseño completo de la tabla

La tabla actual necesita una reorganización importante.

El problema es que se mezclan demasiados datos dentro de cada celda y la información termina siendo difícil de leer.

Quiero una tabla moderna, tomando como referencia las listas de solicitudes de Linear.

Propuesta de columnas principales:

1. REQ / Microservicio: número de REQ como identificador y nombre del microservicio destacado. El proyecto y el tipo de solicitud pueden mostrarse como información secundaria.
2. Conversación: indicar si está pendiente de respuesta, respondida o en otro estado real del sistema.
3. Portal: mostrar el estado registrado en el portal, diferenciándolo del estado de conversación.
4. Plazo: fecha límite con una indicación visual cuando esté próximo a vencer o vencido.
5. Última actividad: fecha de la última respuesta y quién respondió, cuando esa información esté disponible.
6. Acciones: controles para consultar detalles, actualizar, abrir la REQ, bloquear o eliminar, según las funciones existentes.

No es obligatorio mantener exactamente estas columnas si encuentras una organización mejor.

Comportamiento de la tabla:

- Resalta los datos importantes y reduce los textos secundarios.
- Evita repetir etiquetas innecesarias en cada fila.
- Utiliza indicadores de estado fáciles de identificar, con colores moderados.
- Permite ordenar por fechas, estados y actividad.
- Usa filas con una altura cómoda, sin desperdiciar demasiado espacio.
- Añade un efecto de selección o hover discreto.
- Mantén la paginación y la selección múltiple.
- Permite copiar fácilmente el número de una REQ.
- Agrupa las acciones secundarias en un menú contextual de tres puntos cuando sea conveniente.
- Agrega tooltips y nombres accesibles a los botones con iconos.
- Si una REQ necesita atención, debe poder identificarse rápidamente.
- Asegura que los datos largos se puedan consultar sin romper el diseño.
- Ofrece una opción de densidad cómoda o compacta si resulta útil.

Quiero que al abrir la página se puedan revisar varias REQ sin necesidad de recorrer enormes bloques de información.

5. Reorganizar los filtros

Actualmente hay demasiados selectores visibles y ocupan bastante espacio vertical.

Quiero una barra de filtros más compacta.

Mantén accesibles los filtros más utilizados y organiza el resto dentro de un botón de filtros avanzados.

Incluye:

- Buscador general por REQ, proyecto o microservicio.
- Filtros por estado de conversación y estado del portal.
- Tipo de REQ.
- REQ bloqueadas.
- Ordenamiento por fechas.
- Opción para limpiar los filtros.

Los filtros aplicados deben aparecer de forma clara y poder eliminarse individualmente.

Evita colocar grandes formularios que reduzcan el espacio disponible para la tabla.

6. Rediseñar la información detallada de una REQ

Actualmente, al abrir una REQ se muestra una ventana modal muy larga con numerosos bloques.

Quiero replantear esta experiencia.

Evalúa reemplazar el modal actual por un panel lateral de detalles (drawer) similar al que utilizan las aplicaciones modernas de gestión de tareas.

Este panel debe permitir consultar información sin perder de vista completamente la tabla principal.

Organiza la información por secciones:

Resumen inicial

Mostrar inmediatamente:

- Número de REQ.
- Microservicio y proyecto.
- Tipo de solicitud.
- Estado de conversación.
- Estado del portal.
- Fecha límite.
- Última actividad.

Información adicional

Organizar mediante secciones o pestañas:

- Datos de la solicitud.
- Seguimiento y plazos.
- Historial de conversación.
- Archivos adjuntos.
- Faltantes y observaciones.

No es necesario mostrar todos los campos al mismo tiempo.

El historial de conversación debería tener una apariencia similar a una línea de tiempo o conversación, diferenciando visualmente las intervenciones del solicitante y del equipo de Operaciones.

Los mensajes largos deben ser fáciles de leer. Respeta los saltos de línea, listas, enlaces y archivos.

Los archivos adjuntos deben presentarse con iconos apropiados, nombre, tamaño y acción de descarga.

Los faltantes deben poder marcarse de forma sencilla y guardar su estado, conservando el funcionamiento actual.

7. Mejorar la consulta directa y la configuración

Actualmente estas dos funcionalidades aparecen como grandes tarjetas que ocupan bastante espacio.

Quiero que busques una distribución más práctica.

La consulta directa de una REQ debe tener un campo de búsqueda claro y un botón de acción.

Al consultar, el resultado debe organizarse visualmente para destacar primero el estado, el microservicio, la fecha de consulta y las observaciones recientes.

La configuración del monitoreo puede ubicarse en una sección independiente o en un panel de configuración accesible desde el encabezado.

Evita que elementos de configuración que se utilizan ocasionalmente ocupen espacio permanente en la pantalla de seguimiento.

8. Mejorar la creación de REQ

Rediseña también el flujo de creación de solicitudes.

Actualmente la aplicación muestra ventanas con formularios, mensajes predefinidos y parámetros de configuración.

Quiero:

- Formularios más ordenados.
- Separación clara entre datos obligatorios y opcionales.
- Mensajes generados dentro de un bloque fácil de leer y copiar.
- Botones de edición y copia mejor ubicados.
- Parámetros agrupados por secciones.
- Mejor distribución de las plantillas.
- Indicadores visuales de los pasos cuando el proceso tenga varias etapas.

Mantén los datos y funcionalidades actuales.

9. Adaptabilidad y accesibilidad

La interfaz debe funcionar correctamente en distintos tamaños de pantalla.

Prioriza el diseño para computadores de escritorio, ya que se trata principalmente de una herramienta de trabajo.

Sin embargo, también debe adaptarse a pantallas pequeñas.

Evita desplazamientos horizontales innecesarios, textos demasiado pequeños y botones difíciles de identificar.

Utiliza tamaños de letra legibles, buen contraste, navegación por teclado y estados de foco visibles.

10. Requisitos técnicos

Antes de modificar el código:

1. Revisa la estructura del proyecto y el framework utilizado.
2. Identifica los componentes, estilos y funcionalidades actuales.
3. Define una propuesta de diseño consistente para toda la aplicación.
4. Reutiliza los componentes existentes cuando sea conveniente.
5. Crea componentes compartidos para botones, campos, tablas, badges, modales, paneles y otros elementos repetidos.
6. Utiliza variables o tokens de diseño para mantener consistentes los colores, espacios, tipografía y bordes.

No cambies el framework ni agregues dependencias grandes únicamente para conseguir el estilo de las referencias. Adapta el diseño a la tecnología existente.

Muy importante: esta tarea es una reestructuración visual y de experiencia de usuario. No debes eliminar funcionalidades, cambiar reglas de negocio, modificar contratos de API ni alterar el comportamiento del monitoreo automático o las alertas a Teams.

11. Forma de trabajo

No quiero que simplemente cambies unas clases CSS y consideres terminado el rediseño.

Analiza primero las pantallas actuales e identifica qué información tiene mayor prioridad para el usuario.

Después implementa una nueva organización visual.

Empieza por la pantalla de monitoreo y su tabla, porque es la parte central de la aplicación. Continúa con los detalles de REQ, la consulta directa, la configuración y la creación de solicitudes.

Mantén un mismo lenguaje visual en toda la aplicación.

Comprueba que las tablas, los filtros, las ventanas, los formularios y las acciones sigan funcionando después de los cambios.

Resultado esperado

Quiero que Mi Asistencia 360 se vea como una aplicación moderna de gestión de solicitudes, con una calidad visual cercana a Linear.

Al entrar, el usuario debe poder identificar rápidamente cuáles REQ están pendientes, cuáles necesitan atención y cuáles tienen actividad reciente.

La información debe ser fácil de consultar, los colores deben ayudar a comprender los estados y los elementos secundarios no deben competir visualmente con lo importante.

Toma decisiones de diseño cuando sea necesario. No te limites a reproducir la distribución actual ni a conservar componentes que dificultan la lectura.

Prioriza una experiencia de usuario realmente mejor, no solamente una apariencia diferente.

### L2 — Visual direction and boundaries

- Quiet brand/status rail → compact title and actions → four triage counts → search and filters → worklist. One strip of counts, not four separate cards.
- Graphite (#16171b), ash (#1c1d23), paper (#f5f5f8), ink (#22232a), and iris (#6554d9). System sans and tabular numerals; semantic colors for real states only.
- Linear informs hierarchy and quiet separators; shadcn informs component grouping, not technology. Shared tokens cover AG Grid, forms and native dialogs. Details open at right, occasional tools sit off the main canvas, and creation guides users through the existing template.
- Preserve portal calls, endpoint payloads, monitoring schedules and Teams. The request had no attachments; use the current UI as the comparison baseline.

### L3 — Baseline

- Vite + vanilla TypeScript + AG Grid Community; native dialogs and CSS. Docker build context allowlists frontend paths.
- Chromium fixture at 1440×900: the grid started around y=731, leaving barely one row visible.
- Original worktree: `pnpm typecheck` passed, `pnpm test` passed 161/162. The pre-existing pagination assertion expected `REQ012` but read `undefined`.

### L4 — Implementation and local candidate

- Worked in the original frontend files with no added dependencies. The drawer reuses the existing download transport. No portal, server, or Teams code was changed by this feature.
- The worktree already had overlapping changes in the three frontend files and regression tests. Do not commit or freeze a native review candidate containing those unrelated changes.
- Preserve the existing closure observations and the removal of missing tags (`tests/removed-missing-tags.test.ts`, `tests/dashboard.test.ts`); no checkbox service or API was added.
- Risk: item 2 (stored portal text and attachments are now actionable in the details drawer; independently validate escaping and the reused guard).

### L5 — Local proof

- Monitoring RED: a focused Chromium test timed out looking for the new triage output in the old build. Final `pnpm typecheck` and `pnpm test` passed, 163/163.
- Final synthetic Chromium captures: dark, light, details, and mobile. At 1440×900 the grid starts at y=420 with six complete rows; at 390×844 it starts at y=658, with no horizontal page overflow. No page errors.
- No real portal or Teams calls were made.

### L6 — Verification limits

- Independent verifier inspected escaping and the existing attachment origin/path guard; it reported no reproduced blocker. It could not run isolated checks: `rsync` is unavailable, and the fallback copy could not read protected runtime, artifact, and local session files. Both setup attempts were exhausted; this is unavailable proof, not a pass.
- Native assessment identified high risk from the stored-content surface but did not produce an admissible standalone candidate. The current baseline has overlapping, unrelated tracked changes and untracked files; no mixed review or commit was started.
