// Pagina privada para vincular el numero y ver si el lector esta vivo.
export const panel = llave => `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Milo en WhatsApp</title>
<style>
:root{color-scheme:light dark;--f:#f6f5f1;--t:#1d211f;--s:#5c645f;--c:#fff;--b:#d9dbd5;--v:#0f6b4f;--e:#9a3412}
@media(prefers-color-scheme:dark){:root{--f:#151917;--t:#eceeea;--s:#a3aca6;--c:#1e2421;--b:#343c38;--v:#5fd0a5;--e:#fdba74}}
*{box-sizing:border-box}body{margin:0;background:var(--f);color:var(--t);font:17px/1.5 system-ui,sans-serif}
main{max-width:480px;margin:0 auto;padding:28px 16px 48px}h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:0 0 8px}
p{margin:0 0 12px}.s{color:var(--s)}section{background:var(--c);border:1px solid var(--b);border-radius:12px;padding:16px;margin-top:16px}
label{display:block;font-weight:600;margin-bottom:6px}input,select,button{font:inherit;width:100%;min-height:48px;border-radius:8px;border:1px solid var(--b);padding:0 12px;background:var(--f);color:var(--t)}
button{margin-top:12px;background:var(--v);border-color:var(--v);color:var(--f);font-weight:600}button:disabled{opacity:.6}
.codigo{font:700 34px/1.2 ui-monospace,monospace;letter-spacing:.08em;text-align:center;margin:12px 0;user-select:all}
.e{color:var(--e)}ol{padding-left:22px;margin:0}[hidden]{display:none!important}
</style></head><body><main>
<h1>Milo en WhatsApp</h1><p class="s" id="estado" role="status">Consultando…</p>
<section id="vincular" hidden><h2>Vincular el número del bot</h2>
<form id="f"><label for="n">Número del bot, a 10 dígitos</label><input id="n" type="tel" inputmode="tel" autocomplete="off" required>
<button id="pedir">Pedir código</button></form><p class="e" id="error" role="alert"></p>
<div id="paso" hidden><p class="codigo" id="codigo"></p><ol>
<li>Abre WhatsApp con el número del bot.</li><li>Entra a Ajustes, Dispositivos vinculados, Vincular dispositivo.</li>
<li>Toca “Vincular con número de teléfono” y escribe el código.</li></ol><p class="s">El código dura cerca de un minuto.</p></div></section>
<section id="grupo" hidden><h2>Grupo que lee</h2><p id="cual"></p>
<div id="elegir"><label for="g">Cambiar grupo</label><select id="g"></select></div>
<button id="buscar" type="button">Actualizar lista de grupos</button></section>
<section id="aviso" hidden><h2>Último aviso</h2><p id="texto"></p></section>
</main><script>
const $=i=>document.getElementById(i),base='/${llave}/';
const pedir=(a,d)=>fetch(base+a,d&&{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(r=>r.json());
const hora=f=>new Date(f).toLocaleString('es-MX',{dateStyle:'medium',timeStyle:'short'});
const ver=c=>{$('paso').hidden=!c;if(c)$('codigo').textContent=c.slice(0,4)+'-'+c.slice(4)};
async function ciclo(){try{const e=await pedir('estado');
$('estado').textContent=!e.vinculado?'Falta vincular el número del bot.':(e.conectado?'Conectado a WhatsApp.':'Reconectando con WhatsApp…')+(e.pendientes?' Mensajes por atender: '+e.pendientes+'.':'')+(e.ultimo?' Último pago: '+hora(e.ultimo)+'.':'');
$('vincular').hidden=e.vinculado;ver(e.codigo);$('grupo').hidden=!e.vinculado;
const g=e.grupos.find(x=>x.id===e.grupo);
$('cual').textContent=e.grupo?'Leyendo: '+(g?g.nombre:'tu grupo')+'.':'Agrega este número a tu grupo y escribe un pago. Se queda con el primer grupo donde escriba alguien registrado en Milo.';
$('elegir').hidden=!e.grupos.length;
if(document.activeElement!==$('g')){$('g').replaceChildren(new Option('Elegir automáticamente',''),...e.grupos.map(x=>new Option(x.nombre,x.id)));$('g').value=e.grupo||''}
$('aviso').hidden=!e.aviso;if(e.aviso)$('texto').textContent=e.aviso.texto+' ('+hora(e.aviso.fecha)+')';
}catch{$('estado').textContent='No pude consultar el estado. Reintentando…'}setTimeout(ciclo,4000)}
$('f').onsubmit=async v=>{v.preventDefault();$('pedir').disabled=true;$('pedir').textContent='Pidiendo código…';$('error').textContent='';
try{const r=await pedir('vincular',{numero:$('n').value});if(r.error)$('error').textContent=r.error;else ver(r.codigo)}catch{$('error').textContent='No hubo respuesta. Inténtalo otra vez.'}
$('pedir').disabled=false;$('pedir').textContent='Pedir código'};
$('g').onchange=()=>pedir('grupo',{id:$('g').value});
$('buscar').onclick=()=>pedir('grupos',{});
ciclo();
</script></body></html>`
