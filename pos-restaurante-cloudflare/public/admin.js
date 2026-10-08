const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const $ = (selector) => document.querySelector(selector);
let toastTimer;

function showToast(message, isError = false) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.toggle("border-red-500", isError);
  toast.classList.toggle("text-red-200", isError);
  toast.classList.remove("translate-y-3", "opacity-0");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("translate-y-3", "opacity-0"), 3200);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== "/api/login") setLoggedIn(false);
    throw new Error(data.error || "La solicitud no pudo completarse.");
  }
  return data;
}

function setLoggedIn(value, username = "") {
  $("#loginPanel").classList.toggle("hidden", value);
  $("#adminPanel").classList.toggle("hidden", !value);
  $("#logoutButton").classList.toggle("hidden", !value);
  $("#sessionStatus").textContent = value ? `Sesión: ${username}` : "Sesión cerrada";
}

// --- Pestañas ---------------------------------------------------------

const tabs = ["resumen", "productos", "clientes", "ordenes"];

function activateTab(tab) {
  for (const name of tabs) {
    $(`#tab-${name}`).classList.toggle("hidden", name !== tab);
  }
  for (const button of $("#tabs").querySelectorAll("[data-tab]")) {
    const active = button.dataset.tab === tab;
    button.classList.toggle("bg-orange-500", active);
    button.classList.toggle("text-zinc-950", active);
    button.classList.toggle("border-zinc-700", !active);
    button.classList.toggle("text-zinc-300", !active);
  }
  if (tab === "resumen") loadResumen();
  if (tab === "productos") loadProductos();
  if (tab === "clientes") loadClientes();
  if (tab === "ordenes") loadOrdenes();
}

$("#tabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-tab]");
  if (button) activateTab(button.dataset.tab);
});

// --- Resumen con gráficas -----------------------------------------------

let charts = {};

function renderOrCreateChart(id, config) {
  const canvas = $(id);
  if (charts[id]) charts[id].destroy();
  charts[id] = new Chart(canvas, config);
}

async function loadResumen() {
  try {
    const [data, clientesData] = await Promise.all([
      api("/api/reportes"),
      api("/api/clientes?limite=1"),
    ]);
    $("#totalClientes").textContent = clientesData.total;
    $("#totalHoy").textContent = money.format(Number(data.total_hoy?.total || 0));
    $("#pedidosHoy").textContent = `${data.total_hoy?.pedidos || 0} pedidos`;
    $("#totalMes").textContent = money.format(Number(data.total_mes?.total || 0));
    $("#pedidosMes").textContent = `${data.total_mes?.pedidos || 0} pedidos`;

    const dias = data.por_dia || [];
    renderOrCreateChart("#chartDias", {
      type: "bar",
      data: {
        labels: dias.map((d) => d.dia),
        datasets: [{ label: "Ventas", data: dias.map((d) => Number(d.total)), backgroundColor: "#fb923c" }],
      },
      options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } },
    });

    const metodos = data.por_metodo || [];
    renderOrCreateChart("#chartMetodo", {
      type: "doughnut",
      data: {
        labels: metodos.map((m) => m.metodo_pago),
        datasets: [{ data: metodos.map((m) => Number(m.total)), backgroundColor: ["#fb923c", "#34d399", "#38bdf8", "#f472b6"] }],
      },
    });

    const productos = data.top_productos || [];
    renderOrCreateChart("#chartProductos", {
      type: "bar",
      data: {
        labels: productos.map((p) => p.nombre),
        datasets: [{ label: "Unidades vendidas", data: productos.map((p) => Number(p.cantidad)), backgroundColor: "#38bdf8" }],
      },
      options: { indexAxis: "y", plugins: { legend: { display: false } } },
    });
  } catch (error) {
    showToast(error.message, true);
  }
}

// --- Productos ------------------------------------------------------------

async function loadProductos() {
  try {
    const { productos } = await api("/api/productos");
    const table = document.createElement("table");
    table.className = "w-full text-left text-sm";
    table.innerHTML = `
      <thead class="bg-zinc-900 text-xs uppercase tracking-wider text-zinc-500">
        <tr>
          <th class="px-4 py-3">Nombre</th>
          <th class="px-4 py-3">Categoría</th>
          <th class="px-4 py-3">Precio</th>
          <th class="px-4 py-3">Estado</th>
          <th class="px-4 py-3">Acciones</th>
        </tr>
      </thead>`;
    const body = document.createElement("tbody");
    for (const producto of productos) {
      const row = document.createElement("tr");
      row.className = "border-t border-zinc-800";
      row.innerHTML = `
        <td class="px-4 py-3 font-semibold">${producto.nombre}</td>
        <td class="px-4 py-3 text-zinc-400">${producto.categoria}</td>
        <td class="px-4 py-3">${money.format(producto.precio)}</td>
        <td class="px-4 py-3">${
          producto.activo
            ? '<span class="rounded-full bg-emerald-500/15 px-2 py-1 text-xs font-bold text-emerald-400">Activo</span>'
            : '<span class="rounded-full bg-zinc-700/40 px-2 py-1 text-xs font-bold text-zinc-400">Inactivo</span>'
        }</td>
        <td class="px-4 py-3"></td>`;
      const actionCell = row.lastElementChild;

      const editButton = document.createElement("button");
      editButton.type = "button";
      editButton.className = "mr-2 rounded-lg border border-zinc-700 px-3 py-1.5 hover:bg-zinc-800";
      editButton.textContent = "Editar";
      editButton.addEventListener("click", () => openProductDialog(producto));
      actionCell.append(editButton);

      const toggleButton = document.createElement("button");
      toggleButton.type = "button";
      toggleButton.className = "rounded-lg border border-zinc-700 px-3 py-1.5 hover:bg-zinc-800";
      toggleButton.textContent = producto.activo ? "Desactivar" : "Activar";
      toggleButton.addEventListener("click", () => toggleProducto(producto));
      actionCell.append(toggleButton);

      body.append(row);
    }
    table.append(body);
    $("#productsTable").replaceChildren(table);
  } catch (error) {
    showToast(error.message, true);
  }
}

function openProductDialog(producto = null) {
  $("#productDialogTitle").textContent = producto ? "Editar producto" : "Nuevo producto";
  $("#productId").value = producto?.id || "";
  $("#productName").value = producto?.nombre || "";
  $("#productPrice").value = producto?.precio ?? "";
  $("#productCategory").value = producto?.categoria || "";
  $("#productModifiers").value = (producto?.modificadores || []).join(", ");
  $("#productActive").checked = producto ? producto.activo : true;
  $("#productDialog").showModal();
}

async function toggleProducto(producto) {
  try {
    if (producto.activo) {
      await api(`/api/productos/${producto.id}`, { method: "DELETE" });
      showToast("Producto desactivado.");
    } else {
      await api(`/api/productos/${producto.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...producto, activo: true }),
      });
      showToast("Producto activado.");
    }
    await loadProductos();
  } catch (error) {
    showToast(error.message, true);
  }
}

$("#newProductButton").addEventListener("click", () => openProductDialog());
$("#cancelProduct").addEventListener("click", () => $("#productDialog").close());

$("#productForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const id = $("#productId").value;
  const modificadores = $("#productModifiers").value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const payload = {
    nombre: $("#productName").value.trim(),
    precio: Number($("#productPrice").value),
    categoria: $("#productCategory").value.trim(),
    modificadores,
    activo: $("#productActive").checked,
  };
  try {
    if (id) {
      await api(`/api/productos/${id}`, { method: "PUT", body: JSON.stringify(payload) });
      showToast("Producto actualizado.");
    } else {
      await api("/api/productos", { method: "POST", body: JSON.stringify(payload) });
      showToast("Producto creado.");
    }
    $("#productDialog").close();
    await loadProductos();
  } catch (error) {
    showToast(error.message, true);
  }
});

// --- Clientes ---------------------------------------------------------

let clientsOffset = 0;
const clientsLimit = 20;

async function loadClientes() {
  try {
    const q = $("#clientSearch").value.trim();
    const data = await api(`/api/clientes?q=${encodeURIComponent(q)}&limite=${clientsLimit}&offset=${clientsOffset}`);
    const table = document.createElement("table");
    table.className = "w-full text-left text-sm";
    table.innerHTML = `
      <thead class="bg-zinc-900 text-xs uppercase tracking-wider text-zinc-500">
        <tr>
          <th class="px-4 py-3">Nombre</th>
          <th class="px-4 py-3">Teléfono</th>
          <th class="px-4 py-3">Correo</th>
          <th class="px-4 py-3">Dirección</th>
          <th class="px-4 py-3">Pedidos</th>
          <th class="px-4 py-3">Gastado</th>
          <th class="px-4 py-3">Última compra</th>
        </tr>
      </thead>`;
    const body = document.createElement("tbody");
    for (const cliente of data.clientes) {
      const row = document.createElement("tr");
      row.className = "border-t border-zinc-800";
      row.innerHTML = `
        <td class="px-4 py-3 font-semibold">${cliente.nombre}</td>
        <td class="px-4 py-3 text-zinc-400">${cliente.telefono}</td>
        <td class="px-4 py-3 text-zinc-400">${cliente.correo || "—"}</td>
        <td class="px-4 py-3 text-zinc-400">${cliente.direccion || "—"}</td>
        <td class="px-4 py-3">${cliente.pedidos_total}</td>
        <td class="px-4 py-3">${money.format(cliente.gastado_total)}</td>
        <td class="px-4 py-3 text-zinc-400">${new Date(cliente.ultima_compra).toLocaleString("es-MX")}</td>`;
      body.append(row);
    }
    table.append(body);
    $("#clientsTable").replaceChildren(table);

    const desde = data.total === 0 ? 0 : clientsOffset + 1;
    const hasta = Math.min(clientsOffset + clientsLimit, data.total);
    $("#clientsSummary").textContent = `Mostrando ${desde}-${hasta} de ${data.total}`;
    $("#clientsPrev").disabled = clientsOffset === 0;
    $("#clientsNext").disabled = clientsOffset + clientsLimit >= data.total;
    $("#totalClientes").textContent = data.total;
  } catch (error) {
    showToast(error.message, true);
  }
}

let clientSearchTimer;
$("#clientSearch").addEventListener("input", () => {
  clearTimeout(clientSearchTimer);
  clientSearchTimer = setTimeout(() => {
    clientsOffset = 0;
    loadClientes();
  }, 300);
});
$("#clientsPrev").addEventListener("click", () => {
  clientsOffset = Math.max(0, clientsOffset - clientsLimit);
  loadClientes();
});
$("#clientsNext").addEventListener("click", () => {
  clientsOffset += clientsLimit;
  loadClientes();
});

// --- Órdenes ------------------------------------------------------------

async function loadOrdenes() {
  try {
    const estado = $("#orderFilter").value;
    const data = await api(`/api/orders?limite=50${estado ? `&estado=${estado}` : ""}`);
    const table = document.createElement("table");
    table.className = "w-full text-left text-sm";
    table.innerHTML = `
      <thead class="bg-zinc-900 text-xs uppercase tracking-wider text-zinc-500">
        <tr>
          <th class="px-4 py-3">Fecha</th>
          <th class="px-4 py-3">Cliente</th>
          <th class="px-4 py-3">Origen</th>
          <th class="px-4 py-3">Método</th>
          <th class="px-4 py-3">Total</th>
          <th class="px-4 py-3">Estado</th>
          <th class="px-4 py-3">Acciones</th>
        </tr>
      </thead>`;
    const body = document.createElement("tbody");
    for (const orden of data.ordenes) {
      const row = document.createElement("tr");
      row.className = "border-t border-zinc-800";
      row.innerHTML = `
        <td class="px-4 py-3 text-zinc-400">${new Date(orden.fecha).toLocaleString("es-MX")}</td>
        <td class="px-4 py-3">${orden.cliente_nombre || "—"} <span class="text-zinc-500">${orden.cliente_telefono || ""}</span></td>
        <td class="px-4 py-3 text-zinc-400">${orden.origen}</td>
        <td class="px-4 py-3 text-zinc-400">${orden.metodo_pago}</td>
        <td class="px-4 py-3 font-semibold">${money.format(orden.total)}</td>
        <td class="px-4 py-3">${estadoBadge(orden.estado)}</td>
        <td class="px-4 py-3"></td>`;
      const actionCell = row.lastElementChild;
      if (orden.estado !== "cancelado") {
        const cancelButton = document.createElement("button");
        cancelButton.type = "button";
        cancelButton.className = "rounded-lg border border-red-500/40 px-3 py-1.5 text-red-300 hover:bg-red-500/10";
        cancelButton.textContent = "Cancelar";
        cancelButton.addEventListener("click", () => cancelarOrden(orden.id));
        actionCell.append(cancelButton);
      }
      body.append(row);
    }
    table.append(body);
    $("#ordersTable").replaceChildren(table);
  } catch (error) {
    showToast(error.message, true);
  }
}

function estadoBadge(estado) {
  const estilos = {
    completado: "bg-emerald-500/15 text-emerald-400",
    pendiente: "bg-amber-500/15 text-amber-400",
    cancelado: "bg-red-500/15 text-red-400",
  };
  const clase = estilos[estado] || "bg-zinc-700/40 text-zinc-400";
  return `<span class="rounded-full px-2 py-1 text-xs font-bold ${clase}">${estado}</span>`;
}

async function cancelarOrden(id) {
  if (!confirm("¿Cancelar esta orden?")) return;
  try {
    await api(`/api/orders/${id}`, { method: "PATCH", body: JSON.stringify({ estado: "cancelado" }) });
    showToast("Orden cancelada.");
    await loadOrdenes();
  } catch (error) {
    showToast(error.message, true);
  }
}

$("#orderFilter").addEventListener("change", loadOrdenes);

// --- Sesión ---------------------------------------------------------------

$("#loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ username: $("#username").value, password: $("#password").value }),
    });
    $("#password").value = "";
    setLoggedIn(true, result.usuario);
    activateTab("resumen");
    showToast("Sesión iniciada.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$("#logoutButton").addEventListener("click", async () => {
  await api("/api/login", { method: "DELETE" });
  setLoggedIn(false);
});
