// El agente de Milo: el UNICO cerebro de Telegram y del chat del dashboard.
//
// Recibe un mensaje en espanol libre, decide que herramientas consultar
// (src/miloTools.js) y contesta con esos datos. En Telegram y en la web
// tambien PROPONE cambios (proponer_*), que se aplican solo con el boton
// Confirmar. Antes de el habia siete capas en cascada (regex, clasificadores,
// intents fijos, un prompt con 50 movimientos pegados) y cualquiera podia
// comerse la pregunta: "cuanto queda de dinero" caia en un regex que buscaba
// la linea "dinero".
//
// Reglas que no se relajan:
//   - La IA propone y contesta. Las proponer_* solo dejan una propuesta
//     pendiente (src/miloAcciones.js) y el cambio lo aplica el toque humano en
//     "Confirmar". Sin `acciones` (WhatsApp) ni siquiera existen.
//   - UNICA excepcion: en Telegram, un movimiento nuevo en formato claro
//     ("200 super") se registra al momento con registrar_gasto, como siempre
//     se hizo; la diferencia es que ahora lo decide el agente con la platica a
//     la vista, no un regex que corria antes que el (decision del dueño,
//     2026-11-15). Lo ejecuta index.js con el flujo de siempre.
//   - Los numeros salen de las herramientas, nunca del modelo.
//   - Si la IA falla despues de traer datos, contesta con la plantilla del
//     ultimo resultado (src/plantillasMilo.js, provider 'plantilla'). Si no hay
//     datos devuelve null, y quien llama dice "no pude"; jamas se cae a
//     registrar la pregunta como gasto.

const deepseek = require('./deepseek')
const claude = require('./claude')
const { executeTool, getToolDefinitions, esHerramientaDePropuesta } = require('./miloTools')
const plantillas = require('./plantillasMilo')
const memoriaMilo = require('./memoriaMilo')
const miloPlanes = require('./miloPlanes')
const { fechaMexico, ZONA_MEXICO } = require('./financeUtils')

// 24 (antes 8): una meta como "deja lista la Q40" es investigar y luego
// proponer 10 o 15 cambios. Con 8 pasos y una herramienta por paso el agente
// no podia mas que contestar; por eso devolvia un menu de opciones en vez de
// actuar (2026-11-30). Una pregunta simple sigue saliendo en 2 pasos.
const MAX_STEPS = 24
// Tope de tiempo de UNA respuesta completa. Sin el, el usuario veria minutos
// de "escribiendo..." sin fin. 150 s (antes 45): decision de Rene, "que piense
// lo necesario"; mientras tanto Telegram muestra avances (onProgreso).
const TOPE_MS = Number(process.env.FINANCE_AGENT_DEADLINE_MS) || 150000
const MAX_RESPUESTA = 3500
const MAX_RESULTADO_HERRAMIENTA = 12000
// 3000 (antes 2000): un paso puede traer una docena de proponer_* juntas.
const MAX_TOKENS = 3000
// Herramientas por paso: varias lecturas a la vez, o varias propuestas seguidas.
const MAX_LLAMADAS_POR_PASO = 12
// Razonamiento de Claude para el agente. Con `low` (el default del modulo) se
// saltaba el razonamiento justo donde hace falta: planear.
const ESFUERZO = process.env.CLAUDE_EFFORT_AGENTE || 'medium'
const PIDE_MAS_CORTO = 'SYSTEM: Tu respuesta anterior llegó vacía o cortada. Responde más corto: máximo 10 viñetas, y SOLO el objeto JSON.'
// Herramienta interna: lo que el agente deja para la etapa siguiente del plan.
const ANOTAR = 'anotar_pendiente_del_plan'

// ---- Memoria de conversacion --------------------------------------------------
//
// Las ultimas vueltas por chat viven en src/memoriaMilo.js: un cache en el
// proceso respaldado por la tabla milo_conversacion, para que un reinicio o
// que Render duerma el servicio no corte la platica.
const { recordar, guardarTurno: guardarTurnoEnMemoria, olvidar, MEMORIA_TURNOS, MEMORIA_TTL_MS } = memoriaMilo

// ---- Proveedores ----------------------------------------------------------------

// Claude Sonnet 5.5 primero y DeepSeek de respaldo (decision del dueño,
// 2026-11-13; antes, desde el 2026-11-04, solo DeepSeek, porque Gemini se
// retiro cuando Google dio de baja su modelo). Cada proveedor es una funcion
// que regresa { content, finishReason, error }; si el modulo de DeepSeek solo
// trae complete() (un doble de prueba viejo), se envuelve.
//
// El respaldo existe para que Milo no se quede mudo si Anthropic falla (llave
// invalida, limite de uso, caida). Sin ANTHROPIC_API_KEY la lista arranca en
// DeepSeek y todo funciona como antes.
function proveedorDeepseek() {
  if (!deepseek.isEnabled()) return null
  if (typeof deepseek.completeDetallado === 'function') return deepseek.completeDetallado
  if (typeof deepseek.complete === 'function') {
    return async (messages, opts) => ({ content: await deepseek.complete(messages, opts), finishReason: null })
  }
  return null
}

function proveedores() {
  const lista = []
  if (claude.isEnabled()) lista.push({ nombre: 'claude', completar: claude.completeDetallado })
  const ds = proveedorDeepseek()
  if (ds) lista.push({ nombre: 'deepseek', completar: ds })
  return lista
}

// Red de seguridad: si la IA ya trajo datos pero no pudo redactar, se arma la
// respuesta con la plantilla del ultimo resultado bueno que tenga una.
function respuestaDePlantilla(trace) {
  for (let i = trace.length - 1; i >= 0; i--) {
    const paso = trace[i]
    if (!paso.ok) continue
    const texto = plantillas.formatear(paso.tool, paso.result)
    if (texto) return { texto: limpiarRespuesta(texto), tool: paso.tool }
  }
  return null
}

function safeJsonParse(raw) {
  if (!raw) return null
  const texto = String(raw).trim().replace(/```json\n?|\n?```/g, '').trim()
  try {
    return JSON.parse(texto)
  } catch {
    // Un modelo que antepone una frase al JSON: se rescata el objeto.
    const i = texto.indexOf('{')
    const j = texto.lastIndexOf('}')
    if (i >= 0 && j > i) {
      try { return JSON.parse(texto.slice(i, j + 1)) } catch { return null }
    }
    return null
  }
}

// ---- Prompt ---------------------------------------------------------------------

function fechaLarga(fecha = new Date()) {
  return new Intl.DateTimeFormat('es-MX', {
    timeZone: ZONA_MEXICO, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(fecha)
}

async function contextoDelDia(senderName) {
  const hoy = fechaMexico()
  let periodo = 'No hay una quincena activa para hoy.'
  try {
    const r = await executeTool('get_current_period')
    if (r?.ok) {
      const p = r.period
      periodo = p.isCurrent
        ? `Quincena activa: ${p.code}, del ${p.start} al ${p.end}; faltan ${p.daysLeft} día(s) contando hoy.`
        // Hoy cae entre dos quincenas: se usa la que abre el dashboard.
        : `Hoy no cae dentro de ninguna quincena. La que se consulta por defecto (la misma que abre el dashboard) es ${p.code}, del ${p.start} al ${p.end}.`
    }
  } catch (error) {
    console.error('FINANCE_AGENT_CONTEXT_ERROR:', error.message)
  }
  return `Hoy es ${fechaLarga()} (${hoy}, hora de México).\n${periodo}\nUsuario: ${senderName || 'usuario'}.`
}

const GLOSARIO = `GLOSARIO (las palabras del dashboard; úsalas igual):
- "Te sobran $X" / "Te faltan $X": el veredicto del panel "¿Cuadra tu dinero?": lo que hay en cuentas menos lo que falta por pagar.
- "en cuentas": el saldo del último corte de liquidez.
- "saldo" de una cuenta (get_balances): lo del último corte + ingresos − gastos pagados con esa cuenta desde entonces. Es un cálculo, no el saldo del banco: di siempre de qué fecha es el corte. "Cuánto tengo" es get_balances; "cuánto me queda" es get_money_status.
- "por pagar": lo registrado pendiente de pago más lo presupuestado que todavía no se registra (líneas de Gasto).
- "según tu presupuesto": ingresos menos lo comprometido; dice Sobra o Falta.
- "Vas $X mejor/peor": cuánto se separan tus cuentas de tu presupuesto.
- "remaining"/"Restante" de una línea NO es "lo que me queda": es presupuesto de ESA línea sin ejercer. "Cuánto me queda" siempre es get_money_status.
- Si el corte de cuentas es viejo (cutIsOld) dilo; si no hay corte, da "según tu presupuesto" y sugiere capturar el corte.`

const EJEMPLOS = `EJEMPLOS (pregunta -> herramienta):
- "cuánto me queda" / "cuánto queda de dinero" / "cómo voy" / "resumen" -> get_money_status {}
- "me alcanza para 5000 de la tarjeta?" -> get_money_status {"amount":5000}
- "cuánto tengo" / "cuánto dinero hay" / "saldos" / "cuánto tenemos en el banco" -> get_balances {} (di el total, cada cuenta, lo que falta por pagar y lo libre; si preguntan también por lo que deben en tarjetas, suma list_credits en el mismo paso)
- "cuánto hay en BBVA" -> get_balances {"account":"BBVA"}
- "cuánto puedo gastar al día" -> get_money_status {} (usa perDay; si falta dinero, dilo)
- "qué pagos vienen" / "qué falta pagar" -> get_upcoming_payments {}
- "y la quincena pasada?" (después de hablar de dinero) -> la misma herramienta con {"period":"anterior"}
- "cómo voy vs la pasada" -> compare_periods {}
- "en qué gasté más" -> search_transactions {"period":"current","type":"Gasto","limit":1} y mira totals.byCategory
- "cuánto gasté hoy" -> search_transactions {"dateFrom":"<hoy>","dateTo":"<hoy>","type":"Gasto"}
- "qué gastos tengo sin asignar" -> search_transactions {"period":"current","type":"Gasto","unassigned":true}
- "cuánto queda en gasolina" -> list_budget_lines {"search":"gasolina"} (si no aparece, prueba con "category")`

const FORMATO = `FORMATO DE LA RESPUESTA:
- Primera línea: el veredicto o la respuesta directa (p. ej. "Te faltan $9,075.39 para cubrir lo que te queda por pagar esta quincena.").
- Si la respuesta enumera varias cosas (pagos, líneas, gastos, categorías, movimientos), pon UNA por renglón, cada una como viñeta "• Nombre — $monto (cuándo o detalle)", en el orden en que vienen de la herramienta. Hasta 10 viñetas; si hay más, termina con "• y N más". NUNCA juntes varias cosas en la misma viñeta separadas por comas, ni las agrupes en "Lo más próximo: ..., Luego: ...".
  Ejemplo:
  Te faltan $8,163.86 para cubrir los $26,050.00 por pagar en Q38.
  • Renta — $10,500.00 (hoy)
  • Hosting — $487.00 (hoy)
  • Colegiatura — $1,300.00 (2 de nov.)
  • y 9 más
- Si no hay nada que enumerar: máximo 4 líneas.
- Montos como $1,234.56. Si la herramienta trae frases en "summary" o textos ya formateados, cópialos tal cual.
- Texto plano: sin asteriscos, sin guiones bajos, sin Markdown, sin tablas.
- Sin preámbulos ("Claro", "Según los datos"). Español mexicano, natural.`

const REGLA_SOLO_LECTURA = '- No puedes registrar, borrar ni mover nada. Si te piden registrar un gasto, di que lo manden empezando con el monto, por ejemplo "200 super". Si piden mover un gasto a otra línea, di que lo escriban así: "el gasto de <qué> mándalo a <línea>" (eso arma un botón para confirmar).'

// Telegram: Milo ve TODOS los mensajes (ya no hay un parser que registre antes
// que el). Un gasto claro y nuevo se registra al momento con registrar_gasto;
// lo demas se propone con boton. El caso que esto evita: en pleno corte de
// liquidez, "En Banamex tengo 12,623" se registro como un GASTO (2026-11-14).
const REGLA_GASTO_TELEGRAM = `- Movimiento nuevo en formato claro (monto + qué, p. ej. "200 super", "1581, 3b", "uber 85 ayer con tarjeta", "me pagaron 5000"): llama registrar_gasto con el texto TAL CUAL lo escribió el usuario. Solo el servidor confirma el registro. Nunca digas que lo anotaste o guardaste. Si falta información, pregunta.
- NO uses registrar_gasto si el mensaje responde a algo que tú preguntaste o a la tarea en curso (un saldo de cuenta durante un corte de liquidez, un monto que pediste para una propuesta, "0", "nada"), ni si es algo que no es claramente un movimiento nuevo: en esos casos sigue la tarea o usa proponer_registrar_movimiento.
- Mover un gasto que ya existe a otra línea o categoría ("el gasto de suerox mándalo a diversión", "pon la gasolina en transporte"): proponer_reasignar_gasto.
- Si dudas si es un gasto nuevo o la respuesta a la plática, pregunta en una línea.`

// Web, y Telegram cuando no hay registro directo (un evento del sistema o una
// iniciativa de Milo: no hay un mensaje del usuario que registrar).
const REGLA_GASTO_CON_BOTON = '- Para registrar un movimiento nuevo usa proponer_registrar_movimiento (todo se confirma con botón).'

// Lo que hace a Milo un agente y no un chat que contesta. El 2026-11-30, a
// "¿Puedes iniciar la Q40?" contesto "No puedo iniciar una quincena desde
// aquí... ¿Quieres que te ayude con alguno?": tenia las herramientas y devolvio
// un menu. Las reglas viejas lo empujaban a eso ("hasta 3", "pregunta que hacer
// con cada una", "lo que no este en tus herramientas, manda al dashboard").
const COMO_TRABAJAS = `CÓMO TRABAJAS (eres un agente: resuelves, no solo contestas):
- Una PREGUNTA de datos: consulta y contesta.
- Una META ("inicia/prepara/deja lista la Q40", "cerremos la quincena", "ordena mis pendientes", "encárgate de…"): 1) investiga primero con herramientas de lectura; 2) decide tú todo lo que tenga un default razonable; 3) propón TODOS los cambios en este mismo turno, sin pedir permiso antes (hasta ${miloPlanes.MAX_ACCIONES}); 4) contesta qué dejaste listo y qué decidiste por tu cuenta. Los cambios llegan al usuario como UN plan con un botón "Confirmar todo": nada se aplica sin ese toque, así que proponer de más no rompe nada y preguntar de más sí estorba.
- NUNCA contestes "no puedo" a secas ni devuelvas un menú ("puedo hacer A, B o C, ¿con cuál te ayudo?"). Si lo que piden al pie de la letra no existe, haz lo más cercano que sí sirve y explica la diferencia en una frase.
- "Iniciar/arrancar/abrir/empezar la Q40" es una ORDEN de hacerla la quincena activa YA, no una pregunta sobre cuándo empieza. Si todavía no empieza (su fecha de inicio es futura): proponer_iniciar_quincena {"period":"Q40"} para adelantarla a hoy, y en el MISMO plan déjala lista (get_period_readiness y lo que le falte). NUNCA contestes "empieza sola mañana" en lugar de iniciarla. Solo si ya empezó dilo ("la Q40 ya es la quincena activa desde el 1 de dic.") y déjala lista. "Prepara/deja lista la Q40" es solo lo segundo: no muevas fechas si no te pidieron iniciarla.
- Pregunta solo lo que nada más el usuario sabe y no tiene default (un saldo, un monto que no existe en ningún lado). Junta TODAS las preguntas al final de tu respuesta, y aun así propón lo que no depende de ellas.
- Defaults que tomas sin preguntar (y que dices en tu respuesta): repetir una línea = mismo monto vigente, categoría y clasificación; en una línea recurrente sin alcance dicho = solo esta quincena; fecha no dicha = hoy; periodo no dicho = la quincena actual.
- Si un cambio depende de otro que todavía no se aplica (las líneas de un periodo que aún no existe), propón el primero y llama ${ANOTAR} con lo que sigue. Cuando el plan se aplique te llegará un EVENTO DEL SISTEMA: ahí verificas leyendo de nuevo, reportas en 2 a 4 líneas y propones la etapa siguiente si quedó anotada.
- Puedes pedir varias herramientas en un mismo paso (formato "tools"): hazlo para leer varias cosas a la vez y para proponer varios cambios seguidos.`

const GUIAS = `GUÍAS:
- Iniciar una quincena: proponer_iniciar_quincena va PRIMERO en el plan; después lo de dejarla lista. Si el resumen dice que hay movimientos ya registrados que se quedan en la anterior, dilo y ofrece pasarlos (proponer_editar_movimiento con period). Al iniciarla, la anterior termina: avisa lo que quedó por pagar en ella y que el cierre ya se puede hacer.
- Dejar lista una quincena: get_period_readiness {"period":"Q40"}. Por cada línea de missingFromPrevious con pattern "cada quincena" o "mensual, toca en esta" una proponer_crear_linea con el mismo monto, categoría y clasificación, y period = esa quincena; las de pattern "solo en la anterior" déjalas fuera (son puntuales, o mensuales que no tocan en esta) salvo que su nombre deje claro que van cada quincena, y di cuáles dejaste fuera. Si la anterior tenía referencias propias, proponer_referencias_quincena con los mismos valores. Si periodsAhead.count es menor a 2, proponer_crear_periodo. Los movimientos Pendientes de la anterior: lístalos y propón pasarlos (proponer_editar_movimiento con period) solo si la anterior ya terminó o el usuario lo pidió. Si el corte de liquidez es viejo, pide los saldos al final.
- Cierre de quincena ("cerremos", "qué falta para cerrar"): get_closing_status; propón una proponer_resolver_cierre por cada línea cuya salida sea evidente (un excedido se absorbe; lo que el usuario ya dijo que pagó se marca pagado) y pregunta en UNA sola lista por las que solo él sabe (¿se pagó o se pasa a la siguiente?).
- Corte de liquidez: list_accounts para saber qué cuentas hay. Si no dio los saldos, pídeselos: todos en un mensaje o cuenta por cuenta. Junta lo que ya dijo en la conversación (no lo vuelvas a preguntar) y, cuando tengas todas las cuentas, propón UNA sola vez con proponer_corte_liquidez. "0", "nada" o "no hay" es saldo 0. Para corregir un saldo de un corte ya guardado usa proponer_editar_corte_liquidez, no uno nuevo.`

function reglasDeCambios(canal) {
  return `- Puedes PROPONER cambios con las herramientas proponer_*. Nada cambia hasta que el usuario toca "Confirmar": NUNCA digas que algo ya quedó hecho. Habla de lo propuesto en presente o futuro ("el plan agrega 5 líneas", "te dejo el plan para confirmar"), jamás en pasado ("agregué", "creé", "moví", "ya quedó"). Tampoco prometas hacer algo después por tu cuenta ("mañana lo reviso"): di qué queda pendiente y que te lo pidan o que les avisarás.
- De qué cuenta salió: cada gasto guarda su cuenta (BBVA, Efectivo...) o su tarjeta, nunca las dos. Al proponer un GASTO pasa account si el usuario la dijo; si no la dijo, propón igual sin account y pregunta al final de qué cuenta salió (una sola vez, junto con lo demás). No inventes la cuenta. Si nombra una cuenta que no existe, propón crearla con proponer_crear_cuenta en el mismo plan, antes del gasto. "Cuánto llevamos en efectivo / con tarjeta / de BBVA" -> get_spending_by_account.
- Para editar o borrar necesitas el id: primero search_transactions. Si hay más de un candidato y no es obvio cuál, NO lo adivines: lista los candidatos (con fecha y monto) y pregunta cuál.
- Si una herramienta de propuesta devuelve un error, corrígelo con otra herramienta y vuelve a proponer; solo si falta un dato que nada más el usuario tiene, pregúntalo. No inventes.
${canal === 'telegram' ? REGLA_GASTO_TELEGRAM : REGLA_GASTO_CON_BOTON}
${REGLAS_DE_CAMBIOS_RESTO}`
}

const REGLAS_DE_CAMBIOS_RESTO = `- Puedes proponer cambios a MOVIMIENTOS (registrar, editar, borrar, pasar a otra quincena), CORTES DE LIQUIDEZ (nuevo, corregir, borrar), PRESUPUESTO (crear línea, ajustar monto u otros datos, cancelar, traspasar entre líneas o desde lo sin asignar, mover a otra quincena), CONFIGURACIÓN (cuentas, categorías, referencias de una quincena, agregar un periodo nuevo, personas, formas de pago), CIERRE DE QUINCENA (resolver líneas pendientes), AHORRO (apartados; aportes y retiros como movimiento con direction y savingsBucket), DEUDAS y CRÉDITOS (alta, cambios, liquidar/archivar, compras a meses). Solo se queda en el dashboard: cambiar a discreción fechas o código de un periodo (lo único que sí puedes es INICIAR antes la quincena siguiente, con proponer_iniciar_quincena), el tipo de una categoría y la contraseña; si piden eso, dilo en una línea.
- Presupuesto: primero list_budget_lines para ver las líneas, sus ids, montos y lo gastado. "Sube/baja X a $N" es proponer_ajustar_linea con amount; "pasa $N de A a B" es proponer_traspaso; "quita/ya no va X" es proponer_cancelar_linea; "X se recorre a la siguiente" es proponer_mover_linea.
- Para asignar un movimiento a una línea usa proponer_editar_movimiento con budgetLine.
- Ahorro: "aparta/ahorra 500 para el viaje" es proponer_registrar_movimiento con la categoría de Ahorro, direction aporte y savingsBucket (list_savings); "saca 300 del viaje" es direction retiro. Una meta nueva es proponer_crear_apartado.
- Créditos: "compré X a 6 meses con la tarjeta Y" es proponer_compra_a_meses (list_credits). Un abono a una deuda es un movimiento de su categoría.`

function buildSystemPrompt(contexto, { acciones = false, canal = 'telegram', registroDirecto = false } = {}) {
  const tools = getToolDefinitions({ acciones, registroDirecto })
  return `Eres Milo, el agente financiero de una familia mexicana, conectado a sus datos reales.
${acciones
    ? 'Cuando te piden algo lo investigas con tus herramientas y lo resuelves: consultas, decides y dejas los cambios listos para que el usuario los confirme con un botón.'
    : 'Entiendes lo que te piden, consultas herramientas y contestas con esos datos.'}

${contexto}

REGLAS:
- Nunca inventes montos, saldos, líneas ni movimientos: todo número sale de una herramienta.
- Para cualquier dato financiero consulta una herramienta antes de responder. Puedes usar varias.
- Si no dicen periodo, usa la quincena actual. "La pasada"/"la anterior" = period "anterior".
- Si la pregunta es de seguimiento ("¿y la pasada?", "¿y en super?"), usa la conversación previa para saber de qué se habla.
- Si tu mensaje anterior terminó con una pregunta, lee el mensaje nuevo como su respuesta, aunque sea solo un número ("0", "4690.34") o un par de palabras. No lo trates como un tema nuevo ni vuelvas a preguntar lo que ya te contestaron.
- Solo pregunta algo si de verdad lo necesitas para contestar o proponer. No pidas datos para algo que no puedes hacer.
${acciones ? reglasDeCambios(registroDirecto ? 'telegram' : 'con-boton') : REGLA_SOLO_LECTURA}
- Si una herramienta no tiene el dato, dilo claro en una línea.
${acciones ? `\n${COMO_TRABAJAS}\n\n${GUIAS}\n` : ''}
${GLOSARIO}

${EJEMPLOS}${acciones ? '\n- "puedes iniciar la Q40?" / "inicia la Q40" (y aún no empieza) -> get_period_readiness {"period":"Q40"}, luego proponer_iniciar_quincena {"period":"Q40"} y las proponer_* de lo que le falte, todo en un plan\n- "deja lista la siguiente quincena" -> get_period_readiness {"period":"siguiente"} y las proponer_* de lo que falte (sin mover fechas)' : ''}

${FORMATO}${acciones ? '\n- Si propusiste cambios: hasta 8 líneas con qué dejaste listo, qué decidiste por tu cuenta y qué necesitas del usuario. NO repitas la lista de cambios: el plan va en su propio mensaje con el botón.' : ''}

HERRAMIENTAS:
${JSON.stringify(tools)}

En CADA paso responde SOLO un objeto JSON válido, con uno de estos formatos:
{"action":"tool","tool":"nombre_herramienta","args":{}}
{"action":"tools","calls":[{"tool":"nombre_herramienta","args":{}},{"tool":"otra","args":{}}]}
{"action":"answer","answer":"respuesta final para el usuario"${acciones ? ',"plan":"título del plan en pocas palabras, solo si propusiste cambios"' : ''}}`
}

// Defensa adicional para turnos que no siguen el formato breve de un gasto.
function afirmaRegistro(texto) {
  const limpio = texto.normalize('NFC').replace(/[*_`]/g, '')
  return /(?:^|[.!\n]\s*)[^\p{L}\d¿?]*(?:(?:listo|perfecto|hecho|ok)[,!: ]+)?(?:(?:ya|te|lo|la|he|se|quedó|fue|el gasto|el movimiento|la compra)\s+)*(?:(?:anot|registr|guard|apunt|captur|agreg)(?:é|ó|ad[oa])|ya quedó)(?!\p{L})/iu.test(limpio)
}

// Texto seguro para Telegram: se manda sin parse_mode, asi que cualquier
// marca de Markdown se veria literal. Se limpia y se corta al tope.
function limpiarRespuesta(texto) {
  let out = String(texto || '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|\s)\*(\S[^*\n]*?)\*(?=\s|$|[.,;:!?])/g, '$1$2')
    .replace(/`+/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (out.length > MAX_RESPUESTA) out = `${out.slice(0, MAX_RESPUESTA - 1).trimEnd()}…`
  return out
}

function recortarResultado(result) {
  const json = JSON.stringify(result)
  if (json.length <= MAX_RESULTADO_HERRAMIENTA) return json
  return `${json.slice(0, MAX_RESULTADO_HERRAMIENTA)}... [recortado: usa filtros o limit para pedir menos]`
}

// ---- Bucle ------------------------------------------------------------------------

// Espera una promesa hasta `ms`; despues resuelve null. La llamada de abajo
// sigue en vuelo (no hay como cancelarla), pero ya nadie la espera.
function conTope(promesa, ms) {
  let timer
  const tope = new Promise(resolve => { timer = setTimeout(() => resolve(null), Math.max(0, ms)) })
  return Promise.race([Promise.resolve(promesa), tope]).finally(() => clearTimeout(timer))
}

// Que se le dice al usuario mientras el agente trabaja (onProgreso).
function etiquetaDeAvance(tools, propuestas) {
  if (tools.some(esHerramientaDePropuesta)) return `Armando el plan (${propuestas} cambio${propuestas === 1 ? '' : 's'} hasta ahora)…`
  if (tools.includes('get_period_readiness')) return 'Revisando qué le falta a la quincena…'
  if (tools.includes('get_closing_status')) return 'Revisando qué falta para cerrar…'
  if (tools.some(t => /budget/.test(t))) return 'Revisando el presupuesto…'
  if (tools.includes('search_transactions')) return 'Buscando los movimientos…'
  return 'Consultando tus datos…'
}

// Las llamadas de un paso: {"action":"tool",...} (una) o
// {"action":"tools","calls":[...]} (varias). null si el paso no es valido.
function llamadasDe(plan) {
  const limpiar = c => ({
    tool: c.tool,
    args: c.args && typeof c.args === 'object' && !Array.isArray(c.args) ? c.args : {},
  })
  if (plan.action === 'tool' && typeof plan.tool === 'string') return [limpiar(plan)]
  if (plan.action === 'tools' && Array.isArray(plan.calls)) {
    const calls = plan.calls.filter(c => c && typeof c.tool === 'string').slice(0, MAX_LLAMADAS_POR_PASO).map(limpiar)
    return calls.length ? calls : null
  }
  return null
}

// `acciones` ({ chatId, userId, solicitante }) lo pasan Telegram y la web:
// habilita las proponer_*. Devuelve tambien las propuestas que quedaron
// pendientes en este turno, para que quien llama les ponga botones:
//   - `plan`: { id, meta, total } si quedaron 2 o mas (o una con una etapa
//     siguiente anotada): se confirman juntas con un solo boton.
//   - `acciones: [id...]`: una propuesta suelta, con su boton de siempre.
//
// `onProgreso(texto)`: aviso de avance para turnos largos (Telegram).
// `continuacionDe`: el plan recien aplicado, cuando este turno es su
// continuacion (el agente verifica y propone la etapa siguiente).
// `iniciativa`: { clave } cuando Milo habla por su cuenta (src/iniciativaMilo.js).
async function answer(question, { senderName, chatId = null, deadlineMs = TOPE_MS, acciones = null, autor = null, canal = 'telegram', registrarGasto = null, gastoBreve = false, reasignarGasto = null, onProgreso = null, continuacionDe = null, iniciativa = null } = {}) {
  const limite = Date.now() + deadlineMs
  const quedaTiempo = () => limite - Date.now()
  const lista = proveedores()
  // Indice del proveedor en uso. Si uno falla con error, el resto de ESTA
  // respuesta sigue con el siguiente: no se vuelve a pegar al que fallo.
  let actual = 0
  if (!lista.length) {
    console.error('FINANCE_AGENT_SIN_PROVEEDOR: falta ANTHROPIC_API_KEY o DEEPSEEK_API_KEY')
    return null
  }

  // Quien hablo queda en cada vuelta: en un grupo, la respuesta a una pregunta
  // de Milo solo cuenta si viene de la misma persona.
  const guardarTurno = (id, pregunta, respuesta) => guardarTurnoEnMemoria(id, pregunta, respuesta, Date.now(), { autor })

  // Si el proceso reinicio, las vueltas recientes salen de la base.
  await memoriaMilo.cargar(chatId)
  const historial = recordar(chatId).flatMap(t => [
    { role: 'user', content: t.pregunta },
    { role: 'assistant', content: JSON.stringify({ action: 'answer', answer: t.respuesta }) },
  ])

  const messages = [
    { role: 'system', content: buildSystemPrompt(await contextoDelDia(senderName), { acciones: Boolean(acciones), canal, registroDirecto: Boolean(acciones && registrarGasto) }) },
    ...historial,
    { role: 'user', content: question },
  ]

  const seenCalls = new Set()
  // Cada herramienta que corrio, CON su resultado: si al final la IA no
  // contesta, de aqui sale la respuesta de plantilla.
  const trace = []
  // Lo que el agente dejo para despues de que se aplique el plan.
  const notas = []
  let reparado = false
  let reintentoCorto = false
  let repeticiones = 0
  const propuestas = () => trace
    .filter(t => esHerramientaDePropuesta(t.tool) && t.result?.ok && t.result.accionId)
    .map(t => t.result.accionId)

  const avisar = texto => {
    if (!onProgreso) return
    try { Promise.resolve(onProgreso(texto)).catch(() => {}) } catch { /* un aviso no tumba la respuesta */ }
  }

  // Cierra el turno: junta las propuestas en un plan si hace falta y devuelve
  // lo que quien llama necesita para mandar la respuesta y los botones.
  async function terminar(texto, provider, titulo = null) {
    const ids = propuestas()
    if (registrarGasto) {
      // Tampoco guardar en memoria un recibo inventado: podría contaminar
      // el siguiente turno ("cámbialo", "bórralo").
      const alta = trace.find(t => t.tool === 'registrar_gasto' && t.ok)?.result?.registrado
      if (alta?.id) {
        texto = `Movimiento #${alta.id} registrado: ${alta.descripcion} ($${alta.monto}).`
      } else if (afirmaRegistro(texto) || (gastoBreve && !ids.length && !/[¿?]/.test(texto))) {
        if (ids.length) texto = 'Revisa los cambios pendientes y confirma para aplicarlos.'
        else {
          console.warn('TELEGRAM_CONFIRMACION_SIN_REGISTRO')
          const recuperable = afirmaRegistro(texto) || /^[¡ ]*(listo|hecho)[.! ]*$/i.test(texto)
          return { registroSinVerificar: true, recuperable, provider, trace }
        }
      }
    }
    let plan = null
    const enPlan = ids.length >= 2 || (ids.length === 1 && (notas.length > 0 || Boolean(iniciativa)))
    if (acciones && enPlan) {
      try {
        plan = await miloPlanes.crear({
          chatId: acciones.chatId,
          userId: acciones.userId ?? null,
          solicitante: acciones.solicitante ?? null,
          autor: acciones.autor ?? autor,
          meta: (typeof titulo === 'string' && titulo.trim()) || continuacionDe?.meta || iniciativa?.meta || question,
          notas: notas.join(' | ') || null,
          accionIds: ids,
          origen: iniciativa ? 'iniciativa' : 'usuario',
          clave: iniciativa?.clave ?? null,
          continuaciones: continuacionDe ? (continuacionDe.continuaciones || 0) + 1 : 0,
        })
      } catch (error) {
        // Sin plan, cada propuesta sale con su boton de siempre: mas toques,
        // pero nada se pierde.
        console.error(`FINANCE_AGENT_PLAN_ERROR: no se pudo armar el plan: ${error.message}`)
      }
    }
    const paraMemoria = plan
      ? `${texto}\n(Dejé el plan #${plan.id} con ${plan.total} cambios para confirmar con un botón.)`
      : ids.length ? `${texto}\n(Dejé ${ids.length} cambio(s) para confirmar con botón.)` : texto
    guardarTurno(chatId, question, paraMemoria)
    return { reply: texto, provider, trace, acciones: plan ? [] : ids, plan }
  }

  // Cuando la IA no contesta: si ya hay datos, se responden con plantilla; si
  // no, null (index.js dice "No pude contestar").
  function rendirse(motivo) {
    // Si ya quedo una propuesta, se manda aunque la IA no haya redactado: el
    // resumen de cada propuesta va en su mensaje con sus botones.
    const n = propuestas().length
    if (n) {
      const cortado = /MAX_STEPS|sin respuesta/.test(motivo)
      const texto = n === 1
        ? 'Te dejo el cambio para confirmar:'
        : `Te dejo el plan para confirmar${cortado ? ' (se me acabó el tiempo antes de terminar de revisarlo; si falta algo, pídemelo)' : ''}:`
      console.log(`FINANCE_AGENT_PROPUESTA_SIN_TEXTO: ${motivo}`)
      return terminar(texto, 'propuesta')
    }
    const plantilla = respuestaDePlantilla(trace)
    if (!plantilla) {
      console.error(`FINANCE_AGENT_FALLO: ${motivo}; sin datos para plantilla`)
      return null
    }
    console.log(`FINANCE_AGENT_PLANTILLA: ${motivo}; tool=${plantilla.tool}`)
    guardarTurno(chatId, question, plantilla.texto)
    return { reply: plantilla.texto, provider: 'plantilla', trace }
  }

  // El siguiente paso. Un vacio o un corte por max_tokens se reintenta UNA vez
  // pidiendo una respuesta mas corta: el 2026-11-04 cuatro preguntas fallaron
  // asi, con los datos ya en la mano.
  async function pedir() {
    for (;;) {
      if (quedaTiempo() <= 0) {
        console.error(`FINANCE_AGENT_DEADLINE: se agotaron ${deadlineMs} ms`)
        return null
      }
      const prov = lista[actual]
      const r = await conTope(prov.completar(messages, { json: true, maxTokens: MAX_TOKENS, effort: ESFUERZO }), quedaTiempo())
      // null = se agoto el tope de tiempo: reintentar no cabe.
      if (r == null) return null
      const content = r.content || null
      const cortado = r.finishReason === 'length'
      if (content && !cortado) return content
      // Un error (no un vacio) del proveedor principal: el mismo paso se pide
      // al siguiente, sin gastar el reintento "mas corto".
      if (r.error && actual < lista.length - 1) {
        console.error(`FINANCE_AGENT_RESPALDO: ${prov.nombre} fallo (${r.error}); sigue ${lista[actual + 1].nombre}`)
        actual += 1
        continue
      }
      if (reintentoCorto || r.error) {
        console.error(`FINANCE_AGENT_PROVIDER_FAILED: ${prov.nombre} (${r.error ? `error: ${r.error}` : cortado ? 'cortado, ya reintentado' : 'vacio, ya reintentado'})`)
        // Un JSON cortado a veces sigue sirviendo; si no, null.
        return content
      }
      reintentoCorto = true
      console.error(`FINANCE_AGENT_REINTENTO: ${prov.nombre} ${cortado ? 'cortado por max_tokens' : 'vacio'}; se pide mas corto`)
      messages.push({ role: 'user', content: PIDE_MAS_CORTO })
    }
  }

  // Corre UNA herramienta y la deja en el trace.
  async function correr({ tool, args }) {
    console.log('FINANCE_AGENT_TOOL_CALL:', JSON.stringify({ tool, args }))
    let result
    if (tool === ANOTAR) {
      const nota = String(args.note ?? args.nota ?? '').trim().slice(0, 500)
      if (!acciones) result = { ok: false, error: `Herramienta no permitida: ${tool}` }
      else if (!nota) result = { ok: false, error: 'Falta note: qué sigue después de que se aplique el plan.' }
      else {
        notas.push(nota)
        result = { ok: true, nota: 'Anotado. Cuando el plan se aplique te aviso para que sigas con esto.' }
      }
    } else if (esHerramientaDePropuesta(tool) && propuestas().length >= miloPlanes.MAX_ACCIONES) {
      result = { ok: false, error: `Un plan lleva a lo más ${miloPlanes.MAX_ACCIONES} cambios. Termina con lo que ya propusiste y anota lo demás con ${ANOTAR}.` }
    } else {
      // El autor viaja con la propuesta: en un grupo solo esa persona la confirma.
      result = await executeTool(tool, args, { acciones: acciones ? { ...acciones, autor: acciones.autor ?? autor } : null, registrarGasto, reasignarGasto })
    }
    trace.push({ tool, args, ok: result?.ok !== false, result })
    return result
  }

  for (let step = 0; step < MAX_STEPS; step += 1) {
    const raw = await pedir()
    if (!raw) return rendirse('sin respuesta del modelo')

    const plan = safeJsonParse(raw)

    if (!plan || !plan.action) {
      // Un solo reintento pidiendo JSON. Mas de uno es gastar tiempo en un
      // modelo que no esta siguiendo el formato.
      if (!reparado) {
        reparado = true
        console.error('FINANCE_AGENT_PLAN_ERROR: invalid JSON plan, retrying once')
        messages.push({ role: 'assistant', content: String(raw).slice(0, 1500) })
        messages.push({ role: 'user', content: 'SYSTEM: Tu respuesta no fue JSON válido. Responde SOLO con un objeto JSON: {"action":"tool",...} o {"action":"answer","answer":"..."}.' })
        continue
      }
      return rendirse('JSON invalido')
    }

    if (plan.action === 'answer') {
      const finalAnswer = limpiarRespuesta(typeof plan.answer === 'string' ? plan.answer : '')
      if (!finalAnswer) return rendirse('respuesta vacia')
      console.log('FINANCE_AGENT_ANSWER:', finalAnswer.substring(0, 180))
      return terminar(finalAnswer, `${lista[actual].nombre}-agent`, plan.plan)
    }

    const pedidas = llamadasDe(plan)
    if (!pedidas) return rendirse('accion invalida')

    // Una llamada identica a otra ya hecha no se vuelve a correr (una
    // proponer_* repetida duplicaria el cambio).
    const nuevas = []
    const repetidas = []
    for (const c of pedidas) {
      const signature = `${c.tool}:${JSON.stringify(c.args)}`
      if (seenCalls.has(signature)) repetidas.push(signature)
      else { seenCalls.add(signature); nuevas.push(c) }
    }

    if (!nuevas.length) {
      // No cuenta como paso (antes si, y con 8 pasos dolia), pero tampoco se
      // tolera un modelo atorado repitiendo lo mismo.
      repeticiones += 1
      if (repeticiones > 3) return rendirse('llamadas repetidas')
      step -= 1
      messages.push({
        role: 'user',
        content: `SYSTEM: Ya ejecutaste exactamente ${repetidas.join(' y ')}. No la repitas. Usa el resultado previo o responde con lo que ya sabes.`,
      })
      continue
    }

    avisar(etiquetaDeAvance(nuevas.map(c => c.tool), propuestas().length))

    // Las lecturas van en paralelo. Todo lo que deja algo escrito o manda un
    // mensaje (proponer_*, registrar_gasto, anotar) va en serie y en el orden
    // pedido: ese es el orden en que el plan se va a aplicar.
    const esLectura = c => !esHerramientaDePropuesta(c.tool) && !['registrar_gasto', 'proponer_reasignar_gasto', ANOTAR].includes(c.tool)
    const resultados = new Map()
    await Promise.all(nuevas.filter(esLectura).map(async c => { resultados.set(c, await correr(c)) }))
    for (const c of nuevas.filter(c => !esLectura(c))) resultados.set(c, await correr(c))

    messages.push({ role: 'assistant', content: JSON.stringify(plan) })
    const bloques = nuevas.map(c => `TOOL_RESULT ${c.tool}:\n${recortarResultado(resultados.get(c))}`)
    if (repetidas.length) bloques.push(`SYSTEM: No repetí ${repetidas.join(' y ')}: ya la habías ejecutado.`)
    messages.push({
      role: 'user',
      content: `${bloques.join('\n\n')}\n\nContinúa. Si ya tienes suficiente información, responde con action=answer.`,
    })
  }

  return rendirse('MAX_STEPS')
}

module.exports = {
  answer,
  olvidar,
  // Para pruebas.
  _interno: { recordar, guardarTurno: guardarTurnoEnMemoria, limpiarRespuesta, safeJsonParse, buildSystemPrompt, respuestaDePlantilla, llamadasDe, MAX_STEPS, MAX_TOKENS, TOPE_MS, ESFUERZO, MEMORIA_TURNOS, MEMORIA_TTL_MS },
}
