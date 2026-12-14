// Panel de administración: resumen con gráficas, productos, clientes y órdenes.
import {
  $,
  api,
  contar,
  currentUser,
  el,
  estadoBadge,
  formatDateTime,
  iconoProducto,
  money,
  retryButton,
  saludo,
  setLoading,
  setUnauthorizedHandler,
  showToast,
  stateBox,
  ticketLines,
  TIME_ZONE,
  whatsappUrl,
} from "./common.js";
import { areaHoras, barrasDias, barrasH, chispa, dona } from "./charts.js";

const TABS = ["resumen", "productos", "clientes", "ordenes"];
const PAGO = {
  Efectivo: ["💵", "#22c55e"],
  Tarjeta: ["💳", "#38bdf8"],
  Transferencia: ["🏦", "#a855f7"],
  Plataforma: ["📱", "#f97316"],
};
const ORIGEN = {
  Mostrador: ["🏪", "#f97316"],
  Teléfono: ["📞", "#38bdf8"],
  DoorDash: ["🛵", "#ef4444"],
  "Uber Eats": ["🚗", "#22c55e"],
};
const POR_PAGINA = 20;

let usuario = null;
let tabActual = "resumen";
let storeName = "Hamburguesas y Alitas";
let productos = [];
let clientsOffset = 0;
let ordersOffset = 0;
let resumenTimer = null;
let relojTimer = null;
let buscarTimer = null;

// ---------- Sesión ---------------------------------------------------------

function mostrar(panel) {
  $("#bootPanel").hidden = true;
  $("#loginPanel").hidden = panel !== "login";
  $("#adminPanel").hidden = panel !== "admin";
  $("#logoutButton").hidden = panel !== "admin";
  $("#sessionStatus").hidden = panel !== "admin";
}

async function entrar(nombre) {
  usuario = nombre;
  $("#sessionStatus").textContent = nombre;
  mostrar("admin");
  const [icono, texto] = saludo();
  $("#saludoIcono").textContent = icono;
  $("#saludoTexto").textContent = `${texto}, ${nombre}`;
  const pintarReloj = () => {
    $("#reloj").textContent = new Intl.DateTimeFormat("es-MX", {
      timeZone: TIME_ZONE, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).format(new Date());
  };
  pintarReloj();
  clearInterval(relojTimer);
  relojTimer = setInterval(pintarReloj, 1000);
  try {
    const menu = await api("/api/menu");
    storeName = menu.configuracion.nombre_tienda;
    $("#storeName").textContent = storeName;
    document.title = `Panel · ${storeName}`;
  } catch {
    // El nombre es decorativo.
  }
  const inicial = (location.hash || "").slice(1);
  activateTab(TABS.includes(inicial) ? inicial : "resumen");
  clearInterval(resumenTimer);
  resumenTimer = setInterval(() => {
    if (tabActual === "resumen" && !document.hidden) loadResumen(true);
  }, 60_000);
}

function salir() {
  usuario = null;
  clearInterval(resumenTimer);
  clearInterval(relojTimer);
  mostrar("login");
  $("#username").focus();
}

setUnauthorizedHandler(() => {
  if (usuario) showToast("Tu sesión terminó. Vuelve a iniciar sesión.", true);
  salir();
});

// ---------- Pestañas -------------------------------------------------------

function activateTab(tab) {
  tabActual = tab;
  for (const name of TABS) $(`#tab-${name}`).hidden = name !== tab;
  for (const b of document.querySelectorAll("#tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  history.replaceState(null, "", `#${tab}`);
  if (tab === "resumen") loadResumen();
  if (tab === "productos") loadProductos();
  if (tab === "clientes") loadClientes();
  if (tab === "ordenes") loadOrdenes();
}

$("#tabs").addEventListener("click", (event) => {
  const b = event.target.closest("[data-tab]");
  if (b) activateTab(b.dataset.tab);
});

// ---------- Resumen --------------------------------------------------------

async function loadResumen(silencioso = false) {
  const zonas = ["#chartHoras", "#chartDias", "#chartMetodo", "#chartProductos", "#chartOrigen"];
  if (!silencioso) for (const z of zonas) if (!$(z).firstChild) $(z).replaceChildren(el("div", { class: "skeleton chart-skel" }));
  try {
    const [data, clientesData] = await Promise.all([api("/api/reportes"), api("/api/clientes?limite=1")]);
    const hoy = Number(data.total_hoy?.total || 0);
    const pedHoy = Number(data.total_hoy?.pedidos || 0);
    const mes = Number(data.total_mes?.total || 0);
    const pedMes = Number(data.total_mes?.pedidos || 0);
    contar($("#totalHoy"), hoy);
    $("#pedidosHoy").textContent = `${pedHoy} ${pedHoy === 1 ? "pedido" : "pedidos"}`;
    contar($("#totalMes"), mes);
    $("#pedidosMes").textContent = `${pedMes} ${pedMes === 1 ? "pedido" : "pedidos"}`;
    contar($("#ticketProm"), pedMes ? mes / pedMes : 0);
    $("#ticketPromSub").textContent = pedHoy ? `Hoy: ${money.format(hoy / pedHoy)}` : "del mes";
    contar($("#totalClientes"), Number(clientesData.total || 0), (n) => Math.round(n).toLocaleString("es-MX"));

    const ayer = Number(data.total_ayer?.a_esta_hora || 0);
    const delta = $("#deltaHoy");
    if (ayer > 0) {
      const pct = Math.round(((hoy - ayer) / ayer) * 100);
      delta.textContent = `${pct >= 0 ? "▲" : "▼"} ${Math.abs(pct)}% vs. ayer`;
      delta.className = `delta ${pct >= 0 ? "sube" : "baja"}`;
    } else {
      delta.textContent = "";
    }
    const dias = data.por_dia || [];
    $("#chispaHoy").replaceChildren(chispa(dias.map((d) => Number(d.total))));

    // En la actualización automática solo se redibuja si cambió algo, para no repetir animaciones.
    const firma = JSON.stringify([data.por_hora, dias, data.por_metodo, data.top_productos, data.por_origen]);
    if (silencioso && firma === loadResumen.firma) return;
    loadResumen.firma = firma;

    ultimoResumen = data;
    pintarLineales();
    $("#chartMetodo").replaceChildren(dona((data.por_metodo || []).map((m) => ({
      etiqueta: `${(PAGO[m.metodo_pago] || ["•"])[0]} ${m.metodo_pago}`,
      valor: Number(m.total),
      color: (PAGO[m.metodo_pago] || [0, "#64748b"])[1],
      sub: `${money.format(m.total)} · ${m.pedidos} pedidos`,
    })), "cobrado"));
    $("#chartProductos").replaceChildren(barrasH((data.top_productos || []).map((p) => ({
      icono: iconoProducto(p.nombre),
      etiqueta: p.nombre,
      valor: Number(p.cantidad),
      texto: `${p.cantidad} u.`,
      sub: money.format(p.total),
    }))));
    $("#chartOrigen").replaceChildren(dona((data.por_origen || []).map((o) => ({
      etiqueta: `${(ORIGEN[o.origen] || ["•"])[0]} ${o.origen}`,
      valor: Number(o.total),
      color: (ORIGEN[o.origen] || [0, "#64748b"])[1],
      sub: `${o.pedidos} pedidos`,
    })), "30 días"));
  } catch (error) {
    if (silencioso) return;
    for (const z of zonas) $(z).replaceChildren();
    $("#chartHoras").replaceChildren(stateBox({ title: "No se pudo cargar el resumen", message: error.message, error: true, action: retryButton(() => loadResumen()) }));
  }
}

let ultimoResumen = null;
/** Las gráficas de línea y barras se dibujan al ancho real de su caja. */
function pintarLineales() {
  if (!ultimoResumen) return;
  $("#chartHoras").replaceChildren(areaHoras(ultimoResumen.por_hora || [], Number(ultimoResumen.hora_actual ?? 23), $("#chartHoras").clientWidth));
  $("#chartDias").replaceChildren(barrasDias(ultimoResumen.por_dia || [], $("#chartDias").clientWidth));
}
let anchoPrevio = window.innerWidth;
window.addEventListener("resize", () => {
  clearTimeout(pintarLineales.t);
  pintarLineales.t = setTimeout(() => {
    if (Math.abs(window.innerWidth - anchoPrevio) < 40 || tabActual !== "resumen") return;
    anchoPrevio = window.innerWidth;
    pintarLineales();
  }, 250);
});

// ---------- Productos ------------------------------------------------------

async function loadProductos() {
  const cont = $("#productsTable");
  cont.replaceChildren(stateBox({ loading: true, message: "Cargando productos…" }));
  try {
    ({ productos } = await api("/api/productos"));
    $("#categoriasLista").replaceChildren(...[...new Set(productos.map((p) => p.categoria))].map((c) => el("option", { value: c })));
    pintarProductos();
  } catch (error) {
    cont.replaceChildren(stateBox({ title: "No se pudieron cargar los productos", message: error.message, error: true, action: retryButton(loadProductos) }));
  }
}

function pintarProductos() {
  const q = $("#productSearch").value.trim().toLocaleLowerCase("es-MX");
  const lista = productos.filter((p) => `${p.nombre} ${p.categoria}`.toLocaleLowerCase("es-MX").includes(q));
  const activos = productos.filter((p) => p.activo).length;
  $("#productsSummary").textContent = `${activos} activos de ${productos.length} · ${new Set(productos.map((p) => p.categoria)).size} categorías`;
  if (!lista.length) {
    $("#productsTable").replaceChildren(stateBox({ title: "Sin productos", message: q ? "Nada coincide con la búsqueda." : "Crea el primero con «Nuevo producto»." }));
    return;
  }
  $("#productsTable").replaceChildren(el("div", { class: "table-wrap" }, el("table", { class: "data-table" },
    el("thead", {}, el("tr", {}, ["Producto", "Categoría", "Precio", "Opciones", "Estado", ""].map((t, i) => el("th", { class: i === 2 ? "right" : i === 3 ? "hide-sm" : undefined, text: t })))),
    el("tbody", {}, lista.map((p, i) => el("tr", { class: `fila-entra${p.activo ? "" : " inactivo"}`, style: `--i:${Math.min(i, 20)}` },
      el("td", {}, el("span", { class: "prod-celda" }, el("span", { class: "prod-ico", "aria-hidden": "true", text: iconoProducto(p.nombre, p.categoria) }), el("span", { class: "strong", text: p.nombre }))),
      el("td", { class: "nowrap" }, p.categoria),
      el("td", { class: "right strong num nowrap" }, money.format(p.precio)),
      el("td", { class: "hide-sm" }, el("span", { class: "cell-sub", text: p.modificadores.length ? p.modificadores.join(", ") : "—" })),
      el("td", {}, el("span", { class: `badge ${p.activo ? "badge-success" : ""}`, text: p.activo ? "Activo" : "Inactivo" })),
      el("td", {}, el("div", { class: "cell-actions" },
        el("button", { type: "button", class: "btn btn-sm", text: "Editar", onClick: () => abrirProducto(p) }),
        el("button", { type: "button", class: `btn btn-sm ${p.activo ? "btn-ghost" : ""}`, text: p.activo ? "Desactivar" : "Activar", onClick: () => alternarProducto(p) })))))))));
}

async function alternarProducto(p) {
  try {
    if (p.activo) {
      if (!window.confirm(`¿Desactivar «${p.nombre}»? Ya no aparecerá en la caja.`)) return;
      await api(`/api/productos/${p.id}`, { method: "DELETE" });
    } else {
      await api(`/api/productos/${p.id}`, { method: "PUT", body: JSON.stringify({ nombre: p.nombre, precio: p.precio, categoria: p.categoria, modificadores: p.modificadores, activo: true }) });
    }
    showToast(p.activo ? "Producto desactivado." : "Producto activado.");
    loadProductos();
  } catch (error) {
    showToast(error.message, true);
  }
}

function abrirProducto(p = null) {
  $("#productDialogTitle").textContent = p ? "Editar producto" : "Nuevo producto";
  $("#productError").hidden = true;
  $("#productId").value = p ? p.id : "";
  $("#productName").value = p ? p.nombre : "";
  $("#productPrice").value = p ? p.precio : "";
  $("#productCategory").value = p ? p.categoria : "";
  $("#productModifiers").value = p ? p.modificadores.join(", ") : "";
  $("#productActive").checked = p ? p.activo : true;
  vistaPrevia();
  $("#productDialog").showModal();
  $("#productName").focus();
}

function vistaPrevia() {
  $("#productPreviewIco").textContent = iconoProducto($("#productName").value, $("#productCategory").value);
}

$("#productName").addEventListener("input", vistaPrevia);
$("#productCategory").addEventListener("input", vistaPrevia);
$("#newProductButton").addEventListener("click", () => abrirProducto());
$("#cancelProduct").addEventListener("click", () => $("#productDialog").close());
$("#productSearch").addEventListener("input", pintarProductos);

$("#productForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const id = $("#productId").value;
  const payload = {
    nombre: $("#productName").value.trim(),
    precio: Number($("#productPrice").value),
    categoria: $("#productCategory").value.trim(),
    modificadores: $("#productModifiers").value.split(",").map((m) => m.trim()).filter(Boolean),
    activo: $("#productActive").checked,
  };
  const boton = $("#saveProduct");
  setLoading(boton, true);
  try {
    if (id) await api(`/api/productos/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(payload) });
    else await api("/api/productos", { method: "POST", body: JSON.stringify(payload) });
    $("#productDialog").close();
    showToast(id ? "Producto actualizado." : "Producto creado.");
    loadProductos();
  } catch (error) {
    $("#productError").textContent = error.message;
    $("#productError").hidden = false;
  } finally {
    setLoading(boton, false);
  }
});

// ---------- Clientes -------------------------------------------------------

async function loadClientes() {
  const cont = $("#clientsTable");
  if (!cont.firstChild) cont.replaceChildren(stateBox({ loading: true, message: "Cargando clientes…" }));
  const q = $("#clientSearch").value.trim();
  try {
    const data = await api(`/api/clientes?q=${encodeURIComponent(q)}&limite=${POR_PAGINA}&offset=${clientsOffset}`);
    const desde = data.total ? clientsOffset + 1 : 0;
    $("#clientsSummary").textContent = `${desde}–${clientsOffset + data.clientes.length} de ${data.total} clientes`;
    $("#clientsPrev").disabled = clientsOffset === 0;
    $("#clientsNext").disabled = clientsOffset + POR_PAGINA >= data.total;
    if (!data.clientes.length) {
      cont.replaceChildren(stateBox({ title: "Sin clientes", message: q ? "Nadie coincide con la búsqueda." : "Aparecerán aquí al cobrar la primera orden." }));
      return;
    }
    const maxGasto = Math.max(...data.clientes.map((c) => c.gastado_total), 1);
    cont.replaceChildren(el("div", { class: "table-wrap" }, el("table", { class: "data-table" },
      el("thead", {}, el("tr", {}, ["Cliente", "Contacto", "Pedidos", "Gastado", "Última compra", ""].map((t, i) => el("th", { class: [2, 3].includes(i) ? "right" : i === 1 || i === 4 ? "hide-sm" : undefined, text: t })))),
      el("tbody", {}, data.clientes.map((c, i) => el("tr", { class: "fila-entra", style: `--i:${i}` },
        el("td", {}, el("span", { class: "cli-celda" },
          el("span", { class: "avatar", "aria-hidden": "true", style: `--h:${[...c.nombre].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 0)}`, text: c.nombre.trim().slice(0, 1).toUpperCase() }),
          el("span", {}, el("span", { class: "strong", text: `${c.pedidos_total >= 5 ? "⭐ " : ""}${c.nombre}` }), el("span", { class: "cell-sub num", text: c.telefono })))),
        el("td", { class: "hide-sm" }, el("span", { class: "cell-sub", text: c.correo || "—" }), el("span", { class: "cell-sub", text: c.direccion || "" })),
        el("td", { class: "right num strong" }, String(c.pedidos_total)),
        el("td", { class: "right num" }, el("span", { class: "strong", text: money.format(c.gastado_total) }),
          el("span", { class: "mini-barra" }, el("i", { style: `--p:${((c.gastado_total / maxGasto) * 100).toFixed(1)}%` }))),
        el("td", { class: "nowrap hide-sm" }, formatDateTime(c.ultima_compra)),
        el("td", { class: "right" }, el("a", { class: "btn btn-sm", href: whatsappUrl(`¡Hola ${c.nombre}! Te escribimos de ${storeName}.`, c.telefono), target: "_blank", rel: "noopener noreferrer", text: "WhatsApp" }))))))));
  } catch (error) {
    cont.replaceChildren(stateBox({ title: "No se pudieron cargar los clientes", message: error.message, error: true, action: retryButton(loadClientes) }));
  }
}

$("#clientSearch").addEventListener("input", () => {
  clearTimeout(buscarTimer);
  buscarTimer = setTimeout(() => {
    clientsOffset = 0;
    loadClientes();
  }, 300);
});
$("#clientsPrev").addEventListener("click", () => {
  clientsOffset = Math.max(0, clientsOffset - POR_PAGINA);
  loadClientes();
});
$("#clientsNext").addEventListener("click", () => {
  clientsOffset += POR_PAGINA;
  loadClientes();
});

// ---------- Órdenes --------------------------------------------------------

async function loadOrdenes() {
  const cont = $("#ordersTable");
  if (!cont.firstChild) cont.replaceChildren(stateBox({ loading: true, message: "Cargando órdenes…" }));
  const estado = $("#orderFilter").value;
  try {
    const data = await api(`/api/orders?limite=${POR_PAGINA}&offset=${ordersOffset}${estado ? `&estado=${encodeURIComponent(estado)}` : ""}`);
    const desde = data.total ? ordersOffset + 1 : 0;
    $("#ordersSummary").textContent = `${desde}–${ordersOffset + data.ordenes.length} de ${data.total} órdenes`;
    $("#ordersPrev").disabled = ordersOffset === 0;
    $("#ordersNext").disabled = ordersOffset + POR_PAGINA >= data.total;
    if (!data.ordenes.length) {
      cont.replaceChildren(stateBox({ title: "Sin órdenes", message: "No hay órdenes con este filtro." }));
      return;
    }
    cont.replaceChildren(el("div", { class: "table-wrap" }, el("table", { class: "data-table" },
      el("thead", {}, el("tr", {}, ["Fecha", "Código", "Cliente", "Origen", "Pago", "Total", "Estado", ""].map((t, i) => el("th", { class: i === 5 ? "right" : [3, 4].includes(i) ? "hide-sm" : undefined, text: t })))),
      el("tbody", {}, data.ordenes.map((o, i) => el("tr", { class: `fila-entra${o.estado === "cancelado" ? " cancelada" : ""}`, style: `--i:${i}` },
        el("td", { class: "nowrap" }, formatDateTime(o.fecha)),
        el("td", {}, el("span", { class: "codigo", text: `#${o.codigo_recogida}` })),
        el("td", {}, el("span", { class: "strong", text: o.cliente_nombre }), el("span", { class: "cell-sub num", text: o.cliente_telefono })),
        el("td", { class: "nowrap hide-sm" }, `${(ORIGEN[o.origen] || [""])[0]} ${o.origen}`),
        el("td", { class: "nowrap hide-sm" }, `${(PAGO[o.metodo_pago] || [""])[0]} ${o.metodo_pago}`),
        el("td", { class: "right strong num nowrap" }, money.format(o.total)),
        el("td", {}, estadoBadge(o.estado)),
        el("td", {}, el("div", { class: "cell-actions" },
          el("button", { type: "button", class: "btn btn-sm", text: "Ticket", onClick: () => verTicket(o.id) }),
          o.estado !== "cancelado" ? el("button", { type: "button", class: "btn btn-sm btn-danger", text: "Cancelar", onClick: () => cancelarOrden(o) }) : null))))))));
  } catch (error) {
    cont.replaceChildren(stateBox({ title: "No se pudieron cargar las órdenes", message: error.message, error: true, action: retryButton(loadOrdenes) }));
  }
}

async function verTicket(id) {
  try {
    const { orden } = await api(`/api/orders/${encodeURIComponent(id)}`);
    const texto = ticketLines(orden, storeName).join("\n");
    $("#ticketText").textContent = texto;
    $("#whatsappLink").href = whatsappUrl(texto, orden.cliente_telefono);
    $("#ticketDialog").showModal();
  } catch (error) {
    showToast(error.message, true);
  }
}

async function cancelarOrden(o) {
  if (!window.confirm(`¿Cancelar la orden #${o.codigo_recogida} de ${o.cliente_nombre} por ${money.format(o.total)}?`)) return;
  try {
    await api(`/api/orders/${encodeURIComponent(o.id)}`, { method: "PATCH", body: JSON.stringify({ estado: "cancelado" }) });
    showToast("Orden cancelada.");
    loadOrdenes();
  } catch (error) {
    showToast(error.message, true);
  }
}

$("#orderFilter").addEventListener("change", () => {
  ordersOffset = 0;
  loadOrdenes();
});
$("#ordersPrev").addEventListener("click", () => {
  ordersOffset = Math.max(0, ordersOffset - POR_PAGINA);
  loadOrdenes();
});
$("#ordersNext").addEventListener("click", () => {
  ordersOffset += POR_PAGINA;
  loadOrdenes();
});
$("#printTicket").addEventListener("click", () => window.print());
$("#closeTicket").addEventListener("click", () => $("#ticketDialog").close());

// ---------- Login ----------------------------------------------------------

$("#loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("#loginButton");
  $("#loginError").hidden = true;
  setLoading(button, true);
  try {
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ username: $("#username").value, password: $("#password").value }),
    });
    $("#password").value = "";
    await entrar(result.usuario);
  } catch (error) {
    $("#loginError").textContent = error.message;
    $("#loginError").hidden = false;
  } finally {
    setLoading(button, false);
  }
});

$("#logoutButton").addEventListener("click", async () => {
  try {
    await api("/api/login", { method: "DELETE" });
  } finally {
    salir();
  }
});

(async () => {
  const actual = await currentUser();
  if (actual) await entrar(actual);
  else salir();
})();
