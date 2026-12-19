const { formatMXN: mx } = require('./lib/finanzas-quincena')
const { dbDate } = require('./financeUtils')

function fecha(d) {
  return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d)
}

function grupos(gastos) {
  const mapa = new Map()
  for (const g of gastos) {
    const k = g.categoria.nombre
    mapa.set(k, (mapa.get(k) || 0) + Math.round(Number(g.monto) * 100))
  }
  const rows = [...mapa].sort((a, b) => b[1] - a[1])
  if (rows.length > 5) rows.splice(4, Infinity, ['Resto', rows.slice(4).reduce((s, r) => s + r[1], 0)])
  return rows
}

function dibujo({ hoy, q, ingresos, gastos, recientes, limite, libre, porPagar }) {
  const tinta = '#161637', gris = '#626581', blanco = '#fff'
  const colores = ['#5037e8','#0bb993','#42a4ef','#ffa731','#ae87ed']
  const total = gastos.reduce((s, g) => s + Math.round(Number(g.monto) * 100), 0) / 100
  const ratio = limite > 0 ? total / limite : 0
  let svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1530" font-family="DejaVu Sans">'
  function caja(x,y,w,h,r,color) {
    svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"/>`
  }
  function texto(x,y,t,size,color=tinta,ancho=940,fin=false,bold=true) {
    const valor = String(t).replace(/[\p{C}\s]+/gu,' ').trim()
    // Reducir el tamaño de cifras largas antes que recortar centavos.
    if (/\$[\d,]/.test(valor)) size = Math.min(size, ancho / (valor.length * .71))
    const n = Math.floor(ancho / (size * .68))
    const corto = valor.length > n ? valor.slice(0,n-1)+'…' : valor
    const limpio = corto.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    svg += `<text x="${x}" y="${y}" text-anchor="${fin?'end':'start'}" font-weight="${bold?700:400}" font-size="${size}" fill="${color}">${limpio}</text>`
  }
  caja(0,0,1080,1530,0,blanco)
  caja(55,44,58,58,16,colores[0])
  texto(66,86,'M',39,blanco)
  texto(132,87,'Milo Gastos',39)
  texto(1025,84,'AL '+fecha(dbDate(hoy)).toUpperCase()+' '+hoy.slice(0,4),25,gris,480,true)
  texto(55,175,'Reporte quincenal',54)
  texto(1025,170,q.codigo+'  ·  '+fecha(q.fechaInicio)+' – '+fecha(q.fechaFin),28,gris,480,true)
  caja(55,212,970,279,36,'#4028c9')
  texto(95,269,'Ingresos menos gastos',32,blanco)
  texto(91,357,mx(ingresos-total),72,blanco,890)
  texto(95,414,'Ingresos',26,'#b7ffea')
  texto(573,414,'Gastos registrados',26,'#ddd9ff')
  texto(95,459,mx(ingresos),36,blanco,465)
  texto(573,459,mx(total),36,blanco,435)
  texto(55,567,'Presupuesto de gastos',38)
  texto(1025,566,limite>0 ? Math.round(ratio*100)+' %' : 'Sin presupuesto',30,gris,420,true)
  caja(55,595,970,23,11,'#eceafa')
  if (ratio>0) caja(55,595,970*Math.min(1,ratio),23,11,ratio>1?'#e85961':colores[0])
  texto(55,666,'Plan  '+mx(limite),28,gris,480)
  texto(1025,666,(total>limite?'Exceso  ':'Restan  ')+mx(Math.abs(limite-total)),28,tinta,490,true)
  texto(55,751,'Gastos por categoría',38)
  let offset = 0
  const c = Math.PI*210
  if (!total) texto(55,855,'Sin gastos registrados en esta quincena.',30,gris)
  else grupos(gastos).forEach(([nombre,centavos],i)=>{
    const p = centavos/(total*100)
    svg += `<circle cx="205" cy="922" r="105" fill="none" stroke="${colores[i]}" stroke-width="51" stroke-dasharray="${p*c} ${c}" stroke-dashoffset="${-offset}" transform="rotate(-90 205 922)"/>`
    offset += p*c
    const y = 826+i*53
    caja(399,y-20,20,20,10,colores[i])
    texto(435,y,nombre,24,tinta,292)
    texto(905,y,mx(centavos/100),23,tinta,221,true)
    texto(1025,y,Math.round(p*100)+' %',23,gris,114,true)
  })
  texto(55,1120,'Últimos gastos',38)
  texto(1025,1118,'Fecha · Concepto · Línea · Monto',22,gris,540,true)
  if (!recientes.length) texto(55,1195,'Aún no hay gastos.',28,gris)
  recientes.forEach((g,i)=>{
    const y = 1172+i*47
    texto(55,y,fecha(g.fecha),23,gris,140)
    texto(202,y,g.descripcion,24,tinta,330)
    texto(545,y,g.presupuesto?.descripcion || 'Sin línea',23,gris,251,false,false)
    texto(1025,y,mx(Number(g.monto)),24,tinta,230,true)
  })
  caja(55,1400,970,97,23,libre<0?'#ffedeb':'#dbfaee')
  texto(80,1440,'Por cubrir  '+mx(porPagar),26)
  texto(80,1477,(libre<0?'Faltan ':'Quedan ')+mx(Math.abs(libre))+' según tu presupuesto.',25,tinta,910,false,false)
  return svg+'</svg>'
}

function png(datos) {
  const { Resvg } = require('@resvg/resvg-js')
  const fontFiles = ['DejaVuSans','DejaVuSans-Bold'].map(f=>require.resolve('dejavu-fonts-ttf/ttf/'+f+'.ttf'))
  return new Resvg(dibujo(datos), {font:{loadSystemFonts:false,fontFiles}}).render().asPng()
}

module.exports = { dibujo, png, grupos }
