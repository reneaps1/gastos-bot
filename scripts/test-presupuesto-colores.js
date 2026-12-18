// Que el color de una linea de presupuesto siga la regla del 2026-12-18:
// rojo SOLO cuando un gasto se pasa. En Ingreso y Ahorro, pasarse del plan es
// la meta cumplida y pintarlo de rojo convierte una buena noticia en alarma
// (el caso que lo detono: la linea Salario de la Q41, "Excedido $24,370" en
// rojo por haber recibido de mas).
//
// Se prueba el modulo DE VERDAD del dashboard (lib/presupuesto-colores.ts) con
// el cargador de scripts/dashboard-ts.js, no una copia escrita aqui.

const { requireDashboard } = require('./dashboard-ts')
const C = requireDashboard('lib/presupuesto-colores.ts')

let fallos = 0
function check(ok, etiqueta, detalle = '') {
  if (!ok) fallos++
  console.log(`${ok ? 'OK   ' : 'FALLA'} | ${etiqueta}${detalle ? ' | ' + detalle : ''}`)
}
const rojo = c => /text-rose|bg-rose/.test(c)
const verde = c => /text-emerald|bg-emerald/.test(c)
const ambar = c => /text-amber|bg-amber/.test(c)

console.log('\n[1] excederEsBueno')
check(C.excederEsBueno('Ingreso') === true, 'un Ingreso quiere exceder')
check(C.excederEsBueno('Ahorro') === true, 'un Ahorro quiere exceder')
check(C.excederEsBueno('Gasto') === false, 'un Gasto no')

console.log('\n[2] Gasto: nada cambia')
const gExced = C.saldoLinea(-1200, 'Gasto')
check(gExced.etiqueta === 'Excedido' && rojo(gExced.clase) && gExced.signo === '+', 'gasto excedido: rojo y "Excedido"', JSON.stringify(gExced))
const gSalvo = C.saldoLinea(2000, 'Gasto')
check(gSalvo.etiqueta === 'Restante' && verde(gSalvo.clase) && gSalvo.signo === '', 'gasto con saldo: verde y "Restante"', JSON.stringify(gSalvo))
check(rojo(C.pctTextColorTipo(124, 'Gasto')) && rojo(C.pctColorTipo(124, 'Gasto')), 'gasto al 124%: rojo')
check(verde(C.pctTextColorTipo(33, 'Gasto')) && verde(C.pctColorTipo(33, 'Gasto')), 'gasto al 33%: verde')
check(ambar(C.pctTextColorTipo(80, 'Gasto')), 'gasto al 80%: ambar')
// Delegacion exacta: para Gasto las funciones nuevas no pueden desviarse de
// las viejas, que siguen usandose en el Inicio y en los totales.
for (const pct of [0, 50, 70, 70.1, 90, 90.1, 100, 204]) {
  check(C.pctTextColorTipo(pct, 'Gasto') === C.pctTextColor(pct) && C.pctColorTipo(pct, 'Gasto') === C.pctColor(pct),
    `gasto al ${pct}%: identico a la funcion sin tipo`)
}

console.log('\n[3] Ingreso: recibir de mas es bueno')
const iMas = C.saldoLinea(-24370, 'Ingreso')
check(iMas.etiqueta === 'De más', 'ingreso excedido dice "De mas", no "Excedido"', JSON.stringify(iMas))
check(verde(iMas.clase) && !rojo(iMas.clase), 'ingreso excedido: verde, nunca rojo', iMas.clase)
const iFalta = C.saldoLinea(6000, 'Ingreso')
check(iFalta.etiqueta === 'Por recibir' && ambar(iFalta.clase) && !rojo(iFalta.clase), 'ingreso incompleto: ambar y "Por recibir"', JSON.stringify(iFalta))
check(verde(C.pctTextColorTipo(204, 'Ingreso')) && verde(C.pctColorTipo(204, 'Ingreso')), 'ingreso al 204%: verde')
check(verde(C.pctTextColorTipo(100, 'Ingreso')), 'ingreso justo al 100%: verde (meta cumplida)')
check(ambar(C.pctTextColorTipo(99.9, 'Ingreso')), 'ingreso al 99.9%: ambar')
check(ambar(C.pctTextColorTipo(40, 'Ingreso')), 'ingreso al 40%: ambar')

console.log('\n[4] Ahorro: guardar de mas es bueno')
const aMas = C.saldoLinea(-500, 'Ahorro')
check(aMas.etiqueta === 'De más' && verde(aMas.clase), 'ahorro excedido: verde y "De mas"', JSON.stringify(aMas))
const aFalta = C.saldoLinea(500, 'Ahorro')
check(aFalta.etiqueta === 'Por guardar' && ambar(aFalta.clase), 'ahorro incompleto: ambar y "Por guardar"', JSON.stringify(aFalta))

console.log('\n[5] El rojo NO aparece nunca en Ingreso ni en Ahorro')
for (const tipo of ['Ingreso', 'Ahorro']) {
  for (const pct of [0, 25, 70, 90, 99, 100, 150, 500]) {
    check(!rojo(C.pctTextColorTipo(pct, tipo)) && !rojo(C.pctColorTipo(pct, tipo)), `${tipo} al ${pct}%: sin rojo`)
  }
  for (const dif of [-50000, -1, 0, 1, 50000]) {
    check(!rojo(C.saldoLinea(dif, tipo).clase), `${tipo} con diferencia ${dif}: sin rojo`)
  }
}

console.log(fallos === 0 ? `\nTODO OK` : `\n${fallos} FALLAS`)
process.exit(fallos ? 1 : 0)
