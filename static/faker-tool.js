const form = document.querySelector('#generator-form');
const generateButton = document.querySelector('#generate');
const status = document.querySelector('#status');
const previewTitle = document.querySelector('#preview-title');
const previewHead = document.querySelector('#preview-head');
const previewBody = document.querySelector('#preview-body');
const count = document.querySelector('#count');
const safetyNote = document.querySelector('#safety-note');

function mostrarVista(registros) {
  const campos = Object.keys(registros[0] || {});
  previewHead.innerHTML = `<tr>${campos.map((campo) => `<th>${escapar(campo)}</th>`).join('')}</tr>`;
  previewBody.innerHTML = registros.slice(0, 20).map((registro) =>
    `<tr>${campos.map((campo) => `<td>${escapar(registro[campo] ?? '')}</td>`).join('')}</tr>`
  ).join('') || '<tr><td class="empty">No hay registros para mostrar.</td></tr>';
  previewTitle.textContent = 'Primeros 20 registros';
  count.textContent = `${registros.length.toLocaleString('es-MX')} registros`;
}

function escapar(valor) {
  return String(valor).replace(/[&<>"']/g, (caracter) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[caracter]);
}

function descargar(contenido, nombre, tipo) {
  const enlace = document.createElement('a');
  const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  enlace.href = url;
  enlace.download = nombre;
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  URL.revokeObjectURL(url);
}

form.addEventListener('change', () => {
  safetyNote.hidden = true;
});

form.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  generateButton.disabled = true;
  status.textContent = 'Generando…';
  try {
    const solicitud = Object.fromEntries(new FormData(form));
    solicitud.cantidad = Number(solicitud.cantidad);
    const formato = solicitud.formato;
    const solicitudJson = { ...solicitud, formato: 'json' };
    const respuesta = await fetch('/api/faker/generar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(solicitudJson),
    });
    const tipoContenido = respuesta.headers.get('content-type') || '';
    if (!respuesta.ok) {
      const detalle = tipoContenido.includes('application/json')
        ? (await respuesta.json()).detail
        : await respuesta.text();
      throw new Error(typeof detalle === 'string' ? detalle : 'No se pudieron generar los datos.');
    }

    const resultado = await respuesta.json();
    mostrarVista(resultado.registros);
    const notas = {
      tarjetas: 'Seguridad: los números de tarjeta son marcadores inválidos y el CVV aparece como NO-VALIDO. No son datos de pago.',
      usuarios: 'Las cuentas y contraseñas son ficticias; no las uses como credenciales reales.',
      clientes: 'Los correos terminan en example.test y no pueden recibir correo.',
    };
    safetyNote.textContent = notas[solicitud.tipo] || 'Datos sintéticos para pruebas; no representan registros reales.';
    safetyNote.hidden = false;

    if (formato === 'json') {
      descargar(
        JSON.stringify(resultado.registros, null, 2),
        `${solicitud.tipo}_${resultado.semilla}.json`,
        'application/json;charset=utf-8',
      );
    } else {
      status.textContent = 'Preparando el archivo seleccionado…';
      const exportacion = await fetch('/api/faker/generar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...solicitud, semilla: resultado.semilla }),
      });
      const tipoContenido = exportacion.headers.get('content-type') || '';
      if (!exportacion.ok) {
        const detalle = tipoContenido.includes('application/json')
          ? (await exportacion.json()).detail
          : await exportacion.text();
        throw new Error(typeof detalle === 'string' ? detalle : 'No se pudo preparar la descarga.');
      }
      const archivo = await exportacion.blob();
      const disposicion = exportacion.headers.get('content-disposition') || '';
      const nombre = disposicion.match(/filename="([^"]+)"/)?.[1]
        || `${solicitud.tipo}.${formato}`;
      descargar(archivo, nombre, tipoContenido);
      status.textContent = 'Vista previa lista; archivo generado y descargado.';
    }
    if (formato === 'json') status.textContent = 'Conjunto generado y descargado.';
  } catch (error) {
    status.textContent = error.message || 'Error al generar los datos.';
  } finally {
    generateButton.disabled = false;
  }
});