# Milo MCP - consultas y registro de gastos

Un nuevo canal para el agente financiero existente de Milo. No crea otra base,
otro agente, ni una copia de las reglas financieras. Se monta en el servicio bot
Node/Express existente y utiliza el SDK oficial MCP con Streamable HTTP (sin
sesiones del servidor). Los webhooks de WhatsApp y Telegram y el chat web
conservan su comportamiento. No requiere migraciones Prisma.

## Herramientas

| Nombre | Fuente |
| --- | --- |
| consultar_milo | financeAgent.answer en modo solo lectura |
| resumen_financiero | get_money_status |
| consultar_saldos | get_balances |
| consultar_presupuesto | get_budget_summary (presupuesto de gastos) |
| buscar_movimientos | search_transactions (hasta 25 filas) |
| consultar_pagos | get_upcoming_payments |
| consultar_creditos | list_credits |
| consultar_ahorros | list_savings |

Las consultas estructuradas reutilizan el dispatcher de lectura de Milo: no
llaman a otro modelo, devuelven los calculos en MXN y sus notas. El agente
conversacional usa los proveedores que ya tiene Milo, con el costo y latencia
de esos proveedores. Solo es independiente de la memoria de Telegram y del
dashboard (chatId nulo) para evitar compartir conversaciones y guardar la
pregunta MCP como un turno nuevo; ChatGPT debe incluir el contexto pertinente
en cada llamada. No se devuelven el trace, tokens o errores internos.

## Seguridad y activacion

Por defecto no se monta ninguna ruta MCP. Con el flag activo pero
configuracion incompleta el bot deja el canal deshabilitado y sigue iniciando.
No publicar un MCP anonimo con datos financieros. La integracion admite un
solo propietario expresamente autorizado del hogar actual, no multi-tenant.

Se necesita un proveedor OAuth 2.1 compatible con el flujo de autenticacion de
MCP de ChatGPT, que emita JWT de acceso firmados RS256 o ES256, anuncie su
metadata de autorizacion, admita PKCE y vincule el token al recurso indicado
por el parametro OAuth resource. Debe incluir el scope milo:read en el claim
scope como texto separado por espacios. Puede registrarse un cliente OAuth
estatico con las URLs de retorno indicadas por ChatGPT, o usar DCR/CIMD si el
proveedor y el cliente los soportan. No asumir que un login OIDC por si solo
cumple la vinculacion al recurso. Revisar el discovery real y probar el
intercambio de tokens antes de habilitar el canal.

Configuracion en **Environment del servicio bot** de Render, no en el
dashboard y nunca en un commit ni en un chat:

| Variable | Valor |
| --- | --- |
| MILO_MCP_ENABLED | true, solo al final de la configuracion |
| MILO_MCP_RESOURCE_URL | URL HTTPS canonica del bot terminada en /mcp |
| MILO_MCP_ISSUER | issuer exacto del proveedor OAuth, como aparece en discovery |
| MILO_MCP_JWKS_URL | jwks_uri HTTPS del mismo origen que el issuer |
| MILO_MCP_OWNER_SUBJECT | claim sub exacto y estable de la cuenta OAuth autorizada |
| MILO_MCP_OWNER_NAME | nombre del propietario en Milo (por ejemplo Rene) |

El audience del token debe incluir exactamente MILO_MCP_RESOURCE_URL. El
servidor comprueba firma, issuer, audience, expiration, subject y scope en
cada solicitud y anuncia metadata de recurso protegido. El nombre del
propietario se fija en el servidor, no en argumentos del modelo. El token
interno MILO_SERVICE_TOKEN no es una credencial MCP. El alta de gastos usa un permiso adicional. Las demás escrituras requieren revisión en el dashboard. No hay credenciales de base en ChatGPT.

Se aceptan peticiones de servidor sin Origin o del origen propio; no se
habilita CORS abierto. Hay un limite de 60 solicitudes MCP autenticadas por
minuto por proceso, una consulta conversacional costosa a la vez, preguntas
de hasta 1000 caracteres y respuestas estructuradas acotadas. Los valores
pueden ajustarse en una fase futura. No se registran tokens ni contenido de
las preguntas en el adaptador; el agente financiero conserva sus logs
operativos ya existentes (incluidos argumentos de herramientas). Revisar
retencion y acceso a esos logs antes del uso real. La autorizacion no cambia
los permisos de los otros canales.

## Conectar a ChatGPT

Una vez desplegado el codigo del PR, configurado el proveedor OAuth y validado
el intercambio, en ChatGPT web:

1. Abrir Plugins y agregar un servidor MCP personalizado (el nombre del menu
   puede variar y depende de la cuenta/workspace).
2. Nombre: Milo. URL: la misma que MILO_MCP_RESOURCE_URL. Auth: OAuth.
3. Configurar el cliente OAuth del proveedor si el flujo lo requiere.
4. Autorizar con la cuenta cuyo subject fue fijado en Render. Revisar las
   nueve consultas (incluye estado_gasto), dos acciones de gastos y, si se activó la revisión, otras siete propuestas.
5. Instalar el plugin y probar en una conversacion nueva: "Preguntale a Milo
   cuanto queda de la quincena actual". Verificar que la cifra coincida con
   el dashboard y conserve la fecha de corte y que con solo milo:read intentar registrar
   un gasto no cree movimientos ni propuestas.

Documentacion oficial:
- https://developers.openai.com/plugins/build/auth
- https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt

La conexion real con ChatGPT depende de que la cuenta permita crear plugins
MCP personalizados y del proveedor OAuth elegido; no se abre acceso a los
datos mientras esos requisitos no esten validados. Se puede usar MCP
Inspector para la validacion de protocolo previa, con un token emitido por
el proveedor unicamente en un entorno autorizado. Si Render free duerme,
la primera consulta puede tardar o fallar temporalmente; no se reintenta
en bucle ni se contrata otro servicio automaticamente.

## Pruebas

```sh
npm ci
npm run test:mcp
```

La prueba usa Express, el cliente MCP oficial y JWT firmados con llaves
efimeras locales. Comprueba metadata, token ausente/invalido/expirado, issuer,
audience, subject, scope, Origin, herramientas y bloqueo de escritura. Usa
dobles del agente y de las consultas: no toca PostgreSQL, Render ni archivos
de finanzas. Tambien se incluye en npm test para el CI del repositorio.

Antes de activar en produccion: revisar PR, CI verde, validar con el proveedor
OAuth real, MCP Inspector y un usuario no autorizado, y contrastar resultados
de una prueba real de lectura con el dashboard.

Rollback: quitar o poner en false MILO_MCP_ENABLED en Render y reiniciar el
servicio. No hay cambios de schema que revertir. Revocar los permisos del
cliente OAuth en el proveedor si se desinstala el plugin.

## Registro de gastos

Autorizar milo:expenses:create en Auth0 para el usuario delegado del cliente
de ChatGPT. Tras desplegar dashboard y bot, actualizar las herramientas del
complemento y volver a autorizar con milo:read y milo:expenses:create.
Los tokens de lectura existentes no pueden escribir.

preparar_gasto recibe monto MXN, descripcion, categoria y opcionalmente fecha,
cuenta, linea, metodoPago y estatus. Solo guarda la propuesta por 30 minutos.
confirmar_gasto requiere la referencia, monto, descripcion y CONFIRMAR.
Configurar ChatGPT para pedir aprobación al ejecutar confirmar_gasto. El servidor
comprueba la propuesta pero no puede comprobar quién escribió un turno de chat.
Una propuesta nueva tiene otra referencia. Ante incertidumbre repetir solo la
confirmación original. El dashboard serializa los envíos de esa referencia y
registra la fuente mcp:<id de propuesta> y auditoría mcp. Sin cambios de esquema.

## Etapa 1 · Recuperación y revisión

- `estado_gasto` requiere la referencia original y milo:read. Si falló el POST después de guardar, recuperar el folio antes de proponer otro gasto. La respuesta incluye un enlace cuando DASHBOARD_URL está configurada con un origen HTTPS.
- Si preparar_gasto muestra coincidencias, comparar primero el comercio, importe, cuenta y fecha. Para una compra propia ya registrada, confirmar_gasto con vincularFolio enlaza la propuesta a ese folio sin crear otro cargo. Para una compra distinta, confirmar la nueva sin ese parámetro. No decidir por semejanza de texto.
- La marca de auditoría milo_altas evita reutilizar una propuesta tras borrar un movimiento nuevo. No se reconstruyen marcas retroactivamente.
- En Transacciones → Revisiones de Milo, revisar cuenta, línea y posibles duplicados. Se comparan movimientos de las quincenas seleccionadas, hasta los 2,000 más recientes. Se compara el mismo comercio normalizado, tipo, centavos y hasta un día de diferencia, con cuentas compatibles. Marcar dos compras como distintas conserva ambas y deja constancia por par. Revisar manualmente antes de eliminar cualquier movimiento.
- La sección de confirmaciones inciertas es global para las quincenas del hogar. Un folio ya encontrado indica que se guardó, aunque haya fallado la respuesta.

## Etapa 2 · Propuestas con revisión presencial en el dashboard

La activación es opcional. Mantener desactivada hasta configurar ambos servicios. Sólo se admite el hogar actual y su propietario configurado. No compartir cuenta ni PIN. Cada operación exige milo:read y su permiso específico en el token OAuth.

| Herramienta | Permiso adicional | Alcance |
|---|---|---|
| proponer_ingreso | milo:income:create | Ingreso del titular en cuenta activa |
| proponer_edicion | milo:transactions:edit | Cuenta, fecha y línea de un movimiento propio sin crédito ni ahorro |
| proponer_deshacer_edicion | milo:transactions:edit | Invierte una edición revisada si el movimiento conserva los valores aprobados |
| proponer_traspaso | milo:budget:transfer | Dos partidas de una quincena, sin movimiento bancario |
| proponer_corte | milo:balances:create | Saldos declarados de las cuentas |
| proponer_inicio_quincena | milo:periods:start | Inicio de un periodo existente, no copia partidas |
| proponer_abono | milo:debts:payment | Abono ya pagado a un acreedor activo inequívoco, sin ordenar transferencias |

1. Desplegar primero el dashboard y luego el bot con MILO_MCP_REVIEW_ENABLED desactivado. Bot y dashboard usan la misma base y MILO_SERVICE_TOKEN. No hay migraciones.
2. En el dashboard configurar MILO_REVIEW_USERNAME con el nombre exacto de la sesión autorizada y MILO_MCP_OWNER_NAME con el mismo titular activo del bot. MILO_REVIEW_PIN_HASH debe contener únicamente un hash bcrypt del PIN privado de 4 a 8 dígitos, generado localmente. No enviar el PIN al agente, al repositorio ni al bot. Usar MILO_REVIEW_BOT_URL apuntando al origen HTTPS del servidor MCP si MILO_BOT_URL apunta a otro servicio.
3. Configurar en el proveedor OAuth los permisos de la tabla y habilitar sólo los autorizados para el titular. Establecer MILO_MCP_REVIEW_ENABLED=true en dashboard y bot. Actualizar herramientas en ChatGPT y autorizar cada alcance que se vaya a usar. Los permisos anteriores de gastos no bastan para estas propuestas.
4. Confirmar o rechazar desde Transacciones → Revisiones de Milo. Cada decisión exige PIN. Tres intentos fallidos consecutivos dentro de diez minutos bloquean temporalmente al titular. El dashboard guarda la decisión sin PIN y el bot comprueba sesión de servicio, titular, canal, tipo y decisión reciente. Una propuesta tiene vigencia de 30 minutos. Si se desconoce el resultado no repetir automáticamente.
5. Para suspender las escrituras MCP configurar MILO_MCP_READ_ONLY=true en bot y dashboard y reiniciar ambos. Para retirar únicamente las propuestas revisadas quitar MILO_MCP_REVIEW_ENABLED en ambos. No afecta las acciones ordinarias de Telegram.

### Verificación antes de habilitar al titular

Ejecutar npm test, comprobar tipos en dashboard y validar en un entorno aislado con PostgreSQL y OAuth. Comprobar reintentos simultáneos, saldo después de editar, auditoría, totales antes y después de un traspaso, cortes y abonos. La prueba con dobles no sustituye esta validación. Para el primer gasto real comprobar en Transacciones el folio, la línea, la cuenta y la variación del saldo. Nunca crear un gasto ficticio en la cuenta del hogar.
