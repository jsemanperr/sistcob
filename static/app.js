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
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3000);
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

/* ======================= Punto de venta ======================= */
const POS_FALLBACK_IMAGE = '/static/productos/producto.svg';
const posState = { products: [], query: '', category: '', method: 'efectivo', paying: false };
const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function productImage(p) {
  return escapeHtml(p?.imagen || p?.imagen_url || POS_FALLBACK_IMAGE);
}

async function pos() {
  posState.products = await api('/api/productos');
  posState.query = '';
  posState.category = '';
  const categories = [...new Set(posState.products.map((p) => p.categoria).filter(Boolean))].sort();
  $('#view').innerHTML = `
    <div class="pos-layout">
      <section class="pos-catalog">
        <div class="pos-toolbar">
          <label class="pos-search">
            <span aria-hidden="true">⌕</span>
            <input id="search" placeholder="Buscar o escanear código… (Enter agrega)" autocomplete="off" aria-label="Buscar producto o código de barras">
            <kbd>/</kbd>
          </label>
          <button class="secondary scan-button" type="button" onclick="scan()"><span aria-hidden="true">▣</span> Cámara</button>
        </div>
        <div class="chip-row" id="pos-categories" role="toolbar" aria-label="Categorías">
          <button class="chip active" type="button" data-cat="">Todo <span>${posState.products.length}</span></button>
          ${categories.map((c) => `<button class="chip" type="button" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join('')}
        </div>
        <div id="products" class="product-grid"></div>
      </section>
      <div class="card cart" id="pos-cart" role="region" aria-label="Venta actual"></div>
    </div>
    <button id="pos-mobile-bar" class="pos-mobile-bar" type="button" hidden></button>
  `;

  const search = $('#search');
  search.addEventListener('input', () => {
    posState.query = search.value;
    renderPosProducts();
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const code = search.value.trim().toLowerCase();
    if (!code) return;
    const exact = posState.products.find((p) => String(p.codigo_barras).toLowerCase() === code);
    const visible = filteredPosProducts();
    const target = exact || (visible.length === 1 ? visible[0] : null);
    if (target) {
      add(target.id);
      search.value = '';
      posState.query = '';
      renderPosProducts();
    } else {
      toast(visible.length ? 'Hay varios resultados: toca el producto que quieres' : 'No se encontró ese producto');
    }
  });
  $('#pos-categories').addEventListener('click', (event) => {
    const chip = event.target.closest('[data-cat]');
    if (!chip) return;
    posState.category = chip.dataset.cat;
    document.querySelectorAll('#pos-categories .chip').forEach((c) => c.classList.toggle('active', c === chip));
    renderPosProducts();
  });
  $('#products').addEventListener('click', (event) => {
    const card = event.target.closest('[data-pid]');
    if (!card || card.disabled) return;
    add(Number(card.dataset.pid), card);
  });
  $('#pos-cart').addEventListener('click', onCartClick);
  $('#pos-mobile-bar').addEventListener('click', () => {
    $('#pos-cart').classList.add('sheet-open');
    document.body.classList.add('pos-sheet');
  });

  renderPosProducts();
  renderPosCart();
  if (window.matchMedia('(min-width: 801px)').matches) search.focus();
}

function filteredPosProducts() {
  const q = posState.query.trim().toLowerCase();
  return posState.products.filter((p) => {
    const text = `${p.nombre} ${p.codigo_barras} ${p.categoria || ''}`.toLowerCase();
    return (!q || text.includes(q)) && (!posState.category || p.categoria === posState.category);
  });
}

function productCard(p, index = 0) {
  const stock = Number(p.stock_actual);
  const inCart = state.cart.find((i) => i.id === p.id)?.qty || 0;
  const low = stock > 0 && stock <= Number(p.stock_minimo || 0);
  return `<button type="button" class="product-card ${stock <= 0 ? 'is-out' : ''}" data-pid="${p.id}" style="--i:${Math.min(index, 16)}" ${stock <= 0 ? 'disabled' : ''} aria-label="Agregar ${escapeHtml(p.nombre)}, ${money(p.precio_venta)}">
    <span class="pc-image"><img src="${productImage(p)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${POS_FALLBACK_IMAGE}'">
      ${inCart ? `<span class="pc-qty">${inCart}</span>` : ''}
    </span>
    <span class="pc-body">
      <b>${escapeHtml(p.nombre)}</b>
      <span class="pc-meta"><span class="stock-pill ${stock <= 0 ? 'out' : low ? 'low' : ''}">${stock <= 0 ? 'Agotado' : `${Number(stock).toLocaleString('es-MX')} en stock`}</span></span>
      <span class="price">${money(p.precio_venta)}</span>
    </span>
  </button>`;
}

function renderPosProducts() {
  const list = filteredPosProducts();
  const grid = $('#products');
  if (!grid) return;
  grid.innerHTML = list.length
    ? list.map((p, i) => productCard(p, i)).join('')
    : `<div class="empty pos-empty"><span>🔍</span><b>Sin resultados</b><small>Prueba con otro nombre o código</small></div>`;
}

function filterProducts() {
  posState.query = $('#search')?.value || '';
  renderPosProducts();
}

function add(id, sourceCard) {
  const product = posState.products.find((p) => p.id === id);
  if (!product) {
    toast('Producto no disponible');
    return;
  }
  const stock = Number(product.stock_actual);
  const line = state.cart.find((i) => i.id === id);
  if ((line?.qty || 0) + 1 > stock) {
    toast(`Solo hay ${stock} en stock de ${product.nombre}`);
    sourceCard?.classList.add('shake');
    setTimeout(() => sourceCard?.classList.remove('shake'), 400);
    return;
  }
  if (line) line.qty += 1;
  else state.cart.push({ id, qty: 1, name: product.nombre, price: Number(product.precio_venta), image: product.imagen || product.imagen_url, stock });
  posState.lastAdded = id;
  const card = sourceCard || document.querySelector(`[data-pid="${id}"]`);
  if (card && !reduceMotion) {
    const plus = document.createElement('span');
    plus.className = 'plus-one';
    plus.textContent = '+1';
    card.append(plus);
    setTimeout(() => plus.remove(), 700);
  }
  refreshCardBadge(id);
  renderPosCart();
}

function refreshCardBadge(id) {
  const card = document.querySelector(`[data-pid="${id}"] .pc-image`);
  if (!card) return;
  const qty = state.cart.find((i) => i.id === id)?.qty || 0;
  let badge = card.querySelector('.pc-qty');
  if (!qty) { badge?.remove(); return; }
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'pc-qty';
    card.append(badge);
  }
  badge.textContent = qty;
  badge.classList.remove('pop');
  void badge.offsetWidth;
  badge.classList.add('pop');
}

function cartSubtotal() {
  return round2(state.cart.reduce((sum, item) => sum + round2(item.qty * item.price), 0));
}

function cartIva() {
  return round2(cartSubtotal() * Number(state.config.iva));
}

function cartTotal() {
  return round2(cartSubtotal() + cartIva());
}

function cartLines() {
  return state.cart.map((i, n) => `
    <div class="cart-line ${posState.lastAdded === i.id ? 'flash' : ''}" data-index="${n}">
      <img src="${escapeHtml(i.image || POS_FALLBACK_IMAGE)}" alt="" onerror="this.onerror=null;this.src='${POS_FALLBACK_IMAGE}'">
      <div class="cl-info">
        <b>${escapeHtml(i.name)}</b>
        <small>${money(i.price)} c/u</small>
      </div>
      <b class="cl-total">${money(i.qty * i.price)}</b>
      <div class="qty-stepper" role="group" aria-label="Cantidad de ${escapeHtml(i.name)}">
        <button type="button" data-dec="${n}" aria-label="Quitar uno">${i.qty === 1 ? '🗑' : '−'}</button>
        <span>${i.qty}</span>
        <button type="button" data-inc="${n}" aria-label="Agregar uno">+</button>
      </div>
    </div>
  `).join('');
}

function renderPosCart() {
  const cart = $('#pos-cart');
  if (!cart) return;
  const items = state.cart.reduce((sum, i) => sum + i.qty, 0);
  cart.innerHTML = `
    <div class="cart-head">
      <div><h2>Venta actual</h2><small class="muted">${items ? `${items} artículo${items === 1 ? '' : 's'}` : 'Sin productos'}</small></div>
      <div class="cart-head-actions">
        ${state.cart.length ? '<button class="ghost-btn" type="button" data-clear>Vaciar</button>' : ''}
        <button class="ghost-btn sheet-close" type="button" data-close-sheet aria-label="Cerrar">✕</button>
      </div>
    </div>
    <div id="cart-lines" class="cart-lines">${state.cart.length ? cartLines() : '<div class="empty cart-empty"><span class="cart-empty-icon">🛒</span><b>Listo para vender</b><small>Toca un producto o escanea su código</small></div>'}</div>
    ${state.cart.length ? `
      <div class="total-box">
        <div class="total-row"><span>Subtotal</span><b>${money(cartSubtotal())}</b></div>
        <div class="total-row"><span>IVA ${(Number(state.config.iva) * 100).toLocaleString('es-MX')}%</span><b>${money(cartIva())}</b></div>
        <div class="grand-row"><span>Total</span><span class="grand" id="grand-total">${money(cartTotal())}</span></div>
        <button class="full pay-button" type="button" data-pay>Cobrar ${money(cartTotal())} <kbd>F2</kbd></button>
      </div>
    ` : ''}
  `;
  const grand = $('#grand-total');
  if (grand && !reduceMotion) grand.animate([{ transform: 'scale(1.08)', color: '#7cf0c0' }, { transform: 'scale(1)' }], { duration: 350, easing: 'ease-out' });
  const flash = cart.querySelector('.cart-line.flash');
  flash?.scrollIntoView({ block: 'nearest' });
  posState.lastAdded = null;

  const bar = $('#pos-mobile-bar');
  if (bar) {
    bar.hidden = !state.cart.length;
    bar.innerHTML = `<span><b>${items}</b> art.</span><span>Ver venta</span><b>${money(cartTotal())}</b>`;
    if (!state.cart.length) closeCartSheet();
  }
}

function closeCartSheet() {
  $('#pos-cart')?.classList.remove('sheet-open');
  document.body.classList.remove('pos-sheet');
}

function onCartClick(event) {
  const inc = event.target.closest('[data-inc]');
  const dec = event.target.closest('[data-dec]');
  if (inc) {
    const item = state.cart[Number(inc.dataset.inc)];
    if (item) add(item.id);
  } else if (dec) {
    removeItem(Number(dec.dataset.dec), 1);
  } else if (event.target.closest('[data-clear]')) {
    if (confirm('¿Vaciar la venta actual?')) {
      const ids = state.cart.map((i) => i.id);
      state.cart = [];
      ids.forEach(refreshCardBadge);
      renderPosCart();
    }
  } else if (event.target.closest('[data-pay]')) {
    payment();
  } else if (event.target.closest('[data-close-sheet]')) {
    closeCartSheet();
  }
}

function removeItem(index, amount = Infinity) {
  const item = state.cart[index];
  if (!item) return;
  item.qty -= amount;
  if (item.qty <= 0) state.cart.splice(index, 1);
  refreshCardBadge(item.id);
  renderPosCart();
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
      <p class="muted">Apunta la cámara al código de barras del producto.</p>
      <div id="reader" class="reader"></div>
      <button class="secondary full" type="button" data-close-scan>Cerrar</button>
    </div>
  `;
  document.body.append(modal);

  const scanner = new Html5Qrcode('reader');
  const close = async () => {
    try { await scanner.stop(); } catch { /* ya detenido */ }
    modal.remove();
  };
  modal.querySelector('[data-close-scan]').onclick = close;
  try {
    await scanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: 250 },
      async (code) => {
        await close();
        const product = posState.products.find((p) => p.codigo_barras === code)
          || (await api('/api/productos?q=' + encodeURIComponent(code)))[0];
        if (product) {
          if (!posState.products.some((p) => p.id === product.id)) posState.products.push(product);
          add(product.id);
          toast(`${product.nombre} agregado`);
        } else {
          toast('Producto no encontrado; créalo desde Productos');
        }
      },
      () => {}
    );
  } catch (error) {
    modal.remove();
    toast('No se pudo abrir la cámara. Revisa los permisos del navegador.');
  }
}

function quickCashOptions(total) {
  const options = new Set([Math.ceil(total)]);
  [20, 50, 100, 200, 500, 1000].forEach((bill) => {
    const value = Math.ceil(total / bill) * bill;
    if (value >= total) options.add(value);
  });
  return [...options].filter((v) => v >= total).sort((a, b) => a - b).slice(0, 5);
}

async function payment() {
  if (!state.cart.length || document.querySelector('.pay-modal')) return;
  closeCartSheet();
  const total = cartTotal();
  posState.method = 'efectivo';
  const modal = document.createElement('div');
  modal.className = 'modal pay-modal';
  modal.innerHTML = `
    <div class="modal-card pay-card" role="dialog" aria-modal="true" aria-labelledby="pay-title">
      <div class="pay-header">
        <span class="muted" id="pay-title">Total a cobrar</span>
        <p class="grand">${money(total)}</p>
      </div>
      <div class="method-grid" role="radiogroup" aria-label="Método de pago">
        ${[['efectivo', '💵', 'Efectivo'], ['tarjeta', '💳', 'Tarjeta'], ['transferencia', '🏦', 'Transferencia'], ['mixto', '🔀', 'Mixto']].map(([value, icon, label]) => `
          <button type="button" class="method ${value === 'efectivo' ? 'active' : ''}" role="radio" aria-checked="${value === 'efectivo'}" data-method="${value}"><span>${icon}</span>${label}</button>`).join('')}
      </div>
      <select id="pay-method" hidden><option value="efectivo">Efectivo</option><option value="tarjeta">Tarjeta</option><option value="transferencia">Transferencia</option><option value="mixto">Mixto</option></select>
      <div id="cash-field" class="cash-field">
        <label for="cash">Efectivo recibido</label>
        <input id="cash" type="number" inputmode="decimal" min="0" step="0.01" placeholder="${total.toFixed(2)}">
        <div class="quick-cash">${quickCashOptions(total).map((v) => `<button type="button" class="chip" data-cash="${v}">${v === Math.ceil(total) && v - total < 1 ? 'Exacto ' : ''}${money(v)}</button>`).join('')}</div>
        <div id="card-field" class="card-field" hidden><span>Con tarjeta</span><b id="card-amount">${money(0)}</b></div>
        <div id="change" class="change-box"><span>Cambio</span><b>—</b></div>
      </div>
      <p id="pay-error" class="pay-error" role="alert" hidden></p>
      <div class="modal-actions">
        <button class="secondary" type="button" data-cancel>Cancelar <kbd>Esc</kbd></button>
        <button type="button" class="confirm-pay" data-confirm>Confirmar cobro <kbd>Enter</kbd></button>
      </div>
    </div>
  `;
  document.body.append(modal);
  const cash = modal.querySelector('#cash');
  modal.querySelectorAll('[data-method]').forEach((button) => {
    button.onclick = () => {
      posState.method = button.dataset.method;
      $('#pay-method').value = posState.method;
      modal.querySelectorAll('[data-method]').forEach((b) => {
        b.classList.toggle('active', b === button);
        b.setAttribute('aria-checked', String(b === button));
      });
      toggleCash();
    };
  });
  modal.querySelectorAll('[data-cash]').forEach((button) => {
    button.onclick = () => {
      cash.value = Number(button.dataset.cash).toFixed(2);
      changeCalc();
      modal.querySelector('[data-confirm]').focus();
    };
  });
  cash.addEventListener('input', changeCalc);
  modal.querySelector('[data-cancel]').onclick = () => modal.remove();
  modal.querySelector('[data-confirm]').onclick = (event) => finishPayment(event.currentTarget);
  modal.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') modal.remove();
    if (event.key === 'Enter' && event.target.tagName !== 'BUTTON') {
      event.preventDefault();
      finishPayment(modal.querySelector('[data-confirm]'));
    }
  });
  modal.addEventListener('click', (event) => { if (event.target === modal) modal.remove(); });
  setTimeout(() => cash.focus(), 60);
}

function toggleCash() {
  const method = posState.method;
  const needsCash = method === 'efectivo' || method === 'mixto';
  $('#cash-field').hidden = !needsCash;
  $('#card-field').hidden = method !== 'mixto';
  $('#change').hidden = method === 'mixto';
  $('#pay-error').hidden = true;
  if (needsCash) setTimeout(() => $('#cash')?.focus(), 30);
  changeCalc();
}

function changeCalc() {
  const total = cartTotal();
  const received = Number($('#cash')?.value || 0);
  const box = $('#change');
  if (box) {
    const diff = round2(received - total);
    box.classList.toggle('ok', received > 0 && diff >= 0);
    box.classList.toggle('missing', received > 0 && diff < 0);
    box.innerHTML = !received
      ? '<span>Cambio</span><b>—</b>'
      : diff >= 0 ? `<span>Cambio</span><b>${money(diff)}</b>` : `<span>Falta</span><b>${money(-diff)}</b>`;
  }
  const card = $('#card-amount');
  if (card) card.textContent = money(Math.max(0, total - received));
}

async function finishPayment(btn) {
  if (posState.paying) return;
  const method = posState.method;
  const total = cartTotal();
  const received = round2(Number($('#cash')?.value || 0));
  const error = $('#pay-error');
  const fail = (message) => {
    error.textContent = message;
    error.hidden = false;
    btn.closest('.modal-card')?.animate([{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'none' }], { duration: 260 });
  };
  if (method === 'efectivo' && received < total) return fail(`El efectivo debe cubrir el total (${money(total)}).`);
  if (method === 'mixto' && (received <= 0 || received >= total)) return fail('En pago mixto, el efectivo debe ser mayor a $0 y menor al total.');

  posState.paying = true;
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Cobrando…';
  try {
    const response = await api('/api/ventas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: state.cart.map((i) => ({ producto_id: i.id, cantidad: i.qty })),
        metodo_pago: method,
        efectivo_recibido: method === 'efectivo' || method === 'mixto' ? received : 0,
      }),
    });

    btn.closest('.modal').remove();
    state.cart = [];
    showSaleSuccess(response);
    await pos();
    setTimeout(() => verTicket(response.id, response.folio), reduceMotion ? 0 : 1300);
  } catch (e) {
    fail(e.message);
    btn.disabled = false;
    btn.innerHTML = label;
  } finally {
    posState.paying = false;
  }
}

function showSaleSuccess(sale) {
  const overlay = document.createElement('div');
  overlay.className = 'sale-success';
  overlay.innerHTML = `
    <div class="sale-success-card">
      <svg class="check" viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="39"/><path d="M26 43 L37 54 L59 31"/></svg>
      <h2>¡Venta registrada!</h2>
      <p class="muted">${escapeHtml(sale.folio)}</p>
      <p class="grand">${money(sale.total)}</p>
      ${Number(sale.cambio) > 0 ? `<p class="sale-change">Cambio: <b>${money(sale.cambio)}</b></p>` : ''}
    </div>`;
  document.body.append(overlay);
  setTimeout(() => overlay.classList.add('out'), reduceMotion ? 900 : 1150);
  setTimeout(() => overlay.remove(), reduceMotion ? 1000 : 1450);
}

document.addEventListener('keydown', (event) => {
  if (activeView !== 'pos' || document.querySelector('.modal')) return;
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if (event.key === 'F2') {
    event.preventDefault();
    payment();
  } else if (event.key === '/' && !typing) {
    event.preventDefault();
    $('#search')?.focus();
  } else if (event.key === 'Escape') {
    closeCartSheet();
  }
});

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
              <td><span class="prod-cell"><img src="${productImage(p)}" alt="" loading="lazy"><span>${escapeHtml(p.nombre)}<small class="muted">${escapeHtml(p.categoria || 'Sin categoría')}</small></span></span></td>
              <td>${escapeHtml(p.codigo_barras)}</td>
              <td>${money(p.precio_venta)}</td>
              <td>${p.stock_actual}</td>
              <td><span class="status-pill ${p.activo ? 'on' : 'off'}">${p.activo ? 'Activo' : 'Inactivo'}</span></td>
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
        <label class="span-2">Descripción<input id="new-description" maxlength="500" placeholder="Se muestra en la tienda en línea"></label>
      </div>
      ${imageField('new', '')}
      <div class="modal-actions">
        <button class="secondary" onclick="this.closest('.modal').remove()">Cancelar</button>
        <button onclick="saveProduct(this)">Guardar producto</button>
      </div>
    </div>
  `;
  document.body.append(modal);
  wireImageField('new');
}

function editarProducto(producto) {
  if (!producto) return;
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-card product-form">
      <h2>Editar producto</h2>
      <div class="form-grid">
        <label>Nombre *<input id="edit-name" value="${escapeHtml(producto.nombre)}"></label>
        <label>Código de barras *<input id="edit-code" value="${escapeHtml(producto.codigo_barras)}"></label>
        <label>Precio de venta *<input id="edit-sale" type="number" min="0" step="0.01" value="${producto.precio_venta}"></label>
        <label>Precio de compra<input id="edit-cost" type="number" min="0" step="0.01" value="${producto.precio_compra || 0}"></label>
        <label>Stock actual<input id="edit-stock" type="number" min="0" step="0.001" value="${producto.stock_actual}"></label>
        <label>Stock mínimo<input id="edit-min" type="number" min="0" step="0.001" value="${producto.stock_minimo}"></label>
        <label>Categoría<input id="edit-category" value="${escapeHtml(producto.categoria || '')}"></label>
        <label>Unidad<select id="edit-unit"><option value="pieza">Pieza</option><option value="kg">Kilogramo</option><option value="litro">Litro</option><option value="caja">Caja</option></select></label>
        <label class="span-2">Descripción<input id="edit-description" maxlength="500" value="${escapeHtml(producto.descripcion || '')}"></label>
      </div>
      ${imageField('edit', producto.imagen_url || '', producto)}
      <div class="modal-actions">
        <button class="secondary" onclick="this.closest('.modal').remove()">Cancelar</button>
        <button data-proveedor="${escapeHtml(producto.proveedor || '')}" onclick="guardarEdicionProducto(${producto.id}, this)">Guardar cambios</button>
      </div>
    </div>
  `;
  document.body.append(modal);
  $('#edit-unit').value = producto.unidad_medida || 'pieza';
  wireImageField('edit', producto);
}

function imageField(prefix, value, producto = null) {
  const preview = value || producto?.imagen || POS_FALLBACK_IMAGE;
  return `<div class="image-field">
    <img id="${prefix}-image-preview" src="${escapeHtml(preview)}" alt="Vista previa">
    <label>Imagen del producto <small class="muted">(URL opcional; si la dejas vacía se usa una ilustración automática)</small>
      <input id="${prefix}-image" type="url" maxlength="500" placeholder="https://…/foto.jpg" value="${escapeHtml(value)}">
    </label>
  </div>`;
}

function wireImageField(prefix, producto = null) {
  const input = $(`#${prefix}-image`);
  const preview = $(`#${prefix}-image-preview`);
  if (!input || !preview) return;
  const fallback = producto?.imagen && !producto?.imagen_url ? producto.imagen : POS_FALLBACK_IMAGE;
  preview.onerror = () => { preview.onerror = null; preview.src = POS_FALLBACK_IMAGE; };
  input.addEventListener('input', () => {
    const value = input.value.trim();
    preview.onerror = () => { preview.src = POS_FALLBACK_IMAGE; };
    preview.src = /^https?:\/\//.test(value) || value.startsWith('/static/') ? value : fallback;
  });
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
    descripcion: $('#edit-description').value.trim() || null,
    imagen_url: $('#edit-image').value.trim() || null,
    proveedor: btn.dataset.proveedor || null,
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
    descripcion: $('#new-description').value.trim() || null,
    imagen_url: $('#new-image').value.trim() || null,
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
              <td><span class="prod-cell"><img src="${productImage(p)}" alt="" loading="lazy"><b>${escapeHtml(p.nombre)}</b></span></td>
              <td>${escapeHtml(p.codigo_barras)}</td>
              <td>${p.stock_actual} ${escapeHtml(p.unidad_medida)}</td>
              <td>${p.stock_minimo}</td>
              <td><span class="status-pill ${p.bajo_stock ? 'warn' : 'on'}">${p.bajo_stock ? 'Bajo stock' : 'Correcto'}</span></td>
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
