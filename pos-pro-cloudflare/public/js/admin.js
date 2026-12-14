// Administración: usuarios, configuración (con respaldo y mi cuenta) y bitácora de auditoría.
import {
  api, descargar, html, esc, fecha, toast, error, formulario, confirmar, tabla, encabezado, registrarRuta, puede, estado, debounce, $, dinero,
} from './core.js';
import { paginacion } from './bo-comun.js';

const ROLES = {
  admin: { texto: 'Administrador', clase: 'rojo', desc: 'Todo: usuarios, configuración, bitácora, respaldos, reportes y catálogo. Descuentos sin límite.' },
  gerente: { texto: 'Gerente', clase: 'azul', desc: 'Vende y además maneja productos, inventario, compras, proveedores, promociones, reportes, cancelaciones, devoluciones y crédito de clientes. Autoriza a los cajeros.' },
  cajero: { texto: 'Cajero', clase: '', desc: 'Vende, abre y cierra su turno, registra clientes y recibe abonos. Solo ve sus ventas del día.' },
};
const explicacionRoles = `<div class="bo-roles">${Object.values(ROLES).map((r) =>
  `<div><span class="badge ${r.clase}">${esc(r.texto)}</span> <span class="muted">${esc(r.desc)}</span></div>`).join('')}</div>`;
const opcionesRol = Object.entries(ROLES).map(([valor, r]) => ({ valor, texto: r.texto }));

function validarPin(pin) {
  if (!/^\d{4,8}$/u.test(pin)) throw new Error('El PIN son de 4 a 8 dígitos');
  if (/^(\d)\1+$/u.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) throw new Error('Ese PIN es demasiado fácil de adivinar');
}

// ====================================================================== Usuarios
registrarRuta('usuarios', {
  titulo: 'Usuarios', icono: '🔑', grupo: 'Administración', permiso: 'usuarios',
  render: async (cont) => {
    let usuarios = [];
    cont.innerHTML = `${encabezado('Usuarios', '<button type="button" class="btn primary" id="u-nuevo">＋ Nuevo usuario</button>')}
      <div class="card bo-sep-abajo"><h2>¿Qué puede hacer cada rol?</h2>${explicacionRoles}</div>
      <div id="u-lista"><div class="vacio">Cargando…</div></div>`;
    const lista = $('#u-lista', cont);
    const cargar = async () => {
      try {
        usuarios = await api('/usuarios');
        lista.innerHTML = tabla([
          { titulo: 'Nombre', valor: (u) => html`<b>${u.nombre}</b>${u.id === estado.usuario?.id ? html` <span class="badge verde">Tú</span>` : ''}`.toString() },
          { titulo: 'Usuario', valor: (u) => `<code>${esc(u.usuario)}</code>` },
          { titulo: 'Rol', valor: (u) => `<span class="badge ${ROLES[u.rol]?.clase || ''}">${esc(ROLES[u.rol]?.texto || u.rol)}</span>` },
          { titulo: 'PIN rápido', valor: (u) => (u.tiene_pin ? '<span class="badge verde">Sí</span>' : '<span class="muted">No</span>') },
          { titulo: '2 pasos', valor: (u) => (u.tiene_2fa ? '<span class="badge verde">🔐 Activa</span>' : (u.rol === 'cajero' ? '<span class="muted">No</span>' : '<span class="badge ambar">Recomendada</span>')) },
          { titulo: 'Estado', valor: (u) => (u.activo ? '<span class="badge verde">Activo</span>' : '<span class="badge">Inactivo</span>') },
          { titulo: 'Alta', valor: (u) => esc(fecha(u.creado, { hora: false })) },
          { titulo: '', clase: 'num', valor: (u) => `<button type="button" class="btn sm" data-ed="${u.id}">Editar</button>` },
        ], usuarios, { vacio: 'Sin usuarios' });
      } catch (e) { error(e); lista.innerHTML = `<div class="vacio">${esc(e.message)}</div>`; }
    };
    const nuevo = async () => {
      const r = await formulario({
        titulo: 'Nuevo usuario', ancho: 620, textoOk: 'Crear usuario', extra: '',
        campos: [
          { nombre: 'nombre', etiqueta: 'Nombre completo', requerido: true, autofocus: true, ancho: 'completo' },
          { nombre: 'usuario', etiqueta: 'Usuario para entrar', requerido: true, placeholder: 'ej. maria', ayuda: 'Letras, números, punto y guion (mín. 3).' },
          { nombre: 'rol', etiqueta: 'Rol', tipo: 'select', opciones: opcionesRol, valor: 'cajero' },
          { nombre: 'password', etiqueta: 'Contraseña', tipo: 'password', requerido: true, ayuda: 'Mínimo 8 caracteres.' },
          { nombre: 'pin', etiqueta: 'PIN rápido (opcional)', tipo: 'password', placeholder: '4 a 8 dígitos', ayuda: 'Para entrar y autorizar desde la caja con el teclado numérico.' },
        ],
        enviar: async (d) => {
          const usuario = d.usuario.toLowerCase();
          if (!/^[a-z0-9._-]{3,40}$/u.test(usuario)) throw new Error('El usuario solo admite letras, números, punto y guion (mín. 3)');
          if (d.password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres');
          if (d.pin) validarPin(d.pin);
          await api('/usuarios', { method: 'POST', body: { ...d, usuario, pin: d.pin || undefined } });
          toast(`Usuario «${usuario}» creado`);
          return true;
        },
      });
      if (r) cargar();
    };
    const editar = async (u) => {
      const yo = u.id === estado.usuario?.id;
      const r = await formulario({
        titulo: `Editar usuario: ${u.usuario}`, ancho: 620,
        campos: [
          { nombre: 'nombre', etiqueta: 'Nombre completo', requerido: true, valor: u.nombre, ancho: 'completo' },
          { nombre: 'rol', etiqueta: 'Rol', tipo: 'select', opciones: opcionesRol, valor: u.rol, ayuda: yo ? 'Si cambias tu propio rol tendrás que volver a entrar.' : '' },
          { nombre: 'activo', etiqueta: 'Usuario activo (puede entrar)', tipo: 'checkbox', valor: u.activo },
          { nombre: 'password', etiqueta: 'Nueva contraseña', tipo: 'password', placeholder: 'Déjala vacía para no cambiarla', ayuda: 'Al cambiarla se cierran sus sesiones abiertas.' },
          { nombre: 'pin', etiqueta: 'Nuevo PIN', tipo: 'password', placeholder: u.tiene_pin ? 'Vacío = conservar el actual' : '4 a 8 dígitos' },
          ...(u.tiene_pin ? [{ nombre: 'quitar_pin', etiqueta: 'Quitar el PIN (solo podrá entrar con contraseña)', tipo: 'checkbox', valor: false, ancho: 'completo' }] : []),
          ...(u.tiene_2fa ? [{ nombre: 'quitar_2fa', etiqueta: 'Quitar la verificación en dos pasos (si perdió su celular)', tipo: 'checkbox', valor: false, ancho: 'completo' }] : []),
        ],
        enviar: async (d) => {
          if (d.password && d.password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres');
          if (d.pin) validarPin(d.pin);
          if (d.pin && d.quitar_pin) throw new Error('Escribe un PIN nuevo o márcalo para quitar, no ambos');
          if (yo && !d.activo) throw new Error('No puedes desactivar tu propio usuario');
          if (yo && (d.rol !== u.rol || d.password) && !(await confirmar('Al cambiar tu rol o tu contraseña se cerrará tu sesión y tendrás que volver a entrar. ¿Continuar?'))) {
            toast('No se guardaron cambios', 'aviso');
            return false;
          }
          const body = { nombre: d.nombre, rol: d.rol, activo: d.activo };
          if (d.password) body.password = d.password;
          if (d.pin) body.pin = d.pin;
          if (d.quitar_pin) body.quitar_pin = true;
          if (d.quitar_2fa) body.quitar_2fa = true;
          await api(`/usuarios/${u.id}`, { method: 'PUT', body });
          toast('Usuario actualizado');
          return true;
        },
      });
      if (r === true) cargar();
    };
    $('#u-nuevo', cont).addEventListener('click', nuevo);
    lista.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ed]');
      if (b) editar(usuarios.find((u) => u.id === Number(b.dataset.ed)));
    });
    await cargar();
  },
});

// ====================================================================== Configuración
const ZONAS = [
  ['-5', 'Quintana Roo (UTC−5)'], ['-6', 'Centro: CDMX, Guadalajara, Monterrey (UTC−6)'],
  ['-7', 'Pacífico: Sonora, Sinaloa, BCS (UTC−7)'], ['-8', 'Noroeste: Baja California (UTC−8)'],
];
const HORAS_SIM = Array.from({ length: 24 }, (_, h) => [String(h), `${String(h).padStart(2, '0')}:00`]);
const SECCIONES = [
  {
    titulo: '🏪 Tienda y ticket', desc: 'Estos datos aparecen en el encabezado y pie de cada ticket.',
    campos: [
      { clave: 'tienda_nombre', etq: 'Nombre de la tienda', req: true, max: 80 },
      { clave: 'tienda_rfc', etq: 'RFC', max: 13, ayuda: 'Opcional. 12 caracteres (moral) o 13 (física).' },
      { clave: 'tienda_telefono', etq: 'Teléfono', max: 30 },
      { clave: 'ticket_ancho', etq: 'Ancho del papel del ticket', tipo: 'select', opciones: [['58', '58 mm (impresora mini)'], ['80', '80 mm (estándar)']] },
      { clave: 'tienda_direccion', etq: 'Dirección', tipo: 'textarea', completo: true, max: 300 },
      { clave: 'ticket_pie', etq: 'Mensaje al pie del ticket', tipo: 'textarea', completo: true, max: 300, ayuda: 'Ej. ¡Gracias por su compra! · Cambios con ticket dentro de 7 días.' },
      { clave: 'moneda', etq: 'Moneda', tipo: 'select', opciones: [['MXN', 'Peso mexicano (MXN)']] },
    ],
  },
  {
    titulo: '🧾 Cajas', desc: 'Cada computadora o terminal elige en qué caja trabaja. Cada caja tiene su propio turno y corte.',
    campos: [{ clave: 'cajas', etq: 'Nombres de las cajas', completo: true, ayuda: 'Separadas por comas. Ej. Caja 1, Caja 2, Caja rápida. No renombres una caja con turno abierto.' }],
  },
  {
    titulo: '🏷️ Descuentos máximos', desc: 'Descuento manual que cada rol puede dar sin pedir autorización a un gerente. El administrador no tiene límite.',
    campos: [
      { clave: 'desc_max_cajero', etq: 'Cajero (%)', tipo: 'numero', min: 0, max: 100 },
      { clave: 'desc_max_gerente', etq: 'Gerente (%)', tipo: 'numero', min: 0, max: 100 },
    ],
  },
  {
    titulo: '⭐ Programa de lealtad', desc: 'Los clientes registrados acumulan puntos en cada compra y pueden pagar con ellos.',
    campos: [
      { clave: 'puntos_pct', etq: 'Puntos que gana (% de la compra)', tipo: 'numero', min: 0, max: 100, ayuda: '0 desactiva la acumulación de puntos.' },
      { clave: 'puntos_valor', etq: 'Valor de cada punto (MXN)', tipo: 'numero', min: 0.01, max: 1000 },
    ],
    extra: '<p class="muted bo-mini" id="cfg-lealtad"></p>',
  },
  {
    titulo: '📦 Inventario y caja',
    campos: [
      { clave: 'permitir_sin_stock', etq: 'Permitir vender productos sin existencia', tipo: 'check', ayuda: 'Si lo desactivas, la caja rechazará ventas que dejen existencia negativa.' },
      { clave: 'requerir_turno', etq: 'Exigir turno abierto para vender', tipo: 'check', ayuda: 'Recomendado: obliga a registrar el fondo inicial y hacer corte de caja.' },
    ],
  },
  {
    titulo: '⚖️ Báscula', desc: 'Para etiquetas impresas por la báscula (código EAN-13 que empieza con el prefijo, seguido del PLU del producto).',
    campos: [
      { clave: 'bascula_prefijo', etq: 'Prefijo de etiqueta', max: 2, ayuda: 'Normalmente 20 a 29. Ej. 20' },
      { clave: 'bascula_modo', etq: 'La etiqueta trae', tipo: 'select', opciones: [['peso', 'El peso (en gramos)'], ['precio', 'El importe (en centavos)']] },
    ],
  },
  {
    titulo: '📲 Alertas de Telegram', desc: 'Qué te avisa el bot. Conecta el bot y vincula tu chat en el menú Telegram.',
    campos: [
      { clave: 'tg_venta_minima', etq: 'Avisar de ventas mayores a (MXN)', tipo: 'numero', min: 0, max: 10000000, ayuda: '0 = no avisar de ventas.' },
      { clave: 'tg_hora_resumen', etq: 'Hora del resumen diario', tipo: 'select', opciones: Array.from({ length: 24 }, (_, h) => [String(h), `${String(h).padStart(2, '0')}:00`]) },
      { clave: 'tg_resumen_diario', etq: 'Mandar resumen del día', tipo: 'check' },
      { clave: 'tg_alerta_venta', etq: 'Ventas grandes', tipo: 'check' },
      { clave: 'tg_alerta_cancelacion', etq: 'Cancelaciones y devoluciones', tipo: 'check' },
      { clave: 'tg_alerta_caja', etq: 'Cortes de caja y retiros de efectivo', tipo: 'check' },
      { clave: 'tg_alerta_stock', etq: 'Productos que llegan a su mínimo', tipo: 'check' },
      { clave: 'tg_alerta_seguridad', etq: 'Seguridad: entradas de administradores y bloqueos por intentos fallidos', tipo: 'check' },
      { clave: 'tg_alerta_simulacion', etq: 'Resumen de compras simuladas (máx. uno cada cierto tiempo)', tipo: 'check' },
    ],
  },
  {
    titulo: '🎯 Meta, tope de caja y gastos', desc: 'La meta aparece en Inicio y en el resumen de Telegram. El tope de efectivo dispara el aviso de retiro. Los gastos restan a la utilidad para darte la utilidad neta.',
    campos: [
      { clave: 'meta_diaria', etq: 'Meta de ventas por día (MXN)', tipo: 'numero', min: 0, max: 100000000, ayuda: '0 = sin meta.' },
      { clave: 'tope_efectivo', etq: 'Tope de efectivo en caja (MXN)', tipo: 'numero', min: 0, max: 100000000, ayuda: 'Al pasarlo, la caja sugiere un retiro de billetes grandes y avisa por Telegram. 0 = sin tope.' },
      { clave: 'categorias_gasto', etq: 'Categorías de gasto', completo: true, ayuda: 'Separadas por comas. Ej. Renta, Luz, Sueldos, Gasolina, Otros' },
    ],
  },
  {
    titulo: '🏦 Pagos por transferencia', desc: 'Al cobrar con transferencia, la caja y la pantalla del cliente muestran estos datos con un código QR.',
    campos: [
      { clave: 'pago_clabe', etq: 'CLABE interbancaria', max: 22, ayuda: '18 dígitos. Déjala vacía para no mostrar nada.' },
      { clave: 'pago_banco', etq: 'Banco', max: 60 },
      { clave: 'pago_titular', etq: 'Titular de la cuenta', max: 60, completo: true },
    ],
  },
  {
    titulo: '🎲 Simulación de compras', desc: 'Crea ventas de prueba en esta tienda y en el restaurante (jsemanper.win) a intervalos al azar, más seguido a la hora de la comida y la cena. Quedan marcadas como 🧪 simuladas, no entran a ninguna caja y se pueden borrar todas juntas.',
    campos: [
      { clave: 'sim_activa', etq: 'Simulación prendida', tipo: 'check' },
      { clave: 'sim_pos', etq: 'Simular ventas en esta tienda', tipo: 'check' },
      { clave: 'sim_restaurante', etq: 'Simular órdenes en el restaurante (avanzan solas por la cocina)', tipo: 'check' },
      { clave: 'sim_hora_inicio', etq: 'Desde', tipo: 'select', opciones: HORAS_SIM },
      { clave: 'sim_hora_fin', etq: 'Hasta', tipo: 'select', opciones: [...HORAS_SIM.slice(1), ['24', '24:00']] },
      { clave: 'sim_cada_min', etq: 'Cada (mínimo, minutos)', tipo: 'numero', min: 5, max: 240 },
      { clave: 'sim_cada_max', etq: 'Cada (máximo, minutos)', tipo: 'numero', min: 5, max: 480 },
      { clave: 'sim_aviso_cada', etq: 'Aviso de Telegram cada (minutos)', tipo: 'numero', min: 15, max: 1440, ayuda: 'Las compras se juntan en un solo mensaje para no llenarte el chat.' },
    ],
    extra: `<div class="bo-sim" id="cfg-sim"><p class="muted bo-mini" id="cfg-sim-estado">Cargando estado…</p>
      <div class="bo-sim-botones"><button type="button" class="btn" id="cfg-sim-ya">🧪 Simular una compra ya</button>
      <button type="button" class="btn danger" id="cfg-sim-borrar">🗑 Borrar compras simuladas</button></div></div>`,
  },
  {
    titulo: '🌎 Regional y efectivo',
    campos: [
      { clave: 'zona_horaria', etq: 'Zona horaria', tipo: 'select', opciones: ZONAS, ayuda: 'Define el inicio y fin del día en reportes y cortes.' },
      { clave: 'denominaciones', etq: 'Denominaciones para el conteo de caja', ayuda: 'Billetes y monedas separados por comas, de mayor a menor. Ej. 1000,500,200,100,50,20,10,5,2,1,0.5' },
    ],
  },
];

function campoConfig(c, cfg) {
  const v = cfg[c.clave] ?? '';
  const id = `cfg_${c.clave}`;
  const ayuda = c.ayuda ? `<small>${esc(c.ayuda)}</small>` : '';
  if (c.tipo === 'check') {
    return `<label class="check completo"><input type="checkbox" id="${id}" data-clave="${c.clave}" ${v === '1' ? 'checked' : ''}> ${esc(c.etq)}${ayuda}</label>`;
  }
  let control;
  if (c.tipo === 'select') {
    const opciones = c.opciones.some(([val]) => val === String(v)) || v === '' ? c.opciones : [...c.opciones, [String(v), `${v} (personalizado)`]];
    control = `<select id="${id}" data-clave="${c.clave}">${opciones.map(([val, t]) => `<option value="${esc(val)}" ${String(v) === val ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  } else if (c.tipo === 'textarea') {
    control = `<textarea id="${id}" data-clave="${c.clave}" rows="2" ${c.max ? `maxlength="${c.max}"` : ''}>${esc(v)}</textarea>`;
  } else {
    control = `<input id="${id}" data-clave="${c.clave}" value="${esc(v)}" autocomplete="off" ${c.tipo === 'numero' ? 'inputmode="decimal"' : ''} ${c.max && c.tipo !== 'numero' ? `maxlength="${c.max}"` : ''}>`;
  }
  return `<label class="field ${c.completo ? 'completo' : ''}"><span>${esc(c.etq)}${c.req ? ' *' : ''}</span>${control}${ayuda}</label>`;
}

registrarRuta('config', {
  titulo: 'Configuración', icono: '⚙️', grupo: 'Administración', permiso: 'config',
  render: async (cont) => {
    let cfg = await api('/config');
    cont.innerHTML = `${encabezado('Configuración', '<button type="button" class="btn primary" id="cfg-guardar">💾 Guardar cambios</button>')}
      <form id="cfg-form" novalidate>${SECCIONES.map((s) => `<section class="card bo-cfg"><h2>${esc(s.titulo)}</h2>
        ${s.desc ? `<p class="muted bo-mini">${esc(s.desc)}</p>` : ''}<div class="form-grid">${s.campos.map((c) => campoConfig(c, cfg)).join('')}</div>${s.extra || ''}</section>`).join('')}
        <div class="bo-guardar-pie"><button type="submit" class="btn primary lg">💾 Guardar cambios</button></div>
      </form>
      ${puede('respaldo') ? `<section class="card bo-cfg"><h2>🗄️ Respaldo</h2>
        <p class="muted bo-mini">Descarga un archivo con todo tu catálogo, clientes, ventas, turnos, compras y movimientos de inventario (no incluye contraseñas).
        Guárdalo en un lugar seguro; te recomendamos hacerlo cada semana.</p>
        <button type="button" class="btn" id="cfg-respaldo">⬇️ Descargar respaldo</button></section>` : ''}
      <section class="card bo-cfg"><h2>👤 Mi cuenta</h2>
        <p class="muted bo-mini">Sesión iniciada como <b>${esc(estado.usuario?.nombre || '')}</b> (${esc(estado.usuario?.usuario || '')}). Cambia aquí tu contraseña.</p>
        <form id="cfg-pass" class="form-grid" novalidate autocomplete="off">
          <label class="field completo"><span>Contraseña actual</span><input type="password" id="pw-actual" autocomplete="current-password"></label>
          <label class="field"><span>Nueva contraseña</span><input type="password" id="pw-nueva" autocomplete="new-password"><small>Mínimo 8 caracteres.</small></label>
          <label class="field"><span>Confirmar nueva contraseña</span><input type="password" id="pw-conf" autocomplete="new-password"></label>
          <div class="completo"><button type="submit" class="btn">Cambiar mi contraseña</button></div>
        </form></section>`;
    const form = $('#cfg-form', cont);
    const val = (clave) => $(`[data-clave="${clave}"]`, form);

    const lealtad = () => {
      const p = Number(val('puntos_pct').value) || 0;
      const v = Number(val('puntos_valor').value) || 0;
      $('#cfg-lealtad', form).textContent = p > 0
        ? `Ejemplo: en una compra de $100.00 el cliente gana ${(p).toLocaleString('es-MX', { maximumFractionDigits: 2 })} puntos, que valen $${(p * v).toFixed(2)} en su próxima compra (${(p * v).toFixed(2)} % de regreso).`
        : 'La acumulación de puntos está desactivada.';
    };
    form.addEventListener('input', (e) => { e.target.classList.remove('invalido'); if (/puntos/u.test(e.target.dataset.clave || '')) lealtad(); });
    lealtad();

    const guardar = async () => {
      const datos = {};
      const marcar = (clave, msg) => { const el = val(clave); el.classList.add('invalido'); el.focus(); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); toast(msg, 'error'); return null; };
      for (const s of SECCIONES) {
        for (const c of s.campos) {
          const el = val(c.clave);
          if (c.tipo === 'check') { datos[c.clave] = el.checked ? '1' : '0'; continue; }
          let v = el.value.trim();
          if (c.req && !v) return marcar(c.clave, `Falta: ${c.etq}`);
          if (c.tipo === 'numero') {
            const n = Number(v.replace(/,/gu, ''));
            if (v === '' || !Number.isFinite(n) || n < c.min || n > c.max) return marcar(c.clave, `${c.etq}: escribe un número entre ${c.min} y ${c.max}`);
            v = String(n);
          }
          datos[c.clave] = v;
        }
      }
      const cajas = [...new Set(datos.cajas.split(',').map((x) => x.trim()).filter(Boolean))];
      if (!cajas.length) return marcar('cajas', 'Escribe al menos una caja');
      if (cajas.some((x) => x.length > 30)) return marcar('cajas', 'Cada nombre de caja debe tener máximo 30 caracteres');
      datos.cajas = cajas.join(',');
      const denom = datos.denominaciones.split(',').map((x) => x.trim()).filter(Boolean).map(Number);
      if (!denom.length || denom.some((n) => !Number.isFinite(n) || n <= 0)) return marcar('denominaciones', 'Las denominaciones deben ser números positivos separados por comas');
      datos.denominaciones = [...new Set(denom)].sort((a, b) => b - a).join(',');
      if (!/^\d{1,2}$/u.test(datos.bascula_prefijo)) return marcar('bascula_prefijo', 'El prefijo de báscula son 1 o 2 dígitos');
      if (datos.tienda_rfc && !/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/iu.test(datos.tienda_rfc)) return marcar('tienda_rfc', 'El RFC no tiene un formato válido');
      datos.tienda_rfc = datos.tienda_rfc.toUpperCase();
      const antes = { cajas: String(cfg.cajas || ''), nombre: cfg.tienda_nombre, zona: cfg.zona_horaria };
      try {
        cfg = await api('/config', { method: 'PUT', body: datos });
        for (const k of Object.keys(estado.tienda)) if (k in cfg) estado.tienda[k] = cfg[k];
        val('cajas').value = cfg.cajas;
        val('denominaciones').value = cfg.denominaciones;
        toast(antes.cajas !== cfg.cajas || antes.nombre !== cfg.tienda_nombre || antes.zona !== cfg.zona_horaria ? 'Configuración guardada. Algunos cambios se verán al recargar la página.' : 'Configuración guardada', 'ok', 4500);
        simEstado();
      } catch (e) { error(e); }
      return true;
    };
    const botones = [$('#cfg-guardar', cont), $('button[type=submit]', form)];
    const alGuardar = async (e) => {
      e?.preventDefault();
      botones.forEach((b) => { b.disabled = true; });
      try { await guardar(); } finally { botones.forEach((b) => { b.disabled = false; }); }
    };
    form.addEventListener('submit', alGuardar);
    $('#cfg-guardar', cont).addEventListener('click', alGuardar);

    $('#cfg-respaldo', cont)?.addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { await descargar('/respaldo'); toast('Respaldo descargado'); } catch (err) { error(err); } finally { b.disabled = false; }
    });

    const simEstado = async (datos) => {
      const caja = $('#cfg-sim-estado', cont);
      if (!caja) return;
      try {
        const e = datos || await api('/simulacion');
        const hora = (iso) => (!iso ? '—' : Date.parse(iso) <= Date.now() + 60_000 ? 'en unos minutos' : new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }));
        const pl = (n, s, p) => `${n} ${n === 1 ? s : p}`;
        caja.innerHTML = `${e.activa ? (e.en_horario ? '🟢 <b>Prendida</b>' : '🟡 <b>Prendida</b> (fuera de horario)') : '⏸ <b>Pausada</b>'}
          · próxima en la tienda: <b>${esc(e.activa ? hora(e.proxima.pos) : '—')}</b> · en el restaurante: <b>${esc(e.activa ? hora(e.proxima.rest) : '—')}</b><br>
          Guardadas: 🏪 ${pl(e.simuladas.pos.n, 'venta', 'ventas')} (${esc(dinero(e.simuladas.pos.total))})
          · 🍔 ${e.restaurante_conectado ? `${pl(e.simuladas.rest.n, 'orden', 'órdenes')} (${esc(dinero(e.simuladas.rest.total))})` : 'restaurante no conectado'}`;
      } catch (err) { caja.textContent = `No se pudo leer el estado: ${err.message}`; }
    };
    simEstado();
    $('#cfg-sim-ya', cont)?.addEventListener('click', async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try {
        const r = await api('/simulacion/ahora', { method: 'POST', body: { tienda: 'ambas' } });
        toast(`🧪 Simulé ${r.creadas.length} compra${r.creadas.length === 1 ? '' : 's'}: ${r.creadas.map((x) => (x.tienda === 'pos' ? `folio ${x.folio}` : `orden #${x.codigo}`) + ` ${dinero(x.total)}`).join(' · ')}`, 'ok', 5000);
        simEstado(r.estado);
      } catch (err) { error(err); } finally { b.disabled = false; }
    });
    $('#cfg-sim-borrar', cont)?.addEventListener('click', async (e) => {
      const b = e.currentTarget;
      if (!await confirmar('Se borran todas las ventas y órdenes marcadas como simuladas en las dos tiendas. Las ventas reales no se tocan y la existencia vendida en la simulación regresa al inventario.', { titulo: 'Borrar compras simuladas', textoOk: 'Sí, borrar', peligro: true })) return;
      b.disabled = true;
      try {
        const r = await api('/simulacion/borrar', { method: 'POST', body: {} });
        toast(`🗑 Borré ${r.borradas.pos} ventas y ${r.borradas.rest} órdenes simuladas`, 'ok', 4500);
        simEstado(r.estado);
      } catch (err) { error(err); } finally { b.disabled = false; }
    });

    $('#cfg-pass', cont).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const actual = $('#pw-actual', f).value;
      const nueva = $('#pw-nueva', f).value;
      const conf = $('#pw-conf', f).value;
      if (!actual) return toast('Escribe tu contraseña actual', 'error');
      if (nueva.length < 8) return toast('La nueva contraseña debe tener al menos 8 caracteres', 'error');
      if (nueva !== conf) return toast('La confirmación no coincide con la nueva contraseña', 'error');
      if (nueva === actual) return toast('La nueva contraseña debe ser distinta a la actual', 'error');
      const b = $('button[type=submit]', f);
      b.disabled = true;
      try {
        await api('/auth/cambiar-password', { method: 'POST', body: { actual, nueva } });
        f.reset();
        toast('Tu contraseña se cambió. Las demás sesiones abiertas se cerraron.', 'ok', 4500);
      } catch (err) { error(err); } finally { b.disabled = false; }
    });
  },
});

// ====================================================================== Bitácora
const ACCIONES = {
  login: '🔓 Inicio de sesión', login_fallido: '⚠️ Intento de acceso fallido', setup: '🛠️ Instalación', password_cambiado: '🔑 Cambio de contraseña',
  usuario_creado: '👤 Usuario creado', usuario_editado: '👤 Usuario editado', config: '⚙️ Configuración', respaldo: '🗄️ Respaldo descargado',
  producto_creado: '📦 Producto creado', producto_desactivado: '📦 Producto desactivado', precio_cambiado: '💲 Cambio de precio',
  importacion: '⬆️ Importación CSV', compra: '🚚 Entrada de mercancía', inventario_ajuste: '🏷️ Ajuste de inventario',
  inventario_merma: '🗑️ Merma', inventario_conteo: '📋 Conteo físico', inventario_entrada: '➕ Entrada de inventario',
  promocion_creada: '🏷 Promoción creada', venta_cancelada: '❌ Venta cancelada', devolucion: '↩️ Devolución', autorizacion: '🔐 Autorización de gerente',
  turno_abierto: '🟢 Turno abierto', turno_cerrado: '🔴 Turno cerrado', caja_entrada: '💵 Entrada de efectivo', caja_salida: '💸 Salida de efectivo',
  abono: '💰 Abono de cliente',
};
const ACC_ALERTA = new Set(['login_fallido', 'venta_cancelada', 'precio_cambiado', 'inventario_merma', 'autorizacion', 'devolucion']);

registrarRuta('auditoria', {
  titulo: 'Bitácora', icono: '🛡️', grupo: 'Administración', permiso: 'auditoria',
  render: async (cont) => {
    const st = { offset: 0, limit: 100, filas: [], q: '' };
    cont.innerHTML = `${encabezado('Bitácora')}
      <div class="toolbar"><input type="search" class="buscar" id="au-q" placeholder="Filtrar esta página por usuario, acción o detalle…" aria-label="Filtrar">
        <span class="espacio"></span><span class="muted bo-mini">Registro de acciones sensibles: accesos, cambios de precio, cancelaciones, ajustes y más.</span></div>
      <div id="au-lista"><div class="vacio">Cargando…</div></div><div id="au-pag"></div>`;
    const lista = $('#au-lista', cont);
    const pintar = () => {
      const q = st.q.toLowerCase();
      const filas = st.filas.filter((a) => !q || [a.usuario, a.accion, ACCIONES[a.accion], a.detalle, a.ip].some((x) => String(x || '').toLowerCase().includes(q)));
      lista.innerHTML = tabla([
        { titulo: 'Fecha', valor: (a) => `<span class="bo-nowrap">${esc(fecha(a.fecha))}</span>` },
        { titulo: 'Usuario', valor: (a) => esc(a.usuario || '—') },
        { titulo: 'Acción', valor: (a) => `<span class="badge ${ACC_ALERTA.has(a.accion) ? 'ambar' : ''}">${esc(ACCIONES[a.accion] || a.accion)}</span>` },
        { titulo: 'Detalle', valor: (a) => `<span class="bo-detalle">${esc(a.detalle || '')}</span>` },
        { titulo: 'IP', valor: (a) => `<small class="muted">${esc(a.ip || '')}</small>` },
      ], filas, { vacio: st.q ? 'Nada coincide en esta página' : 'La bitácora está vacía' });
    };
    const cargar = async () => {
      try {
        st.filas = await api('/auditoria', { query: { limit: st.limit, offset: st.offset } });
        pintar();
        paginacion($('#au-pag', cont), { offset: st.offset, limit: st.limit, n: st.filas.length }, (o) => { st.offset = o; cargar(); $('.principal')?.scrollTo({ top: 0 }); });
      } catch (e) { error(e); lista.innerHTML = `<div class="vacio">${esc(e.message)}</div>`; }
    };
    $('#au-q', cont).addEventListener('input', debounce((e) => { st.q = e.target.value.trim(); pintar(); }, 200));
    await cargar();
  },
});

