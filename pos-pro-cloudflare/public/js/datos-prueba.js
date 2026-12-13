// Generador de datos de prueba (faker): vista previa, descarga CSV/JSON/SQL y carga al catálogo.
import {
  api, esc, toast, error, confirmar, encabezado, registrarRuta, puede, $, ErrorApi,
} from './core.js';

async function descargarPost(ruta, body) {
  const r = await fetch(`/api${ruta}`, {
    method: 'POST', credentials: 'same-origin', headers: { 'X-POS': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!r.ok) throw new ErrorApi(r.status, await r.json().catch(() => ({ error: `Error ${r.status}` })));
  const nombre = /filename="([^"]+)"/u.exec(r.headers.get('Content-Disposition') || '')?.[1] || 'datos.csv';
  const url = URL.createObjectURL(await r.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

registrarRuta('datos-prueba', {
  titulo: 'Datos de prueba', icono: '🧪', grupo: 'Administración', permiso: 'productos',
  render: async (cont) => {
    const { tipos } = await api('/faker/tipos');
    cont.innerHTML = `${encabezado('Generador de datos de prueba')}
      <section class="card bo-cfg">
        <p class="muted">Crea datos inventados (nombres, teléfonos, RFC, productos con código de barras válido, ventas…) para probar el sistema,
        capacitar cajeros o hacer demos. Son ficticios: los correos son <code>@gmail.com</code> inventados y las «tarjetas» son marcadores inválidos.
        También funciona desde Telegram con <code>/faker clientes 50 csv</code>.</p>
        <form id="fk-form" class="form-grid" novalidate>
          <label class="field"><span>Tipo de datos</span><select id="fk-tipo">${tipos.map((t) => `<option value="${esc(t.id)}">${esc(t.nombre)}</option>`).join('')}</select></label>
          <label class="field"><span>Cantidad (1–5000)</span><input id="fk-cant" inputmode="numeric" value="50"></label>
          <label class="field"><span>Formato</span><select id="fk-formato"><option value="csv">CSV (Excel)</option><option value="json">JSON</option><option value="sql">SQL</option></select></label>
          <label class="field"><span>Semilla (opcional)</span><input id="fk-semilla" inputmode="numeric" placeholder="Misma semilla = mismos datos"></label>
        </form>
        <div class="acciones-fila" style="margin-top:12px">
          <button type="button" class="btn" id="fk-vista">👀 Vista previa</button>
          <button type="button" class="btn primary" id="fk-descargar">⬇️ Descargar</button>
          ${puede('config') ? '<button type="button" class="btn ghost" id="fk-cargar">➕ Cargar a mi tienda</button>' : ''}
        </div>
        <p class="muted bo-mini" id="fk-campos"></p>
      </section>
      <div id="fk-resultado"></div>`;
    const leer = () => ({
      tipo: $('#fk-tipo', cont).value, cantidad: Number($('#fk-cant', cont).value), formato: $('#fk-formato', cont).value,
      semilla: $('#fk-semilla', cont).value.trim() || undefined,
    });
    const campos = () => { const t = tipos.find((x) => x.id === $('#fk-tipo', cont).value); $('#fk-campos', cont).textContent = `Campos: ${t.campos.join(', ')}`; };
    $('#fk-tipo', cont).addEventListener('change', campos);
    campos();
    $('#fk-vista', cont).addEventListener('click', async () => {
      try {
        const r = await api('/faker/generar', { method: 'POST', body: { ...leer(), vista: true } });
        const cols = Object.keys(r.registros[0] || {});
        $('#fk-semilla', cont).value = String(r.semilla);
        $('#fk-resultado', cont).innerHTML = `<p class="muted">Mostrando ${r.registros.length} de ${r.total} · semilla ${esc(String(r.semilla))} (la dejé puesta para que la descarga sea idéntica)</p>
          <div class="tabla-cont"><table class="tabla"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
          <tbody>${r.registros.map((f) => `<tr>${cols.map((c) => `<td>${esc(f[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      } catch (e) { error(e); }
    });
    $('#fk-descargar', cont).addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { await descargarPost('/faker/generar', leer()); toast('Archivo descargado'); } catch (err) { error(err); } finally { b.disabled = false; }
    });
    $('#fk-cargar', cont)?.addEventListener('click', async () => {
      const d = leer();
      if (!['productos', 'clientes', 'proveedores'].includes(d.tipo)) return toast('Solo se pueden cargar productos, clientes o proveedores', 'aviso');
      if (!(d.cantidad >= 1 && d.cantidad <= 500)) return toast('Carga de 1 a 500 a la vez', 'aviso');
      if (!(await confirmar(`Se agregarán ${d.cantidad} ${d.tipo} inventados a tu tienda (marcados como «prueba»). ¿Continuar?`, { textoOk: 'Sí, cargar' }))) return;
      try { const r = await api('/faker/cargar', { method: 'POST', body: d }); toast(`Se agregaron ${r.insertados} ${r.tipo} de prueba`); } catch (e) { error(e); }
    });
  },
});
