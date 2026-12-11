# FieldConnect Group

Plataforma de seguimiento de servicios de ingeniería de campo con el logo oficial de FieldConnect Group.

La interfaz se revisó a 320, 390 y 768 px, con comprobación adicional de escritorio a 1366 px. Los nombres, folios, correos y archivos extensos se ajustan dentro de los diálogos, el directorio y la bitácora. Los controles táctiles tienen al menos 44 px de alto en móvil y tableta; los campos de captura usan 16 px para facilitar la lectura y evitar el zoom automático en iPhone. Las tablas de auditoría y las tendencias conservan su desplazamiento interno cuando el contenido lo requiere.

Las cinco páginas declaran Open Graph y tarjetas de X con título, descripción y URL propios. Comparten `public/assets/social/fieldconnect-og-v1.png`, de 1200 × 630 px y menos de 600 KB, compuesta con el símbolo del logo oficial. Se regenera en Windows con `pwsh -File scripts/prepare-social-preview.ps1` y se incluye en ambas formas de publicación mediante `npm run build:web`. Los metadatos están en el HTML inicial para que los lectores de enlaces no necesiten ejecutar JavaScript ni iniciar sesión. La imagen no incluye datos operativos.

El favicon utiliza el símbolo FC del logo oficial, con fondo blanco para conservar el contraste en pestañas claras y oscuras. Las cinco páginas incluyen `favicon.ico` (16, 32 y 48 px), versiones PNG y el ícono de iPhone de 180 px, en `public/assets/icons/`. Para regenerarlos en Windows, ejecuta `pwsh -File scripts/prepare-favicons.ps1` y después `npm run build:web`; la compilación copia los íconos a `dist/` y a la raíz para ambas formas de publicación en Pages. El recorte del símbolo corresponde al archivo original de 6250 × 6250 px y se debe revisar si se reemplaza ese logo.

**Aplicación:** [FieldConnect Group](https://mrp4blomanzo.github.io/FieldConnect/). La interfaz se publica en GitHub Pages y la API se ejecuta en Supabase Edge Functions, con datos compartidos en PostgreSQL.

## Accesos y tickets

Solo hay dos perfiles de acceso: **Administrador** y **Directivo**. Ambos crean y supervisan tickets y administran los catálogos. Los ingenieros de apoyo y los IDC son personal del directorio, sin login.

El **Directivo** dispone de la pestaña **Empleados y accesos** para consultar todo el personal, buscar por nombre, correo o teléfono y filtrar por perfil o estado. Puede crear cuentas de administrador/directivo y registros de ingeniero de apoyo/IDC, editar sus datos, actualizar cobertura IDC, dar de baja y reactivar personas. Solo el directivo puede crear o modificar cuentas de acceso. El administrador conserva las operaciones existentes del directorio operativo.

La **Bitácora de personal** muestra altas, modificaciones, bajas y reactivaciones, con autor, fecha y valores anteriores/nuevos. También existe **Historial** por persona y paginación de movimientos. Solo el directivo puede consultarla. Las contraseñas, hashes y tokens nunca se guardan en los eventos; únicamente se indica si hubo un cambio de contraseña. Los eventos y las modificaciones se confirman en la misma transacción. La bitácora comienza al activar esta versión y no reconstruye cambios anteriores.

| Operación de personal | Administrador | Directivo |
| --- | --- | --- |
| Consultar directorio, agregar ingeniero/IDC y actualizar cobertura | Sí | Sí |
| Editar datos de personal, dar de baja o reactivar por PATCH/DELETE | No | Sí |
| Crear/editar cuentas y consultar bitácora | No | Sí |

Los permisos se calculan en el servidor y la interfaz oculta las acciones no permitidas. Un fallo temporal de red o del servidor al cargar la aplicación conserva la sesión y muestra **Reintentar**; una respuesta de autenticación 401 elimina la sesión local.

Las evidencias admiten **fotos JPG, PNG, WebP y documentos PDF de hasta 5 MB** además de los enlaces existentes. Se valida tamaño, formato y firma del contenido en el servidor. Los archivos se guardan en el bucket privado `fieldconnect-evidence`, que la API crea mediante Storage si no existe; si el bucket es público la operación se rechaza. Para verlos se comprueba la cuenta activa y se obtiene un enlace de 60 segundos. Quien reciba ese enlace puede usarlo hasta su vencimiento. La vista previa permite abrir fotos y PDF, incluso después del cierre del ticket; las cargas nuevas exigen un ticket abierto. Los enlaces externos anteriores mantienen sus propios permisos de acceso.

**Eliminar / dar de baja** realiza una baja lógica: impide iniciar sesión o asignar a nuevos tickets y conserva el historial. Las personas dadas de baja siguen disponibles con el filtro correspondiente y se reactivan desde **Editar → Estado**. Cambiar una cuenta invalida sus sesiones anteriores. No se permite quitarse el propio acceso directivo ni dejar el sistema sin directivos activos. El tipo de un registro operativo se conserva para mantener sus asignaciones históricas; las cuentas sí pueden cambiar entre administrador y directivo.

Al crear un ticket se escribe libremente el nombre de la empresa y se seleccionan **ingeniero de base de proyecto / apoyo** e **IDC** del directorio, con sus estados de cobertura en México. También se registra el estado del servicio y el **ID de acceso / folio de entrada**. El **SITE ID** se genera al guardar como consecutivo por empresa (`000001`, `000002`, …). Cambiar mayúsculas o espacios en el nombre reutiliza la misma empresa y su consecutivo.

Administrador y Directivo completan la coordinación y registran el inicio, las incidencias, el checklist, las evidencias y el cierre. El cierre requiere seis puntos del checklist, resultado escrito y al menos una evidencia registrada (archivo privado o enlace heredado).

Los accesos iniciales y contraseñas están en `.local/ACCESOS.txt` del equipo donde se preparó el despliegue. Ese archivo no se publica. El botón **Contraseña** permite cambiarlas e invalida las sesiones anteriores.

## Analítica

El diseño visual se creó con Lovable y se integró como `public/fieldconnect-redesign.css`, conservando la aplicación y API existentes. La referencia editable está en [Lovable](https://lovable.dev/projects/98da24a6-a294-422f-8047-168a28c70f53); sus datos de muestra son ilustrativos, mientras que la web operativa sigue consultando los registros de Supabase.

En **Analítica y reportes → Generar reporte PDF** se consulta el periodo actual del formulario y se eligen título, destinatario, observaciones y secciones. El PDF descargable incluye logo oficial, fuentes incrustadas, autor, fecha de emisión en Ciudad de México, tablas con cabeceras repetidas y numeración de páginas. No utiliza capturas de la pantalla ni limita los datos a la página de tickets visible. Los informes se generan en el navegador con bibliotecas servidas desde la propia web; los datos no se envían a Lovable ni a un servicio de conversión. El CSV sigue disponible.

Las secciones disponibles son resumen, tendencia, estados, satisfacción, tipos de servicio, prioridades, empresas, estados de México e IDC. La gráfica PDF agrupa visualmente tendencias extensas, pero su tabla conserva todos los intervalos. Los cierres sin evaluación aparecen como **Sin evaluación**, sin inferir satisfacción.

El panel de operación muestra **totales globales** calculados en PostgreSQL: servicios activos, listos para iniciar, en ejecución/espera y completados. Los filtros de estado y búsqueda afectan únicamente a la lista. Los tickets se paginan con 25 elementos por defecto y opciones de 10, 25, 50 o 100; se indica el rango visible, el total de coincidencias y la página. Cambiar filtros o cantidad reinicia la lista en la primera página. Las páginas fuera de rango se ajustan a la última disponible.

`GET /api/tickets` admite `page` (entero positivo), `page_size` (1–100), `status` y `q`. Devuelve `tickets`, `pagination` (`page`, `page_size`, `total`, `total_pages`) y `summary` (`total`, `open`, `ready`, `active`, `done`). Contadores, número de coincidencias y página se calculan en una sola sentencia para mantener el mismo estado de datos. La lista se ordena por última actualización e ID descendentes; ya no existe el límite global de 300 tickets. Si se actualizan tickets entre peticiones, su posición puede cambiar al navegar o refrescar.

**Analítica y reportes** ofrece semana actual (lunes a domingo), mes actual, rango de fechas y todo el historial, con exportación CSV. Los días se interpretan en `America/Mexico_City` e incluyen la fecha final completa.

Los reportes muestran creados, abiertos, completados, estados, tipos de servicio, prioridades, empresas, estados de México, asignaciones IDC y tiempos medios de cierre. Las distribuciones se basan en los tickets creados dentro del rango; los cierres y tiempos usan la fecha real de finalización. La tasa de cierre corresponde a los completados de la cohorte creada en el periodo.

La satisfacción se registra al cerrar o después en el detalle del ticket: satisfecho, neutral, insatisfecho o sin evaluar. Su porcentaje se calcula sobre las evaluaciones registradas de los cierres del periodo; los tickets sin evaluación no se consideran satisfechos.

## Desarrollo y despliegue

El centro de **Notificaciones** avisa a las cuentas activas de Administración y Directivo cuando se crea un ticket o cambia de estado. Cada cuenta conserva su lectura individual y puede marcar una o todas como leídas, filtrar pendientes y abrir el ticket. Las notificaciones de eventos comienzan al desplegar esta versión. La bandeja tiene paginación independiente y su contador incluye todas las pendientes.

Los avisos **por vencer** usan la fecha y hora programada del ticket: aparecen desde 24 horas antes y señalan también las programaciones vencidas de tickets abiertos. Se genera un solo aviso por cuenta y programación; al cerrar, cancelar o reprogramar el ticket se oculta el aviso anterior. Un temporizador usa la hora del servidor y el siguiente límite real, sin consultas periódicas por minuto. Son avisos dentro de la aplicación; no requieren permisos del navegador. La tabla privada `notifications` guarda el estado de lectura. La interfaz adapta navegación, formularios, tarjetas y bandeja a móvil, tableta y escritorio.

Las altas y lecturas se transmiten al panel mediante **WebSockets** y Broadcast privado de Supabase Realtime, después de confirmar la transacción. La API valida la sesión propia y la cuenta actual antes de suscribirse exclusivamente al canal de esa cuenta, y vuelve a comprobar la sesión durante los latidos. El navegador recibe solo una señal de cambio y recupera los datos mediante la API autenticada; no recibe claves de Supabase ni datos de otros usuarios. La bandeja abierta y el contador se actualizan también al marcar lecturas en otra pestaña. La reconexión automática recupera el estado completo después de una caída o reinicio del servicio; cerrar sesión cancela la conexión y los temporizadores. En Express se habilita el mismo endpoint al ejecutar `npm start`, con las variables privadas de Supabase configuradas.

La interfaz muestra indicadores animados durante solicitudes, tarjetas de carga y botones de guardado ocupados. Respeta la preferencia de movimiento reducido. Los fallos de red o servicio conservan la sesión y ofrecen reintento; los registros ausentes muestran un estado 404 dentro del detalle. `public/404.html` es la página de enlaces inexistentes de GitHub Pages y se copia también a la raíz y a `dist/`. El servidor Express la devuelve con HTTP 404 para rutas web desconocidas y conserva respuestas JSON 404 para la API.

Consulta [la guía de Supabase y GitHub Pages](docs/SUPABASE.md).

- `npm ci`: instala dependencias.
- `npm test`: pruebas de migración, API, sesiones y adaptación Fetch.
- `npm run build:web`: prepara `public/` en `dist/` para Pages.
- `npm run build:edge`: sincroniza los controladores compartidos de la función Supabase.
- `npm start`: servidor Express local, con las variables de `.env.example`.
- `npm run db:init`: inicializa/migra la base seleccionada.
- `npm run db:demo`: carga catálogos y un ticket ficticios, de forma opcional.

El workflow de GitHub publica la interfaz al actualizar `main`. La API se despliega en Supabase por separado. La versión de Express y la función remota comparten `src/api.js`.

Las tablas están en el esquema privado `fieldconnect`, con RLS habilitado. La API usa credenciales del entorno de Supabase y comprueba cuenta, rol y versión de sesión en cada petición. La interfaz no contiene secretos de base de datos. Se conservan intactas las tablas anteriores de `public`.

La raíz se sincroniza con `public/` al construir para que también funcione la publicación de Pages desde una rama. Para las cargas locales de evidencias configura `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` únicamente en el servidor; Supabase Edge usa sus variables privadas. No hay MFA ni recuperación de contraseña por correo en esta versión.

La sesión del navegador se guarda en una cookie HttpOnly y no se almacena en localStorage. Salir revoca la sesión en el servidor; las conexiones WebSocket usan tickets de un solo uso. El acceso aplica límites por conexión y correo con esperas progresivas. La web incluye CSP y protección CSRF. Los formularios de tickets conservan una clave de idempotencia al reintentar para evitar registros duplicados. Las evidencias se suben sin mantener bloqueos de ticket ni conexiones PostgreSQL reservadas y se registran en un diario para recuperar fallos y limpiar huérfanos.

## Edición de tickets y protección de captura

Administrador y Directivo pueden usar **Editar / reprogramar / reasignar** en el detalle de tickets abiertos. Se pueden corregir datos operativos y económicos, quitar o cambiar la programación y reasignar ingeniero de apoyo o IDC. Empresa, folio global y SITE ID se conservan. La reasignación exige personal activo del perfil correcto; una asignación histórica a personal dado de baja puede conservarse. Se requiere un motivo y el historial muestra autor, fecha y valores anteriores/nuevos. Los tickets completados o cancelados no se editan.

`PATCH /api/tickets/:id` acepta únicamente los campos editables, `reason` y `edit_version` obtenido del detalle. Una versión desactualizada devuelve 409 sin modificar el registro; los datos escritos siguen en el formulario. La comprobación usa la versión de fila PostgreSQL dentro de la transacción y detecta también cambios de estado o checklist. No requiere migración.

Las fechas de captura, detalle y avisos se interpretan y muestran en **America/Mexico_City (CDMX)**, independientemente de la zona del dispositivo. La API recibe instantes con zona explícita; `scheduled_at: null` elimina la programación. No se reinterpretan los instantes históricos ya guardados. Los reportes conservan sus cortes por calendario de Ciudad de México.

Los diálogos detectan cambios sin guardar y piden confirmación antes de cancelar, pulsar fuera, usar Escape o cambiar de acción. El navegador también advierte al recargar o abandonar con cambios pendientes. No se guardan borradores ni credenciales en localStorage. Los diálogos mantienen el foco de teclado y bloquean la interacción durante el guardado.

Para publicar esta mejora, desplegar primero la API preparada con `npm run build:edge` y después la interfaz de `npm run build:web`. La autenticación, cookies y almacenamiento privado conservan su configuración.

## Avisos y confirmaciones personalizados

Las confirmaciones para descartar cambios y dar de baja personal, y la captura del motivo de bloqueo, usan diálogos con el diseño de FieldConnect. Se muestran sobre el formulario actual sin reemplazarlo, bloquean la interacción con el fondo y permiten cancelar con Escape. Los controles mantienen el foco dentro del diálogo y lo devuelven al cerrarlo. El motivo de bloqueo es obligatorio y no admite solo espacios. Las acciones esperan una respuesta antes de enviar solicitudes; cancelar conserva la captura y no ejecuta la acción.

El aviso al recargar o cerrar la pestaña con cambios pendientes sigue siendo el del navegador: la plataforma web no permite sustituir ese aviso por HTML personalizado. Los mensajes breves de resultado y errores de campo conservan su diseño integrado.

## Información legal del login

El login enlaza a `aviso-de-privacidad.html`, `politica-de-cookies.html` y `terminos-de-uso.html`. Se abren en otra pestaña para conservar lo escrito en el acceso, y se pueden consultar sin sesión ni JavaScript. Los documentos usan `legal.css`, no cargan analítica ni tipografías externas y se copian a la raíz y a `dist/` durante `build:web`.

El titular indicó que no dispone de razón social o nombre legal del responsable, RFC, domicilio fiscal ni correo de privacidad/ARCO. Por ello, los documentos señalan expresamente que esa información está pendiente y el aviso de privacidad es provisional, no un aviso integral completo. No se publican contactos ficticios ni un formulario ARCO que no exista. Al contar con los datos se deben revisar identidad, contacto, conservación y condiciones definitivas.

La política de cookies refleja la configuración real: cookie técnica de Supabase `__Host-fc_session`, hasta ocho horas, HttpOnly/Secure/SameSite=None/Partitioned; no se guardan sesiones en localStorage ni se integra publicidad o Google Analytics. Se declara la infraestructura de GitHub/Supabase y la carga de Google Fonts del login, sin afirmar que no intervienen terceros.

## Movimiento de la interfaz

La interfaz incluye entradas suaves en el login, tarjetas, indicadores, notificaciones y modales, respuesta de botones al cursor y presentación progresiva de las gráficas. Las animaciones decorativas son breves, no se repiten y no bloquean controles. Las listas escalonan únicamente sus primeros ocho registros, con una espera máxima de 80 ms. Los efectos de entrada usan opacidad y transformaciones para conservar el tamaño del contenido. El encabezado no se anima en cada actualización del panel.

La preferencia `prefers-reduced-motion: reduce` desactiva animaciones y transiciones, incluidos spinners y fondos de modales; los textos de estado siguen indicando las cargas. Los documentos legales respetan la misma preferencia.

## Carga diferida del generador PDF

La entrada HTML ya no descarga jsPDF, AutoTable ni `report-pdf.js`. El login, la operación, la consulta de Analítica y la exportación CSV funcionan sin cargar esos scripts. Se solicitan únicamente al pulsar **Generar reporte PDF**, en orden de dependencia, con un indicador de preparación y una promesa compartida para evitar cargas duplicadas.

Cada script dispone de un límite de espera de 20 segundos. Un fallo permite reintentar desde el mismo botón y conserva las dependencias que ya se cargaron. Si se cambia de pantalla o sesión durante la descarga, no se abre un configurador tardío. Logo y fuentes Noto Sans siguen descargándose únicamente al pulsar **Descargar PDF**; se conservan en memoria para reportes posteriores. Todas las bibliotecas y los recursos del PDF siguen sirviéndose desde la propia web.
