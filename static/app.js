const state = { token: localStorage.getItem('pos_token'), user: null, cart: [], config: null, pushEnabled: false, notificationsEnabled: false };
const $ = (s) => document.querySelector(s);
const money = (n) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n || 0));
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
})[character]);
let notificationTimer = null;
let notificationCursorKey = null;
let notificationPreferenceKey = null;
let notificationCursor = 0;
let notificationPollRunning = false;
let notificationPollRequested = false;
let notificationVisibilityHandler = null;
let pedidosRefreshTimer = null;
let pedidosRefreshRunning = false;
let clientesRefreshTimer = null;
let clientesRefreshRunning = false;
let activeView = null;
let clientesOffset = 0;
let clientesSinCorreoOffset = 0;
let dashboardCharts = [];

async function revisarPersistencia() {
  try {
    const response = await fetch('/api/salud');
    if (!response.ok) throw new Error(`Estado HTTP ${response.status}`);
    const health = await response.json();
    if (!health.persistente) {
      const warning = $('#storage-warning');
      warning.textContent = 'Aviso de almacenamiento: esta instancia usa SQLite y podría perder datos al reiniciarse. El administrador debe conectar PostgreSQL persistente en Railway.';
      warning.hidden = false;
    }
  } catch (error) {
    console.error('No se pudo comprobar el almacenamiento del POS.', error);
  }
}

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;

  const response = await fetch(url, { ...options, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => ({ detail: 'Error de servidor' }));
    const error = new Error(body.detail || 'Error de servidor');
    error.status = response.status;
    throw error;
  }

  const contentType = response.headers.get('content-type') || '';
  return contentType.includes('application/json') ? response.json() : response;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.style.display = 'block';
  setTimeout(() => { t.style.display = 'none'; }, 3000);
}

async function init() {
  if (!state.token) return;
  try {
    state.user = await api('/api/auth/me');
    state.config = await api('/api/configuracion');
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    $('#user-name').textContent = state.user.nombre;
    $('#user-role').textContent = state.user.rol;
    if (state.user.rol === 'cajero') {
      document.querySelector('nav button[data-view="clientes"]').hidden = true;
    }
    $('#today').textContent = new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
    loadView(state.user.rol === 'cajero' ? 'pos' : 'dashboard');
    startNotifications();
  } catch (e) {
    if (e.status === 401) {
      localStorage.removeItem('pos_token');
      state.token = null;
      $('#login').classList.remove('hidden');
      $('#app').classList.add('hidden');
      $('#login-error').textContent = 'La sesión venció. Inicia sesión otra vez.';
      $('#login-error').hidden = false;
    } else {
      $('#login-error').textContent = 'No se pudo conectar con el POS. Tu sesión se conservó; vuelve a intentar.';
      $('#login-error').hidden = false;
      console.error('No se pudo iniciar el POS.', e);
    }
  }
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').hidden = true;
  try {
    const body = new URLSearchParams({
      username: $('#email').value,
      password: $('#password').value,
    });

    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Credenciales incorrectas');
    state.token = data.access_token;
    localStorage.setItem('pos_token', state.token);
    await init();
  } catch (e) {
    $('#login-error').textContent = e.message;
    $('#login-error').hidden = false;
  }
});

$('#logout').onclick = () => {
  detenerConsultaNotificaciones();
  localStorage.removeItem('pos_token');
  location.reload();
};

$('#enable-notifications').addEventListener('click', async () => {
  if (state.notificationsEnabled) {
    await desactivarNotificaciones();
    return;
  }
  await activarNotificaciones();
});

async function activarNotificaciones() {
  const button = $('#enable-notifications');
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !window.isSecureContext) {
    toast('Las alertas del dispositivo requieren HTTPS y un navegador compatible.');
    return false;
  }
  button.disabled = true;
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      toast('Permite las notificaciones del navegador para recibir alertas.');
      updateNotificationButton();
      return false;
    }
    await prepararCursorNotificaciones();
    const registration = await navigator.serviceWorker.ready;
    const config = await api('/api/notificaciones/push/configuracion');
    if (config.habilitadas && registration.pushManager) {
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidKey(config.clave_publica),
        });
      }
      await api('/api/notificaciones/push/suscripciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription),
      });
      state.pushEnabled = true;
    } else {
      state.pushEnabled = false;
    }
    state.notificationsEnabled = true;
    guardarPreferenciaNotificaciones();
    updateNotificationButton();
    iniciarConsultaNotificaciones();
    await pollNotifications();
    toast(state.pushEnabled
      ? 'Alertas activadas en este dispositivo, incluso en segundo plano.'
      : 'Alertas activadas mientras el POS permanezca abierto.');
    return true;
  } catch (error) {
    console.error('No se pudieron activar las notificaciones del dispositivo.', error);
    toast(error.message || 'No se pudieron activar las alertas en este navegador.');
    return false;
  } finally {
    button.disabled = false;
  }
}

async function desactivarNotificaciones() {
  const button = $('#enable-notifications');
  button.disabled = true;
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = registration.pushManager
      ? await registration.pushManager.getSubscription()
      : null;
    if (subscription) {
      await api('/api/notificaciones/push/suscripciones', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription),
      });
      const cancelada = await subscription.unsubscribe();
      if (!cancelada && await registration.pushManager.getSubscription()) {
        throw new Error('El navegador no pudo cancelar la suscripción push.');
      }
    }
    const avisosPendientes = await registration.getNotifications();
    avisosPendientes
      .filter((aviso) => aviso.title === 'POS Virtual')
      .forEach((aviso) => aviso.close());
    state.notificationsEnabled = false;
    state.pushEnabled = false;
    guardarPreferenciaNotificaciones();
    detenerConsultaNotificaciones();
    updateNotificationButton();
    toast('Notificaciones apagadas en este dispositivo.');
  } catch (error) {
    console.error('No se pudieron desactivar las notificaciones del dispositivo.', error);
    toast(error.message || 'No se pudieron apagar las notificaciones. Intenta otra vez.');
  } finally {
    button.disabled = false;
  }
}

function guardarPreferenciaNotificaciones() {
  if (notificationPreferenceKey) {
    localStorage.setItem(notificationPreferenceKey, String(state.notificationsEnabled));
  }
}

function iniciarConsultaNotificaciones() {
  if (!state.notificationsEnabled || notificationTimer) return;
  notificationTimer = setInterval(pollNotifications, 12000);
  notificationVisibilityHandler = () => {
    if (!document.hidden && state.notificationsEnabled) pollNotifications();
  };
  document.addEventListener('visibilitychange', notificationVisibilityHandler);
}

function detenerConsultaNotificaciones() {
  if (notificationTimer) clearInterval(notificationTimer);
  notificationTimer = null;
  notificationPollRequested = false;
  if (notificationVisibilityHandler) {
    document.removeEventListener('visibilitychange', notificationVisibilityHandler);
    notificationVisibilityHandler = null;
  }
}

function decodeVapidKey(key) {
  const padding = '='.repeat((4 - key.length % 4) % 4);
  const raw = atob((key + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function updateNotificationButton() {
  const button = $('#enable-notifications');
  if (!button) return;
  button.classList.toggle('is-on', state.notificationsEnabled);
  button.setAttribute('aria-checked', String(state.notificationsEnabled));
  button.setAttribute(
    'aria-label',
    state.notificationsEnabled ? 'Notificaciones activadas' : 'Notificaciones apagadas',
  );
  $('#notification-label').textContent = state.notificationsEnabled
    ? (state.pushEnabled ? 'Alertas activadas' : 'Alertas activas aquí')
    : 'Alertas apagadas';
  button.title = state.pushEnabled
    ? 'Las alertas push llegan aunque el POS esté en segundo plano. Pulsa para apagarlas en este dispositivo.'
    : state.notificationsEnabled
      ? 'Las alertas se muestran mientras el POS permanezca abierto. Pulsa para apagarlas.'
      : 'Pulsa para activar o apagar las notificaciones de este dispositivo.';
}

async function startNotifications() {
  const button = $('#enable-notifications');
  if (!button || !['admin', 'supervisor', 'cajero'].includes(state.user?.rol)) {
    if (button) button.hidden = true;
    return;
  }
  notificationPreferenceKey = `pos_notifications_enabled_${state.user.id}`;
  const preferidas = localStorage.getItem(notificationPreferenceKey) === 'true';
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !window.isSecureContext) {
    state.notificationsEnabled = false;
    button.disabled = true;
    button.title = 'Las alertas del dispositivo requieren HTTPS y un navegador compatible.';
    $('#notification-label').textContent = 'Alertas no disponibles';
    button.setAttribute('aria-label', 'Alertas no disponibles');
    return;
  }
  try {
    const config = await api('/api/notificaciones/push/configuracion');
    const registration = await navigator.serviceWorker.ready;
    const subscription = registration.pushManager
      ? await registration.pushManager.getSubscription()
      : null;
    if (config.habilitadas && subscription) {
      await api('/api/notificaciones/push/suscripciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription),
      });
      state.pushEnabled = true;
      state.notificationsEnabled = true;
      guardarPreferenciaNotificaciones();
    } else if (preferidas && Notification.permission === 'granted') {
      state.notificationsEnabled = true;
    }
  } catch (error) {
    console.error('No se pudo restaurar la suscripción de notificaciones.', error);
    if (!preferidas) state.notificationsEnabled = false;
  }
  updateNotificationButton();
  if (!state.notificationsEnabled) return;
  try {
    await prepararCursorNotificaciones();
    iniciarConsultaNotificaciones();
  } catch (error) {
    console.error('No se pudo iniciar el sondeo de notificaciones.', error);
    if (!state.pushEnabled) {
      state.notificationsEnabled = false;
      guardarPreferenciaNotificaciones();
      updateNotificationButton();
    }
  }
}

async function prepararCursorNotificaciones() {
  notificationCursorKey = `pos_notification_cursor_${state.user.id}`;
  const savedCursor = localStorage.getItem(notificationCursorKey);
  if (savedCursor === null) {
    try {
      const latest = await api('/api/notificaciones/actual');
      notificationCursor = Number(latest.id || 0);
      localStorage.setItem(notificationCursorKey, String(notificationCursor));
    } catch (error) {
      console.error('No se pudo iniciar el cursor de notificaciones.', error);
      throw error;
    }
  } else {
    notificationCursor = Number(savedCursor) || 0;
  }

}

async function pollNotifications() {
  if (!state.notificationsEnabled || !notificationCursorKey || !state.token) return;
  if (notificationPollRunning) {
    notificationPollRequested = true;
    return;
  }
  notificationPollRunning = true;
  try {
    const events = await api(`/api/notificaciones?despues=${notificationCursor}`);
    for (const event of events) {
      notificationCursor = Math.max(notificationCursor, Number(event.id));
      if (!state.notificationsEnabled) continue;
      if (Notification.permission === 'granted' && !state.pushEnabled) {
        const registration = await navigator.serviceWorker.ready;
        if (!state.notificationsEnabled) continue;
        await registration.showNotification('POS Virtual', {
          body: event.mensaje,
          icon: '/static/icon.svg',
          badge: '/static/icon.svg',
          tag: `pos-event-${event.id}`,
          data: { url: '/' },
        });
      } else if (!document.hidden) {
        toast(event.mensaje);
      }
    }
    if (events.length) localStorage.setItem(notificationCursorKey, String(notificationCursor));
  } catch (error) {
    console.error('No se pudieron consultar las notificaciones del POS.', error);
  } finally {
    notificationPollRunning = false;
    if (notificationPollRequested) {
      notificationPollRequested = false;
      if (state.notificationsEnabled) pollNotifications();
    }
  }
}

document.querySelectorAll('nav button').forEach((b) => {
  b.onclick = () => loadView(b.dataset.view);
});

async function loadView(view) {
  activeView = view;
  if (pedidosRefreshTimer) clearInterval(pedidosRefreshTimer);
  pedidosRefreshTimer = null;
  if (clientesRefreshTimer) clearInterval(clientesRefreshTimer);
  clientesRefreshTimer = null;
  if (view === 'pedidos') {
    pedidosRefreshTimer = setInterval(async () => {
      if (activeView !== 'pedidos' || pedidosRefreshRunning) return;
      pedidosRefreshRunning = true;
      try {
        await pedidosWeb();
      } catch (error) {
        console.error('No se pudo actualizar la lista de pedidos.', error);
      } finally {
        pedidosRefreshRunning = false;
      }
    }, 15000);
  }
  if (view === 'clientes') {
    clientesRefreshTimer = setInterval(async () => {
      if (activeView !== 'clientes' || clientesRefreshRunning) return;
      clientesRefreshRunning = true;
      try {
        await cargarClientes($('#customer-search')?.value.trim() || '');
      } catch (error) {
        console.error('No se pudo actualizar el directorio de clientes.', error);
      } finally {
        clientesRefreshRunning = false;
      }
    }, 30000);
  }
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $('#view-title').textContent = { dashboard: 'Dashboard', pos: 'Punto de venta', caja: 'Caja y corte', productos: 'Productos', inventario: 'Inventario', clientes: 'Clientes', pedidos: 'Pedidos web', reportes: 'Reportes' }[view];

  try {
    if (view === 'dashboard') await dashboard();
    if (view === 'pos') await pos();
    if (view === 'caja') await caja();
    if (view === 'productos') await productos();
    if (view === 'inventario') await inventario();
    if (view === 'clientes') {
      clientesOffset = 0;
      clientesSinCorreoOffset = 0;
      await cargarClientes();
    }
    if (view === 'pedidos') await pedidosWeb();
    if (view === 'reportes') await reportes();
  } catch (e) {
    toast(e.message);
  }
}

async function cargarClientes(search = '') {
  const params = new URLSearchParams({
    q: search,
    limite: '100',
    offset: String(clientesOffset),
    offset_sin_correo: String(clientesSinCorreoOffset),
  });
  const data = await api(`/api/clientes?${params}`);
  $('#view').innerHTML = `
    <div class="section-title"><div><h2>Directorio de compradores</h2><span class="muted">${Number(data.total).toLocaleString('es-MX')} perfiles guardados en la base de datos</span></div><button id="client-add">Nuevo cliente</button></div>
    <div class="toolbar"><input id="customer-search" type="search" placeholder="Buscar por nombre, correo, RFC o teléfono" value="${escapeHtml(search)}" aria-label="Buscar compradores"><label class="secondary file-button">Importar CSV<input id="customer-csv" type="file" accept=".csv,text/csv" hidden></label></div>
    <div class="card"><table><thead><tr><th>Comprador</th><th>Correo</th><th>Teléfono</th><th>Dirección</th><th>Datos de perfil</th><th>Pedidos</th><th>Última compra</th><th>Acciones</th></tr></thead>
    <tbody>${data.clientes.map((cliente) => `
      <tr><td><b>${escapeHtml(cliente.nombre)}</b>${cliente.es_prueba ? '<br><small class="cyan">Perfil de prueba</small>' : ''}</td>
      <td>${escapeHtml(cliente.email || '—')}</td><td>${escapeHtml(cliente.telefono || '—')}</td>
      <td>${escapeHtml(cliente.direccion || '—')}</td><td><details><summary>Ver perfil</summary><small>RFC: ${escapeHtml(cliente.rfc || '—')}<br>CURP: ${escapeHtml(cliente.curp || '—')}<br>Nacimiento: ${cliente.fecha_nacimiento ? new Date(`${cliente.fecha_nacimiento}T00:00:00`).toLocaleDateString('es-MX') : '—'}</small></details></td>
      <td>${Number(cliente.compras).toLocaleString('es-MX')} · ${money(cliente.total_compras)}</td>
      <td>${cliente.ultima_compra ? new Date(cliente.ultima_compra).toLocaleString('es-MX') : 'Sin compras todavía'}</td>
      <td><button class="secondary mini" data-edit-client="${cliente.id}">Editar</button><button class="danger mini" data-delete-client="${cliente.id}">Eliminar</button></td></tr>
    `).join('') || '<tr><td colspan="8" class="empty">No hay compradores con esos datos.</td></tr>'}</tbody></table></div>
    ${data.total_sin_correo ? `
      <div class="section-title"><div><h2>Compradores que no compartieron correo</h2><span class="muted">${data.total_sin_correo} registros</span></div></div>
      <div class="card"><table><thead><tr><th>Nombre</th><th>Teléfono</th><th>Dirección</th><th>Pedidos</th><th>Total</th><th>Última compra</th></tr></thead><tbody>
      ${data.compradores_sin_correo.map((cliente) => `<tr><td>${escapeHtml(cliente.nombre)}</td><td>${escapeHtml(cliente.telefono || '—')}</td><td>${escapeHtml(cliente.direccion || '—')}</td><td>${cliente.compras}</td><td>${money(cliente.total_compras)}</td><td>${new Date(cliente.ultima_compra).toLocaleString('es-MX')}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="section-title"><span class="muted">Mostrando ${Math.min(data.offset_sin_correo + 1, data.total_sin_correo)}–${Math.min(data.offset_sin_correo + data.compradores_sin_correo.length, data.total_sin_correo)} de ${data.total_sin_correo}</span><div class="toolbar"><button class="secondary" id="no-email-prev" ${data.offset_sin_correo <= 0 ? 'disabled' : ''}>Anterior</button><button class="secondary" id="no-email-next" ${data.offset_sin_correo + data.limite >= data.total_sin_correo ? 'disabled' : ''}>Siguiente</button></div></div>` : ''}
    <div class="section-title"><span class="muted">Mostrando ${Math.min(data.offset + 1, data.total)}–${Math.min(data.offset + data.clientes.length, data.total)} de ${data.total}</span><div class="toolbar"><button class="secondary" id="clients-prev" ${data.offset <= 0 ? 'disabled' : ''}>Anterior</button><button class="secondary" id="clients-next" ${data.offset + data.limite >= data.total ? 'disabled' : ''}>Siguiente</button></div></div>
    <p class="muted">Los datos de contacto e historial se guardan en la base del POS. Los perfiles Faker están marcados como prueba. RFC, CURP y fecha de nacimiento solo aparecen si ya están cargados en el perfil.</p>`;
  $('#client-add').addEventListener('click', () => editarCliente());
  document.querySelectorAll('[data-edit-client]').forEach((button) => {
    button.addEventListener('click', () => {
      const cliente = data.clientes.find((item) => item.id === Number(button.dataset.editClient));
      if (cliente) editarCliente(cliente);
    });
  });
  document.querySelectorAll('[data-delete-client]').forEach((button) => {
    button.addEventListener('click', () => {
      const cliente = data.clientes.find((item) => item.id === Number(button.dataset.deleteClient));
      if (cliente) eliminarCliente(cliente, search);
    });
  });
  $('#customer-csv').addEventListener('change', (event) => importarClientesCsv(event.currentTarget));
  let searchTimer;
  $('#customer-search').addEventListener('input', (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      clientesOffset = 0;
      clientesSinCorreoOffset = 0;
      cargarClientes(event.target.value.trim());
    }, 250);
  });
  $('#clients-prev').addEventListener('click', () => {
    clientesOffset = Math.max(0, data.offset - data.limite);
    cargarClientes(search);
  });
  $('#clients-next').addEventListener('click', () => {
    clientesOffset = data.offset + data.limite;
    cargarClientes(search);
  });
  if (data.total_sin_correo) {
    $('#no-email-prev').addEventListener('click', () => {
      clientesSinCorreoOffset = Math.max(0, data.offset_sin_correo - data.limite);
      cargarClientes(search);
    });
    $('#no-email-next').addEventListener('click', () => {
      clientesSinCorreoOffset = data.offset_sin_correo + data.limite;
      cargarClientes(search);
    });
  }
}

function editarCliente(cliente = null) {
  const editando = Boolean(cliente);
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-card client-form">
      <h2>${editando ? 'Editar cliente' : 'Nuevo cliente'}</h2>
      <p class="muted">Los perfiles importados desde el CSV quedan marcados como datos de prueba.</p>
      <div class="form-grid">
        <label>Nombre *<input id="client-name" maxlength="180" value="${escapeHtml(cliente?.nombre || '')}" required></label>
        <label>Correo *<input id="client-email" type="email" maxlength="180" value="${escapeHtml(cliente?.email || '')}" required></label>
        <label>Teléfono<input id="client-phone" maxlength="30" value="${escapeHtml(cliente?.telefono || '')}"></label>
        <label>Dirección<input id="client-address" maxlength="300" value="${escapeHtml(cliente?.direccion || '')}"></label>
        <label>RFC<input id="client-rfc" maxlength="13" value="${escapeHtml(cliente?.rfc || '')}"></label>
        <label>CURP<input id="client-curp" maxlength="18" value="${escapeHtml(cliente?.curp || '')}"></label>
        <label>Fecha de nacimiento<input id="client-birth" type="date" value="${escapeHtml(cliente?.fecha_nacimiento || '')}"></label>
      </div>
      <div class="modal-actions">
        <button class="secondary" onclick="this.closest('.modal').remove()">Cancelar</button>
        <button onclick="guardarCliente(${cliente?.id ?? 'null'}, this)">Guardar cliente</button>
      </div>
    </div>`;
  document.body.append(modal);
  $('#client-name').focus();
}

async function guardarCliente(id, button) {
  const data = {
    nombre: $('#client-name').value.trim(),
    email: $('#client-email').value.trim(),
    telefono: $('#client-phone').value.trim() || null,
    direccion: $('#client-address').value.trim() || null,
    rfc: $('#client-rfc').value.trim() || null,
    curp: $('#client-curp').value.trim() || null,
    fecha_nacimiento: $('#client-birth').value || null,
  };
  if (!data.nombre || !data.email || !$('#client-email').validity.valid) {
    toast('Escribe un nombre y un correo válido.');
    return;
  }
  try {
    await api(id ? `/api/clientes/${id}` : '/api/clientes', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    button.closest('.modal').remove();
    toast(id ? 'Cliente actualizado.' : 'Cliente registrado.');
    await cargarClientes($('#customer-search')?.value.trim() || '');
  } catch (error) {
    toast(error.message);
  }
}

async function eliminarCliente(cliente, busqueda) {
  if (!confirm(`¿Eliminar a ${cliente.nombre}? El historial de compras no se borra.`)) return;
  try {
    await api(`/api/clientes/${cliente.id}`, { method: 'DELETE' });
    toast('Cliente eliminado.');
    await cargarClientes(busqueda);
  } catch (error) {
    toast(error.message);
  }
}

async function importarClientesCsv(input) {
  const archivo = input.files?.[0];
  if (!archivo) return;
  const formulario = new FormData();
  formulario.append('archivo', archivo);
  try {
    const resultado = await api('/api/clientes/importar', {
      method: 'POST',
      body: formulario,
    });
    toast(`Importación lista: ${resultado.insertados.toLocaleString('es-MX')} nuevos; ${resultado.duplicados_omitidos.toLocaleString('es-MX')} duplicados omitidos.`);
    await cargarClientes('');
  } catch (error) {
    toast(error.message);
  } finally {
    input.value = '';
  }
}

async function pedidosWeb() {
  const [pedidos, simulacion, estadoSimulacion] = await Promise.all([
    api('/api/pedidos'),
    api('/api/reportes/compras-simuladas'),
    api('/api/simulacion/estado'),
  ]);
  $('#view').innerHTML = `
    <div class="section-title"><div><h2>Pedidos de la tienda pública</h2><span class="muted">Reservas hechas desde /tienda</span></div><a class="secondary" href="/tienda" target="_blank" style="padding:12px;border-radius:10px">Abrir tienda</a></div>
    <div class="grid">
      <div class="card"><span class="muted">Compras de prueba</span><div class="metric">${simulacion.compras}</div><span class="muted">No afectan caja ni inventario</span><br><small class="${estadoSimulacion.activa ? 'green' : 'muted'}">${estadoSimulacion.activa ? `Simulación activa · cada ${estadoSimulacion.intervalo_segundos} s` : 'Simulación automática inactiva'}</small></div>
      <div class="card"><span class="muted">Total simulado</span><div class="metric cyan">${money(simulacion.total)}</div><span class="muted">Histórico de demostración</span></div>
      <div class="card"><span class="muted">Compras este mes</span><div class="metric">${money(simulacion.total_mes)}</div><span class="muted">Solo registros simulados</span></div>
    </div>
    <div class="section-title"><h2>Clientes de prueba con mayor compra</h2></div>
    <div class="card">
      <table><thead><tr><th>Cliente de prueba</th><th>Correo</th><th>Compras</th><th>Total</th></tr></thead>
      <tbody>${simulacion.top_clientes.map((cliente) => `
        <tr><td>${escapeHtml(cliente.nombre)}</td><td>${escapeHtml(cliente.email || '—')}</td><td>${cliente.compras}</td><td class="cyan">${money(cliente.total)}</td></tr>
      `).join('') || '<tr><td colspan="4" class="empty">Aún no hay compras simuladas.</td></tr>'}</tbody></table>
    </div>
    <div class="section-title"><h2>Pedidos y compras</h2></div>
    <div class="card">
      <table><thead><tr><th>Folio / Tipo</th><th>Cliente</th><th>Entrega</th><th>Total</th><th>Estado</th><th>Comprobante</th><th>Acción</th></tr></thead>
      <tbody>${pedidos.map((pedido) => `
        <tr>
          <td><b>${escapeHtml(pedido.folio)}</b><br><small class="${pedido.simulado ? 'cyan' : 'muted'}">${pedido.simulado ? 'Compra simulada' : 'Pedido real'} · ${new Date(pedido.fecha).toLocaleString('es-MX')}</small></td>
          <td>${escapeHtml(pedido.cliente_nombre)}<br><small class="muted">${escapeHtml(pedido.cliente_telefono)} · ${escapeHtml(pedido.cliente_email || '')}</small></td>
          <td>${pedido.entrega_tipo === 'entrega' ? escapeHtml(pedido.direccion || '') : 'Recoger en tienda'}</td>
          <td class="cyan">${money(pedido.total)}</td>
          <td>${pedido.estado}</td>
          <td>${pedido.ticket_url ? `<a href="${escapeHtml(pedido.ticket_url)}" target="_blank" rel="noopener">Abrir ticket</a>` : '—'}</td>
          <td><select onchange="cambiarEstadoPedido(${pedido.id}, this.value)">${['pendiente', 'confirmado', 'en_camino', 'entregado', 'cancelado'].map((estado) => `<option value="${estado}" ${estado === pedido.estado ? 'selected' : ''}>${estado.replace('_', ' ')}</option>`).join('')}</select></td>
        </tr>`).join('') || '<tr><td colspan="7" class="empty">Todavía no hay pedidos.</td></tr>'}</tbody>
      </table>
    </div>`;
}

async function cambiarEstadoPedido(id, estado) {
  try {
    await api(`/api/pedidos/${id}/estado`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ estado }) });
    toast('Estado del pedido actualizado');
    await pedidosWeb();
  } catch (error) {
    toast(error.message);
    await pedidosWeb();
  }
}

async function dashboard() {
  const [data, caja, simulacion] = await Promise.all([
    api('/api/reportes/dashboard'),
    api('/api/cajas/actual'),
    api('/api/simulacion/estado'),
  ]);
  dashboardCharts.forEach((chart) => chart.destroy());
  dashboardCharts = [];
  $('#view').innerHTML = `
    <div class="section-title dashboard-heading"><div><h2>Resumen de operación</h2><span class="muted">Ventas completadas y gastos capturados · cifras en MXN</span><span class="simulation-status ${simulacion.activa ? 'is-active' : ''}">${simulacion.activa ? `● Simulación activa · ${simulacion.compras_por_ronda} compras cada ${simulacion.intervalo_segundos}s` : '● Simulación pausada'}</span></div><button class="secondary" onclick="loadView('reportes')">Ver reportes</button></div>
    <div class="grid dashboard-kpis">
      <div class="card">
        <span class="muted">Ventas de hoy</span>
        <div class="metric">${data.hoy.ventas}</div>
        <span class="muted">POS completadas · ${data.hoy.pedidos_web} pedidos web aparte</span>
      </div>
      <div class="card">
        <span class="muted">Ingresos de hoy</span>
        <div class="metric cyan">${money(data.hoy.ingresos)}</div>
        <span class="muted">Ventas POS completadas</span>
      </div>
      <div class="card">
        <span class="muted">Gastos de hoy</span>
        <div class="metric red">${money(data.hoy.gastos)}</div>
        <span class="muted">Capturados por administración</span>
      </div>
      <div class="card">
        <span class="muted">Neto del mes</span>
        <div class="metric ${Number(data.mes.neto) >= 0 ? 'green' : 'red'}">${money(data.mes.neto)}</div>
        <span class="muted">${money(data.mes.ingresos)} ingresos − ${money(data.mes.gastos)} gastos · ${data.mes.pedidos_web} pedidos web aparte</span>
      </div>
    </div>
    <div class="grid dashboard-kpis dashboard-secondary-kpis">
      <div class="card"><span class="muted">Clientes</span><div class="metric">${Number(data.clientes.total).toLocaleString('es-MX')}</div><span class="muted">${Number(data.clientes.con_correo).toLocaleString('es-MX')} correos · ${Number(data.clientes.con_telefono).toLocaleString('es-MX')} teléfonos</span></div>
      <div class="card"><span class="muted">Productos activos</span><div class="metric">${Number(data.inventario.productos).toLocaleString('es-MX')}</div><span class="muted">${Number(data.inventario.unidades).toLocaleString('es-MX')} unidades en inventario</span></div>
      <div class="card"><span class="muted">Valor del inventario</span><div class="metric cyan">${money(data.inventario.valor_costo)}</div><span class="muted">Estimado al costo actual registrado</span></div>
      <div class="card"><span class="muted">Alertas de inventario</span><div class="metric ${data.inventario.bajo_stock ? 'red' : 'green'}">${data.inventario.bajo_stock}</div><span class="muted">Productos bajo mínimo</span></div>
    </div>
    <div class="dashboard-charts">
      <div class="card"><div class="section-title"><h2>Ingresos diarios · 30 días</h2></div><div class="chart-wrap"><canvas id="dashboard-daily-chart"></canvas></div></div>
      <div class="card"><div class="section-title"><h2>Ingresos y gastos · 6 meses</h2></div><div class="chart-wrap"><canvas id="dashboard-monthly-chart"></canvas></div></div>
    </div>
    <div class="dashboard-charts dashboard-detail-charts">
      <div class="card"><div class="section-title"><h2>Productos más vendidos · 30 días</h2></div><div class="chart-wrap chart-wrap-small"><canvas id="dashboard-products-chart"></canvas></div></div>
      <div class="card">
        <span class="muted">Caja</span>
        <div class="metric ${caja.abierta ? 'green' : 'red'}">${caja.abierta ? 'Abierta' : 'Cerrada'}</div>
        ${caja.abierta
          ? `<span class="muted">Efectivo esperado: ${money(caja.efectivo_esperado)}</span><button class="secondary full" onclick="cerrarCaja(${caja.id})">Cerrar caja</button>`
          : '<button class="secondary full" onclick="abrirCaja()">Abrir caja</button>'}
      </div>
    </div>
    <div class="dashboard-charts dashboard-tables">
      <div>
        <div class="section-title"><h2>Últimas ventas</h2><button class="secondary" onclick="loadView('pos')">Nueva venta</button></div>
        <div class="card">
          <table>
            <thead><tr><th>Folio</th><th>Hora</th><th>Cliente</th><th>Total</th><th>Ticket</th></tr></thead>
            <tbody>
              ${data.ultimas_ventas.map(v => `
                <tr><td>${escapeHtml(v.folio)}</td><td>${escapeHtml(v.hora)}</td><td>${escapeHtml(v.cliente)}</td><td class="cyan">${money(v.total)}</td>
                  <td><button class="secondary" data-ticket-id="${v.id}" data-ticket-folio="${escapeHtml(v.folio)}">Ver ticket</button></td></tr>
              `).join('') || `<tr><td colspan="5" class="empty">Aún no hay ventas</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
      <div>
        <div class="section-title"><h2>Directorio reciente</h2><button class="secondary" onclick="loadView('clientes')">Ver clientes</button></div>
        <div class="card">
          <table>
            <thead><tr><th>Nombre</th><th>Correo</th><th>Teléfono</th></tr></thead>
            <tbody>
              ${data.clientes_recientes.map(c => `<tr><td>${escapeHtml(c.nombre)}</td><td>${escapeHtml(c.correo || '—')}</td><td>${escapeHtml(c.telefono || '—')}</td></tr>`).join('') || `<tr><td colspan="3" class="empty">Sin clientes registrados</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
      <div>
        <div class="section-title"><div><h2>Pedidos web recientes</h2><span class="muted">${data.pedidos_pendientes} pedidos pendientes</span></div><button class="secondary" onclick="loadView('pedidos')">Gestionar pedidos</button></div>
        <div class="card">
          <table><thead><tr><th>Folio / fecha</th><th>Cliente y contacto</th><th>Estado</th><th>Total solicitado</th></tr></thead>
            <tbody>${data.pedidos_recientes.map(p => `<tr><td>${escapeHtml(p.folio)}<br><small class="muted">${new Date(p.fecha).toLocaleDateString('es-MX')}</small></td><td>${escapeHtml(p.cliente)}<br><small class="muted">${escapeHtml(p.correo || p.telefono || 'Sin contacto')}</small></td><td>${escapeHtml(p.estado)}</td><td class="cyan">${money(p.total)}</td></tr>`).join('') || `<tr><td colspan="4" class="empty">Sin pedidos web</td></tr>`}</tbody>
          </table>
        </div>
      </div>
    </div>
    <div class="dashboard-charts dashboard-tables expense-section">
      <div>
        <div class="section-title"><div><h2>Gastos recientes</h2><span class="muted">Registro manual; no se inventan egresos.</span></div></div>
        <div class="card">
          <table><thead><tr><th>Fecha</th><th>Concepto</th><th>Categoría</th><th>Método</th><th>Monto</th></tr></thead>
            <tbody>${data.gastos_recientes.map(g => `<tr><td>${new Date(g.fecha).toLocaleDateString('es-MX')}</td><td>${escapeHtml(g.concepto)}<br><small class="muted">${escapeHtml(g.usuario)}</small></td><td>${escapeHtml(g.categoria)}</td><td>${escapeHtml(g.metodo_pago)}</td><td class="red">${money(g.monto)}</td></tr>`).join('') || `<tr><td colspan="5" class="empty">Aún no hay gastos registrados</td></tr>`}</tbody>
          </table>
        </div>
      </div>
      <div>
        <div class="section-title"><h2>Registrar gasto</h2></div>
        <form id="expense-form" class="card expense-form">
          <label>Concepto<input name="concepto" maxlength="180" placeholder="Ej. Compra de bolsas" required></label>
          <div class="form-grid">
            <label>Categoría<select name="categoria" required><option value="Insumos">Insumos</option><option value="Servicios">Servicios</option><option value="Renta">Renta</option><option value="Nómina">Nómina</option><option value="Transporte">Transporte</option><option value="Mantenimiento">Mantenimiento</option><option value="Otros">Otros</option></select></label>
            <label>Monto (MXN)<input name="monto" type="number" min="0.01" max="9999999999.99" step="0.01" placeholder="0.00" required></label>
          </div>
          <div class="form-grid">
            <label>Fecha<input name="fecha" type="date" value="${new Date().toISOString().slice(0, 10)}" required></label>
            <label>Método de pago<select name="metodo_pago"><option value="efectivo">Efectivo</option><option value="tarjeta">Tarjeta</option><option value="transferencia">Transferencia</option><option value="otro">Otro</option></select></label>
          </div>
          <label>Notas (opcional)<input name="notas" maxlength="500" placeholder="Referencia o detalle"></label>
          <button type="submit" class="full">Guardar gasto</button>
        </form>
      </div>
    </div>
  `;
  if (typeof Chart === 'function') {
    const chartOptions = { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: '#c3cfdb' } } }, scales: { x: { ticks: { color: '#91a0b2' }, grid: { color: '#2a3442' } }, y: { beginAtZero: true, ticks: { color: '#91a0b2', callback: (value) => money(value) }, grid: { color: '#2a3442' } } } };
    dashboardCharts.push(new Chart($('#dashboard-daily-chart'), {
      type: 'line',
      data: { labels: data.dias.map((item) => new Date(`${item.fecha}T12:00:00`).toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })), datasets: [{ label: 'Ingresos MXN', data: data.dias.map((item) => Number(item.ingresos)), borderColor: '#25d8ff', backgroundColor: '#25d8ff24', fill: true, tension: 0.35 }] },
      options: chartOptions,
    }));
    dashboardCharts.push(new Chart($('#dashboard-monthly-chart'), {
      type: 'bar',
      data: { labels: data.meses.map((item) => item.mes), datasets: [{ label: 'Ingresos', data: data.meses.map((item) => Number(item.ingresos)), backgroundColor: '#25d8ff' }, { label: 'Gastos registrados', data: data.meses.map((item) => Number(item.gastos)), backgroundColor: '#ff6b6b' }] },
      options: chartOptions,
    }));
    dashboardCharts.push(new Chart($('#dashboard-products-chart'), {
      type: 'bar',
      data: { labels: data.productos_top.map((item) => item.nombre), datasets: [{ label: 'Unidades vendidas', data: data.productos_top.map((item) => Number(item.unidades)), backgroundColor: '#32d583' }] },
      options: { ...chartOptions, indexAxis: 'y', scales: { x: { beginAtZero: true, ticks: { color: '#91a0b2' }, grid: { color: '#2a3442' } }, y: { ticks: { color: '#c3cfdb' }, grid: { color: '#2a3442' } } } },
    }));
  }
  document.querySelectorAll('[data-ticket-id]').forEach((button) => {
    button.addEventListener('click', () => verTicket(button.dataset.ticketId, button.dataset.ticketFolio));
  });
  $('#expense-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const gasto = Object.fromEntries(form.entries());
    gasto.monto = Number(gasto.monto);
    try {
      await api('/api/gastos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(gasto) });
      toast('Gasto registrado correctamente');
      await dashboard();
    } catch (error) {
      toast(error.message);
    }
  });
}

async function abrirCaja() {
  const modal = conteoModal('Abrir caja', 'efectivo inicial', 'abrir');
  document.body.append(modal);
}

function denominacionInputs(prefix) {
  return [1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1].map((value) => `
    <label class="cash-denom"><span>${money(value)}</span><input data-denom="${prefix}-${value}" type="number" min="0" step="1" value="0"></label>
  `).join('');
}

function conteoModal(titulo, etiqueta, tipo) {
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `<div class="modal-card cash-modal">
    <h2>${titulo}</h2><p class="muted">Cuenta billetes y monedas. El sistema calculará el total.</p>
    <div class="cash-grid">${denominacionInputs(tipo)}</div>
    <div class="total-box"><div class="total-row"><span>${etiqueta}</span><b id="cash-count-total">${money(0)}</b></div></div>
    <div class="modal-actions"><button class="secondary" onclick="this.closest('.modal').remove()">Cancelar</button><button onclick="confirmarConteo(this,'${tipo}')">Confirmar</button></div>
  </div>`;
  modal.querySelectorAll('input[data-denom]').forEach((input) => input.addEventListener('input', () => actualizarConteo(modal, tipo)));
  return modal;
}

function actualizarConteo(modal, tipo) {
  const total = [...modal.querySelectorAll(`[data-denom^="${tipo}-"]`)].reduce((sum, input) => sum + Number(input.dataset.denom.slice(tipo.length + 1)) * Number(input.value || 0), 0);
  modal.querySelector('#cash-count-total').textContent = money(total);
  return total;
}

async function confirmarConteo(btn, tipo) {
  const modal = btn.closest('.modal');
  const denominaciones = {};
  modal.querySelectorAll(`[data-denom^="${tipo}-"]`).forEach((input) => {
    const cantidad = Number(input.value || 0);
    if (cantidad > 0) denominaciones[input.dataset.denom.slice(tipo.length + 1)] = cantidad;
  });
  const total = actualizarConteo(modal, tipo);
  try {
    await api('/api/cajas/abrir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ efectivo_inicial: total, denominaciones }),
    });
    modal.remove();
    toast('Caja abierta correctamente');
    await caja();
  } catch (e) {
    toast(e.message);
  }
}

async function cerrarCaja(id) {
  const modal = conteoModal('Corte de caja', 'efectivo contado', 'cierre');
  modal.querySelector('button:not(.secondary)').onclick = () => confirmarCierre(modal, id);
  document.body.append(modal);
}

async function confirmarCierre(modal, id) {
  const denominaciones = {};
  modal.querySelectorAll('[data-denom^="cierre-"]').forEach((input) => {
    const cantidad = Number(input.value || 0);
    if (cantidad > 0) denominaciones[input.dataset.denom.slice(7)] = cantidad;
  });
  const total = actualizarConteo(modal, 'cierre');
  try {
    const cierre = await api(`/api/cajas/${id}/cerrar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ efectivo_final: total, denominaciones }),
    });
    modal.remove();
    toast(`Caja cerrada. Diferencia: ${money(cierre.diferencia)}`);
    await caja();
  } catch (e) {
    toast(e.message);
  }
}

async function caja() {
  const actual = await api('/api/cajas/actual');
  $('#view').innerHTML = `<div class="section-title"><div><h2>Control de caja</h2><span class="muted">Apertura, efectivo esperado y corte</span></div></div>
    <div class="grid">
      <div class="card"><span class="muted">Estado</span><div class="metric ${actual.abierta ? 'green' : 'red'}">${actual.abierta ? 'Abierta' : 'Cerrada'}</div></div>
      <div class="card"><span class="muted">Efectivo inicial</span><div class="metric">${actual.abierta ? money(actual.efectivo_inicial) : money(0)}</div></div>
      <div class="card"><span class="muted">Efectivo esperado</span><div class="metric cyan">${actual.abierta ? money(actual.efectivo_esperado) : money(0)}</div></div>
      <div class="card"><span class="muted">Ventas en turno</span><div class="metric">${actual.abierta ? actual.ventas : 0}</div></div>
    </div>
    <div class="card cash-actions">${actual.abierta ? `<button onclick="cerrarCaja(${actual.id})">Hacer corte y cerrar caja</button>` : '<button onclick="abrirCaja()">Abrir caja con conteo de efectivo</button>'}</div>`;
}

async function pos() {
  const products = await api('/api/productos');
  $('#view').innerHTML = `
    <div class="pos-layout">
      <div>
        <div class="toolbar">
          <input id="search" placeholder="Buscar por nombre o código..." oninput="filterProducts()">
          <button class="secondary" onclick="scan()">▣ Escanear cámara</button>
        </div>
        <div id="products" class="product-grid">
          ${products.map((p) => productCard(p)).join('')}
        </div>
      </div>
      <div class="card cart">
        <h2>Carrito <span class="muted">(${state.cart.length})</span></h2>
        <div id="cart-lines">${cartLines()}</div>
        ${state.cart.length ? `
          <div class="total-box">
            <div class="total-row"><span>Subtotal</span><b>${money(cartSubtotal())}</b></div>
            <div class="total-row"><span>IVA</span><b>${money(cartSubtotal() * Number(state.config.iva))}</b></div>
            <div class="grand">${money(cartTotal())}</div>
            <button class="full" onclick="payment()">Cobrar venta</button>
          </div>
        ` : '<div class="empty">Agrega productos para comenzar</div>'}
      </div>
    </div>
  `;
}

function productCard(p) {
  return `<div class="product-card" data-name="${p.nombre.toLowerCase()} ${p.codigo_barras}" onclick="add(${p.id})">
    <b>${p.nombre}</b>
    <small class="muted">${p.codigo_barras} · Stock ${p.stock_actual}</small>
    <div class="price">${money(p.precio_venta)}</div>
  </div>`;
}

function filterProducts() {
  const q = $('#search').value.toLowerCase();
  document.querySelectorAll('.product-card').forEach((x) => {
    x.style.display = x.dataset.name.includes(q) ? 'block' : 'none';
  });
}

function add(id) {
  const product = state.cart.find((i) => i.id === id);
  if (product) {
    product.qty += 1;
  } else {
    const card = [...document.querySelectorAll('.product-card')].find((x) => x.onclick && x.onclick.toString().includes(`add(${id})`));
    const name = card?.querySelector('b')?.textContent || 'Producto';
    const price = Number((card?.querySelector('.price')?.textContent || '0').replace(/[^\d,.-]/g, '').replace(',', '.'));
    state.cart.push({ id, qty: 1, name, price });
  }
  pos();
}

function cartSubtotal() {
  return state.cart.reduce((sum, item) => sum + item.qty * item.price, 0);
}

function cartTotal() {
  return cartSubtotal() * (1 + Number(state.config.iva));
}

function cartLines() {
  return state.cart.map((i, n) => `
    <div class="cart-line">
      <div>
        <b>${i.name}</b>
        <small>${i.qty} × ${money(i.price)}</small>
      </div>
      <div>
        <b>${money(i.qty * i.price)}</b>
        <button class="danger" onclick="removeItem(${n})">×</button>
      </div>
    </div>
  `).join('');
}

function removeItem(index) {
  state.cart.splice(index, 1);
  pos();
}

async function scan() {
  if (!window.Html5Qrcode) {
    toast('Cargando escáner, intenta de nuevo');
    return;
  }

  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-card">
      <h2>Escanear código</h2>
      <div id="reader"></div>
      <button class="secondary full" onclick="this.closest('.modal').remove()">Cerrar</button>
    </div>
  `;
  document.body.append(modal);

  const scanner = new Html5Qrcode('reader');
  await scanner.start(
    { facingMode: 'environment' },
    { fps: 10, qrbox: 250 },
    async (code) => {
      await scanner.stop();
      modal.remove();
      const products = await api('/api/productos?q=' + encodeURIComponent(code));
      const product = products[0];
      if (product) add(product.id);
      else toast('Producto no encontrado; créalo desde Productos');
    },
    () => {}
  );
}

async function payment() {
  const total = cartTotal();
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-card">
      <h2>Confirmar cobro</h2>
      <p class="grand">${money(total)}</p>
      <select id="pay-method" onchange="toggleCash()">
        <option value="efectivo">Efectivo</option>
        <option value="tarjeta">Tarjeta</option>
        <option value="transferencia">Transferencia</option>
        <option value="mixto">Mixto</option>
      </select>
      <div id="cash-field">
        <label>Monto recibido</label>
        <input id="cash" type="number" step="0.01" oninput="changeCalc()" placeholder="${total.toFixed(2)}">
        <div id="card-field" style="display:none">
          <label>Tarjeta (calculada)</label>
          <input id="card-amount" type="number" step="0.01" readonly>
        </div>
        <p id="change" class="green"></p>
      </div>
      <div class="modal-actions">
        <button class="secondary" onclick="this.closest('.modal').remove()">Cancelar</button>
        <button onclick="finishPayment(this)">Confirmar cobro</button>
      </div>
    </div>
  `;
  document.body.append(modal);
}

function toggleCash() {
  const method = $('#pay-method').value;
  $('#cash-field').style.display = method === 'efectivo' || method === 'mixto' ? 'block' : 'none';
  $('#card-field').style.display = method === 'mixto' ? 'block' : 'none';
  if (method === 'mixto') changeCalc();
}

function changeCalc() {
  const x = Number($('#cash').value || 0) - cartTotal();
  $('#change').textContent = x >= 0 ? `Cambio: ${money(x)}` : 'Falta efectivo';
  const card = $('#card-amount');
  if (card) card.value = Math.max(0, cartTotal() - Number($('#cash').value || 0)).toFixed(2);
}

async function finishPayment(btn) {
  try {
    const method = $('#pay-method').value;
    const response = await api('/api/ventas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: state.cart.map((i) => ({ producto_id: i.id, cantidad: i.qty })),
        metodo_pago: method,
        efectivo_recibido: Number($('#cash')?.value || 0),
      }),
    });

    btn.closest('.modal').remove();
    state.cart = [];
    toast(`Venta ${response.folio} registrada`);
    await pos();
    await verTicket(response.id, response.folio);
  } catch (e) {
    toast(e.message);
  }
}

async function verTicket(ventaId, folio) {
  try {
    const response = await api(`/api/ventas/${ventaId}/ticket`);
    const html = await response.text();
    const modal = document.createElement('div');
    modal.className = 'modal ticket-modal';
    modal.innerHTML = `
      <div class="modal-card ticket-card">
        <div class="ticket-header">
          <div>
            <h2>Ticket virtual</h2>
            <small class="muted">${folio}</small>
          </div>
          <button class="secondary" onclick="this.closest('.modal').remove()">Cerrar</button>
        </div>
        <iframe class="ticket-frame" title="Ticket virtual"></iframe>
        <div class="modal-actions ticket-actions">
          <button class="secondary" onclick="imprimirTicket()">Imprimir / Guardar PDF</button>
          <button onclick="descargarTicket(${ventaId}, '${folio}')">Descargar PDF</button>
        </div>
      </div>
    `;
    document.body.append(modal);
    modal.querySelector('.ticket-frame').srcdoc = html;
  } catch (e) {
    toast(`No se pudo abrir el ticket: ${e.message}`);
  }
}

function imprimirTicket() {
  const frame = document.querySelector('.ticket-frame');
  if (!frame?.contentWindow) {
    toast('No se pudo preparar el ticket para imprimir');
    return;
  }
  frame.contentWindow.focus();
  frame.contentWindow.print();
}

async function descargarTicket(ventaId, folio) {
  try {
    const response = await api(`/api/ventas/${ventaId}/pdf`);
    if (!response.ok) {
      throw new Error('No se pudo generar el PDF');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ticket-${folio}.pdf`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (e) {
    toast(e.message.includes('GTK') ? 'El ticket HTML funciona, pero el PDF requiere configurar WeasyPrint en Windows.' : e.message);
  }
}

async function productos() {
  const products = await api('/api/productos?activos=false');
  $('#view').innerHTML = `
    <div class="toolbar">
      <input id="product-search" placeholder="Buscar producto..." oninput="searchTable()">
      <button onclick="newProduct()">+ Nuevo producto</button>
      <label class="secondary" style="padding:12px 16px;border-radius:10px;display:inline-block;">
        Importar CSV
        <input type="file" accept=".csv" hidden onchange="importCsv(this)">
      </label>
    </div>
    <div class="card">
      <table id="product-table">
        <thead>
          <tr><th>Producto</th><th>Código</th><th>Precio</th><th>Stock</th><th>Estado</th><th>Acciones</th></tr>
        </thead>
        <tbody>
          ${products.map((p) => `
            <tr>
              <td>${p.nombre}</td>
              <td>${p.codigo_barras}</td>
              <td>${money(p.precio_venta)}</td>
              <td>${p.stock_actual}</td>
              <td>${p.activo ? 'Activo' : 'Inactivo'}</td>
              <td>
                ${['admin', 'supervisor'].includes(state.user.rol) ? `<button class="secondary" data-edit-product="${p.id}">Editar</button>` : ''}
                ${state.user.rol === 'admin' && p.activo ? `<button class="danger" data-delete-product="${p.id}" data-product-name="${encodeURIComponent(p.nombre)}">Eliminar</button>` : ''}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
  document.querySelectorAll('[data-edit-product]').forEach((button) => {
    button.onclick = () => editarProducto(products.find((p) => p.id === Number(button.dataset.editProduct)));
  });
  document.querySelectorAll('[data-delete-product]').forEach((button) => {
    button.onclick = () => eliminarProducto(Number(button.dataset.deleteProduct), decodeURIComponent(button.dataset.productName));
  });
}

function searchTable() {
  const q = $('#product-search').value.toLowerCase();
  document.querySelectorAll('#product-table tbody tr').forEach((r) => {
    r.style.display = r.textContent.toLowerCase().includes(q) ? '' : 'none';
  });
}

function newProduct() {
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-card product-form">
      <h2>Nuevo producto</h2>
      <p class="muted">Registra el producto una sola vez; después podrás venderlo y controlar su inventario.</p>
      <div class="form-grid">
        <label>Nombre *<input id="new-name" autofocus placeholder="Ej. Coca-Cola 600 ml"></label>
        <label>Código de barras *<input id="new-code" placeholder="Escanéalo o escríbelo"></label>
        <label>Precio de venta *<input id="new-sale" type="number" min="0" step="0.01" placeholder="0.00"></label>
        <label>Precio de compra<input id="new-cost" type="number" min="0" step="0.01" placeholder="0.00"></label>
        <label>Stock inicial<input id="new-stock" type="number" min="0" step="0.001" value="0"></label>
        <label>Stock mínimo<input id="new-min" type="number" min="0" step="0.001" value="0"></label>
        <label>Categoría<input id="new-category" placeholder="Bebidas, abarrotes..."></label>
        <label>Unidad<select id="new-unit"><option value="pieza">Pieza</option><option value="kg">Kilogramo</option><option value="litro">Litro</option><option value="caja">Caja</option></select></label>
      </div>
      <div class="modal-actions">
        <button class="secondary" onclick="this.closest('.modal').remove()">Cancelar</button>
        <button onclick="saveProduct(this)">Guardar producto</button>
      </div>
    </div>
  `;
  document.body.append(modal);
}

function editarProducto(producto) {
  if (!producto) return;
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-card product-form">
      <h2>Editar producto</h2>
      <div class="form-grid">
        <label>Nombre *<input id="edit-name" value="${producto.nombre.replace(/"/g, '&quot;')}"></label>
        <label>Código de barras *<input id="edit-code" value="${producto.codigo_barras.replace(/"/g, '&quot;')}"></label>
        <label>Precio de venta *<input id="edit-sale" type="number" min="0" step="0.01" value="${producto.precio_venta}"></label>
        <label>Precio de compra<input id="edit-cost" type="number" min="0" step="0.01" value="${producto.precio_compra || 0}"></label>
        <label>Stock actual<input id="edit-stock" type="number" min="0" step="0.001" value="${producto.stock_actual}"></label>
        <label>Stock mínimo<input id="edit-min" type="number" min="0" step="0.001" value="${producto.stock_minimo}"></label>
        <label>Categoría<input id="edit-category" value="${producto.categoria || ''}"></label>
        <label>Unidad<select id="edit-unit"><option value="pieza">Pieza</option><option value="kg">Kilogramo</option><option value="litro">Litro</option><option value="caja">Caja</option></select></label>
      </div>
      <div class="modal-actions">
        <button class="secondary" onclick="this.closest('.modal').remove()">Cancelar</button>
        <button onclick="guardarEdicionProducto(${producto.id}, this)">Guardar cambios</button>
      </div>
    </div>
  `;
  document.body.append(modal);
  $('#edit-unit').value = producto.unidad_medida || 'pieza';
}

async function guardarEdicionProducto(id, btn) {
  const data = {
    nombre: $('#edit-name').value.trim(),
    codigo_barras: $('#edit-code').value.trim(),
    precio_venta: Number($('#edit-sale').value),
    precio_compra: Number($('#edit-cost').value || 0),
    stock_actual: Number($('#edit-stock').value || 0),
    stock_minimo: Number($('#edit-min').value || 0),
    categoria: $('#edit-category').value.trim() || null,
    unidad_medida: $('#edit-unit').value,
    activo: true,
  };
  if (!data.nombre || !data.codigo_barras || data.precio_venta <= 0) {
    toast('Completa nombre, código y precio de venta');
    return;
  }
  try {
    await api(`/api/productos/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    btn.closest('.modal').remove();
    toast('Producto actualizado');
    await productos();
  } catch (e) {
    toast(e.message);
  }
}

async function eliminarProducto(id, nombre) {
  if (!confirm(`¿Eliminar "${nombre}"? Se ocultará del POS, pero se conservará el historial.`)) return;
  try {
    await api(`/api/productos/${id}`, { method: 'DELETE' });
    toast('Producto eliminado');
    await productos();
  } catch (e) {
    toast(e.message);
  }
}

async function saveProduct(btn) {
  const data = {
    nombre: $('#new-name').value.trim(),
    codigo_barras: $('#new-code').value.trim(),
    precio_venta: Number($('#new-sale').value),
    precio_compra: Number($('#new-cost').value || 0),
    stock_actual: Number($('#new-stock').value || 0),
    stock_minimo: Number($('#new-min').value || 0),
    categoria: $('#new-category').value.trim() || null,
    unidad_medida: $('#new-unit').value,
  };

  if (!data.nombre || !data.codigo_barras || !data.precio_venta) {
    toast('Completa nombre, código y precio de venta');
    return;
  }

  try {
    await api('/api/productos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    btn.closest('.modal').remove();
    toast('Producto creado correctamente');
    await productos();
  } catch (e) {
    toast(e.message);
  }
}

async function importCsv(input) {
  const form = new FormData();
  form.append('archivo', input.files[0]);
  try {
    const response = await api('/api/productos/importar', { method: 'POST', body: form });
    toast(`${response.creados} productos importados`);
    await productos();
  } catch (e) {
    toast(e.message);
  }
}

async function inventario() {
  const products = await api('/api/inventario');
  const puedeMover = ['admin', 'supervisor'].includes(state.user.rol);

  $('#view').innerHTML = `
    <div class="section-title">
      <h2>Existencias y alertas</h2>
      <div class="toolbar">
        <a class="secondary" href="/api/reportes/inventario.csv" target="_blank" style="padding:12px;border-radius:10px">Exportar CSV</a>
      </div>
    </div>
    <div class="card">
      <table>
        <thead>
          <tr>
            <th>Producto</th><th>Código</th><th>Existencia</th><th>Mínimo</th><th>Estado</th><th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          ${products.map((p) => `
            <tr>
              <td><b>${p.nombre}</b></td>
              <td>${p.codigo_barras}</td>
              <td>${p.stock_actual} ${p.unidad_medida}</td>
              <td>${p.stock_minimo}</td>
              <td class="${p.bajo_stock ? 'red' : 'green'}">${p.bajo_stock ? 'Bajo stock' : 'Correcto'}</td>
              <td>
                ${puedeMover ? `<button class="secondary" onclick="abrirMovimiento(${p.id},'${p.nombre.replace(/'/g, "&#39;")}',${p.stock_actual},'${p.unidad_medida}')">Gestionar stock</button>` : ''}
                <button class="secondary" onclick="verHistorial(${p.id},'${p.nombre.replace(/'/g, "&#39;")}')">Historial</button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function abrirMovimiento(id, nombre, stock, unidad) {
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-card">
      <h2>Gestionar inventario</h2>
      <p><b>${nombre}</b><br><span class="muted">Existencia actual: ${stock} ${unidad}</span></p>
      <label>Tipo de movimiento</label>
      <select id="movement-type" onchange="toggleAdjustment(${stock})">
        <option value="entrada">Entrada / compra</option>
        <option value="salida">Salida / merma</option>
        <option value="devolucion">Devolución</option>
        <option value="ajuste">Ajuste a existencia final</option>
      </select>
      <label>Cantidad</label>
      <input id="movement-qty" type="number" min="0.001" step="0.001" placeholder="${stock}">
      <small id="movement-help" class="muted">Cantidad que entra o sale del inventario.</small>
      <label>Motivo</label>
      <input id="movement-reason" maxlength="250" placeholder="Ej. Compra a proveedor / conteo físico">
      <div class="modal-actions">
        <button class="secondary" onclick="this.closest('.modal').remove()">Cancelar</button>
        <button onclick="guardarMovimiento(${id}, this)">Guardar movimiento</button>
      </div>
    </div>
  `;
  document.body.append(modal);
}

function toggleAdjustment(stock) {
  const ajuste = $('#movement-type').value === 'ajuste';
  $('#movement-help').textContent = ajuste ? `Escribe la existencia final. Actualmente hay ${stock}.` : 'Cantidad que entra o sale del inventario.';
  $('#movement-qty').placeholder = ajuste ? String(stock) : '0';
}

async function guardarMovimiento(id, btn) {
  const tipo = $('#movement-type').value;
  const cantidad = Number($('#movement-qty').value);
  const motivo = $('#movement-reason').value.trim();

  if (!cantidad || cantidad <= 0 || !motivo) {
    toast('Indica una cantidad válida y un motivo');
    return;
  }

  try {
    const response = await api(`/api/inventario/${id}/movimientos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo, cantidad, motivo }),
    });
    btn.closest('.modal').remove();
    toast(`Stock actualizado: ${response.stock_nuevo}`);
    await inventario();
  } catch (e) {
    toast(e.message);
  }
}

async function verHistorial(id, nombre) {
  try {
    const movimientos = await api(`/api/inventario/${id}/movimientos`);
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `
      <div class="modal-card">
        <h2>Historial: ${nombre}</h2>
        <div style="max-height:360px;overflow:auto">
          <table>
            <thead>
              <tr><th>Fecha</th><th>Tipo</th><th>Cantidad</th><th>Motivo</th></tr>
            </thead>
            <tbody>
              ${movimientos.map((m) => `
                <tr>
                  <td>${new Date(m.fecha).toLocaleString('es-MX')}</td>
                  <td>${m.tipo}</td>
                  <td class="${Number(m.cantidad) < 0 ? 'red' : 'green'}">${Number(m.cantidad) > 0 ? '+' : ''}${m.cantidad}</td>
                  <td>${m.motivo}<br><small class="muted">${m.usuario}</small></td>
                </tr>
              `).join('') || "<tr><td colspan='4' class='empty'>Sin movimientos registrados</td></tr>"}
            </tbody>
          </table>
        </div>
        <div class="modal-actions">
          <button class="secondary" onclick="this.closest('.modal').remove()">Cerrar</button>
        </div>
      </div>
    `;
    document.body.append(modal);
  } catch (e) {
    toast(e.message);
  }
}

async function reportes() {
  const data = await api('/api/reportes/resumen');
  $('#view').innerHTML = `
    <div class="grid">
      <div class="card"><span class="muted">Ventas registradas</span><div class="metric">${data.ventas_hoy}</div></div>
      <div class="card"><span class="muted">Total vendido</span><div class="metric cyan">${money(data.total_hoy)}</div></div>
    </div>
    <div class="section-title"><h2>Resumen del día</h2></div>
    <div class="card"><canvas id="chart" height="100"></canvas></div>
  `;

  new Chart($('#chart'), {
    type: 'bar',
    data: {
      labels: ['Ventas', 'IVA'],
      datasets: [{
        label: 'MXN',
        data: [data.total_hoy, data.iva_hoy],
        backgroundColor: ['#00d4ff', '#32d583'],
      }],
    },
    options: {
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true } },
    },
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    revisarPersistencia();
    if (state.token) init();
  });
} else {
  revisarPersistencia();
  if (state.token) init();
}
