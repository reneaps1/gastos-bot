# Política De Desarrollo - Milo Gastos App

Este documento define la dirección técnica y funcional del proyecto. Debe leerse antes de iniciar cualquier cambio relevante en el sistema.

## Objetivo

Convertir el sistema actual de control de gastos, basado en Excel + Google Sheets + bot de WhatsApp, en una aplicación robusta con:

- Base de datos relacional sólida.
- Dashboard web.
- Administración de gastos, ingresos, presupuestos, deudas y liquidez.
- Integración con WhatsApp.
- Migración ordenada desde Excel y Google Sheets.
- Reglas claras para mantener consistencia financiera.

## Estado Actual

El proyecto actual contiene:

- Bot Node.js/Express.
- Webhook de WhatsApp usando Meta API.
- Registro de gastos en Google Sheets.
- Parser básico de mensajes.
- Analytics simples desde Google Sheets.
- Archivo Excel `milo_tracker_v6.xlsm` con lógica financiera avanzada.
- Documento inicial `ddl_plan.md`.

El bot actualmente escribe en `Sheet1!A:K`.

Columnas actuales aproximadas:

- Timestamp
- Usuario
- Monto
- Descripción
- Categoría
- Forma de pago
- Tipo
- Clasificación
- Quincena
- Estatus
- Fecha

## Problema Principal Actual

Google Sheets funciona como prototipo, pero no como fuente robusta de verdad.

Problemas detectados:

- No hay base de datos formal.
- No hay constraints.
- No hay relaciones entre entidades.
- No hay migraciones.
- No hay frontend.
- No hay autenticación real.
- No hay API interna estable.
- No hay tests.
- El cálculo de quincena del bot no coincide con el Excel.
- El bot genera quincenas como `Q11`, mientras el Excel usa secuencia financiera como `Q25`, `Q26`, `Q27`, `Q28`.

## Principio Rector

La fuente oficial del sistema debe ser PostgreSQL.

Google Sheets puede seguir existiendo como:

- Respaldo.
- Exportación.
- Vista auxiliar.
- Herramienta temporal durante transición.

Pero no debe ser la fuente principal de verdad para el sistema final.

## Arquitectura Objetivo

Flujo objetivo:

```text
WhatsApp Bot
     ↓
Backend/API
     ↓
PostgreSQL
     ↓
Dashboard Web
```

Componentes objetivo:

- Aplicación web.
- API interna.
- Base PostgreSQL.
- Bot de WhatsApp.
- Importador desde Excel.
- Importador/exportador Google Sheets.
- Dashboard financiero.
- Panel administrativo.

## Stack Recomendado

Stack preferido:

- Next.js
- PostgreSQL
- Prisma
- Tailwind CSS
- shadcn/ui
- WhatsApp Cloud API
- Google Sheets API como integración secundaria

Alternativa aceptable:

- Express backend existente
- PostgreSQL
- Prisma o Drizzle
- Frontend React/Vite separado

La recomendación oficial es usar Next.js full-stack para reducir complejidad inicial.

## Fases Del Proyecto

### Fase 0: Alinear Reglas Del Negocio

Explicación simple:

Antes de construir la app, se define qué significa cada cosa. Es como acordar las reglas del juego.

Objetivos:

- Definir cómo funcionan las quincenas.
- Confirmar secuencia oficial: `Q25`, `Q26`, `Q27`, etc.
- Confirmar categorías oficiales.
- Confirmar usuarios del sistema.
- Decidir si Google Sheets queda como respaldo.
- Decidir si Excel será fuente histórica inicial.
- Documentar reglas de negocio.

Entregables:

- Reglas oficiales de quincenas.
- Catálogo oficial de categorías.
- Catálogo inicial de usuarios.
- Decisión sobre Sheets.
- Decisión sobre Excel histórico.

### Reglas Oficiales De Quincenas (Fase 0 - Cerrado; gestión Fase 10 - autoservicio)

Las quincenas son secuenciales y siguen la numeración del Excel: `Q23`, `Q24`, `Q25`, en adelante hasta `Q42` (y continúa). La numeración no se reinicia por mes ni por año.

Cada quincena tiene un rango de fechas definido. El origen histórico de la tabla de abajo es la hoja `semanas` del Excel `milo_tracker_v6.xlsm`, pero **la fuente de verdad operativa hoy es la tabla `quincenas` en Postgres**, editable desde el dashboard en Configuración → Períodos de pago (agregar/editar/borrar periodos, con validación de traslapes). El bot de WhatsApp lee esa tabla en vivo (con una caché de 2 minutos, ver `src/quincenas.js`) — ya no depende de un arreglo fijo en el código ni de un despliegue para reflejar correcciones. `prisma/seed.js` y este documento solo reflejan el estado inicial/histórico, no requieren estar sincronizados con la tabla en producción.

Cada periodo tiene además un campo `tipo` (`QUINCENAL`/`SEMANAL`/`MENSUAL`), y existe un ajuste global `Configuracion.frecuenciaPagoDefault` (mismo módulo de Configuración) que solo controla qué cadencia se sugiere al agregar un periodo nuevo — no cambia el comportamiento de los periodos ya creados ni recalcula nada retroactivamente.

| Quincena | Inicio     | Fin        | Origen |
|----------|------------|------------|--------|
| Q23      | 2026-03-01 | 2026-03-29 | Histórica, inferida de la hoja `Captura` |
| Q24      | 2026-03-30 | 2026-04-14 | Histórica, inferida de la hoja `Captura` |
| Q25      | 2026-04-15 | 2026-04-29 | Oficial, hoja `semanas` |
| Q26      | 2026-04-30 | 2026-05-13 | Oficial, hoja `semanas` |
| Q27      | 2026-05-15 | 2026-05-28 | Oficial, hoja `semanas` |
| Q28      | 2026-05-29 | 2026-06-14 | Oficial, hoja `semanas` |
| Q29      | 2026-06-15 | 2026-06-29 | Oficial, hoja `semanas` |
| Q30      | 2026-06-30 | 2026-07-14 | Oficial, hoja `semanas` |
| Q31      | 2026-07-15 | 2026-07-29 | Oficial, hoja `semanas` |
| Q32      | 2026-07-30 | 2026-08-13 | Oficial, hoja `semanas` |
| Q33      | 2026-08-14 | 2026-08-31 | Último día hábil del mes (regla, desde Q33) |
| Q34      | 2026-09-01 | 2026-09-14 | Oficial, hoja `semanas` |
| Q35      | 2026-09-15 | 2026-09-30 | Último día hábil del mes (regla) |
| Q36      | 2026-10-01 | 2026-10-14 | Oficial, hoja `semanas` |
| Q37      | 2026-10-15 | 2026-10-30 | Último día hábil del mes (regla) |
| Q38      | 2026-10-31 | 2026-11-12 | Proyectada, validar contra nómina |
| Q39      | 2026-11-13 | 2026-11-30 | Último día hábil del mes (regla) |
| Q40      | 2026-12-01 | 2026-12-14 | Proyectada, validar contra nómina |
| Q41      | 2026-12-15 | 2026-12-31 | Último día hábil del mes (regla) |
| Q42      | 2027-01-01 | 2027-01-14 | Proyectada, validar contra nómina |

Reglas:

- Los cierres de mediados de mes nunca se calculan con fórmulas de calendario: se resuelven buscando la fecha en la tabla de rangos, derivados del día de pago real.
- **Excepción, vigente desde Q33:** los cierres que caen en fin de mes sí se calculan con fórmula — el último día hábil del mes (se salta sábado/domingo, sin calendario de festivos). Las quincenas ya cerradas antes de Q33 (Q23-Q31) no se recalculan retroactivamente.
- Los rangos siguen días reales de pago, por lo que pueden existir fechas que no pertenecen a ninguna quincena (ejemplo: 2026-05-14, entre `Q26` y `Q27`).
- Si una fecha no cae en ninguna quincena conocida, el sistema reporta `Sin quincena`. Antes esto requería agregar filas por código/migración; ahora se corrige agregando el periodo faltante desde Configuración → Períodos de pago, sin despliegue.
- Las quincenas proyectadas (`Q37` a `Q42`) deben confirmarse contra las fechas reales de pago antes de usarse en migración o presupuesto.
- La tabla `quincenas` no tiene fin fijo: hay que seguir agregando periodos conforme se acerque la última fecha cargada (antes esto vivía solo en `src/quincenas.js`, ahora se hace desde la UI).

### Catálogo Oficial de Categorías (Fase 0 - Cerrado)

Las categorías del sistema son las del Excel `milo_tracker_v6.xlsm`. No usar categorías externas.

| Categoría     | Tipo     | Clasificación | Ejemplos                                              |
|---------------|----------|---------------|--------------------------------------------------------|
| Hogar         | Gasto    | Fijo          | Renta, Agua, Luz, Gas, Internet                       |
| Salud         | Gasto    | Fijo          | Medicamentos, Terapia, Pediatra, Gine, Tradea         |
| Familia       | Gasto    | Variable      | Super, Pañales, Niñera, Guardería, Croquetas, Fórmula |
| Transporte    | Gasto    | Variable      | Gasolina, Gas auto, Casetas, Control vehicular         |
| Suscripciones | Gasto    | Fijo          | Netflix, Spotify, Disney+, YouTube, ChatGPT, Claude   |
| Deudas        | Gasto    | Fijo          | Préstamos, Coppel, Tanda, Kueski, Pago truck          |
| Personal      | Gasto    | Variable      | Diversión, Yoga, GYM, Audífonos, Educación, Ropa      |
| Ingresos      | Ingreso  | NULL          | Salario, Vales, Bono, Prima, Anticipo                  |
| Ahorro        | Ahorro   | NULL          | Fondo emergencia, Meta vacaciones, Ahorro pareja       |

Reglas:
- No existe "Otros" como categoría. Todo debe clasificarse en una de estas 9.
- "Comida" y "Super" van en **Familia**.
- "Diversion", "Ropa" y "Educación" van en **Personal**.
- "Audífonos", "Fórmula Leo", "Medicina Mariana" van en **Personal**.
- "Coppel", "Abono deuda", "Pago truck" van en **Deudas**.

### Usuarios Del Sistema (Fase 0 - Cerrado)

| Usuario  | Rol      | WhatsApp                  |
|----------|----------|---------------------------|
| Rene     | Admin    | Se identifica por número  |
| Mariana  | Usuario  | Se identifica por número  |

Reglas:
- Cada usuario tiene su propio registro en tabla `users`.
- El bot identifica al usuario por el número de WhatsApp (`message.from`).
- Si el número no está en la DB, se usa el nombre del perfil de WhatsApp.
- Si no hay nombre de perfil, se usa 'Rene' como fallback.
- Las transacciones se asocian a un usuario via `user_id` FK.
- El campo `quien` de texto plano se reemplaza por `user_id` FK.

### Rol De Google Sheets (Fase 0 - Cerrado)

Decisión: **Google Sheets queda como respaldo/export, no como fuente principal.**

Reglas:
- PostgreSQL es la fuente oficial de verdad.
- Google Sheets puede seguir recibiendo datos como backup mientras se migra a DB.
- Se puede deshabilitar Sheets con `GOOGLE_SHEETS_ENABLED=false` en `.env`.
- Una vez que la DB esté operativa, Sheets se usa solo para exportación histórica.
- El bot puede seguir escribiendo a Sheets opcionalmente durante la transición.

Flujo transitorio:
```text
WhatsApp → Bot → PostgreSQL (fuente oficial)
                     ↓
              Google Sheets (backup opcional)
```

Flujo final:
```text
WhatsApp → Bot → PostgreSQL
Web/Dashboard → PostgreSQL
```

### Fuente Historica - Excel (Fase 0 - Cerrado)

Decisión: **Migrar TODO desde `Captura`. Excel queda como referencia historica.**

| Hoja | Filas | Acción | Razón |
|------|-------|--------|-------|
| Captura | 1,056 | **MIGRAR** | Ledger principal con "Quien" |
| Registro | 487 | **NO MIGRAR** | Subconjunto de Captura sin "Quien" |
| Presupuesto | 503 | **MIGRAR** | Metas por quincena |
| Liquidez | 40 | **MIGRAR** | Snapshots de caja |
| Deudas v2 | 7 | **MIGRAR** | Acreedores activos |
| Semanas | 16 | **MIGRAR** | Calendario de quincenas |
| Categorias | 9 | **NO MIGRAR** | Ya está en seeds del DDL |
| Dashboard | - | **NO MIGRAR** | Vista calculada |
| Pivot Table 1 | - | **NO MIGRAR** | Vista calculada |

Reglas de migración:
- Fuente oficial de transacciones: hoja `Captura` (tiene columna "Quien").
- `Registro` se descarta como fuente (es un subconjunto duplicado).
- Migrar desde Q23 hasta la última quincena con datos reales.
- Q31 en adelante son proyecciones: migrar solo si tienen datos reales.
- Validar totales contra el Excel después de migrar.
- Excel queda como referencia histórica, no se edita ni usa para operar.

Flujo de migración:
```text
Excel Captura → Script de importación → PostgreSQL transacciones
Excel Presupuesto → Script de importación → PostgreSQL presupuestos
Excel Liquidez → Script de importación → PostgreSQL liquidez_snapshots
Excel Deudas v2 → Script de importación → PostgreSQL deudas
Excel Semanas → Script de importación → PostgreSQL quincenas
```

### Fase 1: DDL Final Y Base De Datos

Explicación simple:

Aquí se diseña la estructura donde vivirá la información. Es convertir el Excel en una base ordenada y protegida.

Objetivos:

- Revisar y mejorar `ddl_plan.md`.
- Diseñar modelo final PostgreSQL.
- Crear tablas principales.
- Crear relaciones y constraints.
- Crear vistas para dashboard.
- Preparar migraciones.

Tablas base recomendadas:

- `users`
- `households`
- `quincenas`
- `categorias`
- `conceptos`
- `metodos_pago`
- `cuentas`
- `transacciones`
- `presupuestos`
- `deudas`
- `deuda_abonos`
- `liquidez_snapshots`
- `whatsapp_messages`
- `import_batches`
- `audit_log`

Entregables:

- DDL final.
- Migración inicial.
- Seeds iniciales.
- Vistas SQL para dashboard.

### Fase 2: Setup Técnico De La App

Explicación simple:

Aquí se monta la base técnica de la aplicación web.

Objetivos:

- Crear estructura de app.
- Configurar PostgreSQL.
- Configurar Prisma.
- Configurar variables de entorno.
- Crear migraciones.
- Mantener bot actual operativo mientras se migra.

Entregables:

- Proyecto listo para app web.
- DB conectada.
- Migraciones funcionando.
- Scripts básicos de desarrollo.

### Fase 3: Migración De Datos

Explicación simple:

Aquí se pasan los datos actuales del Excel y Google Sheets al nuevo sistema.

Fuentes:

- `milo_tracker_v6.xlsm`
- Google Sheets actual

Hojas importantes del Excel:

- `Captura`
- `Registro`
- `Presupuesto`
- `Liquidez`
- `Deudas v2`
- `Categorias`
- `semanas`

Objetivos:

- Importar historial.
- Normalizar categorías.
- Normalizar conceptos.
- Corregir quincenas.
- Detectar registros inválidos.
- Validar totales contra Excel.

Validaciones iniciales:

- Q24 ingresos, gastos y balance.
- Q25 ingresos, gastos y balance.
- Estado de deudas contra `Deudas v2`.
- Presupuesto vs gastado por quincena.

Entregables:

- Script de importación.
- Reporte de migración.
- Lista de registros problemáticos.
- Datos históricos en PostgreSQL.

### Fase 4: Refactor Del Bot

Explicación simple:

El bot dejará de guardar en Google Sheets como fuente principal y empezará a guardar en la base real.

Objetivos:

- Separar lógica del bot.
- Corregir cálculo de quincena.
- Guardar mensajes recibidos.
- Guardar transacciones en PostgreSQL.
- Mantener export opcional a Sheets.
- Mejorar parser.
- Asociar movimientos a usuario, categoría, concepto y método de pago.
- Cada gasto puede llevar la cuenta de la que salio (`transacciones.cuenta_id`) o la tarjeta con la que se pago (`credito_id`), nunca las dos. En Telegram, si no se declara y no hay una cuenta habitual clara, Milo pregunta con botones; el gasto se guarda siempre. El saldo estimado por cuenta es una referencia frente al corte capturado, no un saldo automatico.
- Un ingreso lleva la cuenta a la que llego (nunca una tarjeta) y el Ahorro no lleva cuenta. El saldo de una cuenta se calcula como ultimo corte + ingresos - gastos Pagados con esa cuenta desde el corte (pagina Saldos y `get_balances` de Milo). Traspasos, retiros y pagos de tarjeta no se rastrean: el siguiente corte corrige.

Módulos recomendados:

- `whatsapp`
- `parser`
- `classifier`
- `transactions`
- `analytics`
- `sheets-export`
- `database`

Entregables:

- Bot conectado a DB.
- Registro confiable de transacciones.
- Historial de mensajes WhatsApp.
- Sheets opcional como backup/export.

### Fase 5: API Interna

Explicación simple:

Aquí se crean los conectores que usará el dashboard para leer y modificar datos.

Endpoints objetivo:

- Dashboard quincenal.
- Transacciones.
- Presupuestos.
- Categorías.
- Conceptos.
- Deudas.
- Liquidez.
- Usuarios.
- Métodos de pago.
- Cuentas.

Filtros requeridos:

- Quincena.
- Fecha.
- Categoría.
- Usuario.
- Tipo.
- Estatus.
- Método de pago.

Entregables:

- API interna estable.
- Validaciones.
- Manejo de errores.
- Queries listas para frontend.

### Fase 6: Dashboard MVP

Explicación simple:

Aquí se crea la primera versión web de lo que hoy ves en Excel.

Debe mostrar:

- Ingresos de quincena.
- Presupuesto total.
- Gastado real.
- Pendiente por pagar.
- Líquido real.
- Margen.
- Semáforo financiero.
- Avance por concepto.
- Lista de gastos pendientes.
- Últimos movimientos.
- Gastos por categoría.
- Selector de quincena.

Requisitos:

- Responsive desktop/mobile.
- Visualmente claro.
- Basado en la lógica real del Excel.
- Sin inventar métricas que no estén validadas.

Entregables:

- Dashboard funcional.
- Vista por quincena.
- KPIs principales.
- Gráficas básicas.

### Fase 7: Administración

Explicación simple:

Aquí se reemplaza la edición manual del Excel por pantallas web.

Pantallas objetivo:

- Transacciones.
- Presupuesto por quincena.
- Conceptos recurrentes.
- Categorías.
- Deudas.
- Liquidez.
- Usuarios.
- Corrección de movimientos del bot.

Acciones necesarias:

- Crear.
- Editar.
- Eliminar.
- Filtrar.
- Validar.
- Auditar cambios importantes.

Entregables:

- Panel administrativo.
- CRUD de entidades principales.
- Corrección manual de registros.
- Menor dependencia del Excel.

### Fase 8: Inteligencia Y Automatización

Explicación simple:

Aquí el sistema empieza a ayudar activamente, no solo a guardar información.

Objetivos:

- Alertas por WhatsApp.
- Proyección de cierre de quincena.
- Comparativo contra quincenas anteriores.
- Reglas automáticas de categorización.
- Sugerencias de corrección.
- Detección de sobregiros.
- Detección de gastos recurrentes.
- Exportaciones a Excel/Sheets.

Ejemplos:

- "Vas pasado en Diversión."
- "Falta pagar Guardería."
- "Tu margen real bajó de $1,000."
- "Este gasto parece Super, ¿lo confirmo?"
- "Proyección: cerrarías la quincena en negativo."

Entregables:

- Sistema de alertas.
- Reglas automáticas.
- Resúmenes inteligentes.
- Bot más útil.
- Milo agente con acciones confirmadas (2026-11-13): desde Telegram el agente propone cualquier cambio (movimientos, presupuesto, deudas y créditos, liquidez, configuración) y solo se aplica con el botón Confirmar, usando la API del dashboard como única implementación y dejando rastro en `audit_log`. Ver "Milo puede actuar" en `AGENTS.md`.
- Milo agente de verdad (2026-11-30): ante una meta ("deja lista la Q40") investiga, decide y propone el plan completo, que se confirma con un solo botón; aplicado el plan verifica y continúa, y toma la iniciativa al cambiar de quincena, al quedar un cierre pendiente o al acabarse los periodos cargados. Ver "Milo es un agente" en `AGENTS.md`.

### Créditos Y Deudas (Fase 8 - Decisión)

El módulo actual de Deudas evoluciona a **Créditos y Deudas**. Una deuda, tarjeta, préstamo, crédito de tienda, MSI o línea informal se modela como una obligación financiera futura.

Reglas:
- No todo gasto con crédito debe clasificarse como `Deudas`. La categoría debe conservar el origen real del consumo: `Familia`, `Transporte`, `Salud`, etc.
- `Deudas` queda para préstamos o deudas puras cuyo origen no se categoriza como consumo operativo.
- Un gasto con crédito separa dos fechas: fecha de consumo y fecha de impacto financiero.
- `transacciones.fecha` representa la fecha real de consumo.
- `transacciones.quincena_consumo_id` representa la quincena donde ocurrió el consumo.
- `transacciones.quincena_id` sigue representando la quincena de impacto para reportes actuales.
- Los pagos futuros de créditos se registran en `credito_pagos`, ligados a `quincenas`, `categorias` y opcionalmente `presupuesto`.
- El pago de un crédito no debe duplicar el gasto. Debe marcar pagos programados como pagados y, si se requiere, afectar liquidez sin crear otro gasto presupuestal.
- La ejecución de presupuesto debe sumar gastos directos sin crédito más pagos de crédito programados para la quincena.
- El consumo de una quincena debe poder verse por separado usando `quincena_consumo_id`.

Tipos iniciales de crédito:
- `Tarjeta`
- `CreditoTienda`
- `Prestamo`
- `MSI`
- `LineaCredito`
- `Informal`
- `Otro`

### Fase 9: iOS App Store (Capacitor)

La app web de Milo Gastos se publicara en el App Store de iOS como una aplicacion nativa usando **Capacitor** (WebView nativo con plugins).

#### Enfoque

- Capacitor envuelve la web app existente en un WebView nativo de iOS.
- La web app apunta a la URL de produccion (`gastos-dashboard-tfxp.onrender.com`) para que las API routes de Next.js sigan funcionando sin cambios.
- Se agregan plugins nativos (Face ID, notificaciones, hapticos) para cumplir con los requisitos de Apple y mejorar la experiencia.
- No se modifica la arquitectura actual de la web app.

#### Fases del plan iOS

| Fase | Descripcion |
|------|-------------|
| 1 | Preparar la web app para el shell nativo (meta tags iOS, manifest, splash, iconos) |
| 2 | Integrar Capacior (instalar CLI, inicializar, agregar iOS) |
| 3 | Configurar proyecto nativo iOS en Xcode (bundle ID, iconos, splash, Info.plist) |
| 4 | Agregar plugins nativos (local-auth, push-notifications, haptics) |
| 5 | Crear scripts de build y automatizacion |
| 6 | App Store Connect (cuenta developer, metadata, capturas, subida, review) |
| 7 | Post-lanzamiento (deep links, widget iOS, mantenimiento) |

#### Plugins nativos

- `@capacitor/local-auth` — Face ID / Touch ID para proteger la app
- `@capacitor/push-notifications` — Alertas financieras nativas (Fase 8)
- `@capacitor/haptics` — Feedback tactil para mejor sensacion nativa

#### Archivos a crear/modificar

| Archivo | Accion |
|---------|--------|
| `dashboard/capacitor.config.ts` | Crear |
| `dashboard/public/manifest.json` | Crear |
| `dashboard/public/splash.png`, `splash-dark.png` | Crear |
| `dashboard/public/icon-{192,512,1024}.png` | Crear |
| `dashboard/src/app/layout.tsx` | Modificar (meta tags iOS) |
| `dashboard/package.json` | Modificar (scripts + plugins) |
| `dashboard/ios/` | Generado por `npx cap add ios` |

#### Requisitos externos

- Cuenta de desarrollador Apple ($99/año)
- Xcode 16+ (macOS requerido para build y subida)
- Politica de privacidad para la app

### Fase 11: Layer Milo (Asistente Multicanal)

Explicacion simple:

Aqui se construye una capa amigable encima de todo lo anterior: un asistente unico con el que se puede hablar por mensajes, por llamada de voz y eventualmente por video, con acceso real al sistema.

El diseno completo vive en **`FASE11_LAYER_MILO.md`** y debe leerse antes de escribir codigo de esta fase. Resumen de las decisiones cerradas:

- Un solo cerebro (`src/milo/`) compartido por todos los canales. WhatsApp, Telegram, voz y video son solo entradas y salidas.
- Se reusa y extiende `src/aiRouter.js` (DeepSeek primario, Gemini de respaldo). No se construye pipeline aparte.
- Acceso de lectura, escritura y acciones de gestion mediante tools tipadas. El dispatcher es el unico punto de escritura y siempre audita.
- Confirmacion configurable por usuario. Las acciones criticas siempre confirman y exigen PIN.
- Memoria persistente por usuario, con presupuesto de tokens acotado.
- Whitelist de numero mas PIN hablado. Aislamiento por `hogarId` inyectado por el dispatcher, nunca por el modelo.
- Proactividad con reglas puras y dedupe por ventana.

Bloqueantes que se resuelven antes de empezar (Fase 11.0): mergear la rama de Telegram, unificar los dos schemas de Prisma, aplicar `views.sql`, agregar auth minima al dashboard, configurar las claves de IA en produccion, introducir el modelo `Hogar` y validar la disponibilidad de WhatsApp Calling API.

## Orden Oficial De Ejecucion

El orden recomendado es:

1. Fase 0: Reglas oficiales.
2. Fase 1: DDL final.
3. Fase 2: Setup app + DB.
4. Fase 3: Migracion.
5. Fase 4: Bot conectado a DB.
6. Fase 5: API.
7. Fase 6: Dashboard MVP.
8. Fase 7: Administracion.
9. Fase 8: Automatizacion.
10. Fase 9: iOS App Store.
11. Fase 10: Autoservicio de configuracion.
12. Fase 11: Layer Milo (asistente multicanal).

## Reglas De Desarrollo

### No Construir Dashboard Sin Modelo

No se debe construir dashboard final antes de cerrar:

- Quincenas.
- Categorías.
- Conceptos.
- Transacciones.
- Presupuesto.
- Deudas.
- Liquidez.

Motivo:

Un dashboard sobre datos mal modelados muestra números incorrectos.

### PostgreSQL Es Fuente Oficial

Toda lógica robusta debe apuntar a PostgreSQL.

Google Sheets no debe ser usado como fuente definitiva en la app final.

### El Excel Es Referencia De Negocio

El Excel `milo_tracker_v6.xlsm` debe usarse como referencia funcional.

La app debe replicar primero la lógica importante del Excel antes de agregar funcionalidades nuevas.

### Migración Con Validación

Toda migración debe validar totales contra el Excel.

Validaciones mínimas:

- Ingresos por quincena.
- Gastos por quincena.
- Balance.
- Presupuesto vs pagado.
- Estado de deudas.
- Liquidez.

### Bot Y Dashboard Deben Compartir DB

El bot no debe tener una fuente de datos distinta al dashboard.

Toda transacción creada por WhatsApp debe verse en la app.

Toda corrección hecha en la app debe afectar analytics del bot.

### Cambios Financieros Deben Ser Auditables

Cambios importantes deben guardar auditoría:

- Transacciones editadas.
- Transacciones eliminadas.
- Presupuestos modificados.
- Deudas modificadas.
- Cortes de liquidez modificados.

## Riesgos Conocidos

- Quincenas mal calculadas. Mitigado: la tabla vive en Postgres y es editable desde Configuración → Períodos de pago sin despliegue; sigue existiendo el riesgo de que nadie agregue periodos nuevos a tiempo.
- Categorías inconsistentes entre Excel, bot y Sheets.
- Descripciones duplicadas o ambiguas.
- Deudas registradas solo por texto en notas.
- Sheets con registros inválidos como `#REF!`.
- Historial repartido entre Excel, Sheets y bot.
- Parser actual demasiado simple.
- Falta de autenticación para app web.
- Falta de pruebas automatizadas.
- **Deuda conocida: `calcularRealPorLinea` es ciega a la categoría.** Agrupa solo por `presupuesto_id` (`dashboard/src/lib/real-transacciones.ts`), mientras varios consumidores atribuyen ese `real` a la categoría de la **línea** y el gasto no presupuestado a la categoría de la **transacción**. Cuando las dos difieren, el reparto por categoría se desplaza; no hay doble conteo y los totales de quincena siguen cuadrando. El único número a nivel quincena que se degrada es `calcularFaltaPorPagar`, y solo cuando una línea llega al clamp `Math.max(montoEfectivo - real, 0)`. Medido por el check 21 de `scripts/audit-datos.sql`. Arreglarlo de raíz toca ~8 consumidores en un árbol sin tests; es un proyecto aparte, no un pendiente de la clasificación por línea.

## Decisiones Pendientes

Antes de implementar la app final se debe decidir:

1. ¿Google Sheets seguirá como backup o se elimina del flujo?
2. ¿La app será solo para una persona o multiusuario?
3. ¿Dónde se desplegará?
4. ¿Se usará Next.js full-stack o Express + frontend separado?
5. ¿Se importará todo el Excel o solo desde cierta fecha?
6. ¿Qué nombres oficiales tendrán las categorías?
7. ¿Qué nombres oficiales tendrán los usuarios?
8. ¿Cómo se manejarán gastos compartidos?
9. ¿Cómo se manejarán transferencias entre cuentas?
10. ¿Cómo se manejarán pagos parciales de deudas?

## Próximo Paso Recomendado

El siguiente paso oficial es ejecutar Fase 0 y Fase 1:

1. Corregir la definición de quincenas.
2. Cerrar catálogo oficial de categorías.
3. Cerrar modelo final de datos.
4. Convertir `ddl_plan.md` en migraciones reales.
5. Preparar migración desde Excel y Google Sheets.
