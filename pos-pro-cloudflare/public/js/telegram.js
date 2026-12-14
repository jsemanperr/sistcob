// Telegram: conectar el bot (admin), vincular chats y probar alertas.
import {
  api, esc, fecha, toast, error, modal, confirmar, tabla, encabezado, registrarRuta, puede, $, $$, ir,
} from './core.js';

/** Genera un código y muestra el enlace para vincular el chat de Telegram del usuario actual. */
export async function vincularTelegram() {
  const r = await api('/telegram/vincular', { method: 'POST' });
  await modal({
    titulo: '📲 Vincular tu Telegram', ancho: 460,
    cuerpo: `<ol class="pasos-tg">
        <li>Toca el botón para abrir <b>@${esc(r.bot)}</b> en Telegram y presiona <b>Iniciar</b>.</li>
        <li>O mándale este mensaje al bot: <code class="codigo-tg">/start ${esc(r.codigo)}</code></li>
      </ol>
      <p class="centro"><a class="btn primary lg" href="${esc(r.enlace)}" target="_blank" rel="noopener">Abrir Telegram</a></p>
      <p class="muted centro">El código vence en ${esc(String(r.minutos))} minutos y solo sirve una vez.</p>`,
    acciones: [{ texto: 'Listo', clase: 'primary', valor: true }],
  });
}

async function conectar(recargar, desdeSecreto = false) {
  if (desdeSecreto) {
    const r = await api('/telegram/configurar', { method: 'POST', body: {} });
    toast(`Bot @${r.bot} conectado`);
    return recargar();
  }
  const r = await modal({
    titulo: '🤖 Conectar el bot de Telegram', ancho: 560,
    cuerpo: `<ol class="pasos-tg">
        <li>En Telegram abre <b>@BotFather</b> y manda <code>/newbot</code>.</li>
        <li>Ponle nombre (ej. <i>Mi Tienda POS</i>) y un usuario que termine en <i>bot</i>.</li>
        <li>BotFather te da un <b>token</b>. Pégalo aquí (solo aquí, nunca en un chat):</li>
      </ol>
      <label class="field"><span>Token del bot</span><input id="tg-token" type="password" autocomplete="off" placeholder="123456789:AAH..." autofocus></label>
      <p class="muted bo-mini">El token se guarda en la base de datos privada de tu tienda; no se vuelve a mostrar ni sale en los respaldos.</p>`,
    acciones: [{ texto: 'Cancelar', clase: 'ghost' }, {
      texto: 'Conectar', clase: 'primary', accion: async (cerrar, raiz) => {
        const token = $('#tg-token', raiz).value.trim();
        if (!token) return toast('Pega el token que te dio BotFather', 'error');
        cerrar(await api('/telegram/configurar', { method: 'POST', body: { token } }));
      },
    }],
  });
  if (r?.bot) { toast(`Bot @${r.bot} conectado`); recargar(); }
}

registrarRuta('telegram', {
  titulo: 'Telegram', icono: '📲', grupo: 'Administración',
  render: async (cont) => {
    const pintar = async () => {
      const t = await api('/telegram');
      const admin = puede('usuarios');
      cont.innerHTML = `${encabezado('Telegram', t.conectado ? '<button type="button" class="btn primary" id="tg-vincular">📲 Vincular mi chat</button>' : '')}
        <section class="card bo-cfg">
          <h2>${t.conectado ? `✅ Bot conectado: <a href="https://t.me/${esc(t.bot)}" target="_blank" rel="noopener">@${esc(t.bot)}</a>` : '🤖 Bot sin conectar'}</h2>
          <p class="muted">Con el bot recibes alertas al momento (ventas grandes, cancelaciones, cortes de caja con diferencia, retiros, stock bajo, accesos de administradores)
          y consultas tu tienda desde el celular: ventas de hoy, cajas abiertas, precios, deudores, lo más vendido y datos de prueba.</p>
          <div class="acciones-fila">
            ${admin && !t.conectado ? '<button type="button" class="btn primary" id="tg-conectar">Conectar bot</button>' : ''}
            ${t.conectado ? '<button type="button" class="btn" id="tg-prueba">🔔 Mandarme una prueba</button>' : ''}
            ${admin ? '<button type="button" class="btn ghost" id="tg-alertas">⚙️ Qué alertas llegan</button>' : ''}
            ${admin && t.conectado && !t.desde_secreto ? '<button type="button" class="btn ghost peligro" id="tg-desconectar">Desconectar bot</button>' : ''}
          </div>
        </section>
        <section class="card bo-cfg"><h2>Chats vinculados</h2>
          ${tabla([
            { titulo: 'Chat', valor: (c) => esc(c.nombre || c.chat_id) },
            ...(admin ? [{ titulo: 'Usuario del POS', campo: 'usuario' }] : []),
            { titulo: 'Desde', valor: (c) => esc(fecha(c.creado)) },
            { titulo: 'Alertas', valor: (c) => `<label class="check"><input type="checkbox" data-alertas="${esc(c.chat_id)}" ${c.alertas ? 'checked' : ''}><span>${c.alertas ? 'Prendidas' : 'Apagadas'}</span></label>` },
            { titulo: '', valor: (c) => `<button type="button" class="btn sm ghost" data-quitar="${esc(c.chat_id)}">Desvincular</button>` },
          ], t.chats, { vacio: t.conectado ? 'Aún no hay chats. Toca «Vincular mi chat».' : 'Primero conecta el bot.' })}
        </section>
        <section class="card bo-cfg"><h2>Comandos del bot</h2>
          <div class="comandos-tg">${[
            ['/hoy', 'Ventas, utilidad, formas de pago y top de hoy (con botones para cambiar de periodo)'], ['/ayer /semana /mes', 'El mismo resumen por periodo'],
            ['/horas', 'Ventas por hora de hoy contra ayer, y cómo vas a esta hora'], ['/meta 15000', 'Ver o poner la meta del día'],
            ['/cajas', 'Cajas abiertas y efectivo en cajón'], ['/cajon', 'Billetes y monedas que hay en cada caja'], ['/cortes', 'Últimos cortes con faltantes y sobrantes'],
            ['/ultimas', 'Últimas 10 ventas (toca una para el detalle)'], ['/ticket 125', 'Detalle, ticket digital y botón para cancelar'],
            ['/cancelar 125 motivo', 'Cancela una venta (pide confirmación, regresa el inventario)'],
            ['/precio coca', 'Ficha del producto: precio, margen, existencia, días que alcanza; con botones de precio, entrada y merma'],
            ['/stock', 'Productos bajo mínimo'], ['/surtir', 'Qué comprar y cuánto para 2 semanas (también en Excel)'],
            ['/avisos', 'Pendientes: agotados, cajas olvidadas, créditos vencidos…'], ['/gastos', 'Gastos del mes por categoría y utilidad neta'],
            ['/abono juan 200', 'Registra un abono a crédito (o toca 💵 en /deudores)'],
            ['/top', 'Lo más vendido del mes'], ['/deudores', 'Clientes con saldo pendiente'],
            ['/cambiar_precio coca 21.50', 'Cambia un precio (pide confirmación y queda en la bitácora)'],
            ['/entrada 7501055300075 24', 'Suma mercancía al inventario (kardex)'], ['/merma pan 2', 'Descuenta merma del inventario'],
            ['/inventario', 'Valor del inventario a costo y a venta'], ['/reporte mes', 'Ventas en archivo para Excel (hoy, semana, mes o productos)'],
            ['/cliente juan', 'Compras, puntos y crédito de un cliente'], ['/gasto 250 gasolina', 'Registra un gasto (también: gasté 80 agua tarjeta)'],
            ['/faker clientes 50 csv', 'Datos de prueba en CSV, JSON o SQL'], ['/faker cargar productos 20', 'Mete productos de prueba a la tienda'],
            ['/alertas', 'Prender o apagar alertas en ese chat'], ['hoy, cajas, stock…', 'También funciona sin diagonal y con los botones de abajo'],
          ].map(([c, d]) => `<div><code>${esc(c)}</code><span class="muted">${esc(d)}</span></div>`).join('')}</div>
        </section>`;
      $('#tg-conectar', cont)?.addEventListener('click', () => conectar(pintar, t.desde_secreto).catch(error));
      $('#tg-vincular', cont)?.addEventListener('click', () => vincularTelegram().then(pintar).catch(error));
      $('#tg-alertas', cont)?.addEventListener('click', () => ir('config'));
      $('#tg-prueba', cont)?.addEventListener('click', async () => {
        try { const r = await api('/telegram/prueba', { method: 'POST' }); toast(`Prueba enviada a ${r.enviados} chat(s)`); } catch (e) { error(e); }
      });
      $('#tg-desconectar', cont)?.addEventListener('click', async () => {
        if (!(await confirmar('Se desvinculan todos los chats y el bot deja de responder. ¿Seguro?', { peligro: true, textoOk: 'Desconectar' }))) return;
        try { await api('/telegram/desconectar', { method: 'POST' }); toast('Bot desconectado', 'aviso'); pintar(); } catch (e) { error(e); }
      });
      $$('[data-quitar]', cont).forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmar('¿Desvincular este chat?'))) return;
        try { await api(`/telegram/chats/${encodeURIComponent(b.dataset.quitar)}`, { method: 'DELETE' }); pintar(); } catch (e) { error(e); }
      }));
      $$('[data-alertas]', cont).forEach((c) => c.addEventListener('change', async () => {
        try { await api(`/telegram/chats/${encodeURIComponent(c.dataset.alertas)}`, { method: 'PUT', body: { alertas: c.checked } }); pintar(); } catch (e) { error(e); }
      }));
    };
    await pintar();
  },
});
