// Página pública del ticket (/t/:uid), para el enlace que se manda por WhatsApp.
import { estado, esc } from './core.js';
import { ticketHtml } from './ticket.js';

const hoja = document.getElementById('hoja');
const uid = location.pathname.split('/').filter(Boolean)[1] || '';
fetch(`/api/ticket/${encodeURIComponent(uid)}`)
  .then(async (r) => {
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Ticket no encontrado');
    estado.tienda = d.tienda;
    document.title = `Ticket ${d.venta.folio} · ${d.tienda.tienda_nombre}`;
    hoja.innerHTML = `${ticketHtml(d.venta, d.tienda)}<div class="acciones"><button type="button" id="imp">🖨 Imprimir / guardar PDF</button></div>`;
    document.getElementById('imp').addEventListener('click', () => window.print());
  })
  .catch((e) => { hoja.innerHTML = `<p>${esc(e.message)}</p>`; });
