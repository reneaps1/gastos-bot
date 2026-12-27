# Agentes

## Política Obligatoria

**AL INICIAR CADA SESIÓN:** Leer el archivo `DEVELOPMENT_POLICY.md` antes de cualquier cambio o tarea.

Este archivo contiene:

- Arquitectura y stack del proyecto.
- Fases de desarrollo y orden de ejecución.
- Reglas de diseño y negocio.
- Decisiones pendientes.
- Riesgos conocidos.

No tomar decisiones de implementación sin consultar primero esta política.

## Fases Actuales

**AL INICIAR CADA SESION:** Leer tambien `ISSUES_FASE9.md` si se trabaja en iOS.

**AL INICIAR CADA SESION:** Leer tambien `FASE11_LAYER_MILO.md` si se trabaja en el layer conversacional (cerebro unico, tools, memoria, voz, video o proactividad).

El proyecto esta en **Fase 8 / Fase 9**. Las fases pueden ejecutarse en paralelo cuando no comparten dependencias.

| Fase | Estado |
|------|--------|
| 0 - Alinear Reglas Del Negocio | cerrado |
| 1 - DDL Final Y Base De Datos | cerrado |
| 2 - Setup Tecnico De La App | cerrado |
| 3 - Migracion De Datos | cerrado |
| 4 - Refactor Del Bot | cerrado |
| 5 - API Interna | cerrado |
| 6 - Dashboard MVP | cerrado |
| 7 - Administracion | cerrado |
| 8 - Inteligencia Y Automatizacion | en progreso |
| 9 - iOS App Store (Capacitor) | en progreso |
| 10 - Autoservicio De Configuracion | cerrado |
| 11 - Layer Milo (Asistente Multicanal) | planeado |

### Fase 0 — Entregables cerrados

| Entregable | Estado | Archivo |
|------------|--------|---------|
| Reglas oficiales de quincenas Q23-Q42 | cerrado | `src/quincenas.js`, `ddl_plan.md`, `DEVELOPMENT_POLICY.md` |
| Catálogo oficial de 9 categorías | cerrado | `src/parser.js`, `ddl_plan.md`, `DEVELOPMENT_POLICY.md` |
| Catálogo de usuarios (Rene, Mariana) | cerrado | `ddl_plan.md`, `DEVELOPMENT_POLICY.md` |
| Decisión sobre Google Sheets | cerrado | Solo como respaldo/exportación, no fuente principal |
| Decisión sobre Excel histórico | cerrado | Fuente oficial de migración inicial |

### Fase 1 — Issues

| Issue | Estado | Titulo |
|-------|--------|--------|
| #6 | completado | Instalar PostgreSQL |
| #7 | completado | Setup Prisma y schema |
| #8 | completado | Seed de datos semilla |
| #9 | completado | Generar cliente Prisma |
| #10 | completado | Vista de dashboard principal |
| #11 | completado | Script de verificacion |

### Fase 2 — Entregables cerrados

| Entregable | Estado | Archivo |
|------------|--------|---------|
| Dashboard Next.js con Prisma | cerrado | `dashboard/` |
| Páginas: Dashboard, Transacciones, Presupuesto, Deudas | cerrado | `dashboard/src/app/` |
| Layout con navegación | cerrado | `dashboard/src/app/layout.tsx` |

### Fase 3 — Entregables cerrados

| Entregable | Estado | Detalle |
|------------|--------|---------|
| Script de migración | cerrado | `scripts/migrate-excel.js` |
| 239 transacciones migradas | cerrado | Desde hoja Captura |
| 166 presupuestos migrados | cerrado | Desde hoja Presupuesto |
| 10 snapshots liquidez | cerrado | Desde hoja Liquidez |
| 5 deudas migradas | cerrado | Desde hoja Deudas v2 |
| Validación Q24-Q28 | cerrado | 5/5 OK contra Excel |

### Fase 4 — Issues

| Issue | Estado | Titulo |
|-------|--------|--------|
| #12 | completado | Separar lógica del bot en módulos |
| #13 | completado | Corregir cálculo de quincena |
| #14 | completado | Guardar mensajes recibidos en DB |
| #15 | completado | Guardar transacciones en PostgreSQL |
| #16 | completado | Mantener export opcional a Sheets |
| #17 | completado | Mejorar parser |
| #18 | completado | Asociar movimientos a usuario, categoría, concepto y método de pago |

### Fase 5 — Entregables cerrados

| Entregable | Estado | Detalle |
|------------|--------|---------|
| API Interna REST | cerrado | 10 endpoints en `dashboard/src/app/api/` |
| /api/dashboard | cerrado | Resumen con métricas por quincena |
| /api/transacciones | cerrado | CRUD completo con filtros y paginación |
| /api/presupuestos | cerrado | CRUD con cálculo de ejecución vs presupuestado |
| /api/categorias | cerrado | Catálogo de 9 categorías oficiales |
| /api/deudas | cerrado | Listado con cálculo de saldo y progreso |
| /api/liquidez | cerrado | Snapshots de caja por quincena |
| /api/users | cerrado | Catálogo de usuarios |
| /api/metodos-pago | cerrado | Catálogo de métodos de pago |
| /api/cuentas | cerrado | Catálogo de cuentas |
| /api/quincenas | cerrado | Catálogo de quincenas Q23-Q42 |

### Fase 6 — Entregables cerrados

| Entregable | Estado | Detalle |
|------------|--------|---------|
| Dashboard funcional | cerrado | 6 KPIs, semáforo, gráficas, pendientes |
| Vista por quincena | cerrado | Selector funcional en todas las páginas |
| KPIs principales | cerrado | Ingresos, Gastos, Ahorros, Margen, Pendiente, Presupuesto |
| Gráficas básicas | cerrado | Gastos por categoría con barras de progreso |
| Responsive | cerrado | Mobile/desktop, columnas ocultas en móvil |

### Fase 7 — Entregables cerrados

| Entregable | Estado | Detalle |
|------------|--------|---------|
| Componentes compartidos UI | cerrado | Toast, ConfirmDialog, FormModal, NavBar en `dashboard/src/components/` |
| CRUD Transacciones | cerrado | Crear, editar, eliminar, toggle estatus, filtros completos, paginación 25/pág |
| CRUD Presupuesto | cerrado | Crear, editar, eliminar, copiar de quincena anterior |
| API deudas/[id] | cerrado | GET, PUT (incluye archivar), DELETE |
| CRUD Deudas | cerrado | Crear, editar, archivar, registrar abono manual como transacción |
| Navegación con estado activo | cerrado | Indicador de página activa + menú hamburguesa móvil |
| Páginas de configuración | cerrado | Categorías, usuarios, liquidez, conceptos recurrentes, audit log |

### Fase 8 — Clasificador de categorias que aprende (Fase A)

| Entregable | Estado | Detalle |
|------------|--------|---------|
| Clasificador ML (Naive Bayes) de categoria | cerrado (#126, #127); pregunta Si/No retirada el 2026-11-01 | `CLASIFICADOR_ML.md`, `src/clasificador/`, migracion `20261101120000_clasificacion_feedback` |
| Fase B: que aprenda la linea de presupuesto (sugerida correcta 34 % -> 62 %) | cerrado (#128) | `CLASIFICADOR_ML.md` |
| Sesion de entrenamiento por Telegram ("vamos a entrenar") + un solo boton para corregir categoria | cerrado (#129) | `CLASIFICADOR_ML.md`, `src/entrenamiento.js` |
| Bot centrado en la linea: la categoria sigue a la linea sin preguntar; entrenamiento solo de linea | cerrado (#130) | `assignLine` en `src/budgetActions.js`, `src/entrenamiento.js`, `src/sugerenciaLinea.js` |
| Entrenamiento "Yo te escribo palabras" (menu de estilos, tabla `clasificador_ejemplos`) | cerrado (#131, #132, #133) | `src/entrenamientoPalabras.js`, migracion `20261102120000_clasificador_ejemplos` |
| Con sugerida, el gasto se manda directo a la linea (boton para cambiarla) | en revision | `registrarGastoTelegram` en `src/index.js` |
| De que cuenta salio cada gasto (Telegram y agente) + liquidez estimada por cuenta | cerrado (#158) | `src/cuentaGasto.js`, `assignAccount` en `src/budgetActions.js`, migracion `20261215120000_transaccion_cuenta` |
| Vista de Saldos (corte + ingresos - gastos por cuenta), ingresos con cuenta y `get_balances` en Milo | en revision | `dashboard/src/app/saldos/`, `dashboard/src/lib/saldos.ts`, `GET /api/saldos`, `getBalances` en `src/miloTools.js` |
| Milo agente con acciones confirmadas: el agente propone cambios (`proponer_*`) y el boton Confirmar los aplica via la API del dashboard. PR 1: movimientos (registrar, editar, borrar) | en revision | `src/miloAcciones.js`, `src/dashboardApi.js`, migracion `20261113120000_milo_acciones` |
| Agente con acciones: cortes de liquidez (nuevo, corregir, borrar) | en revision | `liquidez.*` en `src/miloAcciones.js`, `scripts/test-milo-liquidez.js` |
| Agente con acciones: presupuesto (incl. traspasos), deudas y creditos, cuentas y configuracion | cerrado (#150, #152, #153) | `src/miloAccionesPresupuesto.js`, `src/miloAccionesConfig.js`, `src/miloAccionesCierre.js`, `src/miloAccionesAhorroDeudas.js` |
| Milo agente de verdad: metas, planes con un solo "Confirmar todo", continuacion tras confirmar e iniciativa propia | en revision | `src/miloPlanes.js`, `src/preparacionQuincena.js`, `src/iniciativaMilo.js`, `src/financeAgent.js`, migracion `20261130120000_milo_planes` |
| Agente con tool use nativo de la API (hoy las herramientas van como JSON en texto) | pendiente | reescribe los dobles de `scripts/test-agente.js` y `scripts/test-milo-preguntas.js` |
| Fase C (opcional): embeddings para sinonimos | pendiente | |

### Fase 9 — Issues

| Issue | Estado | Titulo |
|-------|--------|--------|
| #28 | completado | Preparar web app para shell nativo |
| #29 | completado | Integrar Capacitor CLI y configuracion |
| #30 | pendiente | Configurar proyecto iOS en Xcode |
| #31 | pendiente | Agregar plugins nativos (Face ID, notificaciones, hapticos) |
| #32 | completado | Scripts de build y automatizacion |
| #33 | pendiente | App Store Connect y subida a Review |
| #34 | completado | Politica de privacidad para App Store |

### Fase 9 — Handoff para macOS

Los issues #28, #29, #32 y #34 ya estan completados en Windows. Los 3 issues restantes (#30, #31, #33) requieren macOS con Xcode.

**Pasos para continuar en Mac:**

1. `git clone` + `cd gastos-bot/dashboard` + `npm install`
2. `npx cap open ios` → abre Xcode con el proyecto
3. Ejecutar **Issue #30** (ver `ISSUES_FASE9.md`):
   - Configurar Team/Bundle ID en Xcode
   - Arrastrar `public/icon-1024.png` como App Icon
   - Personalizar Launch Screen
   - Agregar `NSFaceIDUsageDescription` en Info.plist
   - Probar en simulador (Cmd+R)
4. Ejecutar **Issue #31**:
   - `npm install @capacitor/local-auth @capacitor/push-notifications @capacitor/haptics`
   - `npx cap sync ios`
   - Agregar Push Notifications en Xcode Capabilities
5. Ejecutar **Issue #33**:
   - Crear app en App Store Connect
   - URL de privacidad: `https://gastos-dashboard-tfxp.onrender.com/privacy`
   - Product → Archive → Distribute App

**Configuracion clave:**
- `capacitor.config.ts` → `server.url` apunta a `https://gastos-dashboard-tfxp.onrender.com`
- Para desarrollo local en Mac, cambiar a `http://localhost:3000`
- `webDir` apunta a `public/` (los assets estaticos)
- Scripts: `npm run cap:dev`, `cap:sync`, `cap:build`, `cap:release`

## Deploy en Produccion (Render)

### Servicios activos

| Servicio | Plataforma | Estado | URL |
|----------|------------|--------|-----|
| gastos-bot | Render Web Service (Node), plan **free** | Live | gastos-bot-csca.onrender.com |
| milo-telegram-bot | Render Web Service (Node), plan **free** | Live | milo-telegram-bot.onrender.com |
| gastos-dashboard | Render Web Service (Node), plan **free** | Live | gastos-dashboard-tfxp.onrender.com |
| gastos-db | Render PostgreSQL, plan **`basic_256mb` (de pago)** | Live | interno: dpg-d8nburernols73dj06j0-a |

> **La base NO esta en el plan gratuito**, aunque hasta el 2026-12-18 esta tabla
> dijera "(Free)". Importa saberlo con precision: Render **borra** las bases
> gratuitas 30 dias despues de creadas (14 dias de gracia para pasarlas a un plan
> de pago, y luego se van con sus datos), y solo deja UNA activa por workspace.
> Con la linea anterior, cualquiera que leyera esto concluiria que los datos de
> Rene estan en cuenta regresiva. No lo estan: `gastos-db` se creo el 2026-06-14
> y esta en `basic_256mb`. Lo que si esta en el plan gratuito son los **tres web
> services**, con todo lo que eso implica (ver abajo).

> `gastos-bot` vive en **`gastos-bot-csca.onrender.com`**, con sufijo. `gastos-bot.onrender.com` a secas **no es nuestro**: responde un 404 de Flask/Werkzeug (Express contesta `Cannot GET /ruta`). Los subdominios de `onrender.com` son globales y unicos, asi que el nombre limpio lo tenia alguien mas y Render nos asigno otro. Si alguna vez dudas de la URL de un servicio, sale en su log de arranque (`Available at your primary URL ...`) o de `getWebhookInfo`, que refleja lo que el bot registro desde `RENDER_EXTERNAL_URL`.

> Lo mismo con el dashboard: vive en **`gastos-dashboard-tfxp.onrender.com`**. `gastos-dashboard.onrender.com` a secas **no es nuestro** y no contesta. Hasta el 2026-11-14 el repo apuntaba ahi en `capacitor.config.ts` (la app iOS nunca habria cargado), la pagina de privacidad, `render.yaml` y esta documentacion; abrirlo desde el celular da "This page couldn't load". Ademas, en el plan free el dashboard se duerme y al despertar tarda mas de un minuto (su `npm start` corre `prisma generate` y tres pasos de migracion antes de Next): si la pagina no carga, dale Reload despues de un minuto.

### Dos servicios, un solo webhook de Telegram

`gastos-bot` sirve WhatsApp y `milo-telegram-bot` sirve Telegram. `milo-telegram-bot` NO esta en `render.yaml`: se administra solo desde el dashboard, asi que su repo, rama, build command y start command **no son visibles desde este repo**. Esa invisibilidad es la causa raiz del incidente del 2026-09-12 y de que tardara 7 horas en diagnosticarse.

Los dos servicios corren el mismo `src/index.js` de `main`; el start command es lo unico que cambia (`npm start` vs `npm run start:telegram`, que existe justo para eso).

#### Post-mortem del 2026-09-12 (resuelto el 2026-09-14)

`milo-telegram-bot` desplegaba la rama **`feature/telegram-budget-bot`**, no `main`. Esa rama tenia su propio entrypoint:

```json
"start:telegram": "node src/telegram-index.js"
```

El commit `c433178` ("Fusionar el bot de Telegram en gastos-bot", cabeza de esa rama y origen del PR #103) **borro** `start:telegram` y `dev:telegram` del `package.json`, porque `src/telegram-index.js` se fusiono dentro de `src/index.js`. El Start Command en Render siguio diciendo `npm run start:telegram`.

Cadena completa:

| Hora (2026-09-12) | Que paso |
|---|---|
| 07:26 | Se despliega `c433178` -> `npm error Missing script: "start:telegram"` -> crash loop |
| — | Render **deja viva la instancia anterior** (`a7631c3`, del 11 de septiembre, el ultimo commit que si tenia el script) |
| 08:24 | Milo contesta normal: es esa instancia vieja |
| ~10:25 | El deploy de #104 se lleva la instancia viva |
| 10:31 | Primer mensaje sin respuesta. Silencio total durante 2 dias |

Ni el token, ni `TELEGRAM_WEBHOOK_SECRET`, ni el modo privacidad, ni `TELEGRAM_ALLOWED_CHAT_IDS` tuvieron que ver con la caida original. Se arreglo cambiando el Branch del servicio a `main`.

**La regla que se deriva, y que es la unica que evita que se repita:**

> Si un cambio en el repo mueve, renombra o elimina el entrypoint de un servicio (o el script de npm que lo arranca), **actualiza el Start Command de ese servicio en Render en el mismo cambio**. El repo no puede detectarlo solo: esa configuracion vive en el dashboard.

Antes de diagnosticar cualquier cosa en `milo-telegram-bot`, confirma en su Settings a que repo y **rama** apunta. Que el repo sea el correcto no significa que la rama lo sea.

Reglas para que no se peleen:

- **Un token de Telegram admite UNA sola URL de webhook.** Cada instancia con `TELEGRAM_BOT_TOKEN` llama `setWebhook` al arrancar, asi que la ultima en reiniciar se queda con TODOS los mensajes. El sintoma es el peor de todos: "el bot funciona a veces".
- El servicio que **no** deba quedarse con Telegram va con `TELEGRAM_REGISTER_WEBHOOK=false` (o directamente sin `TELEGRAM_BOT_TOKEN`). Al arrancar, cada instancia loguea su rol: `Telegram role: DUENO del webhook` o `solo responde`.
- `milo-telegram-bot` necesita `DATABASE_URL` (la URL **interna** de gastos-db, el mismo valor que `gastos-bot`). Sin eso arranca y contesta, pero cada consulta a presupuesto, liquidez o movimientos truena: `miloTools` y `financeAgent` pegan a Postgres directo.
- Si el start command de un servicio apunta a un script que no existe en `package.json`, Render entra en crash loop y **deja viva la version anterior** hasta el siguiente deploy — se ve "Failed deploy" mientras el bot sigue respondiendo, y el silencio real llega con el deploy siguiente. Ver el post-mortem de arriba.
- `npm start` existe en **todas** las versiones del `package.json` de este repo. Si hay que revivir un servicio sin saber que commit despliega, `npm start` arranca en cualquiera.
- `TELEGRAM_ALLOWED_CHAT_IDS` es fail-closed: vacia, el bot recibe los mensajes y los descarta **en silencio**. Al arrancar avisa con `TELEGRAM_ALLOWED_CHAT_IDS is empty`, y cada mensaje descartado deja `TELEGRAM_UNAUTHORIZED_CHAT` con el chat id exacto que hay que agregar. Esa es la forma mas rapida de averiguar el id de un chat: mandarle un mensaje al bot y leer el log.
- El modo privacidad de Telegram **no aplica en chats privados**. Si el bot no contesta en un chat privado autorizado, el servicio esta caido: no hay otra explicacion.

### Grupo de WhatsApp: el lector (2026-12-27)

Rene quiere escribir los pagos en su grupo de WhatsApp y que Milo los registre como en Telegram. El webhook oficial de Meta (`/webhook`) no puede leer un grupo existente, asi que son dos piezas:

1. **`lector-whatsapp/`** corre en Cloudflare (Worker `milo-whatsapp`, un Durable Object). Mantiene un **numero aparte** conectado como dispositivo vinculado con Baileys y manda cada texto del grupo a Milo.
2. **`POST /grupo/mensaje`** (`src/grupoWhatsapp.js`) en `milo-telegram-bot`. Decide si es un pago, lo guarda y devuelve la respuesta que el lector publica en el grupo.

- **No es la API oficial.** WhatsApp puede bloquear el numero del bot: por eso nunca se vincula el numero personal de nadie.
- **Por que Cloudflare y no Render**: el lector debe estar conectado 24/7 y las horas gratis de Render se comparten entre todos los servicios de la cuenta. Un Durable Object encendido todo el dia gasta cerca de 11,000 de los 13,000 GB-s diarios gratis: **no cabe un segundo lector** en esa cuenta.
- **Quien puede registrar**: solo usuarios con `phone_whatsapp` (se comparan los ultimos 10 digitos). El primer mensaje de uno de ellos fija el grupo; se cambia en el panel.
- **Un mensaje, una vez**: transaccion y `whatsapp_messages` se guardan juntas y `wa_message_id` es unico, asi que el lector reintenta sin duplicar. Si Milo no contesta, el texto espera en la cola y a las 48 horas se avisa en el grupo.
- **La platica del grupo no se guarda**: si no es pago ni empieza con "Milo", se ignora y se borra de la cola. Fotos y audios sin texto se ignoran.
- **Linea y cuenta**: se aplica la linea sugerida y la cuenta habitual, como en Telegram, y se dice en la respuesta. La regla de no fijar `presupuestoId` sigue vigente solo para `/webhook`.
- **Desplegar**: `npm ci && npm run deploy` en `lector-whatsapp/` (`wrangler.jsonc` ya trae la configuracion). Un merge a `main` NO actualiza Cloudflare.
- **Panel**: `https://milo-whatsapp.<subdominio>.workers.dev/<PANEL_KEY>`. Quien tenga ese enlace puede vincular un numero: es una llave, no se comparte.

| Variable | Donde | Para que |
|---|---|---|
| `GRUPO_WHATSAPP_TOKEN` | `milo-telegram-bot` | sin ella la ruta responde 403 a todo |
| `MILO_TOKEN` | Cloudflare | el mismo valor que la anterior |
| `MILO_URL`, `PANEL_KEY` | Cloudflare | URL de Milo y llave del panel |

### CI: los tests corren en cada PR

`.github/workflows/ci.yml` corre `npm test` (las tres suites: WhatsApp, Telegram y watchdog) en cada pull request y en cada push a `main`.

Existe porque **un merge a `main` es un despliegue a produccion inmediato**: los tres servicios tienen `autoDeploy`. Sin CI, la unica señal de que un cambio rompio algo es que el bot deje de contestar.

El workflow replica el arranque real: `npm ci`, luego `prisma generate` con un `DATABASE_URL` falso (Prisma 7 lo exige aunque no conecte), luego `npm test`. Si agregas dependencias o cambias el bootstrap de Prisma en `src/index.js`, revisa que ese orden siga siendo valido.

### Watchdog del bot de Telegram

`.github/workflows/telegram-watchdog.yml` corre cada 30 minutos (repo publico: minutos de Actions gratis) y ejecuta `scripts/watchdog-telegram.js`.

Que hace:

- Consulta `getMe` y `getWebhookInfo` en Telegram, y `GET /health` + `GET /telegram/status` en el servicio (timeout de 90s, porque el plan free tarda hasta 50s en despertar).
- Si el webhook apunta al lugar equivocado o no existe, **lo re-registra solo** y lo reporta.
- Si hay algo que no puede reparar (servicio caido, lista blanca vacia, token revocado), **escribe al chat de Telegram** y sale con codigo 1, para que GitHub ademas mande su correo de workflow fallido.
- Si todo esta bien, no manda nada.
- Un timeout o 502/503/504 del arranque en frio (Render despierta el servicio y Telegram reintenta) **no alerta** si la cola de Telegram esta vacia y `/health` responde: el mensaje ya se entrego. Sin esa regla mandaba una alarma falsa al chat cada vez que el bot dormia (visto el 2026-11-01/02). Un 403/404, una cola atorada o el servicio caido siguen alertando.

Secrets que necesita (Settings -> Secrets and variables -> Actions): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_ALERT_CHAT_ID`, `TELEGRAM_EXPECTED_WEBHOOK_URL`, `TELEGRAM_SERVICE_URL`.

Y uno **opcional**, `DASHBOARD_SERVICE_URL` (`https://gastos-dashboard-tfxp.onrender.com`): con el, el watchdog vigila tambien el dashboard, que es lo que Rene abre. Sin el no lo mira y se comporta exactamente como antes. Ver "Segunda caida el mismo dia" mas abajo.

Probarlo a mano: pestaña Actions -> Telegram watchdog -> Run workflow. En local, `node scripts/watchdog-telegram.js --dry-run` no re-registra ni avisa.

La logica de "que cuenta como roto" vive en `src/telegramHealth.js` (sin dependencias, funciones puras) y la comparten el watchdog y `scripts/diagnose-telegram.js`, para que el diagnostico automatico y el manual no puedan contradecirse. Sus pruebas estan en `scripts/test-watchdog.js` y corren con `npm test`.

**Limitacion conocida**: cada ping despierta el servicio y Render lo mantiene arriba ~15 min, asi que con corridas cada 30 min el servicio queda despierto aproximadamente la mitad del tiempo (~360 h/mes). Sumado a los otros servicios free puede acercarse al limite de 750 h/mes del workspace. Si eso pasa, baja el cron a cada hora.

### Como leer un 503 del dashboard (2026-12-18)

El 2026-12-18 el dashboard contesto **503 Service Unavailable** con la pagina en
blanco. No era el codigo ni el deploy: era un incidente de Render,
"Free services not spinning up and delayed deploys for new free services", abierto
a las 17:31 UTC y con `Web Services - Free Tier` en partial_outage en las cinco
regiones. El servicio habia arrancado bien 4 minutos antes (`Your service is live`,
`No pending migrations to apply`), se durmio a los 15 minutos sin trafico y ya no
se pudo despertar.

Lo que distingue un 503 de otro es la cabecera de respuesta, no el texto del
navegador (Firefox pinta igual cualquier 503 con cuerpo vacio):

```bash
curl -s -o /dev/null -D - https://gastos-dashboard-tfxp.onrender.com/login | grep -i x-render-routing
```

| Señal | Que es | Que hacer |
|---|---|---|
| Tarda mas de un minuto y luego carga | Arranque en frio del plan free (`npm start` corre `prisma generate` y tres pasos de migracion antes de Next) | Esperar y recargar |
| `x-render-routing: hibernate-wake-error` en menos de un segundo, `content-length: 0`, y **los otros servicios free igual** | Render no logra despertar instancias free | Revisar `status.render.com`; no hay nada que arreglar en el repo |
| `429` en menos de medio segundo a una llamada del bot | El dashboard dormido (ver "El dashboard dormido le contesta 429 al bot") | Ya lo maneja `src/dashboardApi.js` |

La prueba de que es de plataforma y no nuestra: el mismo `curl` contra
`gastos-bot-csca`, `milo-telegram-bot` y cualquier otro servicio free del workspace
contesta lo mismo. Un 503 que si llega a la app aparece en los logs de peticion;
este no aparece, porque lo contesta el borde de Render.

#### Segunda caida el mismo dia: el watchdog la tapo (2026-12-18)

Horas despues Rene se encontro el sistema caido otra vez y pregunto por que pasa
esto. Misma causa: a las 20:25 UTC los **tres** servicios seguian contestando
`hibernate-wake-error` y el incidente de Render llevaba tres horas abierto sin
nota nueva.

Lo que se aprendio no fue de Render sino del watchdog: **corrio a las 19:27 UTC,
en plena caida, y dio verde**. Su log dice `GET /health -> 200`. No mintio: su
propio ping alcanzo a despertar el servicio justo en ese minuto. Quince minutos
despues se volvio a dormir y ya no desperto.

> Un vigilante que despierta lo que vigila mide su propio ping, no el servicio.
> En el plan free cada peticion es un intento de despertar, asi que una sola
> lectura no distingue "esta sano" de "lo acabo de resucitar por medio minuto".

Por eso ahora:

| Cambio | Por que |
|---|---|
| Cada lectura se **reintenta una vez** (20 s despues) antes de acusar a nadie | Un fallo aislado en el plan free es lo normal; dos seguidos es una caida |
| `hibernate-wake-error` produce `PLATFORM_OUTAGE`, no `SERVICE_DOWN` | La pista de `SERVICE_DOWN` ("deploy fallido, crash loop") manda a buscar donde no es. El titulo del aviso pasa a ser **"Caida de Render, no de tu sistema"** |
| Con la plataforma caida, el error de entrega de Telegram **no se repite** (la cola de mensajes si) | Es consecuencia, no pista. Un 403 si se sigue reportando siempre: eso es configuracion nuestra |
| El watchdog vigila tambien el **dashboard** (`DASHBOARD_SERVICE_URL`) | Es lo que Rene abre, y es lo que se cayo las dos veces. El watchdog ni lo miraba. Sin ese secret se comporta igual que antes |
| `status.render.com` se consulta **solo** cuando ya se vio la cabecera | Es confirmacion, no diagnostico. Si no contesta, el aviso sale igual sin el enlace |
| `scripts/diagnose-telegram.js` aplica la misma regla | El diagnostico manual y el automatico no pueden contradecirse justo cuando mas importa |

Probarlo contra la caida viva, sin escribir en el chat ni tocar el webhook:

```bash
TELEGRAM_SERVICE_URL=https://milo-telegram-bot.onrender.com \
DASHBOARD_SERVICE_URL=https://gastos-dashboard-tfxp.onrender.com \
node scripts/watchdog-telegram.js --dry-run
```

**Lo que NO se hizo, a proposito:**

- **Callar el aviso repetido.** Mientras dure el incidente, el aviso sale cada
  media hora. Es tentador silenciarlo tras el primero, y seria un error: GitHub
  atrasa los crons de este repo **horas** (ver la seccion siguiente), asi que
  cualquier ventana de silencio por tiempo puede tragarse el unico aviso que iba
  a salir. Repetir de mas es barato; no avisar es el fallo que este subsistema
  existe para evitar.
- **Un ping para que no se duerman.** Render regala **750 horas de servicio al
  mes por workspace**, compartidas entre *todos* los servicios gratuitos, y un
  solo servicio despierto 24/7 consume ~730. Al agotarlas Render **suspende
  todos** los servicios gratuitos hasta el mes siguiente: el remedio seria peor
  que la enfermedad. Y ese dia no habria servido de nada, porque el problema no
  era que estuvieran dormidos sino que Render no los podia despertar.

La causa de fondo sigue en pie y no se arregla desde el repo: los tres web
services estan en el plan gratuito, que los duerme a los 15 minutos sin trafico.
El plan de computo mas barato de Render (7 USD al mes por servicio, 512 MB) no
duerme nunca, y con el desaparecen de un golpe el 503, la pantalla de Cloudflare,
el minuto de arranque en frio y el 429 que el dashboard dormido le contesta al
bot. Es decision de Rene y se cambia en su dashboard de Render.

### Resumen diario: GitHub atrasa los crons horas

`.github/workflows/resumen-diario.yml` esta programado a las 20:00 de Mexico, pero GitHub atrasa los crons de este repo **horas**, no minutos: el watchdog "cada 30 min" corre en la practica cada 4-8 h, y el resumen de las 8 pm del 2026-11-03 llego a las 2:20 am del dia 4. Como el bot resumia "la fecha de hoy", conto el dia 4 (recien empezado) y dijo "Hoy no registraste gastos" con el gasto de Gas del dia 3 en la base.

Regla: el resumen habla del dia que **acaba de terminar**, no de la fecha del reloj. Antes de mediodia de Mexico resume ayer y el texto dice "Ayer gastaste" (`diaDelResumen()` en `src/resumenDiario.js`, casos R5 en `scripts/test-resumen-diario.js`). El candado contra duplicados va por dia resumido, asi que el de las 8 pm y un reintento atrasado de madrugada no se repiten.

Lo que esto no arregla es la **hora** de llegada: mientras el disparador sea el cron de GitHub, puede llegar tarde. Para que llegue a las 8 pm en punto hace falta un disparador externo confiable (por ejemplo cron-job.org con el header `X-Cron-Token`).

### Configuración crítica de Render

- `main` es la rama de despliegue: `render.yaml` no declara `branch`, asi que Render usa la rama por defecto del repo con `autoDeploy: true`. Un push a `main` despliega a produccion de inmediato — no es un paso intermedio. Ver la regla de Pull Requests en "Reglas De Código".
- El `render.yaml` define la infraestructura pero **el dashboard de Render sobreescribe** `buildCommand` y `startCommand` en servicios ya existentes. Cambios a esos campos en render.yaml no aplican a servicios ya creados — hay que actualizarlos en el dashboard o recrear el servicio.
- `DATABASE_URL` debe configurarse **manualmente** en el Environment de cada servicio en el dashboard (el `fromDatabase` de render.yaml solo aplica en Blueprints nuevos).
- Ambos servicios usan la URL **interna** de gastos-db (sin `.oregon-postgres.render.com`).

### Los dos Prisma del repo, y como se mantienen iguales

El bot usa `prisma/` y el dashboard usa `dashboard/prisma/`. Los dos corren
`prisma migrate deploy` contra la MISMA base (`gastos-db`) con su propia
historia de migraciones. Si esas historias divergen, no duele en el repo:
duele en produccion y en silencio. Ya paso: el dashboard no tenia la
migracion `init` que el bot si aplicaba, y Prisma no se queja de eso (una
migracion aplicada que falta en el filesystem solo produce un aviso), asi que
el dashboard seguia levantando con un cliente Prisma que describia otra base.

Por eso `scripts/check-prisma-sync.js` compara los dos `schema.prisma` y las
dos carpetas de migraciones (nombres y contenido de cada `migration.sql`). Corre
como primer paso de `npm test`, que es lo que ejecuta el CI en cada PR y en
cada push a `main`. Si agregas una migracion, agregala en los dos lados: el CI
te avisa si te olvidas.

`views.sql` deje de ser un archivo suelto (Prisma solo aplica migraciones que
viven en una carpeta numerada, y por eso nunca se aplicaba) y ahora es la
migracion `20261026120000_views_sql`, en los dos lados.

Unificar de verdad las dos carpetas (que los dos apunten a la misma) sigue
pendiente: hasta entonces, el check de CI es la red de seguridad.

### Runbook: el bot de Telegram no responde

El handler de `/telegram/webhook` puede descartar un mensaje **sin contestar nada en el chat**. Estos son todos los caminos, en el orden en que ocurren:

| Causa | Sintoma en el chat | Como se confirma |
|-------|--------------------|------------------|
| Servicio dormido o caido (plan free) | silencio total | `getWebhookInfo.last_error_message` trae 502/503/timeout |
| `TELEGRAM_WEBHOOK_SECRET` desfasado del webhook registrado | silencio total | log `TELEGRAM_SECRET_MISMATCH`; `last_error_message` dice 403 |
| Chat fuera de `TELEGRAM_ALLOWED_CHAT_IDS` (lista blanca fail-closed) | silencio total | log `TELEGRAM_UNAUTHORIZED_CHAT` con el id exacto |
| El grupo se volvio supergrupo y cambio de id | dejo de responder de golpe | log `TELEGRAM_CHAT_MIGRATED` con el id nuevo |
| Modo privacidad del bot en grupos | solo responde a comandos, menciones y respuestas a Milo | log `TELEGRAM_PRIVACY_MODE_ON` al arrancar; `getMe.can_read_all_group_messages=false` |
| `TELEGRAM_BOT_TOKEN` revocado | silencio total | `getMe` responde 401/404 |

Diagnostico en un comando (necesita salida a `api.telegram.org`):

```bash
node scripts/diagnose-telegram.js --chat <chat_id> --service https://gastos-bot.onrender.com
node scripts/diagnose-telegram.js --fix-webhook   # vuelve a registrar el webhook con el secreto actual
```

Sin shell a mano, `GET /telegram/status` responde lo mismo en resumen: `urlMatchesExpected`, `allowedChatIdCount`, `secretConfigured`, `pendingUpdateCount`, `lastErrorMessage`.

Para ubicar un mensaje concreto en los logs de Render, cada update deja `TELEGRAM_UPDATE_IN` **antes** de cualquier validacion:

- no aparece `TELEGRAM_UPDATE_IN` → el update nunca llego (servicio dormido/caido, o modo privacidad filtrando el mensaje del grupo).
- aparece y despues `TELEGRAM_UNAUTHORIZED_CHAT` o `TELEGRAM_SECRET_MISMATCH` → es configuracion, no codigo.
- aparece y no hay respuesta en el chat → revisa `Telegram API error` (token o markdown).

El modo privacidad se apaga en @BotFather: `/setprivacy` → Disable. Sin eso, en un grupo el bot **no recibe** un mensaje suelto como `30, suerox`; solo comandos, menciones y respuestas a sus propios mensajes.

### Asignar gastos a lineas desde Telegram

**Con sugerida, Milo manda el gasto directo a esa linea y ofrece cambiarla** (decision del usuario del 2026-11-02, que reemplaza la regla anterior "Milo nunca asigna solo"). La sugerida sale de `src/sugerenciaLinea.js`: primero `resolveBudgetLine()` (parecido de texto dentro de la categoria) y, si no opina, el modelo que aprende de las lineas elegidas (ver `CLASIFICADOR_ML.md`). Medido con los datos reales, acierta ~75 % de las veces que aparece.

El mensaje dice a donde fue ("Lo mande a *Super* (72 % seguro)") y trae dos botones: **Cambiar linea** (`pp:<tx>:0`, la lista completa) y **Quitar linea** (`pn:<tx>`). Si la linea queda excedida, el aviso y el boton al dashboard llegan en el mismo mensaje. Lo que evita el problema de la version vieja (que se auto-asignaba **sin un solo boton**, sin forma de ver ni corregir) es justo eso: siempre se ve a donde fue y siempre hay como cambiarlo.

Sin sugerida, el gasto nace sin linea y la confirmacion trae los **botones** con las lineas de la quincena, como antes.

Cuando las lineas no caben en una pantalla, hay tres salidas y el texto dice cuantas hay en total, para que no se lea como "estas son las que hay":

| Salida | Para que |
|---|---|
| `Ver más »` / `« Anterior` | recorrer las paginas (6 lineas por pagina) |
| `📂 Buscar por categoría` | saltar directo al grupo, sin recorrer paginas |
| `➕ Crear línea nueva` | cuando la linea no existe todavia |

Piezas:

- `src/budgetActions.js` — la escritura y su validacion, aparte del handler para poder probarla sola.
- `handleBudgetCallback()` en `src/index.js` — resuelve el toque del boton.
- `budgetPickerContext()` en `src/index.js` — recalcula candidatas y sugerida en cada toque. La paginacion no guarda estado, asi que el orden tiene que ser reproducible: si la pagina 0 pusiera la sugerida primero y las demas no, habria lineas duplicadas entre paginas y otras inalcanzables. El caso AG lo vigila.
- `extractCallbackQuery()`, `answerCallbackQuery()` y `editMessageText()` en `src/telegram.js`.
- `callback_data`, siempre en 3 partes y muy debajo del limite de 64 bytes de Telegram:

| Prefijo | Significado |
|---|---|
| `pl:<tx>:<linea>` | enlazar |
| `pn:<tx>` | dejar sin asignar |
| `ps:<tx>` | elegir cual movimiento (reasignacion ambigua) |
| `pp:<tx>:<pagina>` | paginar |
| `pc:<tx>:<cat>` | categorias; `0` = el menu, id real = sus lineas |
| `pk:<tx>:<linea>` | confirmar el cambio de categoria (solo mensajes viejos: desde el 2026-11-02 la categoria sigue a la linea sin preguntar) |
| `pm:<tx>:<linea>` | mantener mi categoria (solo mensajes viejos) |
| `pd:<tx>:<cat>` | crear linea; `0` = elegir categoria, id real = crearla |
| `ax:<accion>` | confirmar una propuesta del agente (fila de `milo_acciones`, ver "Milo puede actuar") |
| `ac:<accion>` | cancelar una propuesta del agente |
| `px:<plan>` | confirmar TODO un plan del agente (fila de `milo_planes`, ver "Milo es un agente") |
| `pr:<plan>` | revisar un plan uno por uno: cada cambio vuelve a su mensaje con `ax:`/`ac:` |
| `pz:<plan>` | cancelar un plan |

Reglas que no se pueden relajar:

- **Una asignacion automatica siempre se ve y siempre se puede cambiar.** Solo pasa cuando hay sugerida, el mensaje dice a donde fue y trae "Cambiar linea" y "Quitar linea". El caso T0 lo fija con la coincidencia mas obvia ("niñera" -> linea "Niñera"). La escritura es la misma de los botones (`assignLine`), con todas sus validaciones. El canal de WhatsApp no cambia: ahi el bot sigue sin fijar `presupuestoId`.
- **`callback_data` es entrada NO CONFIABLE.** Viaja por el cliente del usuario, asi que un cliente modificado puede mandar cualquier par de ids. `linkTransactionToBudget()` verifica TODO contra la base: que la transaccion exista, que la linea exista y no este cancelada, que **los tipos coincidan**, y sobre todo **que la linea sea de la misma quincena que la transaccion**. Sin eso, un gasto podria colgarse de una linea de otro periodo y el presupuesto dejaria de cuadrar sin que nadie lo note hasta el cierre.
- **Un callback pasa por las mismas puertas que un mensaje**: el secreto del webhook y la lista blanca de chats. Un boton no puede ser una puerta trasera.
- **Tocar dos veces no escribe dos veces.** El segundo toque es no-op y responde "ya estaba asignado".
- `registerWebhook()` no manda `allowed_updates`, y el default de Telegram si incluye `callback_query`. No hay que tocar el registro del webhook para que esto funcione.

**Alcance de lo que el bot escribe**: solo `transaccion.presupuestoId`, el mismo alcance que el `PUT /api/transacciones/[id]` del dashboard. No mueve montos ni escribe en `presupuesto_cambios`.

Los **traspasos** entre lineas (cubrir un excedente moviendo `montoRevisado`) NO estan implementados en el bot y no deben estarlo: esa operacion valida que la linea donante no quede por debajo de lo ya gastado y escribe su bitacora en la misma transaccion de base de datos. Cuando un gasto rebasa su linea, el bot avisa y ofrece un boton `url` al dashboard (`DASHBOARD_URL`, default `https://gastos-dashboard-tfxp.onrender.com`), que es donde vive `POST /api/presupuestos/[id]/transferir`. Dos implementaciones de una operacion financiera auditada es como terminan desincronizandose.

El canal de WhatsApp **no cambia**: ahi la regla sigue siendo que el bot nunca pregunta ni fija `presupuestoId` (ver `scripts/test-bot-flow.js`). Que esas 18 pruebas sigan verdes es la señal de que no se filtro comportamiento de un canal al otro.

### De que cuenta salio cada gasto (2026-12-15)

Hasta este cambio un movimiento solo guardaba el metodo generico (`metodoPagoId`) y, si nadie decia nada, el parser ponia "Efectivo". No se sabia de que cuenta salia el dinero y ni el dato generico era confiable.

Decisiones de Rene: **botones + recordar** (el gasto se guarda siempre; Milo usa la cuenta habitual cuando esta seguro, lo dice y deja cambiarla; si no, pregunta con botones), **tarjeta de credito = ligar al credito** (`creditoId`; no descuenta de ninguna cuenta) y **liquidez estimada como referencia** (no hay saldos automaticos).

Modelo: `transacciones.cuenta_id` (migracion `20261215120000_transaccion_cuenta`, en los dos Prisma) apunta al mismo catalogo `cuentas` de los cortes de liquidez. Un movimiento va a una cuenta **o** a una tarjeta, nunca a las dos (`dashboard/src/lib/validar-cuenta-movimiento.ts`). Lo historico queda sin cuenta: no hay backfill.

Como decide el bot de Telegram (`src/cuentaGasto.js`, solo gastos):

| Caso | Que hace |
|---|---|
| El mensaje nombra la cuenta o la tarjeta ("640 super bbva", "con la nu") | La escribe y dice "Salio de *BBVA*", con boton **Cambiar cuenta** |
| No la nombra, pero 6 de los ultimos 8 gastos de esa persona fueron del mismo lugar | Usa esa (habitual), lo dice y deja cambiarla |
| Ninguna de las dos | Manda la pregunta en un mensaje aparte con un boton por cuenta y tarjeta, mas "Sin cuenta" |

La misma pregunta sale **al editar** un gasto que sigue sin cuenta ni tarjeta (`preguntarCuentaSiFalta` en `src/index.js`): al moverlo a una linea con el boton `pl:` y al confirmar una propuesta del agente que lo registra o lo edita (`ax:`). No sale si ya tiene cuenta, si es un ingreso, en un segundo toque, al borrar, ni al confirmar un plan completo (`px:`), para no mandar una pregunta por cada cambio. Un gasto al que se le contesto "Sin cuenta" se vuelve a preguntar en la siguiente edicion: no se guarda que ya se pregunto.

"efectivo", "vales" o "debito" a secas solo resuelven si hay UNA cuenta activa de ese tipo. Las cuentas de tipo Inversion no se ofrecen. Una cuenta nueva (Milo las crea con `proponer_crear_cuenta`) aparece en los botones en el siguiente gasto: la lista se lee de la base cada vez.

| Prefijo | Significado |
|---|---|
| `cu:<tx>:<cuenta>` | salio de esa cuenta (`0` = quitar la cuenta) |
| `ck:<tx>:<credito>` | fue con esa tarjeta |
| `cm:<tx>:<0\|1>` | abrir el menu de cuentas (`1` = editar el mensaje del menu, `0` = mensaje nuevo) |

Reglas que no se pueden relajar:

- **El default "Efectivo" se retiro en Telegram.** Si no se declaro el metodo, no se inventa: `parser.js` expone `formaPagoDeclarada` y Telegram usa esa. WhatsApp conserva `formaPago` con su default de siempre y no pregunta nada (`scripts/test-bot-flow.js`).
- **Lo habitual siempre se ve y siempre se puede cambiar**, igual que la linea sugerida.
- **`callback_data` es entrada no confiable.** `assignAccount()` valida contra la base que el movimiento exista y sea Gasto, que la cuenta o el credito existan y esten activos, y rechaza un movimiento que ya tiene pagos programados. Un segundo toque es no-op.
- **El bot solo enlaza.** `ck:` escribe `creditoId` y nada mas: no programa pagos ni cambia el estatus. Una compra a meses se sigue dando de alta con el agente o en el dashboard (`POST /api/transacciones`), que es la unica implementacion de los pagos programados.
- La escritura de `cu:`/`ck:` va directo por Prisma (como `pl:`), no por la API del dashboard: asi no depende de que el dashboard este despierto.

Agente: `account` en `proponer_registrar_movimiento` y `proponer_editar_movimiento` (cuenta o tarjeta por nombre; entra en la huella), `search_transactions` devuelve y filtra por cuenta, y `get_spending_by_account` da el gasto de la quincena por cuenta, por tarjeta, por tipo y lo que quedo sin cuenta.

Dashboard: select "Cuenta de la que salio" en Transacciones y en la edicion desde el detalle de una linea, filtro "Cuenta" (incluye "Sin cuenta") y `cuentaId`/`creditoId` en `audit_log`.

**Saldos: cuanto hay en cada cuenta (2026-12-16).** Decision de Rene: saldo = ultimo corte + ingresos - gastos de esa cuenta, visible en el dashboard y con Milo, con los mismos numeros.

- **Un ingreso tambien lleva cuenta**: a la que LLEGO. Telegram la resuelve igual que en un gasto (declarada, habitual de los ingresos de esa persona, o pregunta "¿A que cuenta llego?"), sin ofrecer tarjetas. Un ingreso con tarjeta y un Ahorro con cuenta se rechazan en `assignAccount`, en `miloAcciones` y en la API (`validar-cuenta-movimiento.ts`).
- **El calculo** vive en `dashboard/src/lib/saldos.ts` (antes `liquidez-estimada.ts`): por cuenta, saldo del ultimo corte + ingresos Pagados - gastos Pagados con esa cuenta, con fecha posterior al corte (misma frontera que la conciliacion). Lo pendiente, el Ahorro y lo pagado con tarjeta no entran. El bot repite la regla en `estimadoDesdeCorte` de `src/miloTools.js`: si cambia en un lado, cambia en el otro.
- **Lo que no tiene cuenta se descuenta del total (2026-12-17).** El desglose por cuenta solo puede llevar lo que dice de donde salio, asi que un mes de movimientos sin `cuentaId` dejaba "En cuentas" clavado en el corte: Rene lo leyo como "es como si no hubiera gastado nada" con $41,354 en 92 gastos sin asignar. Ahora `calcularVistaSaldos` expone `totalDesglosado` (la suma de las tarjetas, intacta), `netoSinAsignar` (ingresos menos gastos sin cuenta) y `totalEnCuentas` = los dos sumados; `libre` y `neto` salen del total ya descontado. El desglose NO se toca: no se sabe de que cuenta salio. La pantalla dice las dos cifras y por que no cuadran. El bot espeja la regla en `getBalances` (`accountsSubtotal`, `unassignedNet`, `totalInAccounts`).
- **Asignar cuenta en bloque**: la barra de seleccion de Transacciones tiene la accion **Cuenta** (filtro `Cuenta -> Sin cuenta` + metodo de pago y se resuelven por tandas). Las filas con tarjeta se saltan y el resumen dice cuantas: el `PUT` desligaria el credito, y una compra con tarjeta no sale de ninguna cuenta hasta que se paga. Lo historico sigue sin backfill automatico, por decision de Rene: se asigna desde la UI.
- **Pagina `/saldos`** (`GET /api/saldos`): En cuentas, Falta por pagar de la quincena activa y Libre; una tarjeta por cuenta que abre sus movimientos desde el corte (editables ahi mismo); lo que se debe en tarjetas (`dashboard/src/lib/saldo-credito.ts`, el mismo calculo de Creditos, mas las compras ligadas sin pago programado) y el neto; aviso de movimientos sin cuenta y de un corte con mas de 7 dias.
- **Milo**: `get_balances { account? }` para "cuanto tengo" / "cuanto hay en BBVA". "Cuanto me queda" sigue siendo `get_money_status`. Tiene plantilla de respaldo. Lo que se debe en tarjetas lo lee de `list_credits`.
- `GET /api/liquidez/estimado` y `get_liquidity` (`estimatedNow`, `spentSinceCut`, `receivedSinceCut`) usan lo mismo: el estimado bajo cada cuenta al capturar un corte ya suma ingresos, y la propuesta de un corte marca la cuenta que se aleja $100 o mas.
- **Es un calculo, no el saldo del banco**, y la pantalla lo dice: no ve traspasos entre cuentas, retiros de cajero, ahorro ni pagos de tarjeta. El siguiente corte vuelve a poner el saldo real. Nunca escribe ni bloquea un corte.
- El dia se toma en hora de Mexico (`getMexicoDateString`), no del reloj UTC: de 6 pm a medianoche la edad del corte y la quincena activa salian corridas un dia.

Pruebas: `scripts/test-cuenta-gasto.js`, casos CU1-CU8 de `scripts/test-telegram-flow.js`, B2 de `scripts/test-milo-endurecer.js` y L7-L8 de `scripts/test-milo-liquidez.js`.

### Mover un gasto ya registrado, en lenguaje natural

"el gasto de suerox mandalo a diversion" encuentra el movimiento real y **propone** el cambio con un boton. No escribe: la escritura es la misma del flujo de botones, detras de un toque humano.

Como se resuelve la frase:

1. `detectReassign()` en `src/reassignIntent.js` — detector **local por regex**, sin red. Saca `{ referencia, destino }` (sin el monto ni el verbo de registro del inicio: "30 suerox mandalo a diversion" busca "suerox"). Se revisa **antes** que el gasto con formato claro (`clasificarMensaje` en `src/telegramRouting.js` devuelve la ruta `reasignar`), asi que una frase de mover que empieza con monto nunca se registra como gasto nuevo. DeepSeek (tipo `reassign` en `classify`) es el respaldo para frases que la regex no cubre, pero solo las ve si traen un verbo de mover con destino (ruta `quiza-reasignar`, por ejemplo "pon el uber en transporte") o un numero sin formato claro (ruta `ambiguo`); el resto va directo al agente, que es de solo lectura. Lo comun no depende de que un proveedor externo este vivo.
2. `findTransactionsByReference()` en `src/budgetActions.js` — busca el gasto. **Acotado a la quincena activa** y ordenado por fecha descendente: sin eso "super" podria traer un gasto de hace tres meses y nadie lo notaria al confirmar.
3. `resolveBudgetLineByName()` resuelve el destino, con los mismos umbrales conservadores de siempre pero buscando en **toda la quincena**, no solo en la categoria del gasto. Aqui el usuario ESCRIBIO el destino: no lo estamos adivinando, y el resultado se confirma con un boton antes de escribir. Acotarlo a la categoria era justo el problema — nombrabas la linea que querias y el bot no la encontraba porque vivia en otra.
4. Se propone con boton. El `callback_data` es el **mismo `pl:<txId>:<lineaId>`** del flujo de botones, asi que la validacion y la escritura son exactamente las ya probadas.

| Lo que encuentra | Que hace |
|---|---|
| 1 movimiento + linea clara | Un boton de confirmar |
| 1 movimiento, destino ambiguo | Los botones de linea de siempre |
| Varios movimientos | Botones `ps:<txId>` para elegir cual, y luego los de linea |
| Ninguno | Lo dice, sin proponer nada |

**La regla que no se puede relajar**: la IA propone, nunca escribe. Este flujo no escribe — solo arma botones. Hay una prueba dedicada a eso (`escrituras.length` no cambia hasta que se toca el boton); si algun dia falla, es que se filtro una escritura al camino de la IA.

Cambiar monto, fecha o categoria, borrar movimientos y registrar con otras palabras ya no van por aqui: los propone el agente con un boton Confirmar (siguiente seccion).

### Milo puede actuar: el agente propone, el boton Confirmar aplica (2026-11-13)

Decision del usuario: Milo debe poder hacer **todo** desde Telegram, y **cada cambio se aplica solo con el toque de "Confirmar"**. Reemplaza "la IA nunca escribe nada" por una regla mas precisa:

> **La IA nunca escribe datos financieros.** Lo unico que escribe el camino de la IA es una fila `pendiente` en `milo_acciones`. El cambio lo aplica el toque humano, y lo aplica la implementacion que ya existe (la API del dashboard), nunca una copia nueva.

Flujo:

1. "cambia el monto del super a 350" llega al agente (`clasificarMensaje` la marca `orden-de-cambio`; sin eso el numero la mandaba a registrar un gasto de $350, o a "mover a la linea 350").
2. El agente busca el movimiento (`search_transactions`) y llama una herramienta `proponer_*` (`WRITE_TOOL_DEFINITIONS` en `src/miloTools.js`).
3. `proponer()` en `src/miloAcciones.js` valida contra la base, resuelve nombres a ids y guarda la fila con el **resumen exacto** ("Monto: $85.00 -> $90.00") y la huella del registro. No toca ningun dato financiero.
4. `index.js` manda cada propuesta en su propio mensaje con `ax:<id>` (Confirmar) y `ac:<id>` (Cancelar).
5. `confirmar()` reclama la fila con un `UPDATE ... WHERE estado IN ('pendiente','fallida')` condicional, revisa que el movimiento no haya cambiado desde la propuesta y ejecuta con la API del dashboard (`src/dashboardApi.js`).

| Herramienta | Tipo de accion | Se ejecuta con |
|---|---|---|
| `proponer_registrar_movimiento` | `transaccion.registrar` | `POST /api/transacciones` |
| `proponer_editar_movimiento` | `transaccion.editar` | `PUT /api/transacciones/[id]` (solo los campos que cambian) |
| `proponer_borrar_movimiento` | `transaccion.borrar` | `DELETE /api/transacciones/[id]` |
| `proponer_corte_liquidez` | `liquidez.registrar` | `POST /api/liquidez` |
| `proponer_editar_corte_liquidez` | `liquidez.editar` | `PUT /api/liquidez/[id]` (manda el corte completo: la ruta reemplaza todas las lineas) |
| `proponer_borrar_corte_liquidez` | `liquidez.borrar` | `DELETE /api/liquidez/[id]` |

**Corte de liquidez (PR 2, 2026-11-14).** Un corte es UNA propuesta con todas las cuentas activas: el agente junta los saldos en la platica (todos en un mensaje o cuenta por cuenta) y se confirma una sola vez. Si faltan cuentas, la herramienta contesta cuales para que el agente pregunte; `others="previous"` hereda las demas del corte anterior y el resumen marca cuales se heredaron. Un saldo de 0 es valido. `faltaPagar`, `pagosQuincena` y los gastos al corte nunca salen del bot: los calcula el dashboard al guardar. Por esto la memoria subio de 6 a 12 vueltas (un corte cuenta por cuenta son 7 u 8). Pruebas: `scripts/test-milo-liquidez.js`.

Presupuesto (incluidos los traspasos), deudas y creditos, cuentas y configuracion siguen el mismo patron en los PR 3-4: un tipo en `TIPOS` de `src/miloAcciones.js` que se ejecuta con la ruta del dashboard que ya existe. Asi el traspaso sigue teniendo una sola implementacion (`POST /api/presupuestos/[id]/transferir`) aunque se pida desde Telegram.

Reglas que no se pueden relajar:

- **Solo Telegram.** Las `proponer_*` existen solo cuando `financeAgent.answer` recibe `acciones` (lo pasa el handler de Telegram). WhatsApp llama al mismo agente sin `acciones`: ni las ve ni las puede ejecutar (`executeTool` las rechaza). El caso "Acciones" de `scripts/test-agente.js` lo fija.
- **Se ejecuta lo que se vio.** El boton lleva solo el id; el payload y el resumen salen de la fila, no de lo que la IA diga despues.
- **Un toque, una ejecucion.** El segundo toque responde "ya se habia aplicado". Si el cambio se aplico pero no se pudo marcar la fila, se queda en `ejecutando` (no reclamable) en vez de `fallida`, para que un reintento no duplique un registro.
- **Si el registro cambio desde la propuesta, no se ejecuta** (huella: monto, descripcion, fecha, categoria, linea, estatus).
- **Propuestas de otro chat, vencidas (30 min) o canceladas no se ejecutan.** `callback_data` es entrada no confiable, igual que en los botones de linea.
- **Si el dashboard rechaza el cambio**, la fila queda `fallida` con el error y el mismo boton sirve para reintentar. Si esta DORMIDO no se intenta nada y la fila sigue `pendiente` (ver "El dashboard dormido le contesta 429 al bot").
- Las pruebas: casos MA1-MA7 de `scripts/test-telegram-flow.js`, "Acciones" de `scripts/test-agente.js`, ordenes de cambio de `scripts/test-milo-preguntas.js` y `scripts/test-service-auth.mjs`.

#### MILO_SERVICE_TOKEN

El bot se autentica contra la API del dashboard con `Authorization: Bearer <MILO_SERVICE_TOKEN>` (`dashboard/src/lib/service-auth.ts`). **Va con el mismo valor en tres servicios**: `gastos-bot`, `milo-telegram-bot` y `gastos-dashboard`. `openssl rand -hex 32` sirve.

- Sin la variable en el dashboard, el header no abre nada. Sin la variable en el bot, la propuesta se hace pero al Confirmar dice "Falta MILO_SERVICE_TOKEN" y queda `fallida` (reintentable cuando se configure).
- Solo abre `/api/*`, nunca paginas, y no emite cookie. No sirve para cambiar la contrasena.
- El actor queda como `milo:<nombre de quien toco Confirmar>` y el id de la persona viaja en `x-milo-user-id`.
- `DASHBOARD_URL` del bot es **obligatoria** para las acciones y tiene que ser el dashboard real: **`https://gastos-dashboard-tfxp.onrender.com`**. `gastos-dashboard.onrender.com` (sin sufijo) no es nuestro, igual que pasa con `gastos-bot`. `src/dashboardApi.js` no tiene default a proposito: sin la variable (o sin https) no manda el token y la accion queda `fallida` con el motivo. Configurada el 2026-11-13 en `gastos-bot` y `milo-telegram-bot`.

#### Milo en el dashboard web (chat flotante, 2026-11-13)

El mismo agente, con las mismas acciones confirmadas, vive tambien en el dashboard (y por lo tanto en la app iOS): un boton "Milo" abajo a la derecha abre el chat desde cualquier pagina (pantalla completa en el celular, encima de la barra inferior).

**El agente NO se copio al dashboard.** El navegador habla con `/api/milo/chat` y `/api/milo/acciones/[id]` (exigen la sesion de un USUARIO; el token de servicio no puede usar el chat), y esas rutas reenvian al bot con `MILO_SERVICE_TOKEN`. El bot atiende en `POST /agente/web` y `POST /agente/web/acciones/:id` (`src/agenteWeb.js`), que llaman a `financeAgent.answer` y `miloAcciones` como el handler de Telegram. Un solo agente, una sola implementacion de cada accion.

```
navegador -> /api/milo/* (dashboard, sesion) -> MILO_BOT_URL/agente/web* (bot, token) -> agente / miloAcciones -> API del dashboard (audit_log)
```

- **El chatId del canal web siempre empieza con `web:`** (lo validan el dashboard y el bot). Una propuesta hecha en Telegram no se puede confirmar desde la web, ni al reves.
- **Quien habla**: el dashboard tiene un solo login, sin relacion con `users`. La primera vez el chat pregunta "¿Quien eres?" y lo recuerda en el dispositivo; ese nombre es el actor de la bitacora.
- Tras una accion confirmada, el chat dispara `milo:datos-cambiaron` (`dashboard/src/lib/milo-eventos.ts`) y `useResumenQuincena` y Transacciones recargan solos.
- Cada pregunta deja `TELEGRAM_QA` con `route: "web"` (o `web-fallo`), para medir igual que Telegram.
- La primera pregunta puede tardar hasta un minuto si `gastos-bot` esta dormido (plan free); el chat lo avisa.
- Pruebas: `scripts/test-agente-web.js` (rutas del bot, puerta del proxy del dashboard y una vuelta completa dashboard -> bot).

| Variable | Servicio | Valor |
|---|---|---|
| `MILO_BOT_URL` | `gastos-dashboard` | `https://gastos-bot-csca.onrender.com` (sin default: sin ella el chat contesta "Milo no esta configurado") |
| `MILO_SERVICE_TOKEN` | los tres | el mismo valor (ya configurado) |

#### Milo sigue el hilo de la conversacion (2026-11-14)

El 2026-11-14 Milo pregunto "¿que saldo hay en BBVA?" y el "0" de respuesta nunca le llego. Dos causas, las dos arregladas:

1. **Un numero suelto se iba al parser de gastos antes de que el agente lo viera.** Ahora, si la ultima respuesta de Milo en ese chat termino con "?", tiene menos de 10 minutos y contesta la misma persona, un mensaje con ruta `gasto` o `ambiguo` va al agente (log `TELEGRAM_RESPUESTA_A_MILO`). Si de verdad era un gasto nuevo, el agente lo propone con su boton Confirmar. En un grupo, el gasto de otra persona se registra normal.
2. **La memoria vivia solo en el proceso** y se perdia cada vez que Render dormia el servicio (15 min sin trafico) o habia un deploy. Ahora `src/memoriaMilo.js` la respalda en la tabla `milo_conversacion` (migracion `20261114120000_milo_conversacion`): al recibir un mensaje, si el proceso no tiene la platica, la trae de la base.

- Son 12 vueltas y 30 minutos. La tabla no es un historial: se borra lo que tenga mas de 24 horas en cada escritura.
- La base es respaldo, no requisito: si falla, Milo contesta igual con el cache y deja `MILO_MEMORIA_ERROR`.
- Un gasto registrado tambien queda en la memoria ("200 super" y luego "cambia ese a 250").
- El agente no pide datos para algo que no puede guardar. Desde el 2026-11-16 ya propone presupuesto, deudas y configuracion; lo unico que manda al dashboard es cambiar a discrecion fechas o codigo de un periodo (iniciar antes la quincena siguiente si lo hace), el tipo de una categoria y la contrasena.
- Pruebas: `scripts/test-memoria-milo.js` y los casos HC1-HC4 de `scripts/test-telegram-flow.js`.

#### Milo es un agente: metas, planes, continuacion e iniciativa (2026-11-30)

El 2026-11-30 Rene pregunto "¿Puedes iniciar la Q40?" y Milo contesto "No puedo iniciar una quincena desde aqui... ¿Quieres que te ayude con alguno?". Tenia casi todas las herramientas y devolvio un menu. No era un problema de modelo sino de estructura: 8 pasos con una herramienta por paso, un tope de 3 propuestas con un boton cada una, un prompt que mandaba a preguntar ("pregunta que hacer con cada una", "lo que no este en tus herramientas, manda al dashboard"), y nada despues de Confirmar.

Decisiones de Rene: **un plan de varios cambios se confirma con un solo boton**, **Milo toma la iniciativa**, y **que piense lo necesario** (un plan puede tardar 1 a 2 minutos).

Lo que NO cambio: la IA solo deja filas pendientes; cada cambio lo aplica un toque humano y lo ejecuta `miloAcciones.confirmar` con la API del dashboard, su huella y sus estados. Un plan solo ordena acciones y las reclama juntas.

**Planes (`src/miloPlanes.js`, tabla `milo_planes`).** Si en un turno el agente deja 2 o mas propuestas (o una con una etapa siguiente anotada), `financeAgent.answer` las junta en un plan y devuelve `plan` en vez de `acciones`. El chat recibe UN mensaje con el plan numerado (armado con el `resumen` guardado de cada accion) y tres botones:

| Boton | Que hace |
|---|---|
| `px:` Confirmar todo | Reclama el plan con un `UPDATE` condicional y aplica cada accion en orden. Si una falla se DETIENE: el plan queda `parcial`, el mensaje dice en que paso y el mismo boton reintenta desde ahi (las ya aplicadas se saltan) |
| `pr:` Revisar uno por uno | El plan pasa a `desglosado` (ya no se confirma en bloque) y cada cambio pendiente llega en su mensaje con `ax:`/`ac:` |
| `pz:` Cancelar | Cancela lo pendiente; lo que ya se habia aplicado en un plan parcial se queda |

- Una sola propuesta sigue saliendo con su boton de siempre, sin plan.
- Tope de 30 cambios por plan. Un plan pedido dura 30 minutos; uno de iniciativa, 18 horas (se manda de noche). Lo que protege de aplicar algo viejo no es el reloj sino la huella de cada accion y las validaciones del dashboard.
- En un grupo solo lo confirma quien lo pidio o un administrador (`MILO_ADMINS`), igual que las acciones sueltas. Un plan sin autor (web o iniciativa) lo confirma cualquiera del chat autorizado.

**El bucle (`src/financeAgent.js`).** 24 pasos (antes 8) y 150 s (antes 45; `FINANCE_AGENT_DEADLINE_MS`). Un paso puede traer varias herramientas (`{"action":"tools","calls":[...]}`): las lecturas corren en paralelo y las `proponer_*` en serie, en el orden en que el plan se va a aplicar. Una llamada repetida no se vuelve a correr ni gasta paso. Claude razona con `effort` `medium` (`CLAUDE_EFFORT_AGENTE`) y su timeout por llamada subio a 60 s. Si se acaban los pasos o el tiempo con propuestas hechas, el plan se entrega con lo que haya.

Mientras trabaja, Telegram mantiene "escribiendo..." y, pasados 20 s (`MILO_AVANCE_MS`), aparece una linea de avance ("Revisando que le falta a la quincena...") que se va editando y al final se convierte en la respuesta. En la web el tope es 75 s (`MILO_WEB_DEADLINE_MS`), porque el dashboard espera al bot 90 s.

**El prompt.** Ante una meta: investiga, decide lo que tenga un default razonable (y lo dice), propone TODO en el mismo turno. Tiene prohibido contestar "no puedo" a secas o devolver un menu: si lo pedido al pie de la letra no existe, hace lo mas cercano que si sirve. Pregunta solo lo que nada mas el usuario sabe, todo junto al final, y aun asi propone lo que no depende de la respuesta.

**Iniciar una quincena y dejarla lista son dos cosas.** La primera version de este cambio las confundio: a "inicia la Q40" (el 30 de noviembre, ultimo dia de la Q39) Milo la dejo lista y contesto que "no empieza hasta mañana". La preparacion estaba bien, pero Rene habia pedido INICIARLA.

- **Iniciar** (`proponer_iniciar_quincena`, tipo `quincena.iniciar`): que la quincena siguiente sea la activa desde hoy, porque el pago llego antes. La quincena activa sale de la fecha, asi que iniciar es mover el corte: la anterior termina un dia antes y esta empieza hoy (o en un dia futuro). Son dos `PUT /api/quincenas/[id]`, primero el recorte de la anterior (al reves la ruta rechaza el traslape); si el segundo falla se deshace el primero, para no dejar dias sin quincena. No mueve movimientos: cada uno conserva su quincena y el resumen dice cuantos ya registrados se quedan en la anterior. Es el UNICO cambio de fechas que se ofrece por chat: solo adelanta, solo una quincena que aun no empieza, nunca a una fecha pasada. Al aplicarse tira el cache de quincenas del bot (`quincenas.invalidar()`), para que el siguiente gasto ya caiga en la nueva.
- **Dejarla lista**: lineas, referencias, pendientes. En el dashboard son pasos sueltos en cuatro pantallas.

"Inicia la Q40" pide las dos, en un solo plan, con el inicio primero. "Prepara la Q40" pide solo la segunda: no se mueven fechas si nadie pidio iniciarla. `get_period_readiness` (`src/preparacionQuincena.js`) los junta en una lectura: lineas que ya tiene, lineas que faltan, referencias, pendientes de la anterior, antiguedad del corte y periodos cargados.

Las lineas que faltan se sacan de las DOS quincenas anteriores, porque lo mensual va una si y otra no. Cada candidata lleva su `pattern`:

| `pattern` | Significa | El agente |
|---|---|---|
| `cada quincena` | estuvo en las dos anteriores | la propone |
| `mensual, toca en esta` | estuvo hace dos quincenas y no en la anterior | la propone |
| `solo en la anterior` | puntual, o mensual que no toca | la deja fuera y lo dice |
| `null` | no hay historial de hace dos quincenas | decide por el nombre |

Una serie recurrente que ya genero su ocurrencia en la quincena no se ofrece, y una serie MENSUAL que estuvo en la anterior tampoco. "Copiar presupuesto" NO es un endpoint nuevo: son N `presupuesto.crear` dentro de un plan, la misma ruta de siempre.

Capacidades nuevas: `proponer_crear_periodo` (tipo `quincena.crear`, `POST /api/quincenas`; solo ALTA y solo despues del ultimo periodo cargado, con fechas proyectadas por la regla de `DEVELOPMENT_POLICY.md`) y `period` en `proponer_editar_movimiento` (pasar un movimiento a otra quincena sin cambiarle la fecha). Fuera de iniciar antes la quincena siguiente, cambiar fechas o codigo de un periodo que ya existe sigue sin ofrecerse: mueve que movimientos caen en cada periodo.

**Continuacion.** Aplicado un plan, el agente se vuelve a llamar con un evento de sistema (`miloPlanes.eventoDeContinuacion`): verifica leyendo de nuevo, reporta en pocas lineas y, si dejo una etapa anotada con `anotar_pendiente_del_plan` (las lineas de un periodo que acaba de crearse), propone el plan siguiente. A lo mas 3 vueltas por meta, y nunca tras un plan parcial o cancelado. En la web va en una peticion aparte (`accion: 'continuar'` en `POST /agente/web/planes/:id`), reclamada una sola vez.

**Iniciativa (`src/iniciativaMilo.js`).** Con el mismo disparador del resumen diario, tres revisiones DETERMINISTAS (la IA no decide si se habla; solo arma el plan):

| Clave | Cuando |
|---|---|
| `inicio:<Q>` | una quincena empieza mañana (o empezo hoy o ayer: GitHub atrasa los crons) y le faltan lineas que se repiten o referencias |
| `cierre:<Q>` | una quincena ya termino y tiene lineas por resolver |
| `periodos:<Q>` | quedan menos de 2 periodos cargados despues de hoy |

La clave se aparta en `milo_planes` (UNIQUE) ANTES de llamar a la IA: un cron atrasado o repetido no manda dos veces el mismo plan. Si la IA no contesta, la clave se libera y el siguiente disparo lo intenta. A lo mas 2 motivos por corrida. `MILO_INICIATIVA=false` la apaga.

Reglas que no se pueden relajar:

- **Un plan no es una puerta trasera.** `px:`/`pr:`/`pz:` pasan por el secreto del webhook y la lista blanca como cualquier callback, y el plan se valida contra la base: mismo chat, pendiente, vigente, y quien puede confirmarlo. Un plan de otro chat contesta "no existe" sin mostrar su contenido.
- **Un toque, una ejecucion**, tambien por plan. El segundo toque contesta "ya se habia aplicado".
- **Si un cambio falla, lo que sigue NO se aplica.** Un plan a medias se dice a medias; nunca se reporta como hecho.
- **La iniciativa solo propone.** Lo que manda es un plan pendiente, igual que cuando lo pide una persona.
- **Solo Telegram y web.** WhatsApp sigue llamando al agente sin `acciones`: ni propone ni arma planes.

Pruebas: `scripts/test-milo-planes.js` (planes, el bucle, continuacion, alta de periodos, iniciar una quincena), `scripts/test-iniciativa-milo.js` (diagnostico e iniciativa), casos PL1-PL4 de `scripts/test-telegram-flow.js` y E2 de `scripts/test-agente-web.js`.

| Variable | Donde | Default |
|---|---|---|
| `FINANCE_AGENT_DEADLINE_MS` | bot | `150000` |
| `CLAUDE_EFFORT_AGENTE` | bot | `medium` |
| `CLAUDE_TIMEOUT_MS` | bot | `60000` |
| `MILO_AVANCE_MS` | bot | `20000` |
| `MILO_WEB_DEADLINE_MS` | bot | `75000` |
| `MILO_INICIATIVA` | bot | activa; `false` la apaga |

Pendiente conocido: el boton "Copiar anterior" de la pantalla de Presupuesto copia de la quincena SIGUIENTE, no de la anterior (`PresupuestoAhoraLegacy.tsx` toma `quincenas[idx + 1]` de una lista ordenada de la mas vieja a la mas nueva), solo aparece con la quincena vacia y copia tambien las canceladas. Milo no lo usa.

#### El dashboard dormido le contesta 429 al bot (2026-11-30)

El 2026-11-30 Rene confirmo "Iniciar Q40 hoy" y Milo contesto `No se aplicó: El dashboard rechazó el cambio: HTTP 429`. Nadie rechazo nada: la peticion nunca llego al dashboard.

`gastos-dashboard` corre en el plan free de Render y se duerme a los 15 minutos sin trafico. Cuando el bot lo llama dormido, el borde de Render contesta **429 en menos de medio segundo y NO lo despierta**; un navegador si lo despierta. Lo que mostraron los logs de esa semana (23 al 30 de noviembre):

| Evidencia | Valor |
|---|---|
| `DASHBOARD_ENLACE ... HTTP 429` al arrancar el bot | mas de 30 veces |
| `DASHBOARD_ENLACE: ok` | 4 veces, todas justo despues de un deploy del dashboard |
| `MILO_ACCION_EJECUTADA` | ninguna |
| Logs del dashboard a la hora del 429 | nada: ni la peticion ni un arranque |

Es decir: cualquier Confirmar de Milo en Telegram fallaba salvo que el dashboard estuviera despierto por casualidad, y el mensaje ("rechazó el cambio") mandaba a buscar en el lugar equivocado. Ningun archivo del repo emite 429; lo contesta Render. No hay una explicacion oficial de Render (otros proyectos reportan lo mismo), asi que el arreglo no depende del motivo.

Lo que hace el bot ahora:

- `src/dashboardApi.js`: un 429/502/503 que NO trae el JSON de error de nuestra API es `dormido`, no un rechazo (`esDormido`). `estaDespierto()` es una lectura corta autenticada: `true` si contesto nuestra API (aunque sea con 401 o 500), `false` si esta dormido o todavia despertando.
- `miloAcciones.confirmar` y `miloPlanes.confirmar` preguntan `estaDespierto()` ANTES de reclamar. Si esta dormido no se intenta nada: la propuesta sigue pendiente y vigente, y una accion de varios pasos (iniciar una quincena, una compra a meses) nunca queda a medias por esto.
- En Telegram (`avisarDashboardDormido` en `src/index.js`) el mensaje dice que esta dormido y trae un boton `url` "Despertar el dashboard" (la pagina publica `/login`, sin token: la abre el navegador del usuario) arriba del Confirmar/Cancelar de siempre. El bot sondea cada 5 s hasta 3 minutos y, en cuanto despierta, aplica solo lo que el usuario YA confirmo. Si no despierta, deja de esperar y lo dice; despues de rendirse hace falta el toque.
- La autoverificacion del arranque reporta `DASHBOARD_ENLACE: dormido`, no `sin-respuesta`: no es una falla de configuracion.

Reglas que no se pueden relajar:

- **La espera solo reintenta lo que ya se confirmo.** No aplica nada que el usuario no haya tocado, y solo dentro de la vigencia de la propuesta.
- **Un toque, una ejecucion**: aunque ademas toquen Confirmar mientras se espera, el UPDATE condicional de la accion o del plan deja pasar a uno solo.
- **El token de servicio solo viaja a `DASHBOARD_URL`.** El boton de despertar es una URL publica.

Logs: `MILO_DASHBOARD_DORMIDO` (no se intento), `MILO_DASHBOARD_DESPERTO` (se aplico al despertar), `MILO_DASHBOARD_SIGUE_DORMIDO` (se dejo de esperar). Pruebas: `scripts/test-dashboard-dormido.js` y los casos DD1-DD3 de `scripts/test-telegram-flow.js`.

| Variable | Donde | Default |
|---|---|---|
| `MILO_DESPERTAR_MS` | bot | `180000` (cuanto espera a que despierte) |
| `MILO_DESPERTAR_CADA_MS` | bot | `5000` |

La salida definitiva es un plan de pago para `gastos-dashboard` (no se duerme): con el, el boton de despertar simplemente nunca aparece.

Pendiente conocido, la misma falla en el otro sentido: el chat de Milo en el dashboard llama al bot (`MILO_BOT_URL`), que tambien es free y tambien se duerme. El 2026-11-15 ese chat fallo con `MILO_BOT_ERROR 429` "y el bot no registraba nada", y se atribuyo a una URL mal puesta (`dashboard/src/instrumentation.ts`, `dashboard/src/lib/milo-bot.ts`); con lo que se sabe ahora, lo mas probable es que el bot estuviera dormido. No se ha tocado.

#### audit_log ya se escribe

Hasta este cambio la tabla `audit_log` existia y **nadie la escribia**. Ahora `POST`, `PUT` y `DELETE` de `/api/transacciones` dejan una fila por campo cambiado (`dashboard/src/lib/audit-log.ts`), en la misma transaccion de base que el cambio: `source = 'dashboard'` desde la web y `'telegram-agente'` desde el bot. Un DELETE guarda todos los campos con `valorNuevo = null`, asi que un movimiento borrado se puede reconstruir.

### El rojo es para gastos excedidos, no para "ya se cerro" (2026-12-18)

El detalle de la linea Salario de la Q41 (presupuesto $23,434, real $47,804)
decia **"Excedido $24,370.00" en rojo**: una buena noticia pintada como
problema. La pantalla de presupuesto estaba escrita solo para gastos y trataba
a Ingreso y Ahorro igual.

Regla: **el color no depende del signo, depende de si pasarse es bueno o malo
para ese tipo de linea** (`excederEsBueno` y `saldoLinea` en
`dashboard/src/lib/presupuesto-colores.ts`, usados por la Tabla, sus tarjetas
de movil y el detalle).

| Tipo | Real por encima del presupuesto | Real por debajo |
|---|---|---|
| Gasto | rojo, "Excedido" | verde, "Restante" |
| Ingreso | verde, "De mas" | ambar, "Por recibir" |
| Ahorro | verde, "De mas" | ambar, "Por guardar" |

El rojo queda reservado para lo unico que pide accion. El ambar ya significa
"pendiente" en el resto de la app. `pctColor`/`pctTextColor` (sin tipo) siguen
para el Inicio y los totales, que solo agregan gastos.

#### Segunda vuelta: faltaban los otros dos rojos (mismo dia)

Con eso arreglado Rene mando la tabla completa: "lo sigo viendo en rojo". El
cambio de arriba solo tocaba el % y la celda de saldo; el rojo que le molestaba
salia de otros dos lugares.

1. `montoTipoColor()` pintaba de rojo **todo** monto de una linea de Gasto,
   pasara lo que pasara: `Super` al 35 % se veia igual que una linea al 204 %.
   Era una convencion de "dinero que sale", pero le quitaba el significado al
   rojo justo en la columna de al lado.
2. `pctTextColor` ponia rojo desde 90 %, asi que una linea **cubierta exacta**
   (una deuda fija pagada al peso: 100 %, restante $0.00) gritaba igual que una
   excedida. Era literal lo que Rene habia pedido desde el principio: "solo es
   bueno saber q ya se cerro".

Decisiones de Rene: **azul** para los dos, el mismo azul para Gasto y Ahorro, y
la celda de una linea cubierta dice **"Cubierta $0.00"**.

| Estado de la linea | Color |
|---|---|
| Gasto excedido (mas de 100 %) | rojo, "Excedido" |
| Gasto cubierto exacto (restante $0.00) | azul, "Cubierta" |
| Gasto apretado (70 a 100 %) | ambar |
| Gasto holgado (hasta 70 %) | verde, "Restante" |
| Montos Presupuestado y Real | azul en Gasto y Ahorro, verde en Ingreso |

El umbral del rojo subio de **90 % a 100 %**: estar al 95 % todavia tiene
margen, y para eso esta el ambar. Como `pctColor`/`pctTextColor` las comparten
el Inicio y los totales, la escala nueva aplica ahi tambien.

**"Cubierta" se decide con el porcentaje que SE LEE, no con el crudo**
(`esCubierta`): la pantalla imprime `pct.toFixed(0)`, que muestra "100%" desde
99.5, asi que el color corta en 99.5. Sin eso, dos filas que dicen "100%"
saldrian de distinto color sin nada visible que lo explique. Por el otro lado,
100.4 tambien se lee "100%" pero SI se paso, y ahi el rojo es correcto.
`saldoLinea` usa la misma idea con medio centavo de tolerancia, el corte con el
que `excedido` ya viene redondeado.

Lo que **no** se toco: `src/app/deudas/page.tsx` tiene su propio `pctColor`
local, donde el porcentaje es lo pagado de una deuda y mas es mejor.

**La etiqueta va a la vista en las tarjetas de movil**, no solo en el `title`:
el color solo no distingue "me pase en un gasto" de "entro de mas", y no le
sirve a quien no distingue colores.

**Ajustar vigente, Ajustar al real y Cancelar linea valen para cualquier tipo
de linea.** Antes `esGastoAbierta` las escondia en Ingreso y Ahorro, asi que el
detalle de un ingreso no tenia una sola accion; ninguna de las dos rutas
(`PUT /api/presupuestos/[id]` y `/resolver`) filtra por tipo, el candado era
solo de interfaz. **El traspaso si sigue siendo solo de Gasto**: mueve
presupuesto entre lineas de gasto y valida que la donante no quede por debajo
de lo ya gastado; el "restante" de un ingreso es dinero que todavia no llega,
no saldo libre que se pueda prestar.

Pruebas: `scripts/test-presupuesto-colores.js`.

### TELEGRAM_WEBHOOK_SECRET

Sin esta variable, `POST /telegram/webhook` acepta peticiones de cualquiera. El repo es publico, asi que la ruta esta a la vista en el codigo y el hostname es el nombre del servicio.

Lo unico que hoy detiene a un atacante es la lista blanca: el update falso tendria que traer un `chat.id` que este en `TELEGRAM_ALLOWED_CHAT_IDS`. Eso protege por oscuridad, no por diseño. Ojo con el alcance real: como el bot responde al `chat_id` del update y ese id tiene que estar autorizado, **cualquier respuesta cae en los chats del dueño, no en los del atacante**. El riesgo es contaminacion de datos (gastos falsos), no fuga de informacion.

**Formato**: Telegram solo acepta `A-Z a-z 0-9 _ -`, de 1 a 256 caracteres. Un secreto con otros caracteres hace que `setWebhook` lo rechace, y entonces el servicio arranca exigiendo un secreto que Telegram nunca acepto: 403 a todos los updates. `openssl rand -hex 32` sirve.

**Como se pone**, los dos pasos en la misma sentada:

1. `TELEGRAM_WEBHOOK_SECRET` en el Environment del servicio en Render. Al guardar reinicia, y el arranque le manda el secreto a Telegram via `setWebhook`.
2. El **mismo valor** como secret de Actions en GitHub, para el watchdog.

Confirmacion en el log de arranque: `Telegram webhook registered: ... (secret=yes)`.

Si algo sale mal, la salida de emergencia es borrar la variable en Render y reiniciar: el handler solo exige el header cuando la variable existe (`if (expectedSecret && ...)`), asi que sin ella todo vuelve a funcionar.

**Por que los dos pasos van juntos**: el watchdog repara el webhook llamando `setWebhook`, y solo incluye `secret_token` si el tiene el secreto. Un `setWebhook` sin ese campo **borra** el secreto guardado en Telegram, y entonces el app lo seguiria exigiendo y contestaria 403 a todo. Con el servicio configurado y GitHub sin configurar, una "reparacion" dejaria al bot mudo.

Eso ya no puede pasar: `evaluate()` en `src/telegramHealth.js` anula la reparacion y emite `WATCHDOG_SECRET_MISSING` cuando `/telegram/status` reporta `secretConfigured: true` y el watchdog no tiene el secreto. La regla general que vale la pena conservar: **una reparacion automatica nunca debe poder dejar el sistema peor de como estaba**; ante la duda, avisa y no toques.

### Prisma 7 en Render — Lecciones aprendidas

- Prisma 7 valida `env("DATABASE_URL")` incluso durante `prisma generate` si está en el schema o en `prisma.config.ts`. Sin la variable, el build/runtime explota.
- Con driver adapter (`PrismaPg`), el datasource **no necesita `url`** en `schema.prisma`. La conexión la maneja el pool directamente desde `process.env.DATABASE_URL`.
- `prisma generate` se ejecuta dentro de `src/index.js` al arrancar (antes de los requires de Prisma), porque Render no preserva `node_modules/.prisma` entre build y runtime.
- `prisma migrate deploy` también corre en startup del bot y del dashboard.
- `postinstall: "prisma generate"` falla en build porque `DATABASE_URL` no está disponible en la fase de build de Render. No usar postinstall para generate.
- Build tools (`tailwindcss`, `@tailwindcss/postcss`, `typescript`, `prisma`) deben estar en `dependencies` (no `devDependencies`) en el dashboard, porque Render instala con `NODE_ENV=production`.

### Pendientes de producción

| Tarea | Prioridad | Detalle |
|-------|-----------|---------|
| Verificar el `DATABASE_URL` de los tres servicios | Alta | El 2026-10-26 el bot dejo de registrar gastos de WhatsApp y el dashboard quedo en 503. La causa mas probable: los servicios no lograban autenticarse contra `gastos-db`. Compara el `DATABASE_URL` de `gastos-bot`, `milo-telegram-bot` y `gastos-dashboard` contra la conexion actual de la base, y verifica que la contrasena no se haya rotado sin actualizar el Environment. |
| Configurar tokens WhatsApp en gastos-bot | Alta | `META_VERIFY_TOKEN`, `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID` en Render Environment. `META_VERIFY_TOKEN` ya esta puesto (el challenge responde), pero los otros dos no se pueden verificar desde fuera: si faltan, el gasto se guarda y no hay confirmacion. |
| Migrar datos históricos a producción | Media | 239 transacciones + presupuestos + liquidez del Excel |
| Rotar contraseña de gastos-db | Media | Credencial expuesta en chat — gastos-db → Settings → Reset Password. Al rotarla, actualiza el `DATABASE_URL` de los TRES servicios en el mismo movimiento: si no, el bot se queda mudo sin avisar. |
| Configurar `MILO_SERVICE_TOKEN` | Alta (al desplegar el agente con acciones) | El mismo valor en `gastos-bot`, `milo-telegram-bot` y `gastos-dashboard`. Sin el, Milo propone los cambios pero el boton Confirmar contesta "Falta MILO_SERVICE_TOKEN". Ver "Milo puede actuar". |
| Agregar `TELEGRAM_WEBHOOK_SECRET` a los secrets de Actions | Media | Hoy esta vacio. El watchdog repara el webhook con `setWebhook`, y un `setWebhook` sin `secret_token` BORRA el secreto guardado en Telegram: el servicio seguiria exigiendolo y contestaria 403 a todo. |

### El bot no puede quedarse mudo otra vez (regla del 2026-10-26)

El 2026-10-26 el bot dejo de registrar gastos de WhatsApp sin dar ninguna señal: ni
read receipt, ni reaccion, ni confirmacion. Tres cosas se rompieron a la vez y
ninguna era visible desde afuera:

1. **El primer query del flujo esta fuera de todo try/catch interno.** Es
   `db.findUserByPhone()`, en `src/index.js`. Si la base no responde, el error
   subia al catch externo, que solo logueaba. Ahora hay un catch propio que
   avisa al usuario de que su mensaje NO quedo guardado, y el `WEBHOOK_MESSAGE_FAILED`
   queda en el log.
2. **`GET /health` no consultaba Postgres.** Decía "ok" con la base caida, y el
   watchdog se veía verde con el sistema roto. Ahora `/health` hace
   `SELECT 1` y devuelve `database: { ok, error }`. Sigue respondiendo 200 a
   proposito: si devolviera 503, Render reiniciaria el servicio en bucle sin
   arreglar nada, porque el problema no es del proceso sino de la base.
3. **El watchdog era ciego a la base.** Solo miraba la API de Telegram,
   `/health` y `/telegram/status`. Ahora lee el cuerpo de `/health` y levanta
   `DATABASE_UNREACHABLE` cuando la base no responde, asi que avisa por Telegram
   en vez de quedarse callado.
La regla que sale de ahi: **un health check que no consulta la base no puede ver
caer la base**, y **un error que nadie ve es un error que no se arregla**.

### Milo: un solo modelo, DeepSeek (2026-11-04)

Entre el 2 y el 4 de noviembre Milo fallo 4 de 7 preguntas con "No pude contestar". En todas habia elegido la herramienta correcta y ya tenia los datos; DeepSeek devolvio vacio al redactar y el respaldo, Gemini, fallaba con 404 porque Google retiro el modelo. Nadie lo vio en dias.

Decision del dueño: **DeepSeek es el unico modelo.** Se borraron `src/gemini.js`, `src/media.js` y `@google/generative-ai`. En WhatsApp, una foto, un audio o un documento recibe "Por ahora solo entiendo texto".

Lo que evita que se repita:

- `src/deepseek.js` registra `DEEPSEEK_VACIO finish_reason=... tokens=...` cuando el contenido viene vacio, para distinguir un corte por `max_tokens` de un vacio del modo JSON.
- El agente (`src/financeAgent.js`) pide 2000 tokens (antes 900) y reintenta **una** vez si viene vacio o cortado, pidiendo una respuesta mas corta.
- **Red de seguridad**: si la IA falla despues de traer datos, contesta con la plantilla del ultimo resultado bueno (`src/plantillasMilo.js`). En `TELEGRAM_QA` sale como ruta `agente-plantilla`. "No pude contestar" queda solo para cuando no hay ningun dato.
- `/health` trae `ai: { ok, error, modelo, revisadoEn }` (un `GET /models` a DeepSeek con cache de 10 min) y el watchdog avisa al chat con `AI_PROVIDER_DOWN`.

### Milo: Claude Sonnet 5.5 primero, DeepSeek de respaldo (2026-11-13)

Decision del dueño: el **agente** (`src/financeAgent.js`) usa **Claude Sonnet 5.5** como modelo principal y **DeepSeek como respaldo**. Reemplaza "DeepSeek es el unico modelo" solo para el agente: el clasificador de mensajes ambiguos (`aiRouter.classify`, en `src/deepseek.js`) sigue en DeepSeek. Motivo: con las acciones confirmadas el agente ya no solo contesta, tambien propone cambios, y ahi importa mas que elija bien el movimiento y la herramienta que ahorrar centavos.

- `src/claude.js` tiene el mismo contrato que `deepseek.completeDetallado` (`{ content, finishReason, tokens, error }`, nunca lanza). El agente no sabe cual contesto.
- **Respaldo**: si Claude falla con error (llave invalida, limite de uso, caida, rechazo de seguridad), el mismo paso se pide a DeepSeek y el resto de esa respuesta sigue con DeepSeek. Un vacio o un corte NO cambia de proveedor: usa el reintento "mas corto" de siempre. En los logs: `FINANCE_AGENT_RESPALDO`.
- **Sin `ANTHROPIC_API_KEY` todo funciona como antes** (solo DeepSeek). Quitar la variable es la salida de emergencia.
- Sonnet 5.5 rechaza con 400 `thinking: {type: "disabled"}` y `temperature`/`top_p`: no se mandan. Se usa el razonamiento adaptativo; desde el 2026-11-30 el agente pide `effort` `medium` (`CLAUDE_EFFORT_AGENTE`) porque con `low` se saltaba el razonamiento justo al planear. A `max_tokens` se le suma una holgura (2000 con `low`, 5000 con mas esfuerzo) porque el razonamiento cuenta contra ese tope. La respuesta se lee por tipo de bloque: puede empezar con un bloque `thinking` vacio.
- Ante un rechazo de los filtros de seguridad, la API reintenta sola en otro modelo (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`).
- Cache del prefijo (`cache_control` automatico): cada paso del agente reenvia el mismo system con las herramientas. `CLAUDE_USO` en los logs trae entrada, lecturas y escrituras de cache y salida por llamada, para medir el costo real.
- Pruebas: `scripts/test-claude.js` (sin red).

| Variable | Donde | Default |
|---|---|---|
| `ANTHROPIC_API_KEY` | `gastos-bot` y `milo-telegram-bot` | sin ella, solo DeepSeek |
| `CLAUDE_MODEL` | opcional | `claude-sonnet-5-5` |
| `CLAUDE_EFFORT` | opcional | `low` (para quien llame sin decir esfuerzo; el agente manda el suyo, `CLAUDE_EFFORT_AGENTE`, default `medium`) |

Pendiente conocido: `/health` y el watchdog solo revisan a DeepSeek (`AI_PROVIDER_DOWN`). Una llave de Anthropic invalida no se ve ahi; se ve en `FINANCE_AGENT_RESPALDO` y `CLAUDE_ERROR` en los logs, y Milo sigue contestando con DeepSeek.

## Stack Oficial

- **Next.js** full-stack
- **PostgreSQL** como fuente oficial
- **Prisma** para migrations/schema
- **Tailwind CSS** + **shadcn/ui** para frontend
- **WhatsApp Cloud API** para bot
- **Google Sheets API** solo como integración secundaria
- **Capacitor** para iOS App Store wrapper

## Reglas De Código

- **Nunca hacer merge ni push directo a `main`.** Todo cambio va en una rama aparte y se abre un Pull Request; el merge lo hace Rene. Aplica tambien a hotfixes urgentes y a cambios que solo tocan documentacion. Un push a `main` es un despliegue a produccion (ver "Configuración crítica de Render").
- No usar emojis en archivos `.md` del proyecto salvo que el usuario lo pida explícitamente.
- Seguir el DDL y modelo de datos establecido en `ddl_plan.md` y `DEVELOPMENT_POLICY.md`.
- Validar cambios contra datos reales del Excel `milo_tracker_v6.xlsm` cuando se trabaje en migración.
- No crear dashboard sin antes cerrar el modelo de datos.
- Todo debe ser robusto, no un prototipo.
- No usar Google Sheets como fuente principal en la app final.
