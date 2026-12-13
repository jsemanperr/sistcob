const state = { token: localStorage.getItem('pos_token'), user: null, cart: [], config: null, pushEnabled: false, notificationsEnabled: false };
const $ = (s) => document.querySelector(s);
const money = (n) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n || 0));
const fechaLocalISO = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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
      ['clientes', 'dashboard', 'reportes', 'ajustes', 'compras'].forEach((view) => {
        const button = document.querySelector(`nav button[data-view="${view}"]`);
        if (button) button.hidden = true;
      });
    }
    if (state.config?.nombre) {
      document.title = `${state.config.nombre} · Sistema de supermercado`;
      const marca = $('#brand-name');
      if (marca) marca.textContent = state.config.nombre;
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
  $('#view-title').textContent = { dashboard: 'Dashboard', pos: 'Punto de venta', caja: 'Caja y corte', ventas: 'Historial de ventas', productos: 'Productos', inventario: 'Inventario', compras: 'Compras y proveedores', clientes: 'Clientes', pedidos: 'Pedidos web', reportes: 'Reportes', ajustes: 'Ajustes del negocio' }[view];

  try {
    if (view === 'dashboard') await dashboard();
    if (view === 'pos') await pos();
    if (view === 'caja') await caja();
    if (view === 'ventas') await ventas();
    if (view === 'productos') await productos();
    if (view === 'inventario') await inventario();
    if (view === 'compras') await compras();
    if (view === 'clientes') {
      clientesOffset = 0;
      clientesSinCorreoOffset = 0;
      await cargarClientes();
    }
    if (view === 'pedidos') await pedidosWeb();
    if (view === 'reportes') await reportes();
    if (view === 'ajustes') await ajustes();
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
      <div class="card"><span class="muted">Utilidad de hoy (estimada)</span><div class="metric ${Number(data.hoy.utilidad ?? 0) >= 0 ? 'green' : 'red'}">${money(data.hoy.utilidad ?? 0)}</div><span class="muted">Venta sin IVA menos costo de compra · mes: ${money(data.mes.utilidad ?? 0)}</span></div>
      <div class="card"><span class="muted">Ticket promedio hoy</span><div class="metric cyan">${money(data.hoy.ticket_promedio ?? 0)}</div><span class="muted">Por venta POS completada</span></div>
      <div class="card"><span class="muted">Devoluciones de hoy</span><div class="metric ${Number(data.hoy.devoluciones ?? 0) > 0 ? 'red' : 'green'}">${money(data.hoy.devoluciones ?? 0)}</div><span class="muted">Reembolsos entregados en mostrador</span></div>
      <div class="card"><span class="muted">Órdenes de compra</span><div class="metric ${Number(data.ordenes_pendientes ?? 0) > 0 ? 'cyan' : 'green'}">${data.ordenes_pendientes ?? 0}</div><span class="muted">Pendientes de recibir · <a href="#" onclick="loadView('compras');return false;">ir a compras</a></span></div>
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
            <label>Fecha<input name="fecha" type="date" value="${fechaLocalISO()}" required></label>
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

/* ======================= Historial de ventas ======================= */
let ventasCache = [];

async function ventas() {
  ventasCache = await api('/api/ventas?limite=200');
  $('#view').innerHTML = `
    <div class="section-title"><div><h2>Historial de ventas</h2><span class="muted">Últimas ${ventasCache.length} operaciones · reimprime tickets o cancela con devolución al inventario</span></div></div>
    <div class="card">
      <div class="table-toolbar">
        <input id="ventas-search" placeholder="Buscar por folio o cajero…" aria-label="Buscar venta" autocomplete="off">
        <select id="ventas-estado" aria-label="Filtrar por estado">
          <option value="">Todos los estados</option>
          <option value="completada">Completadas</option>
          <option value="cancelada">Canceladas</option>
        </select>
      </div>
      <div class="table-scroll"><table>
        <thead><tr><th>Folio</th><th>Fecha</th><th>Cajero</th><th>Cliente</th><th>Método</th><th>Estado</th><th>Total</th><th></th></tr></thead>
        <tbody id="ventas-body"></tbody>
      </table></div>
    </div>`;
  $('#ventas-search').addEventListener('input', renderVentas);
  $('#ventas-estado').addEventListener('change', renderVentas);
  renderVentas();
}

function renderVentas() {
  const cuerpo = $('#ventas-body');
  if (!cuerpo) return;
  const q = ($('#ventas-search')?.value || '').trim().toLowerCase();
  const estado = $('#ventas-estado')?.value || '';
  const puedeCancelar = ['admin', 'supervisor'].includes(state.user?.rol);
  const filas = ventasCache.filter((v) => (!estado || v.estado === estado)
    && (!q || `${v.folio} ${v.cajero} ${v.cliente || ''}`.toLowerCase().includes(q)));
  const badgeEstado = (e) => (e === 'completada' ? 'badge-ok' : 'badge-off');
  cuerpo.innerHTML = filas.map((v) => `
    <tr>
      <td>${escapeHtml(v.folio)}</td>
      <td>${new Date(v.fecha).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}</td>
      <td>${escapeHtml(v.cajero)}</td>
      <td>${escapeHtml(v.cliente || '—')}</td>
      <td>${escapeHtml(v.metodo_pago)}</td>
      <td><span class="badge ${badgeEstado(v.estado)}">${escapeHtml(v.estado)}</span>${Number(v.devuelto) > 0 && v.estado !== 'devuelta' ? `<small class="muted"> −${money(v.devuelto)}</small>` : ''}</td>
      <td class="cyan">${money(v.total)}</td>
      <td class="row-actions">
        <button class="secondary" type="button" data-ticket-id="${v.id}" data-ticket-folio="${escapeHtml(v.folio)}">Ticket</button>
        ${puedeCancelar && ['completada'].includes(v.estado) ? `<button class="secondary" type="button" data-return-venta="${v.id}">Devolver</button>` : ''}
        ${puedeCancelar && v.estado === 'completada' ? `<button class="secondary danger" type="button" data-cancel-venta="${v.id}" data-cancel-folio="${escapeHtml(v.folio)}">Cancelar</button>` : ''}
      </td>
    </tr>`).join('') || '<tr><td colspan="8" class="empty">No hay ventas con ese filtro</td></tr>';
  cuerpo.querySelectorAll('[data-ticket-id]').forEach((b) => {
    b.onclick = () => verTicket(b.dataset.ticketId, b.dataset.ticketFolio);
  });
  cuerpo.querySelectorAll('[data-cancel-venta]').forEach((b) => {
    b.onclick = () => cancelarVentaUI(b.dataset.cancelVenta, b.dataset.cancelFolio);
  });
  cuerpo.querySelectorAll('[data-return-venta]').forEach((b) => {
    b.onclick = () => abrirDevolucion(Number(b.dataset.returnVenta));
  });
}

async function abrirDevolucion(ventaId) {
  let venta;
  try {
    venta = await api(`/api/ventas/${ventaId}/detalle`);
  } catch (e) {
    toast(e.message);
    return;
  }
  const pendientes = venta.lineas.filter((l) => Number(l.cantidad) - Number(l.devuelto) > 0);
  if (!pendientes.length) {
    toast('Esta venta ya no tiene artículos por devolver');
    return;
  }
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-card return-form">
      <h2>Devolución · ${escapeHtml(venta.folio)}</h2>
      <p class="muted">Indica cuántas piezas regresan; el reembolso reparte proporcionalmente descuento e IVA y las existencias vuelven al inventario.</p>
      <div class="return-lines">
        ${pendientes.map((l, n) => `
          <div class="return-row">
            <div><b>${escapeHtml(l.nombre)}</b><small class="muted">Vendidas: ${Number(l.cantidad).toLocaleString('es-MX')} · ya devueltas: ${Number(l.devuelto).toLocaleString('es-MX')} · ${money(l.precio_unitario)} c/u</small></div>
            <input type="number" min="0" max="${Number(l.cantidad) - Number(l.devuelto)}" step="0.001" value="0" data-return-qty="${n}" aria-label="Cantidad a devolver de ${escapeHtml(l.nombre)}">
          </div>`).join('')}
      </div>
      <label class="return-reason">Motivo *<input id="return-reason" maxlength="250" placeholder="Ej. Producto dañado"></label>
      <p id="return-error" class="pay-error" role="alert" hidden></p>
      <div class="modal-actions">
        <button class="secondary" type="button" onclick="this.closest('.modal').remove()">Cancelar</button>
        <button type="button" data-confirm-return>Registrar devolución</button>
      </div>
    </div>`;
  document.body.append(modal);
  modal.addEventListener('click', (event) => { if (event.target === modal) modal.remove(); });
  modal.querySelector('[data-confirm-return]').onclick = async (event) => {
    const boton = event.currentTarget;
    const error = modal.querySelector('#return-error');
    const items = pendientes
      .map((l, n) => ({ producto_id: l.producto_id, cantidad: Number(modal.querySelector(`[data-return-qty="${n}"]`).value || 0) }))
      .filter((item) => item.cantidad > 0);
    const motivo = modal.querySelector('#return-reason').value.trim();
    if (!items.length) {
      error.textContent = 'Indica al menos una cantidad a devolver.';
      error.hidden = false;
      return;
    }
    if (motivo.length < 3) {
      error.textContent = 'Escribe el motivo de la devolución.';
      error.hidden = false;
      return;
    }
    boton.disabled = true;
    try {
      const resultado = await api(`/api/ventas/${ventaId}/devolver`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, motivo }),
      });
      modal.remove();
      toast(`Devolución ${resultado.folio}: reembolso de ${money(resultado.monto)}`);
      await ventas();
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
      boton.disabled = false;
    }
  };
}

async function cancelarVentaUI(id, folio) {
  if (!confirm(`¿Cancelar la venta ${folio}? Las existencias se devolverán al inventario.`)) return;
  try {
    await api(`/api/ventas/${id}/cancelar`, { method: 'POST' });
    toast(`Venta ${folio} cancelada`);
    await ventas();
  } catch (e) {
    toast(e.message);
  }
}

/* ======================= Ajustes y auditoría ======================= */
const AUDITORIA_ACCIONES = [['', 'Todas las acciones'], ['sesion', 'Sesiones'], ['venta', 'Ventas'], ['caja', 'Caja'], ['producto', 'Productos'], ['inventario', 'Inventario'], ['gasto', 'Gastos'], ['usuario', 'Usuarios'], ['pedido', 'Pedidos'], ['ajustes', 'Ajustes']];

async function ajustes() {
  const negocio = await api('/api/ajustes');
  const esAdmin = state.user?.rol === 'admin';
  const soloLectura = esAdmin ? '' : 'disabled';
  $('#view').innerHTML = `
    <div class="ajustes-layout">
      <div>
        <div class="section-title"><div><h2>Datos del negocio</h2><span class="muted">Aparecen en el ticket de venta y en la verificación digital</span></div></div>
        <form id="ajustes-form" class="card expense-form">
          <label>Nombre del negocio<input name="nombre" maxlength="120" value="${escapeHtml(negocio.nombre)}" required ${soloLectura}></label>
          <label>Dirección<input name="direccion" maxlength="250" value="${escapeHtml(negocio.direccion)}" ${soloLectura}></label>
          <div class="form-grid">
            <label>Teléfono<input name="telefono" maxlength="30" value="${escapeHtml(negocio.telefono)}" ${soloLectura}></label>
            <label>RFC<input name="rfc" maxlength="20" value="${escapeHtml(negocio.rfc)}" ${soloLectura}></label>
          </div>
          <label>Leyenda del ticket<input name="leyenda_ticket" maxlength="200" value="${escapeHtml(negocio.leyenda_ticket)}" ${soloLectura}></label>
          ${esAdmin ? '<button type="submit" class="full">Guardar ajustes</button>' : '<p class="muted">Solo un administrador puede modificar estos datos.</p>'}
        </form>
      </div>
      <div>
        <div class="section-title">
          <div><h2>Bitácora de actividad</h2><span class="muted">Quién hizo qué y cuándo</span></div>
          <select id="auditoria-accion" aria-label="Filtrar bitácora">${AUDITORIA_ACCIONES.map(([valor, texto]) => `<option value="${valor}">${texto}</option>`).join('')}</select>
        </div>
        <div class="card audit-card"><div class="table-scroll"><table>
          <thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr></thead>
          <tbody id="auditoria-body"></tbody>
        </table></div></div>
      </div>
    </div>`;
  $('#auditoria-accion').addEventListener('change', cargarAuditoria);
  if (esAdmin) {
    $('#ajustes-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const datos = Object.fromEntries(new FormData(event.currentTarget).entries());
      try {
        await api('/api/ajustes', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
        state.config = await api('/api/configuracion');
        document.title = `${state.config.nombre} · Sistema de supermercado`;
        const marca = $('#brand-name');
        if (marca) marca.textContent = state.config.nombre;
        toast('Ajustes guardados; los tickets nuevos ya los usan');
        await cargarAuditoria();
      } catch (e) {
        toast(e.message);
      }
    });
  }
  await cargarAuditoria();
}

async function cargarAuditoria() {
  const accion = $('#auditoria-accion')?.value || '';
  const registros = await api(`/api/auditoria?limite=100${accion ? `&accion=${encodeURIComponent(accion)}` : ''}`);
  const cuerpo = $('#auditoria-body');
  if (!cuerpo) return;
  cuerpo.innerHTML = registros.map((r) => `
    <tr>
      <td>${new Date(r.fecha).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}</td>
      <td>${escapeHtml(r.usuario)}</td>
      <td><span class="badge">${escapeHtml(r.accion)}</span></td>
      <td>${escapeHtml(r.detalle)}</td>
    </tr>`).join('') || '<tr><td colspan="4" class="empty">Sin actividad registrada todavía</td></tr>';
}

async function descargarCsv(url, nombre) {
  try {
    const response = await api(url);
    const blob = await response.blob();
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(blob);
    enlace.download = nombre;
    document.body.append(enlace);
    enlace.click();
    enlace.remove();
    URL.revokeObjectURL(enlace.href);
    toast(`Se descargó ${nombre}`);
  } catch (e) {
    toast(`No se pudo exportar: ${e.message}`);
  }
}

/* ======================= Compras: proveedores y órdenes ======================= */
const comprasState = { proveedores: [], ordenes: [], items: [] };

async function compras() {
  [comprasState.proveedores, comprasState.ordenes] = await Promise.all([
    api('/api/proveedores'),
    api('/api/ordenes-compra?limite=50'),
  ]);
  comprasState.items = [];
  const badges = { pendiente: 'badge', recibida: 'badge badge-ok', cancelada: 'badge badge-off' };
  $('#view').innerHTML = `
    <div class="section-title"><div><h2>Compras y abastecimiento</h2><span class="muted">Proveedores, órdenes de compra y recepción de mercancía al inventario</span></div></div>
    <div class="compras-layout">
      <div>
        <div class="section-title"><h2>Nueva orden de compra</h2><button class="secondary" type="button" id="oc-sugerir">⚡ Sugerir por stock bajo</button></div>
        <div class="card expense-form">
          <div class="form-grid">
            <label>Proveedor *<select id="oc-proveedor">${comprasState.proveedores.map((p) => `<option value="${p.id}">${escapeHtml(p.nombre)}</option>`).join('') || '<option value="">Registra un proveedor primero</option>'}</select></label>
            <label>Notas<input id="oc-notas" maxlength="500" placeholder="Condiciones, entrega…"></label>
          </div>
          <label>Agregar producto<input id="oc-buscar" placeholder="Escribe 2+ letras o el código…" autocomplete="off"></label>
          <div id="oc-resultados" class="client-results" hidden></div>
          <div id="oc-items" class="oc-items"></div>
          <div class="total-box"><div class="total-row"><span>Total de la orden</span><b id="oc-total">${money(0)}</b></div></div>
          <button type="button" class="full" id="oc-guardar">Guardar orden de compra</button>
        </div>
        <div class="section-title"><h2>Proveedores</h2></div>
        <form id="proveedor-form" class="card expense-form">
          <div class="form-grid">
            <label>Nombre *<input name="nombre" maxlength="150" required placeholder="Ej. Distribuidora del Norte"></label>
            <label>Contacto<input name="contacto" maxlength="120" placeholder="Nombre del vendedor"></label>
          </div>
          <div class="form-grid">
            <label>Teléfono<input name="telefono" maxlength="30"></label>
            <label>Correo<input name="email" maxlength="180" type="email"></label>
          </div>
          <button type="submit" class="full">Registrar proveedor</button>
        </form>
        <div class="card"><div class="table-scroll"><table>
          <thead><tr><th>Proveedor</th><th>Contacto</th><th>Teléfono</th></tr></thead>
          <tbody>${comprasState.proveedores.map((p) => `<tr><td>${escapeHtml(p.nombre)}</td><td>${escapeHtml(p.contacto || '—')}</td><td>${escapeHtml(p.telefono || '—')}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">Aún no hay proveedores</td></tr>'}</tbody>
        </table></div></div>
      </div>
      <div>
        <div class="section-title"><h2>Órdenes de compra</h2></div>
        <div class="card"><div class="table-scroll"><table>
          <thead><tr><th>Folio</th><th>Fecha</th><th>Proveedor</th><th>Estado</th><th>Total</th><th></th></tr></thead>
          <tbody>
            ${comprasState.ordenes.map((o) => `
              <tr>
                <td>${escapeHtml(o.folio)}<br><small class="muted">${o.articulos} partida${o.articulos === 1 ? '' : 's'}</small></td>
                <td>${new Date(o.fecha).toLocaleDateString('es-MX')}</td>
                <td>${escapeHtml(o.proveedor)}</td>
                <td><span class="${badges[o.estado] || 'badge'}">${escapeHtml(o.estado)}</span></td>
                <td class="cyan">${money(o.total)}</td>
                <td class="row-actions">
                  <button class="secondary" type="button" data-oc-ver="${o.id}">Ver</button>
                  ${o.estado === 'pendiente' ? `<button type="button" data-oc-recibir="${o.id}" data-oc-folio="${escapeHtml(o.folio)}">Recibir</button><button class="secondary danger" type="button" data-oc-cancelar="${o.id}" data-oc-folio="${escapeHtml(o.folio)}">Cancelar</button>` : ''}
                </td>
              </tr>`).join('') || '<tr><td colspan="6" class="empty">Sin órdenes de compra todavía</td></tr>'}
          </tbody>
        </table></div></div>
      </div>
    </div>`;

  $('#proveedor-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const datos = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      await api('/api/proveedores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
      toast('Proveedor registrado');
      await compras();
    } catch (e) {
      toast(e.message);
    }
  });

  let ocTimer = null;
  $('#oc-buscar').addEventListener('input', (event) => {
    clearTimeout(ocTimer);
    const q = event.target.value.trim();
    ocTimer = setTimeout(() => buscarProductoOrden(q), 250);
  });
  $('#oc-sugerir').onclick = sugerirOrden;
  $('#oc-guardar').onclick = guardarOrden;
  document.querySelectorAll('[data-oc-ver]').forEach((b) => { b.onclick = () => verOrden(Number(b.dataset.ocVer)); });
  document.querySelectorAll('[data-oc-recibir]').forEach((b) => { b.onclick = () => recibirOrden(Number(b.dataset.ocRecibir), b.dataset.ocFolio); });
  document.querySelectorAll('[data-oc-cancelar]').forEach((b) => { b.onclick = () => cancelarOrden(Number(b.dataset.ocCancelar), b.dataset.ocFolio); });
  renderOrdenItems();
}

async function buscarProductoOrden(q) {
  const resultados = $('#oc-resultados');
  if (!resultados) return;
  if (q.length < 2) {
    resultados.hidden = true;
    resultados.innerHTML = '';
    return;
  }
  try {
    const productos = await api(`/api/productos?q=${encodeURIComponent(q)}`);
    const lista = productos.slice(0, 8);
    resultados.hidden = false;
    resultados.innerHTML = lista.length
      ? lista.map((p, n) => `<button type="button" data-oc-prod="${n}"><b>${escapeHtml(p.nombre)}</b><small class="muted">${escapeHtml(p.codigo_barras)} · stock ${Number(p.stock_actual).toLocaleString('es-MX')} · costo ${money(p.precio_compra)}</small></button>`).join('')
      : '<span class="muted">Sin coincidencias</span>';
    resultados.querySelectorAll('[data-oc-prod]').forEach((boton) => {
      boton.onclick = () => {
        agregarItemOrden(lista[Number(boton.dataset.ocProd)]);
        resultados.hidden = true;
        $('#oc-buscar').value = '';
      };
    });
  } catch {
    resultados.hidden = true;
  }
}

function agregarItemOrden(producto, cantidad = 1, costo = null) {
  const existente = comprasState.items.find((i) => i.producto_id === producto.id || i.producto_id === producto.producto_id);
  if (existente) {
    existente.cantidad += Number(cantidad);
  } else {
    comprasState.items.push({
      producto_id: producto.producto_id ?? producto.id,
      nombre: producto.nombre,
      cantidad: Number(cantidad),
      costo_unitario: Number(costo ?? producto.costo_unitario ?? producto.precio_compra ?? 0),
    });
  }
  renderOrdenItems();
}

function renderOrdenItems() {
  const contenedor = $('#oc-items');
  if (!contenedor) return;
  contenedor.innerHTML = comprasState.items.map((item, n) => `
    <div class="oc-item">
      <b>${escapeHtml(item.nombre)}</b>
      <label>Cant.<input type="number" min="0.001" step="0.001" value="${item.cantidad}" data-oc-qty="${n}"></label>
      <label>Costo<input type="number" min="0" step="0.01" value="${item.costo_unitario}" data-oc-cost="${n}"></label>
      <span class="oc-line-total">${money(item.cantidad * item.costo_unitario)}</span>
      <button class="ghost-btn" type="button" data-oc-quitar="${n}" aria-label="Quitar">✕</button>
    </div>`).join('') || '<p class="muted">Agrega productos con el buscador o con la sugerencia automática.</p>';
  contenedor.querySelectorAll('[data-oc-qty]').forEach((input) => {
    input.addEventListener('input', () => {
      comprasState.items[Number(input.dataset.ocQty)].cantidad = Number(input.value || 0);
      actualizarTotalOrden();
    });
  });
  contenedor.querySelectorAll('[data-oc-cost]').forEach((input) => {
    input.addEventListener('input', () => {
      comprasState.items[Number(input.dataset.ocCost)].costo_unitario = Number(input.value || 0);
      actualizarTotalOrden();
    });
  });
  contenedor.querySelectorAll('[data-oc-quitar]').forEach((boton) => {
    boton.onclick = () => {
      comprasState.items.splice(Number(boton.dataset.ocQuitar), 1);
      renderOrdenItems();
    };
  });
  actualizarTotalOrden();
}

function actualizarTotalOrden() {
  const total = comprasState.items.reduce((suma, item) => suma + item.cantidad * item.costo_unitario, 0);
  const etiqueta = $('#oc-total');
  if (etiqueta) etiqueta.textContent = money(total);
  comprasState.items.forEach((item, n) => {
    const linea = document.querySelectorAll('.oc-line-total')[n];
    if (linea) linea.textContent = money(item.cantidad * item.costo_unitario);
  });
}

async function sugerirOrden() {
  try {
    const sugerencias = await api('/api/ordenes-compra/sugerencia');
    if (!sugerencias.length) {
      toast('No hay productos bajo mínimo; inventario sano');
      return;
    }
    sugerencias.forEach((s) => agregarItemOrden(s, Number(s.cantidad_sugerida), Number(s.costo_unitario)));
    toast(`${sugerencias.length} productos bajo mínimo agregados a la orden`);
  } catch (e) {
    toast(e.message);
  }
}

async function guardarOrden() {
  const proveedorId = Number($('#oc-proveedor')?.value || 0);
  if (!proveedorId) return toast('Registra y elige un proveedor primero');
  const items = comprasState.items.filter((i) => i.cantidad > 0);
  if (!items.length) return toast('Agrega al menos un producto a la orden');
  try {
    const orden = await api('/api/ordenes-compra', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        proveedor_id: proveedorId,
        notas: $('#oc-notas').value.trim() || null,
        items: items.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad, costo_unitario: i.costo_unitario })),
      }),
    });
    toast(`Orden ${orden.folio} creada por ${money(orden.total)}`);
    await compras();
  } catch (e) {
    toast(e.message);
  }
}

async function verOrden(id) {
  let orden;
  try {
    orden = await api(`/api/ordenes-compra/${id}`);
  } catch (e) {
    toast(e.message);
    return;
  }
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-card">
      <h2>${escapeHtml(orden.folio)}</h2>
      <p class="muted">${escapeHtml(orden.proveedor)} · ${new Date(orden.fecha).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })} · ${escapeHtml(orden.estado)}${orden.notas ? `<br>${escapeHtml(orden.notas)}` : ''}</p>
      <div class="table-scroll"><table>
        <thead><tr><th>Producto</th><th>Cant.</th><th>Costo</th><th>Importe</th></tr></thead>
        <tbody>${orden.lineas.map((l) => `<tr><td>${escapeHtml(l.nombre)}<br><small class="muted">${escapeHtml(l.codigo_barras)}</small></td><td>${Number(l.cantidad).toLocaleString('es-MX')}</td><td>${money(l.costo_unitario)}</td><td class="cyan">${money(l.subtotal)}</td></tr>`).join('')}</tbody>
      </table></div>
      <div class="total-box"><div class="total-row"><span>Total</span><b>${money(orden.total)}</b></div></div>
      <button class="secondary full" type="button" onclick="this.closest('.modal').remove()">Cerrar</button>
    </div>`;
  modal.addEventListener('click', (event) => { if (event.target === modal) modal.remove(); });
  document.body.append(modal);
}

async function recibirOrden(id, folio) {
  if (!confirm(`¿Recibir la orden ${folio}? Las cantidades entrarán al inventario y se actualizará el costo de compra.`)) return;
  try {
    await api(`/api/ordenes-compra/${id}/recibir`, { method: 'POST' });
    toast(`Orden ${folio} recibida; inventario actualizado`);
    await compras();
  } catch (e) {
    toast(e.message);
  }
}

async function cancelarOrden(id, folio) {
  if (!confirm(`¿Cancelar la orden ${folio}?`)) return;
  try {
    await api(`/api/ordenes-compra/${id}/cancelar`, { method: 'POST' });
    toast(`Orden ${folio} cancelada`);
    await compras();
  } catch (e) {
    toast(e.message);
  }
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
    const bascula = exact ? null : leerEtiquetaBascula(code);
    if (bascula) {
      add(bascula.product.id, null, bascula.cantidad);
      toast(`⚖ ${bascula.product.nombre}: ${formatQty(bascula.cantidad, bascula.product.unidad_medida)}`);
      search.value = '';
      posState.query = '';
      renderPosProducts();
      return;
    }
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
  const lineaCarrito = state.cart.find((i) => i.id === p.id);
  const inCart = lineaCarrito ? (unidadGranel(p.unidad_medida) ? formatQty(lineaCarrito.qty, p.unidad_medida) : lineaCarrito.qty) : 0;
  const low = stock > 0 && stock <= Number(p.stock_minimo || 0);
  return `<button type="button" class="product-card ${stock <= 0 ? 'is-out' : ''}" data-pid="${p.id}" style="--i:${Math.min(index, 16)}" ${stock <= 0 ? 'disabled' : ''} aria-label="Agregar ${escapeHtml(p.nombre)}, ${money(p.precio_venta)}">
    <span class="pc-image"><img src="${productImage(p)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${POS_FALLBACK_IMAGE}'">
      ${inCart ? `<span class="pc-qty">${inCart}</span>` : ''}
    </span>
    <span class="pc-body">
      <b>${escapeHtml(p.nombre)}</b>
      <span class="pc-meta"><span class="stock-pill ${stock <= 0 ? 'out' : low ? 'low' : ''}">${stock <= 0 ? 'Agotado' : `${formatQty(stock, p.unidad_medida)} en stock`}</span>${unidadGranel(p.unidad_medida) ? '<span class="offer-pill granel-pill">GRANEL</span>' : ''}${p.en_oferta ? '<span class="offer-pill">OFERTA</span>' : ''}</span>
      <span class="price">${p.en_oferta ? `<s class="muted">${money(p.precio_venta)}</s> ${money(p.precio_actual)}` : money(p.precio_venta)}${unidadGranel(p.unidad_medida) ? `<small>/${unidadGranel(p.unidad_medida)}</small>` : ''}</span>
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

/* ---- Granel (kg / litro) y cantidades escritas ---- */
const UNIDADES_GRANEL = { kg: 'kg', kilogramo: 'kg', kilo: 'kg', litro: 'L', l: 'L', lt: 'L', gramo: 'g', g: 'g', ml: 'ml' };

function unidadGranel(unidad) {
  return UNIDADES_GRANEL[String(unidad || '').trim().toLowerCase()] || null;
}

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function formatQty(qty, unidad) {
  const abrev = unidadGranel(unidad);
  const n = Number(qty);
  if (!abrev) return n.toLocaleString('es-MX', { maximumFractionDigits: 3 });
  return `${n.toLocaleString('es-MX', { minimumFractionDigits: abrev === 'kg' || abrev === 'L' ? 3 : 0, maximumFractionDigits: 3 })} ${abrev}`;
}

function cartPieces() {
  return state.cart.reduce((sum, i) => sum + (unidadGranel(i.unidad) ? 1 : Number(i.qty)), 0);
}

/* Etiquetas de báscula EAN-13 que empiezan con 2: 2 + PLU(5) + peso en gramos(5) + verificador. */
function leerEtiquetaBascula(code) {
  const limpio = String(code || '').trim();
  if (!/^2\d{12}$/.test(limpio)) return null;
  const plu = limpio.slice(1, 6);
  const gramos = Number(limpio.slice(6, 11));
  if (!gramos) return null;
  const sinCeros = String(Number(plu));
  const product = posState.products.find((p) => {
    const c = String(p.codigo_barras || '').trim();
    return c === plu || c === sinCeros || c === `2${plu}` || (c.length === 13 && c.startsWith(`2${plu}`) && /^0+$/.test(c.slice(6, 11)));
  });
  return product ? { product, cantidad: round3(gramos / 1000) } : null;
}

function pedirCantidad(product, { actual = null, sourceCard = null } = {}) {
  const abrev = unidadGranel(product.unidad_medida);
  const precio = Number(product.precio_actual ?? product.precio_venta);
  const stock = Number(product.stock_actual);
  const enCarrito = state.cart.find((i) => i.id === product.id);
  const disponible = round3(stock - (enCarrito && actual == null ? enCarrito.qty : 0));
  const rapidos = abrev === 'kg' || abrev === 'L' ? [0.25, 0.5, 0.75, 1, 1.5, 2] : abrev ? [100, 250, 500, 1000] : [2, 3, 6, 12, 24];
  const modal = document.createElement('div');
  modal.className = 'modal qty-modal';
  modal.innerHTML = `
    <div class="modal-card qty-card" role="dialog" aria-modal="true" aria-labelledby="qty-title">
      <h2 id="qty-title">${escapeHtml(product.nombre)}</h2>
      <p class="muted">${money(precio)} por ${abrev || 'pieza'} · disponible ${formatQty(disponible, product.unidad_medida)}</p>
      ${abrev ? `<div class="chip-row qty-modo" role="tablist">
        <button type="button" class="chip active" data-modo="peso">Por ${abrev === 'L' || abrev === 'ml' ? 'cantidad' : 'peso'}</button>
        <button type="button" class="chip" data-modo="pesos">Por $ (ej. $50)</button>
      </div>` : ''}
      <label class="qty-input"><span data-qty-label>${abrev ? `Cantidad en ${abrev}` : 'Cantidad'}</span>
        <input id="qty-value" type="number" inputmode="decimal" min="0" step="${abrev ? '0.001' : '1'}" value="${actual ?? ''}" placeholder="${abrev ? '0.000' : '1'}" autocomplete="off">
      </label>
      <div class="chip-row qty-rapidos">${rapidos.map((r) => `<button type="button" class="chip" data-rapido="${r}">${abrev ? formatQty(r, product.unidad_medida) : `×${r}`}</button>`).join('')}</div>
      <p class="qty-preview" aria-live="polite"></p>
      <div class="modal-actions">
        <button type="button" class="secondary" data-cancel>Cancelar</button>
        <button type="button" data-ok>${actual == null ? 'Agregar' : 'Cambiar'}</button>
      </div>
    </div>`;
  document.body.append(modal);
  const input = modal.querySelector('#qty-value');
  let modo = 'peso';
  const cantidadDe = () => {
    const v = Number(String(input.value).replace(',', '.'));
    if (!(v > 0)) return 0;
    if (modo === 'pesos') return round3(v / precio);
    return abrev ? round3(v) : Math.round(v);
  };
  const preview = () => {
    const q = cantidadDe();
    const p = modal.querySelector('.qty-preview');
    if (!q) { p.textContent = ''; return; }
    p.innerHTML = `${formatQty(q, product.unidad_medida)} = <b>${money(round2(q * precio))}</b>${q > disponible ? ' <span class="danger">· más de lo que hay</span>' : ''}`;
  };
  const cerrar = () => modal.remove();
  const confirmar = () => {
    const q = cantidadDe();
    if (!q) { toast('Escribe una cantidad'); input.focus(); return; }
    if (q > disponible + 1e-9) { toast(`Solo hay ${formatQty(disponible, product.unidad_medida)} de ${product.nombre}`); input.focus(); return; }
    cerrar();
    if (actual == null) add(product.id, sourceCard, q);
    else setLineQty(product.id, q);
  };
  modal.addEventListener('click', (event) => {
    if (event.target === modal || event.target.closest('[data-cancel]')) return cerrar();
    if (event.target.closest('[data-ok]')) return confirmar();
    const rapido = event.target.closest('[data-rapido]');
    if (rapido) {
      modo = 'peso';
      modal.querySelectorAll('[data-modo]').forEach((b) => b.classList.toggle('active', b.dataset.modo === 'peso'));
      input.value = abrev === 'g' || abrev === 'ml' ? rapido.dataset.rapido : rapido.dataset.rapido;
      preview();
      return confirmar();
    }
    const m = event.target.closest('[data-modo]');
    if (m) {
      modo = m.dataset.modo;
      modal.querySelectorAll('[data-modo]').forEach((b) => b.classList.toggle('active', b === m));
      modal.querySelector('[data-qty-label]').textContent = modo === 'pesos' ? 'Cuánto dinero ($)' : `Cantidad en ${abrev}`;
      input.step = modo === 'pesos' ? '0.5' : '0.001';
      input.value = '';
      input.focus();
      preview();
    }
  });
  input.addEventListener('input', preview);
  modal.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); confirmar(); }
    if (event.key === 'Escape') { event.preventDefault(); cerrar(); }
  });
  preview();
  setTimeout(() => input.focus(), 30);
}

function setLineQty(id, qty) {
  const line = state.cart.find((i) => i.id === id);
  if (!line) return;
  line.qty = unidadGranel(line.unidad) ? round3(qty) : Math.round(qty);
  if (line.qty <= 0) state.cart = state.cart.filter((i) => i !== line);
  posState.lastAdded = id;
  refreshCardBadge(id);
  renderPosCart();
}

function add(id, sourceCard, cantidad) {
  const product = posState.products.find((p) => p.id === id);
  if (!product) {
    toast('Producto no disponible');
    return;
  }
  if (cantidad === undefined && unidadGranel(product.unidad_medida)) {
    pedirCantidad(product, { sourceCard });
    return;
  }
  const paso = cantidad === undefined ? 1 : Number(cantidad);
  const stock = Number(product.stock_actual);
  const line = state.cart.find((i) => i.id === id);
  if (round3((line?.qty || 0) + paso) > stock) {
    toast(`Solo hay ${formatQty(stock, product.unidad_medida)} en stock de ${product.nombre}`);
    sourceCard?.classList.add('shake');
    setTimeout(() => sourceCard?.classList.remove('shake'), 400);
    return;
  }
  if (line) line.qty = round3(line.qty + paso);
  else state.cart.push({ id, qty: round3(paso), name: product.nombre, price: Number(product.precio_actual ?? product.precio_venta), image: product.imagen || product.imagen_url, stock, unidad: product.unidad_medida });
  posState.lastAdded = id;
  const card = sourceCard || document.querySelector(`[data-pid="${id}"]`);
  if (card && !reduceMotion) {
    const plus = document.createElement('span');
    plus.className = 'plus-one';
    plus.textContent = unidadGranel(product.unidad_medida) ? `+${formatQty(paso, product.unidad_medida)}` : `+${paso}`;
    card.append(plus);
    setTimeout(() => plus.remove(), 700);
  }
  refreshCardBadge(id);
  renderPosCart();
}

function refreshCardBadge(id) {
  const card = document.querySelector(`[data-pid="${id}"] .pc-image`);
  if (!card) return;
  const line = state.cart.find((i) => i.id === id);
  const qty = line ? (unidadGranel(line.unidad) ? formatQty(line.qty, line.unidad) : line.qty) : 0;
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
        <small>${money(i.price)} ${unidadGranel(i.unidad) ? `/${unidadGranel(i.unidad)}` : 'c/u'}</small>
      </div>
      <b class="cl-total">${money(i.qty * i.price)}</b>
      <div class="qty-stepper" role="group" aria-label="Cantidad de ${escapeHtml(i.name)}">
        <button type="button" data-dec="${n}" aria-label="${unidadGranel(i.unidad) ? 'Quitar' : 'Quitar uno'}">${i.qty === 1 || unidadGranel(i.unidad) ? '🗑' : '−'}</button>
        <button type="button" class="qty-edit" data-edit="${n}" aria-label="Escribir cantidad de ${escapeHtml(i.name)}" title="Toca para escribir la cantidad">${unidadGranel(i.unidad) ? formatQty(i.qty, i.unidad) : i.qty}</button>
        <button type="button" data-inc="${n}" aria-label="${unidadGranel(i.unidad) ? 'Cambiar peso' : 'Agregar uno'}">${unidadGranel(i.unidad) ? '⚖' : '+'}</button>
      </div>
    </div>
  `).join('');
}

function renderPosCart() {
  const cart = $('#pos-cart');
  if (!cart) return;
  const items = cartPieces();
  cart.innerHTML = `
    <div class="cart-head">
      <div><h2>Venta actual</h2><small class="muted">${items ? `${items} artículo${items === 1 ? '' : 's'}` : 'Sin productos'}</small></div>
      <div class="cart-head-actions">
        ${getHolds().length ? `<button class="ghost-btn" type="button" data-holds title="Ventas en espera">⏸ ${getHolds().length}</button>` : ''}
        ${state.cart.length ? '<button class="ghost-btn" type="button" data-hold title="Guardar esta venta para después">En espera</button>' : ''}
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
  const edit = event.target.closest('[data-edit]');
  if (edit || (inc && unidadGranel(state.cart[Number(inc.dataset.inc)]?.unidad))) {
    const item = state.cart[Number((edit || inc).dataset.edit ?? inc.dataset.inc)];
    const product = item && posState.products.find((p) => p.id === item.id);
    if (product) pedirCantidad(product, { actual: item.qty });
  } else if (inc) {
    const item = state.cart[Number(inc.dataset.inc)];
    if (item) add(item.id);
  } else if (dec) {
    const item = state.cart[Number(dec.dataset.dec)];
    removeItem(Number(dec.dataset.dec), item && unidadGranel(item.unidad) ? Infinity : 1);
  } else if (event.target.closest('[data-clear]')) {
    if (confirm('¿Vaciar la venta actual?')) {
      const ids = state.cart.map((i) => i.id);
      state.cart = [];
      ids.forEach(refreshCardBadge);
      renderPosCart();
    }
  } else if (event.target.closest('[data-pay]')) {
    payment();
  } else if (event.target.closest('[data-hold]')) {
    holdCart();
  } else if (event.target.closest('[data-holds]')) {
    mostrarHolds();
  } else if (event.target.closest('[data-close-sheet]')) {
    closeCartSheet();
  }
}

/* ---- Ventas en espera (se guardan en este dispositivo) ---- */
const HOLDS_KEY = 'pos_holds_v1';

function getHolds() {
  try {
    return JSON.parse(localStorage.getItem(HOLDS_KEY)) || [];
  } catch {
    return [];
  }
}

const setHolds = (holds) => localStorage.setItem(HOLDS_KEY, JSON.stringify(holds));

function holdCart() {
  if (!state.cart.length) return;
  const holds = getHolds();
  holds.push({ fecha: Date.now(), items: state.cart });
  setHolds(holds);
  const ids = state.cart.map((i) => i.id);
  state.cart = [];
  ids.forEach(refreshCardBadge);
  renderPosCart();
  toast('Venta guardada en espera');
}

function retomarHold(indice) {
  const holds = getHolds();
  const hold = holds[indice];
  if (!hold) return;
  if (state.cart.length && !confirm('La venta actual se reemplazará por la que está en espera. ¿Continuar?')) return;
  holds.splice(indice, 1);
  setHolds(holds);
  const anteriores = state.cart.map((i) => i.id);
  state.cart = hold.items;
  [...anteriores, ...state.cart.map((i) => i.id)].forEach(refreshCardBadge);
  renderPosCart();
  toast('Venta retomada; revisa las cantidades y cobra');
}

function mostrarHolds() {
  const holds = getHolds();
  if (!holds.length) {
    toast('No hay ventas en espera');
    renderPosCart();
    return;
  }
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `<div class="modal-card">
    <h2>Ventas en espera</h2>
    <p class="muted">Guardadas en este dispositivo; el stock se valida al cobrar.</p>
    <div class="holds-list">${holds.map((h, n) => `
      <div class="hold-row">
        <div>
          <b>${h.items.reduce((s, i) => s + (unidadGranel(i.unidad) ? 1 : Number(i.qty)), 0)} art. · ${money(h.items.reduce((s, i) => s + i.qty * i.price, 0))}</b>
          <small class="muted">${new Date(h.fecha).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })} · ${escapeHtml(h.items.slice(0, 3).map((i) => i.name).join(', '))}${h.items.length > 3 ? '…' : ''}</small>
        </div>
        <div class="hold-actions">
          <button type="button" data-resume="${n}">Retomar</button>
          <button type="button" class="secondary" data-drop="${n}">Borrar</button>
        </div>
      </div>`).join('')}</div>
    <button class="secondary full" type="button" data-close-holds>Cerrar</button>
  </div>`;
  modal.addEventListener('click', (event) => {
    const resume = event.target.closest('[data-resume]');
    const drop = event.target.closest('[data-drop]');
    if (resume) {
      modal.remove();
      retomarHold(Number(resume.dataset.resume));
    } else if (drop) {
      const restantes = getHolds();
      restantes.splice(Number(drop.dataset.drop), 1);
      setHolds(restantes);
      modal.remove();
      renderPosCart();
      if (restantes.length) mostrarHolds();
    } else if (event.target === modal || event.target.closest('[data-close-holds]')) {
      modal.remove();
    }
  });
  document.body.append(modal);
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
        const bascula = posState.products.some((p) => p.codigo_barras === code) ? null : leerEtiquetaBascula(code);
        if (bascula) {
          add(bascula.product.id, null, bascula.cantidad);
          toast(`⚖ ${bascula.product.nombre}: ${formatQty(bascula.cantidad, bascula.product.unidad_medida)}`);
          return;
        }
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

function payTotals() {
  const subtotal = cartSubtotal();
  const descuento = Math.min(round2(Math.max(0, Number($('#pay-discount')?.value || 0))), subtotal);
  // Cada punto vale $1; nunca se usan más puntos que el importe por pagar.
  const maxPuntos = Math.max(0, Math.floor(subtotal - descuento));
  const puntos = Math.min(
    Math.max(0, Math.floor(Number($('#pay-points')?.value || 0))),
    posState.cliente?.puntos ?? 0,
    maxPuntos,
  );
  const base = round2(subtotal - descuento - puntos);
  const iva = round2(base * Number(state.config.iva));
  return { subtotal, descuento, puntos, base, iva, total: round2(base + iva) };
}

function renderClienteSeleccionado() {
  const panel = $('#pay-client-selected');
  const busqueda = $('#pay-client-search');
  if (!panel) return;
  if (!posState.cliente) {
    panel.hidden = true;
    panel.innerHTML = '';
    if (busqueda) busqueda.hidden = false;
    updatePayUI();
    return;
  }
  const c = posState.cliente;
  if (busqueda) busqueda.hidden = true;
  panel.hidden = false;
  panel.innerHTML = `
    <div class="client-chip">
      <div><b>${escapeHtml(c.nombre)}</b><small class="muted">⭐ ${Number(c.puntos).toLocaleString('es-MX')} puntos disponibles</small></div>
      <button class="ghost-btn" type="button" data-clear-client aria-label="Quitar cliente">✕</button>
    </div>
    ${Number(c.puntos) > 0 ? `<label class="points-use">Usar puntos (1 punto = $1)<input id="pay-points" type="number" inputmode="numeric" min="0" max="${c.puntos}" step="1" placeholder="0"></label>` : ''}
  `;
  panel.querySelector('[data-clear-client]').onclick = () => {
    posState.cliente = null;
    renderClienteSeleccionado();
  };
  panel.querySelector('#pay-points')?.addEventListener('input', updatePayUI);
  updatePayUI();
}

async function buscarClientePay(q) {
  const resultados = $('#pay-client-results');
  if (!resultados) return;
  if (q.length < 2) {
    resultados.hidden = true;
    resultados.innerHTML = '';
    return;
  }
  try {
    const clientes = await api(`/api/clientes/buscar?q=${encodeURIComponent(q)}`);
    resultados.hidden = false;
    resultados.innerHTML = clientes.length
      ? clientes.map((c, n) => `<button type="button" data-client="${n}"><b>${escapeHtml(c.nombre)}</b><small class="muted">${escapeHtml(c.email || c.telefono || '')} · ⭐ ${c.puntos}</small></button>`).join('')
      : '<span class="muted">Sin coincidencias</span>';
    resultados.querySelectorAll('[data-client]').forEach((boton) => {
      boton.onclick = () => {
        posState.cliente = clientes[Number(boton.dataset.client)];
        resultados.hidden = true;
        resultados.innerHTML = '';
        const busqueda = $('#pay-client-search');
        if (busqueda) busqueda.value = '';
        renderClienteSeleccionado();
      };
    });
  } catch {
    resultados.hidden = true;
  }
}

function quickCashHtml(total) {
  return quickCashOptions(total).map((v) => `<button type="button" class="chip" data-cash="${v}">${v === Math.ceil(total) && v - total < 1 ? 'Exacto ' : ''}${money(v)}</button>`).join('');
}

function updatePayUI() {
  const t = payTotals();
  const totalLabel = $('#pay-total');
  if (!totalLabel) return;
  totalLabel.textContent = money(t.total);
  $('#pay-iva').textContent = money(t.iva);
  const quick = $('#quick-cash');
  if (quick) quick.innerHTML = quickCashHtml(t.total);
  const cash = $('#cash');
  if (cash) cash.placeholder = t.total.toFixed(2);
  changeCalc();
}

async function payment() {
  if (!state.cart.length || document.querySelector('.pay-modal')) return;
  closeCartSheet();
  posState.method = 'efectivo';
  posState.cliente = null;
  const subtotal = cartSubtotal();
  const total = cartTotal();
  const iva = cartIva();
  const modal = document.createElement('div');
  modal.className = 'modal pay-modal';
  modal.innerHTML = `
    <div class="modal-card pay-card" role="dialog" aria-modal="true" aria-labelledby="pay-title">
      <div class="pay-header">
        <span class="muted" id="pay-title">Total a cobrar</span>
        <p class="grand" id="pay-total">${money(total)}</p>
        <p class="pay-breakdown muted">Subtotal ${money(subtotal)} · IVA <span id="pay-iva">${money(iva)}</span></p>
      </div>
      <div class="pay-client">
        <label>Cliente (opcional, suma puntos)<input id="pay-client-search" placeholder="Busca por nombre, correo o teléfono…" autocomplete="off"></label>
        <div id="pay-client-results" class="client-results" hidden></div>
        <div id="pay-client-selected" class="client-selected" hidden></div>
      </div>
      <div class="pay-extra">
        <label>Descuento (MXN)<input id="pay-discount" type="number" inputmode="decimal" min="0" max="${subtotal}" step="0.01" placeholder="0.00"></label>
        <label>Nota (opcional)<input id="pay-notes" maxlength="500" placeholder="Referencia de la venta"></label>
      </div>
      <div class="method-grid" role="radiogroup" aria-label="Método de pago">
        ${[['efectivo', '💵', 'Efectivo'], ['tarjeta', '💳', 'Tarjeta'], ['transferencia', '🏦', 'Transferencia'], ['mixto', '🔀', 'Mixto']].map(([value, icon, label]) => `
          <button type="button" class="method ${value === 'efectivo' ? 'active' : ''}" role="radio" aria-checked="${value === 'efectivo'}" data-method="${value}"><span>${icon}</span>${label}</button>`).join('')}
      </div>
      <select id="pay-method" hidden><option value="efectivo">Efectivo</option><option value="tarjeta">Tarjeta</option><option value="transferencia">Transferencia</option><option value="mixto">Mixto</option></select>
      <div id="cash-field" class="cash-field">
        <label for="cash">Efectivo recibido</label>
        <input id="cash" type="number" inputmode="decimal" min="0" step="0.01" placeholder="${total.toFixed(2)}">
        <div class="quick-cash" id="quick-cash">${quickCashHtml(total)}</div>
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
  modal.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-cash]');
    if (chip) {
      cash.value = Number(chip.dataset.cash).toFixed(2);
      changeCalc();
      modal.querySelector('[data-confirm]').focus();
      return;
    }
    if (event.target === modal) modal.remove();
  });
  cash.addEventListener('input', changeCalc);
  modal.querySelector('#pay-discount').addEventListener('input', updatePayUI);
  let clienteTimer = null;
  modal.querySelector('#pay-client-search').addEventListener('input', (event) => {
    clearTimeout(clienteTimer);
    const q = event.target.value.trim();
    clienteTimer = setTimeout(() => buscarClientePay(q), 250);
  });
  modal.querySelector('[data-cancel]').onclick = () => modal.remove();
  modal.querySelector('[data-confirm]').onclick = (event) => finishPayment(event.currentTarget);
  modal.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') modal.remove();
    if (event.key === 'Enter' && event.target.tagName !== 'BUTTON') {
      event.preventDefault();
      finishPayment(modal.querySelector('[data-confirm]'));
    }
  });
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
  const total = document.querySelector('.pay-modal') ? payTotals().total : cartTotal();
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
  const { descuento, puntos, total } = payTotals();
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
        descuento,
        efectivo_recibido: method === 'efectivo' || method === 'mixto' ? received : 0,
        notas: $('#pay-notes')?.value.trim() || null,
        cliente_id: posState.cliente?.id || null,
        puntos_usados: puntos || 0,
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
      ${sale.cliente ? `<p class="sale-points">⭐ ${escapeHtml(sale.cliente)}: ${sale.puntos_usados ? `usó ${sale.puntos_usados}, ` : ''}ganó ${sale.puntos_ganados} puntos (saldo ${Number(sale.puntos_cliente).toLocaleString('es-MX')})</p>` : ''}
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

async function compartirTicket(folio) {
  const enlace = `${location.origin}/verificar/${encodeURIComponent(folio)}`;
  const nombre = state.config?.tienda?.nombre || state.config?.nombre || document.title.split('·')[0].trim() || 'la tienda';
  const texto = `Gracias por tu compra en ${nombre} 🛒\nTicket ${folio}\nConsúltalo aquí: ${enlace}`;
  const telefono = (prompt('WhatsApp del cliente (10 dígitos). Déjalo vacío para elegir el contacto en WhatsApp:', '') || '').replace(/\D/g, '');
  if (telefono && telefono.length < 10) {
    toast('El número debe tener 10 dígitos');
    return;
  }
  const destino = telefono ? (telefono.length === 10 ? `52${telefono}` : telefono) : '';
  window.open(`https://wa.me/${destino}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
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
          <button class="secondary whatsapp-btn" onclick="compartirTicket('${folio}')">💬 WhatsApp</button>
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
              <td>${p.en_oferta ? `<s class="muted">${money(p.precio_venta)}</s> <b class="offer-price">${money(p.precio_oferta)}</b>` : money(p.precio_venta)}</td>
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
        <label>Precio de oferta<input id="new-offer" type="number" min="0" step="0.01" placeholder="Vacío = sin oferta"></label>
        <label>Oferta desde<input id="new-offer-start" type="date"></label>
        <label>Oferta hasta<input id="new-offer-end" type="date"></label>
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
        <label>Precio de oferta<input id="edit-offer" type="number" min="0" step="0.01" placeholder="Vacío = sin oferta" value="${producto.precio_oferta ?? ''}"></label>
        <label>Oferta desde<input id="edit-offer-start" type="date" value="${producto.oferta_inicio || ''}"></label>
        <label>Oferta hasta<input id="edit-offer-end" type="date" value="${producto.oferta_fin || ''}"></label>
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
    precio_oferta: $('#edit-offer').value ? Number($('#edit-offer').value) : null,
    oferta_inicio: $('#edit-offer-start').value || null,
    oferta_fin: $('#edit-offer-end').value || null,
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
    precio_oferta: $('#new-offer').value ? Number($('#new-offer').value) : null,
    oferta_inicio: $('#new-offer-start').value || null,
    oferta_fin: $('#new-offer-end').value || null,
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

let reporteCharts = [];

async function reportes() {
  const hoy = fechaLocalISO();
  const hace7 = fechaLocalISO(new Date(Date.now() - 6 * 86400000));
  $('#view').innerHTML = `
    <div class="section-title"><div><h2>Reportes de ventas</h2><span class="muted">Analiza un rango de fechas y exporta la información a CSV</span></div></div>
    <div class="card report-toolbar">
      <label>Desde<input id="rep-desde" type="date" value="${hace7}" max="${hoy}"></label>
      <label>Hasta<input id="rep-hasta" type="date" value="${hoy}" max="${hoy}"></label>
      <button id="rep-aplicar" type="button">Aplicar</button>
      <span class="toolbar-spacer"></span>
      <button class="secondary" type="button" id="rep-csv-ventas">⬇ Ventas CSV</button>
      <button class="secondary" type="button" onclick="descargarCsv('/api/reportes/inventario.csv', 'inventario.csv')">⬇ Inventario CSV</button>
      <button class="secondary" type="button" onclick="descargarCsv('/api/reportes/clientes.csv', 'clientes.csv')">⬇ Clientes CSV</button>
    </div>
    <div id="rep-contenido"><div class="empty">Cargando reporte…</div></div>
  `;
  $('#rep-aplicar').onclick = () => cargarReporte();
  $('#rep-csv-ventas').onclick = () => {
    const desde = $('#rep-desde').value;
    const hasta = $('#rep-hasta').value;
    if (!desde || !hasta) return toast('Elige las dos fechas');
    descargarCsv(`/api/reportes/ventas.csv?desde=${desde}&hasta=${hasta}`, `ventas-${desde}-a-${hasta}.csv`);
  };
  await cargarReporte();
}

async function cargarReporte() {
  const desde = $('#rep-desde')?.value;
  const hasta = $('#rep-hasta')?.value;
  if (!desde || !hasta) return toast('Elige las dos fechas');
  let datos;
  let top;
  let cajeros;
  try {
    [datos, top, cajeros] = await Promise.all([
      api(`/api/reportes/ventas?desde=${desde}&hasta=${hasta}`),
      api('/api/reportes/productos-mas-vendidos?limite=8'),
      api('/api/reportes/ventas-por-cajero'),
    ]);
  } catch (e) {
    toast(e.message);
    return;
  }
  reporteCharts.forEach((chart) => chart.destroy());
  reporteCharts = [];
  const metodos = { efectivo: '💵 Efectivo', tarjeta: '💳 Tarjeta', transferencia: '🏦 Transferencia', mixto: '🔀 Mixto' };
  $('#rep-contenido').innerHTML = `
    <div class="grid dashboard-kpis">
      <div class="card"><span class="muted">Ventas completadas</span><div class="metric">${datos.ventas}</div><span class="muted">${datos.canceladas} canceladas en el rango</span></div>
      <div class="card"><span class="muted">Total cobrado</span><div class="metric cyan">${money(datos.total)}</div><span class="muted">IVA incluido: ${money(datos.iva)}</span></div>
      <div class="card"><span class="muted">Ticket promedio</span><div class="metric">${money(datos.ticket_promedio)}</div><span class="muted">Por venta completada</span></div>
      <div class="card"><span class="muted">Descuentos otorgados</span><div class="metric ${Number(datos.descuento) > 0 ? 'red' : 'green'}">${money(datos.descuento)}</div><span class="muted">Sobre ${money(datos.subtotal)} de subtotal</span></div>
    </div>
    <div class="dashboard-charts">
      <div class="card"><div class="section-title"><h2>Ingresos por día</h2></div><div class="chart-wrap"><canvas id="rep-chart-dias"></canvas></div></div>
      <div class="card"><div class="section-title"><h2>Por método de pago</h2></div>
        <table><thead><tr><th>Método</th><th>Ventas</th><th>Total</th></tr></thead>
        <tbody>${datos.por_metodo.map((m) => `<tr><td>${metodos[m.metodo_pago] || escapeHtml(m.metodo_pago)}</td><td>${m.ventas}</td><td class="cyan">${money(m.total)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">Sin ventas en el rango</td></tr>'}</tbody></table>
      </div>
    </div>
    <div class="dashboard-charts">
      <div class="card"><div class="section-title"><h2>Productos más vendidos (histórico)</h2></div>
        <table><thead><tr><th>Producto</th><th>Unidades</th><th>Importe</th></tr></thead>
        <tbody>${top.map((p) => `<tr><td>${escapeHtml(p.nombre)}</td><td>${Number(p.cantidad).toLocaleString('es-MX')}</td><td class="cyan">${money(p.importe)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">Aún no hay ventas</td></tr>'}</tbody></table>
      </div>
      <div class="card"><div class="section-title"><h2>Ventas por cajero (histórico)</h2></div>
        <table><thead><tr><th>Cajero</th><th>Ventas</th><th>Total</th></tr></thead>
        <tbody>${cajeros.map((c) => `<tr><td>${escapeHtml(c.nombre)}</td><td>${c.ventas}</td><td class="cyan">${money(c.total)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">Aún no hay ventas</td></tr>'}</tbody></table>
      </div>
    </div>
  `;
  if (typeof Chart === 'function') {
    const porDia = new Map();
    for (let dia = new Date(`${desde}T12:00:00`); fechaLocalISO(dia) <= hasta; dia.setDate(dia.getDate() + 1)) {
      porDia.set(fechaLocalISO(dia), 0);
    }
    datos.detalle.filter((v) => v.estado === 'completada').forEach((v) => {
      const dia = fechaLocalISO(new Date(v.fecha));
      if (porDia.has(dia)) porDia.set(dia, porDia.get(dia) + Number(v.total));
    });
    reporteCharts.push(new Chart($('#rep-chart-dias'), {
      type: 'bar',
      data: {
        labels: [...porDia.keys()].map((dia) => new Date(`${dia}T12:00:00`).toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })),
        datasets: [{ label: 'Ingresos MXN', data: [...porDia.values()], backgroundColor: '#25d8ff' }],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: '#91a0b2' }, grid: { color: '#2a3442' } }, y: { beginAtZero: true, ticks: { color: '#91a0b2', callback: (value) => money(value) }, grid: { color: '#2a3442' } } } },
    }));
  }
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
