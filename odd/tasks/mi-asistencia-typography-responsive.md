# Mi Asistencia 360 typography and responsive layout
Branch: `feat/req-missing-tags` · Delivery: local implementation only · Checks: `pnpm typecheck`, `pnpm test`, Chromium
Forecast: about 400–550 authored lines; preserve existing deadline changes and dark identity.

## Specs
- S1 — “establezcas una jerarquía tipográfica coherente en toda la página web”; “Mantén una relación de contraste mínima de 4,5:1 para textos normales y 3:1 para textos grandes”. Introduce shared role tokens and audit representative dark surfaces.
- S2 — “Le otorgues una importancia visual similar a la del nombre del microservicio”; “Utiliza un interlineado aproximado de entre 1.5 y 1.65 para los mensajes extensos.” Apply to the details drawer, statuses, people, deadlines, messages, links and attachments.
- S3 — “La prioridad es mostrar la mayor cantidad razonable de información sin perjudicar su lectura”; “No dupliques la lógica de negocio para crear una versión móvil.” Keep one grid and its existing actions, filters and selection.
- S4 — “el panel pueda convertirse en una vista de ancho completo”; “sin perder sus filtros, búsqueda, selección o posición de desplazamiento, siempre que sea posible.” Preserve dialog, scrolling and keyboard behavior; improve touch and reflow.
- S5 — “Verifica también que el contenido pueda reorganizarse a un ancho equivalente a 320 píxeles CSS”; “100 %”, “125 %”, “150 %”, “200 %”. Test the viewport matrix, equivalent layout widths, contrast, keyboard and emulated touch; distinguish actual browser/device coverage.
- S6 — “Estas reglas deben quedar establecidas como parte del sistema de diseño de la página web”. Document typography roles and responsive conventions without introducing dependencies or changing request behavior.

## Tasks
- T1 S1–S4, S6 — inline; shared stylesheet and grid/drawer hooks make parallel edits overlap — verified, `f22e379`.
- T2 S5 — browser seam written inline; full-suite command delegated — verified, `f22e379`.

## Log

### L1 — Original request

Revisión y unificación de la tipografía, jerarquía visual y diseño responsive de la página web Mi Asistencia 360

Actúa como un desarrollador frontend senior especializado en diseño web, UX/UI, accesibilidad, diseño responsive y sistemas de diseño.

Necesito que realices una revisión completa de la tipografía, la jerarquía visual y la legibilidad de esta página web.

Actualmente, existen inconsistencias en los tamaños de los textos. En algunos apartados hay textos demasiado grandes para la información que representan, mientras que otros datos realmente importantes aparecen demasiado pequeños, tienen poco contraste o no cuentan con suficiente protagonismo visual.

No quiero que simplemente aumentes el tamaño de todos los textos. Necesito que analices la importancia de cada dato, su función dentro de la interfaz y establezcas una jerarquía tipográfica coherente en toda la página web.

Ten presente que esta herramienta se utiliza principalmente desde computadores, pero también debe poder consultarse cómodamente desde teléfonos y tablets mediante el navegador. El diseño debe ser responsive y adaptarse correctamente a diferentes tamaños de pantalla.

1. Revisar la jerarquía visual de la información

Cada texto debe tener un tamaño, peso y contraste acordes con la importancia de la información que representa.

Por ejemplo, dentro de una solicitud REQ, algunos de los datos más importantes son:

- Identificador de la REQ.
- Nombre del microservicio o proyecto.
- Estado de la conversación.
- Estado de la solicitud en el portal.
- Fecha límite de respuesta.
- Nombre del revisor o responsable.
- Última actividad.
- Contenido de las conversaciones.

Esta información debe poder identificarse rápidamente sin necesidad de acercarse a la pantalla o aumentar el zoom del navegador.

No es correcto que un encabezado genérico tenga demasiado protagonismo mientras que el identificador de la REQ, los estados o los nombres de los responsables aparezcan con tamaños considerablemente inferiores.

Tampoco quiero que todos los textos tengan el mismo tamaño o peso. Debe existir una diferencia visual clara entre títulos, datos principales, información secundaria y textos auxiliares.

2. Mejorar específicamente el panel lateral de información de la REQ

En el panel lateral derecho, donde se muestra el detalle de una solicitud, existen varios problemas de legibilidad que deben corregirse.

Identificador de la REQ

Actualmente, el identificador de la solicitud aparece demasiado pequeño, especialmente en comparación con el nombre del microservicio.

Este identificador es uno de los datos principales de la página y no debería tratarse como información secundaria.

Necesito que:

- Aumentes su tamaño de fuente.
- Utilices un peso tipográfico medio o semibold.
- Mantengas un buen contraste con el fondo.
- Le otorgues una importancia visual similar a la del nombre del microservicio.
- Conserves las funcionalidades existentes para copiar el identificador o acceder a la solicitud.
- Evites utilizar tamaños de fuente reservados para notas o información auxiliar.

El usuario debe poder identificar inmediatamente qué REQ está consultando.

Nombre del microservicio y proyecto

Conserva el nombre del microservicio como uno de los elementos principales, pero revisa sus proporciones respecto al identificador de la REQ y los demás datos.

Evita diferencias exageradas de tamaño entre información que tiene una importancia similar.

Los nombres largos deben poder distribuirse correctamente sin cortarse, superponerse o generar desplazamientos horizontales innecesarios.

Estados de la solicitud

Actualmente, los estados como «Pendiente de respuesta» y «Portal: Pendiente» aparecen dentro de etiquetas demasiado pequeñas.

Estos estados son especialmente importantes porque permiten identificar si una solicitud requiere atención.

Necesito que:

- Aumentes el tamaño de sus textos.
- Revises el padding interno de las etiquetas.
- Utilices pesos tipográficos adecuados.
- Mantengas los colores semánticos correspondientes.
- Garantices un contraste suficiente entre el texto y el fondo.
- Evites etiquetas excesivamente pequeñas.
- Permitas que se distribuyan en varias líneas cuando no exista suficiente espacio horizontal.
- Mantengas un estilo consistente entre los estados de la tabla principal y los del panel lateral.

Los estados deben ser fáciles de reconocer por su texto y su representación visual. No deben depender exclusivamente del color.

Plazos y fechas de vencimiento

La información relacionada con los plazos debe tener una jerarquía especialmente clara.

El usuario debe poder identificar inmediatamente:

- Cuándo vence la solicitud.
- Si vence hoy.
- Si está vencida.
- Si todavía tiene tiempo para responder.
- Si el plazo está inactivo.

Destaca la fecha límite y el estado del vencimiento sin utilizar tamaños exagerados.

No dejes esta información dentro de textos secundarios demasiado pequeños o con colores difíciles de leer.

Nombres de revisores y responsables

Actualmente, algunos nombres de revisores, responsables o personas que participan en la solicitud tienen un tamaño demasiado pequeño.

Estos nombres deben ser fáciles de identificar, especialmente dentro de:

- Última actividad.
- Historial de conversaciones.
- Seguimiento de solicitudes.
- Información del solicitante.
- Información de los responsables.
- Comentarios de operaciones.

Utiliza un tamaño de fuente adecuado y un peso tipográfico que permita diferenciar claramente el nombre de la persona respecto a su rol, la fecha y el contenido del mensaje.

Por ejemplo, dentro de una conversación, la jerarquía podría ser:

- Nombre del revisor: texto semibold y destacado.
- Rol o área: texto secundario, pero legible.
- Fecha y hora: texto secundario con buen contraste.
- Contenido del mensaje: texto normal con suficiente tamaño e interlineado.

No quiero que toda esta información termine utilizando prácticamente el mismo tamaño, peso y color.

3. Mejorar la tipografía del historial de conversaciones

El historial de conversaciones es uno de los apartados más importantes de la página web, ya que contiene las observaciones, solicitudes de información y respuestas de los revisores.

Actualmente, algunos mensajes se ven demasiado pequeños y pueden resultar difíciles de leer, especialmente cuando contienen varios párrafos.

Revisa los siguientes aspectos:

- Tamaño del contenido de los mensajes.
- Tamaño del nombre del autor.
- Fecha y hora del mensaje.
- Interlineado.
- Separación entre párrafos.
- Contraste del texto sobre el fondo.
- Distribución del contenido.
- Diferenciación entre mensajes y respuestas.
- Visualización de enlaces y archivos adjuntos.

El contenido de una conversación debería utilizar un tamaño de fuente cómodo para una lectura prolongada, no el tamaño reservado para etiquetas o información auxiliar.

Utiliza un interlineado aproximado de entre 1.5 y 1.65 para los mensajes extensos.

No reduzcas automáticamente la fuente para intentar mostrar más contenido dentro del panel. Aprovecha correctamente el espacio disponible y permite el desplazamiento vertical.

Revisa también que los enlaces largos, nombres de archivos y fragmentos de texto no rompan la distribución horizontal del panel.

4. Revisar la tabla principal de solicitudes

Aplica los mismos criterios de jerarquía y legibilidad a la tabla principal de REQ monitoreadas.

Revisa especialmente:

- Identificadores de las REQ.
- Nombres de microservicios.
- Nombres de proyectos.
- Tipos de solicitud.
- Estados de conversación.
- Estados del portal.
- Fechas de vencimiento.
- Encabezados de columnas.
- Indicadores de seguimiento.
- Textos de los filtros.

La tabla debe mantener una buena densidad de información, ya que se trata de una herramienta de trabajo que puede contener muchas solicitudes.

Sin embargo, una tabla compacta no debe convertirse en una tabla difícil de leer.

No aumentes considerablemente la altura de todas las filas sin necesidad. Primero revisa los espacios internos, la distribución, el peso tipográfico y el contraste.

Los datos principales deben destacar sin que todos los textos de una fila tengan exactamente la misma importancia visual.

La prioridad es mostrar la mayor cantidad razonable de información sin perjudicar su lectura.

5. Establecer una escala tipográfica compartida

Necesito que toda la página web tenga una escala tipográfica definida y reutilizable.

Actualmente, da la impresión de que cada componente utiliza tamaños de fuente establecidos de manera independiente, lo que genera inconsistencias visuales.

Revisa si el proyecto ya cuenta con tokens de diseño, variables CSS, clases compartidas o un sistema de temas.

Si existe, mejóralo y utilízalo de forma consistente. Si no existe, establece una escala tipográfica centralizada.

Puedes utilizar la siguiente referencia, considerando un tamaño raíz de 16 px:

Tipo de información| Tamaño orientativo| Peso
Título principal de página| 24-28 px| 600-700
Título de panel lateral| 18-20 px| 600
Encabezado de sección| 16-18 px| 600
Identificador de REQ| 15-16 px| 600
Nombre de microservicio| 16-18 px| 600
Nombre de revisor o responsable| 14-16 px| 500-600
Texto habitual| 14-16 px| 400-500
Contenido de conversaciones| 15-16 px| 400
Botones y controles| 14-15 px| 500-600
Estados y etiquetas| 13-14 px| 500-600
Fechas y horas| 13-14 px| 400-500
Información auxiliar| 12-13 px| 400

Estos tamaños son referencias para orientar la implementación, no valores que debas aplicar rígidamente sin analizar el diseño.

Evita utilizar tamaños de 10 u 11 px para información importante simplemente para ahorrar espacio.

Reserva los tamaños más pequeños para información verdaderamente auxiliar.

6. Centralizar los estilos tipográficos

Evita establecer tamaños de fuente arbitrarios en cada componente.

Utiliza una estructura equivalente a la siguiente, adaptándola a las tecnologías y convenciones existentes en el proyecto:

:root {
  --font-size-xs: 0.75rem;
  --font-size-sm: 0.8125rem;
  --font-size-base: 0.875rem;
  --font-size-md: 1rem;
  --font-size-lg: 1.125rem;
  --font-size-xl: 1.25rem;
  --font-size-2xl: 1.5rem;
  --font-size-3xl: 1.75rem;

  --font-weight-normal: 400;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;
  --font-weight-bold: 700;

  --line-height-tight: 1.25;
  --line-height-normal: 1.5;
  --line-height-relaxed: 1.65;
}

Esta estructura es únicamente una referencia.

Si el proyecto utiliza Tailwind CSS, CSS Modules, SCSS u otro sistema de estilos, adapta la solución a la arquitectura existente.

Además de establecer tamaños, define variantes tipográficas según la función del texto, por ejemplo:

- "page-title"
- "panel-title"
- "section-title"
- "entity-name"
- "request-id"
- "body-text"
- "secondary-text"
- "status-label"
- "metadata"
- "timestamp"
- "reviewer-name"

El objetivo es que un mismo tipo de información tenga una representación visual consistente, independientemente del apartado de la página donde se encuentre.

No es necesario crear un componente independiente para cada tipo de texto si el sistema existente permite resolverlo mediante variantes o clases reutilizables.

Utiliza unidades relativas como "rem" y valores de interlineado sin unidades cuando corresponda.

No modifiques el tamaño raíz del documento únicamente para hacer que toda la interfaz se vea más pequeña.

7. Mantener la homogeneidad entre componentes

No quiero que cada sección de la página tenga su propia interpretación de los tamaños de fuente.

Por ejemplo:

- Los estados deben utilizar una escala tipográfica consistente.
- Los nombres de responsables deben tener un tratamiento similar.
- Los encabezados de secciones equivalentes deben compartir tamaño y peso.
- Los botones que cumplen funciones similares deben utilizar la misma tipografía.
- Los identificadores de las REQ deben mantener una jerarquía reconocible.
- Las fechas deben utilizar un formato y tamaño coherentes.
- Los textos secundarios deben compartir criterios de contraste y legibilidad.

Si se modifica un estilo tipográfico compartido, el cambio debería reflejarse en todos los componentes correspondientes, evitando tener que corregir cada apartado individualmente.

La página web debe tener una identidad visual homogénea.

8. Revisar el contraste, no solamente el tamaño

Un texto puede tener un tamaño adecuado y aun así resultar difícil de leer debido a su color o peso tipográfico.

Revisa especialmente el tema oscuro.

Evita:

- Grises demasiado apagados.
- Textos con opacidad excesivamente baja.
- Tipografías demasiado delgadas.
- Etiquetas con colores que se confunden con su fondo.
- Información importante que parece deshabilitada.
- Uso excesivo de colores secundarios para datos relevantes.

Mantén una relación de contraste mínima de 4,5:1 para textos normales y 3:1 para textos grandes que cumplan las condiciones correspondientes, tomando como referencia los criterios de accesibilidad WCAG AA.

Utiliza los colores semánticos para comunicar estados y prioridades, pero asegúrate de que el texto siga siendo fácil de leer.

La jerarquía visual debe establecerse mediante una combinación equilibrada de tamaño, peso, color, espaciado y ubicación.

No únicamente mediante el tamaño de fuente.

9. Revisar los espacios y las proporciones

Al mejorar los tamaños de fuente, también debes revisar las dimensiones de los componentes que contienen estos textos.

No quiero que aparezcan problemas como:

- Textos cortados.
- Etiquetas con una altura insuficiente.
- Botones desproporcionados.
- Filas demasiado grandes.
- Encabezados superpuestos.
- Datos que no caben dentro del panel lateral.
- Desplazamiento horizontal innecesario.
- Textos demasiado cerca de los bordes.

Utiliza alturas adaptables al contenido y espaciados consistentes.

Puedes utilizar CSS Flexbox y CSS Grid para distribuir los elementos de manera flexible.

Revisa propiedades como "min-width", "min-height", "flex-wrap", "overflow-wrap" y "gap" para evitar desbordamientos y superposiciones.

Evita utilizar alturas fijas cuando puedan provocar problemas al cambiar el tamaño de fuente o el zoom del navegador.

La solución debe mejorar la legibilidad sin sacrificar innecesariamente la cantidad de información visible.

10. Diseño responsive para computadores, tablets y teléfonos

Aunque esta página web se utiliza principalmente desde computadores, también quiero que pueda consultarse cómodamente desde el navegador de un teléfono.

No quiero que la versión móvil sea simplemente una versión reducida de la página de escritorio.

La interfaz debe reorganizarse según el espacio disponible, conservando la jerarquía visual, la identidad gráfica y las funcionalidades existentes.

10.1. Versión de escritorio

En computadores, conserva una distribución que aproveche el espacio horizontal disponible.

- Mantén la tabla de solicitudes como elemento principal.
- Conserva el panel lateral derecho para consultar el detalle de una REQ.
- Aprovecha las pantallas anchas para mostrar información simultáneamente.
- Evita que el panel lateral sea demasiado estrecho y obligue a reducir los textos.
- Mantén los buscadores y filtros organizados.
- Permite consultar conversaciones extensas cómodamente.

El diseño debe mantener una buena densidad de información sin verse sobrecargado.

10.2. Versión para tablets

En tamaños intermedios:

- Adapta la distribución de las columnas.
- Permite que los filtros se distribuyan en varias líneas.
- Ajusta el ancho del panel lateral.
- Evita que la tabla y el panel de detalle compitan por un espacio insuficiente.
- Conserva los tamaños de fuente adecuados.
- Adapta la distribución según la orientación horizontal o vertical del dispositivo.

Si no existe suficiente espacio para mostrar simultáneamente la tabla y el detalle, permite que el panel se presente por encima del contenido principal.

10.3. Versión móvil

En teléfonos, la página debe reorganizarse de acuerdo con el espacio disponible.

No quiero que el usuario tenga que acercar constantemente la pantalla mediante gestos de zoom para leer los textos.

Aplica las siguientes consideraciones:

- Mantén una jerarquía tipográfica clara.
- Utiliza tamaños de fuente cómodos para leer desde el teléfono.
- Permite que los textos largos ocupen varias líneas.
- Evita elementos superpuestos.
- Adapta los filtros y buscadores al ancho disponible.
- Utiliza botones con áreas táctiles cómodas.
- Evita depender de interacciones que solamente funcionan al pasar el cursor por encima de un elemento.
- Conserva el acceso a todas las funcionalidades necesarias.
- Evita el desplazamiento horizontal de toda la página.
- Respeta las áreas seguras del navegador y del dispositivo cuando corresponda.

Los textos importantes deben conservar su protagonismo también en dispositivos móviles.

No reduzcas exageradamente las fuentes para intentar mostrar la misma cantidad de información que en escritorio.

11. Adaptar la tabla de solicitudes a dispositivos móviles

La tabla de escritorio puede funcionar correctamente en computadores, pero resultar demasiado ancha para un teléfono.

Analiza cuál es la mejor forma de presentar las solicitudes en pantallas pequeñas.

Una alternativa es utilizar una distribución vertical por registros, manteniendo la información principal de cada REQ.

Por ejemplo:

REQ000008122135

MSComIntStartAi
AIDA · Validación de SSD & Código

Conversación: Te toca responder
Portal: Pendiente

Plazo: 24 nov. 2026
Vence hoy

Ver detalle →

Esta estructura es una referencia, no un diseño que debas copiar literalmente.

En dispositivos móviles, prioriza:

- Identificador de la REQ.
- Nombre del microservicio.
- Estado de la conversación.
- Estado del portal.
- Fecha de vencimiento.
- Acceso al detalle.

Conserva el acceso a los demás datos y funcionalidades existentes, incluyendo la selección de solicitudes y las acciones disponibles en la tabla, cuando correspondan.

Si determinados datos necesitan mantenerse dentro de una tabla, utiliza un contenedor con desplazamiento horizontal independiente, sin provocar que toda la página se desborde.

Evita mantener una tabla de muchas columnas en una pantalla pequeña simplemente reduciendo el tamaño de las letras.

No dupliques la lógica de negocio para crear una versión móvil. Ambas distribuciones deben compartir los mismos datos, estados, filtros y acciones.

12. Adaptar el panel de detalle de la REQ a móviles

El panel lateral derecho tiene sentido en escritorio, pero en teléfonos puede ocupar un espacio demasiado reducido.

En pantallas pequeñas, quiero que el panel pueda convertirse en una vista de ancho completo o en un panel superpuesto que aproveche el espacio disponible.

Debe conservar:

- Identificador de la REQ.
- Nombre del microservicio.
- Estados de la solicitud.
- Información de plazos.
- Última actividad.
- Archivos adjuntos.
- Datos de la solicitud.
- Información del solicitante.
- Historial de conversaciones.
- Acciones disponibles.

Mantén un encabezado claro con una acción de cierre o regreso fácilmente identificable.

El usuario debe poder regresar al listado sin perder sus filtros, búsqueda, selección o posición de desplazamiento, siempre que sea posible.

Reorganiza las tarjetas y grupos de información cuando no exista suficiente espacio horizontal.

Por ejemplo, si la fecha límite y la última actividad aparecen una al lado de la otra en escritorio, pueden distribuirse verticalmente en teléfonos.

No reduzcas los textos para mantener obligatoriamente la distribución horizontal.

El historial de conversaciones debe poder recorrerse cómodamente y los nombres de los revisores, fechas y mensajes deben conservar tamaños adecuados.

13. Tipografía responsive

Define una estrategia tipográfica responsive que evite cambios bruscos o tamaños desproporcionados entre resoluciones.

Puedes utilizar herramientas de CSS como:

- Media queries.
- Container queries cuando aporten una ventaja real.
- Unidades relativas.
- CSS Grid.
- Flexbox.
- "clamp()" para tamaños que realmente necesiten escalar de manera fluida.

Por ejemplo:

.page-title {
  font-size: clamp(1.25rem, 1rem + 0.8vw, 1.75rem);
  font-weight: 600;
  line-height: 1.25;
}

No apliques "clamp()" indiscriminadamente a todos los textos.

Los textos habituales, las etiquetas, los estados y la información financiera u operativa deben conservar tamaños mínimos legibles.

En móviles, algunos elementos incluso pueden necesitar más espacio o una fuente ligeramente mayor para facilitar su lectura.

El diseño responsive no significa que todos los elementos deban hacerse más pequeños conforme disminuye el ancho de pantalla.

14. Accesibilidad e interacciones desde dispositivos táctiles

Ten presente que la página también se utilizará desde pantallas táctiles.

Revisa:

- Tamaño de los botones.
- Áreas de interacción de los iconos.
- Separación entre acciones.
- Estados de enfoque.
- Navegación mediante teclado.
- Compatibilidad con lectores de pantalla.
- Etiquetas de accesibilidad.
- Indicadores de selección.
- Comportamiento de menús desplegables.
- Tooltips.
- Filtros.
- Ventanas modales.

En dispositivos táctiles, procura que los controles importantes tengan áreas de interacción cercanas a 44-48 píxeles CSS, aunque visualmente puedan ser más pequeños.

No dependas exclusivamente del evento "hover" para mostrar información importante o permitir realizar acciones.

Cualquier funcionalidad disponible al pasar el cursor sobre un elemento debe contar con una alternativa accesible desde teléfonos y mediante teclado.

No deshabilites el zoom del navegador mediante configuraciones como "user-scalable=no".

Utiliza elementos HTML semánticos y conserva indicadores de enfoque visibles.

15. Adaptación a diferentes resoluciones y niveles de zoom

Comprueba el comportamiento de la página utilizando diferentes anchos de viewport.

Como mínimo, revisa:

Dispositivo| Resolución de referencia
Teléfono pequeño| 320 × 568
Teléfono estándar| 360 × 800
Teléfono moderno| 390 × 844
Teléfono grande| 430 × 932
Tablet vertical| 768 × 1024
Tablet horizontal| 1024 × 768
Portátil| 1366 × 768
Escritorio Full HD| 1920 × 1080
Escritorio QHD| 2560 × 1440

Estas dimensiones son referencias para las pruebas, no tamaños a los que debas limitar el diseño.

También revisa el comportamiento con diferentes niveles de zoom del navegador:

- 100 %.
- 125 %.
- 150 %.
- 200 %.

Comprueba que no existan textos cortados, componentes superpuestos, botones inaccesibles o información oculta.

Verifica también que el contenido pueda reorganizarse a un ancho equivalente a 320 píxeles CSS, salvo aquellos elementos que realmente necesiten una distribución bidimensional, como determinadas tablas.

No utilices escalado global mediante "transform: scale()" ni reduzcas dinámicamente toda la interfaz para acomodarla a una resolución específica.

El contenido debe adaptarse de manera natural.

16. Realizar una auditoría tipográfica en toda la página web

Aunque los problemas más visibles actualmente se encuentran en el listado de REQ y el panel lateral derecho, quiero que esta revisión se aplique de manera general.

Revisa todos los apartados existentes, incluyendo:

- Encabezados.
- Menús.
- Tablas.
- Tarjetas.
- Paneles laterales.
- Modales.
- Formularios.
- Buscadores.
- Filtros.
- Selectores.
- Botones.
- Indicadores de estado.
- Notificaciones.
- Mensajes de error.
- Historiales de conversación.
- Fechas y plazos.
- Archivos adjuntos.
- Tooltips.
- Secciones desplegables.
- Información de seguimiento.
- Contadores y estadísticas.

Identifica los casos donde los tamaños tipográficos no correspondan con la importancia de la información y corrígelos desde el sistema de diseño compartido siempre que sea posible.

No te limites a corregir los componentes que aparecen en la captura.

17. Criterios de implementación

Antes de realizar los cambios:

- Analiza los estilos existentes.
- Identifica tamaños de fuente definidos de manera arbitraria.
- Detecta inconsistencias entre componentes equivalentes.
- Revisa las variables y tokens disponibles.
- Identifica información relevante que actualmente se presenta como secundaria.
- Revisa problemas de contraste e interlineado.
- Detecta componentes que no se adaptan correctamente a pantallas pequeñas.
- Identifica alturas y anchos fijos que puedan generar problemas responsive.

Después, implementa los cambios directamente en el código.

No agregues dependencias innecesarias ni dupliques componentes.

Conserva la estructura funcional, la lógica de negocio, el monitoreo de solicitudes, los filtros, las conversaciones y el seguimiento de las REQ.

Esta tarea está enfocada en mejorar el diseño web, la legibilidad, la accesibilidad y la coherencia visual, no en modificar el funcionamiento de las solicitudes.

No realices un rediseño completo de la identidad visual si no es necesario. Conserva los colores, componentes y patrones existentes que funcionen correctamente.

18. Validación de los cambios

Antes de finalizar, comprueba los siguientes escenarios:

- Identificadores de REQ largos.
- Nombres de microservicios largos.
- Nombres de revisores extensos.
- Solicitudes con varios estados.
- Solicitudes próximas a vencer.
- Solicitudes vencidas.
- Conversaciones con mensajes extensos.
- Mensajes con enlaces y archivos adjuntos.
- Tablas con muchas solicitudes.
- Diferentes combinaciones de filtros.
- Apertura y cierre del panel de detalle.
- Navegación desde computadores.
- Navegación desde tablets.
- Navegación desde teléfonos.
- Cambios de orientación.
- Diferentes niveles de zoom.
- Navegación mediante teclado.
- Interacciones mediante pantalla táctil.

Ejecuta las verificaciones de compilación, lint y pruebas existentes en el proyecto cuando corresponda.

Al finalizar, indica:

- Qué componentes fueron modificados.
- Qué estilos tipográficos se centralizaron.
- Qué inconsistencias se corrigieron.
- Qué mejoras responsive se implementaron.
- Qué verificaciones de accesibilidad se realizaron.
- Qué pruebas se ejecutaron.
- Qué limitaciones o problemas quedaron pendientes.

No declares que realizaste pruebas que realmente no pudiste ejecutar.

Resultado esperado

Quiero una página web profesional, moderna, homogénea y cómoda de utilizar durante una jornada laboral completa, tanto desde un computador como desde un teléfono.

El usuario debe poder identificar rápidamente una REQ, conocer su estado, revisar sus plazos, reconocer quién realizó una observación y leer las conversaciones sin necesidad de aumentar constantemente el zoom del navegador.

No quiero una interfaz donde absolutamente todos los textos sean grandes, ni tampoco una interfaz demasiado compacta donde leer la información requiera esfuerzo.

Quiero un equilibrio entre densidad de información, jerarquía visual, aprovechamiento del espacio y legibilidad.

Ten presente las siguientes reglas para toda la página web y para cualquier componente que se desarrolle posteriormente:

- El tamaño, peso y contraste de un texto deben corresponder a la importancia de la información que representa, no simplemente al espacio disponible.
- Los datos equivalentes deben tener una representación visual consistente.
- El diseño debe adaptarse al dispositivo sin perjudicar la lectura.
- En pantallas pequeñas, primero reorganiza los componentes antes de reducir sus textos.
- Una interfaz compacta no debe convertirse en una interfaz difícil de leer.
- La versión móvil debe ofrecer una experiencia web completa y funcional, no una versión de escritorio en miniatura.

Estas reglas deben quedar establecidas como parte del sistema de diseño de la página web, para evitar que las mismas inconsistencias vuelvan a aparecer en futuras implementaciones.

### Implementation notes

- Audit: 29 distinct CSS font-size declarations by value; measured base theme pairs pass 4.5:1. Existing 960px grid mode reuses row renderers, actions and state; preserve that seam.
- RED: Chromium fixture failed on the minimum touch target. GREEN: the focused fixture passed after role tokens, wrapping and responsive drawer changes; the fixture includes 9 requested viewport sizes, equivalent 125/150/200% widths, contrast, touch and keyboard.
- First full suite: 182 passed, 1 failed because the reviewer styling class changed the definition-value markup. Moved the class to the wrapper; the reviewer regression and the Chromium fixture then both passed. Full-suite rerun pending.
- Actual Chromium tab zoom (using `chrome.tabs.setZoom` in a temporary local extension): 100%, 125%, 150% and 200% produced 1366, 1093, 911 and 683 CSS px respectively. The page and open drawer fit at each level; Escape closed the drawer. The project has no lint script.
- Final suite: `pnpm test` exit 0, 183 passed, 0 failed. `pnpm typecheck` and both targeted regressions passed. Native assessment for `f22e379`: medium, `under_budget`, no review due. Existing unrelated deadline changes remain outside the UI commit. No deployment or publishing. Physical devices, screen readers and browsers other than Chromium were not tested.
