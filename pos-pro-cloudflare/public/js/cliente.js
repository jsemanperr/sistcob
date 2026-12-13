// Pantalla para el cliente: muestra lo que la caja va registrando (misma computadora, segunda ventana o monitor).
const canal = new BroadcastChannel('pos-cliente');
const vista = document.getElementById('vista');
const fmt = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const din = (n) => fmt.format(Number(n) || 0);
const esc = (s) => String(s ?? '').replace(/[&<>"']/gu, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let tiendaNombre = 'Bienvenido';
let temporizador = null;
let enGracias = false;

const reloj = () => { document.getElementById('reloj').textContent = new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }); };
setInterval(reloj, 10_000);
reloj();

function espera() {
  vista.innerHTML = `<div class="espera"><div class="grande">${esc(tiendaNombre)}</div><p>¡Bienvenido! En un momento le atendemos.</p></div>`;
}

function pintar(m) {
  if (m.tienda) { tiendaNombre = m.tienda; document.getElementById('tienda').textContent = m.tienda; }
  if (m.tipo === 'venta' && !m.lineas?.length && enGracias) return; // deja ver el cambio unos segundos
  clearTimeout(temporizador);
  enGracias = false;
  if (m.tipo === 'gracias') {
    enGracias = true;
    vista.innerHTML = `<div class="gracias"><div class="grande">¡Gracias por su compra!</div>
      ${m.cambio > 0 ? `<p>Su cambio</p><div class="monto">${esc(din(m.cambio))}</div>` : `<p>Total pagado ${esc(din(m.total))}</p>`}
      ${m.ahorro > 0 ? `<p>Hoy ahorró ${esc(din(m.ahorro))} 🎉</p>` : ''}</div>`;
    temporizador = setTimeout(() => { enGracias = false; espera(); }, 12_000);
    return;
  }
  if (!m.lineas?.length) { espera(); return; }
  vista.innerHTML = `<div class="lista">${m.lineas.map((l) => `<div class="r"><span>${esc(l.nombre)}</span><span class="t">${esc(din(l.total))}</span>
      <small>${esc(l.cantidad)} × ${esc(din(l.precio))}</small>${l.promo ? `<span class="promo">✓ ${esc(l.promo)}</span>` : ''}</div>`).join('')}</div>
    <div class="lado">
      <div class="caja-total"><div class="etq">Total a pagar</div><div class="monto">${esc(din(m.total))}</div></div>
      <div class="dato"><span>Artículos</span><b>${esc(m.articulos)}</b></div>
      ${m.ahorro > 0 ? `<div class="dato ahorro"><span>Usted ahorra</span><span>${esc(din(m.ahorro))}</span></div>` : ''}
      ${m.cliente ? `<div class="dato"><span>Cliente</span><span>${esc(m.cliente)}${m.puntos ? ` · ⭐ ${esc(m.puntos)}` : ''}</span></div>` : ''}
      ${m.pagado > 0 ? `<div class="dato"><span>Recibido</span><span>${esc(din(m.pagado))}</span></div>` : ''}
      ${m.cambio > 0 ? `<div class="dato cambio"><span>Cambio</span><span>${esc(din(m.cambio))}</span></div>` : ''}
    </div>`;
  const lista = vista.querySelector('.lista');
  lista.scrollTop = lista.scrollHeight;
}

canal.onmessage = (e) => pintar(e.data || {});
canal.postMessage({ tipo: 'hola' });
espera();
