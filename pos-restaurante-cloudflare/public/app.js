const money = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
});
let taxRate = 0.16;
const cart = [];
let menuProducts = [];
let selectedCategory = "Todos";
let selectedProduct = null;
let timeZone = "America/Mexico_City";
let toastTimer;

const $ = (selector) => document.querySelector(selector);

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
  $("#posPanel").classList.toggle("hidden", !value);
  $("#logoutButton").classList.toggle("hidden", !value);
  $("#sessionStatus").textContent = value ? `Sesión: ${username}` : "Sesión cerrada";
}

async function loadMenu() {
  const data = await api("/api/menu");
  menuProducts = data.productos;
  taxRate = data.configuracion.iva;
  timeZone = data.configuracion.zona_horaria;
  $("header h1").textContent = data.configuracion.nombre_tienda;
  $("#taxLabel").textContent = `IVA (${(taxRate * 100).toLocaleString("es-MX")}%)`;
  renderCategories();
  renderMenu();
  renderCart();
}

function renderCategories() {
  const categories = ["Todos", ...new Set(menuProducts.map((product) => product.categoria))];
  const container = $("#categories");
  container.replaceChildren();
  for (const category of categories) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = category;
    button.className = `rounded-full px-3 py-2 text-sm font-semibold ${
      category === selectedCategory
        ? "bg-orange-500 text-zinc-950"
        : "border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
    }`;
    button.addEventListener("click", () => {
      selectedCategory = category;
      renderCategories();
      renderMenu();
    });
    container.append(button);
  }
}

function renderMenu() {
  const query = $("#search").value.trim().toLocaleLowerCase("es-MX");
  const products = menuProducts.filter((product) => {
    const matchesCategory = selectedCategory === "Todos" || product.categoria === selectedCategory;
    return matchesCategory && product.nombre.toLocaleLowerCase("es-MX").includes(query);
  });
  const container = $("#menu");
  container.replaceChildren();
  $("#emptyMenu").classList.toggle("hidden", products.length > 0);

  for (const product of products) {
    const button = document.createElement("button");
    button.type = "button";
    button.className =
      "menu-card rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-left hover:border-orange-400 hover:bg-zinc-800";

    const category = document.createElement("span");
    category.className = "text-xs font-bold uppercase tracking-wider text-orange-400";
    category.textContent = product.categoria;

    const name = document.createElement("span");
    name.className = "mt-2 block font-bold";
    name.textContent = product.nombre;

    const price = document.createElement("span");
    price.className = "mt-2 block text-sm text-zinc-300";
    price.textContent = money.format(product.precio);

    button.append(category, name, price);
    button.addEventListener("click", () => chooseProduct(product));
    container.append(button);
  }
}

function chooseProduct(product) {
  selectedProduct = product;
  $("#modifierTitle").textContent = product.nombre;
  const options = $("#modifierOptions");
  options.replaceChildren();
  for (const [index, modifier] of product.modificadores.entries()) {
    const label = document.createElement("label");
    label.className = "flex items-center gap-3 rounded-lg border border-zinc-800 px-3 py-3";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = "modifier";
    input.value = modifier;
    input.className = "h-4 w-4 accent-orange-500";
    input.id = `modifier-${product.id}-${index}`;

    const text = document.createElement("span");
    text.textContent = modifier;
    label.append(input, text);
    options.append(label);
  }

  if (product.modificadores.length) {
    $("#modifierDialog").showModal();
  } else {
    addToCart(product, []);
  }
}

function addToCart(product, modifiers) {
  const existing = cart.find(
    (item) =>
      item.id === product.id &&
      item.modifiers.length === modifiers.length &&
      item.modifiers.every((modifier) => modifiers.includes(modifier)),
  );
  if (existing) existing.quantity += 1;
  else cart.push({ id: product.id, name: product.nombre, price: product.precio, quantity: 1, modifiers });
  renderCart();
}

function renderCart() {
  const container = $("#cart");
  container.replaceChildren();
  $("#emptyCart").classList.toggle("hidden", cart.length > 0);
  $("#checkoutButton").disabled = cart.length === 0;

  for (const item of cart) {
    const row = document.createElement("div");
    row.className = "grid grid-cols-[1fr_auto] gap-2";

    const details = document.createElement("div");
    const title = document.createElement("p");
    title.className = "font-semibold";
    title.textContent = item.name;
    const mods = document.createElement("p");
    mods.className = "text-xs text-zinc-500";
    mods.textContent = item.modifiers.length ? item.modifiers.join(" · ") : "Sin modificadores";
    const lineTotal = document.createElement("p");
    lineTotal.className = "mt-1 text-sm text-zinc-300";
    lineTotal.textContent = money.format(item.price * item.quantity);
    details.append(title, mods, lineTotal);

    const controls = document.createElement("div");
    controls.className = "flex items-center gap-1";
    const decrease = document.createElement("button");
    decrease.type = "button";
    decrease.textContent = "−";
    decrease.setAttribute("aria-label", `Quitar una unidad de ${item.name}`);
    decrease.className = "h-8 w-8 rounded-lg bg-zinc-800";
    decrease.addEventListener("click", () => updateQuantity(item, -1));
    const quantity = document.createElement("span");
    quantity.className = "min-w-5 text-center text-sm";
    quantity.textContent = String(item.quantity);
    const increase = document.createElement("button");
    increase.type = "button";
    increase.textContent = "+";
    increase.setAttribute("aria-label", `Agregar una unidad de ${item.name}`);
    increase.className = "h-8 w-8 rounded-lg bg-zinc-800";
    increase.addEventListener("click", () => updateQuantity(item, 1));
    controls.append(decrease, quantity, increase);

    row.append(details, controls);
    container.append(row);
  }

  const subtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const tax = Math.round(subtotal * taxRate * 100) / 100;
  $("#subtotal").textContent = money.format(subtotal);
  $("#tax").textContent = money.format(tax);
  $("#total").textContent = money.format(subtotal + tax);
}

function updateQuantity(item, amount) {
  item.quantity += amount;
  if (item.quantity < 1) cart.splice(cart.indexOf(item), 1);
  renderCart();
}

function formatDateTime(value) {
  const date = new Date(value);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value || "";
  return `${part("day")}-${part("month")}-${part("year")} ${part("hour")}:${part("minute")}:${part("second")}${part("dayPeriod").slice(0, 1)}`;
}

function buildTicket(order) {
  const lines = [
    `ORDER: ${order.origen}: #${order.id}`,
    order.origen.toUpperCase(),
    formatDateTime(order.fecha),
    `Sent: ${formatDateTime(order.enviado_en).split(" ").at(-1)}`,
    `Pickup Info: ${order.origen} #${order.codigo_recogida}`,
    "-".repeat(40),
    "ITEMS",
    "-".repeat(40),
  ];

  for (const item of order.productos) {
    lines.push(`${item.cantidad} ${item.nombre}`);
    for (const modifier of item.modificadores) lines.push(`  ${modifier}`);
  }

  lines.push(
    "-".repeat(40),
    `Subtotal: ${money.format(order.subtotal)}`,
    `IVA:      ${money.format(order.impuesto)}`,
    `TOTAL:    ${money.format(order.total)}`,
    `Pago: ${order.metodo_pago}`,
    "-".repeat(40),
    "Customer Info",
    `Name: ${order.cliente_nombre}`,
    `Phone: ${order.cliente_telefono}`,
  );
  if (order.cliente_correo) lines.push(`Email: ${order.cliente_correo}`);
  if (order.cliente_direccion) lines.push(`Address: ${order.cliente_direccion}`);
  lines.push("-".repeat(40), "Gracias por tu compra");

  $("#ticketText").textContent = lines.join("\n");
  $("#whatsappLink").href = `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
  $("#ticketDialog").showModal();
}

async function loadRecentOrders() {
  const { ordenes } = await api("/api/orders");
  const table = document.createElement("table");
  table.className = "min-w-full divide-y divide-zinc-800 text-left text-sm";
  const head = document.createElement("thead");
  head.className = "bg-zinc-900 text-zinc-400";
  const headRow = document.createElement("tr");
  for (const title of ["Hora", "Cliente", "Origen", "Total", ""]) {
    const cell = document.createElement("th");
    cell.className = "px-3 py-3 font-semibold";
    cell.textContent = title;
    headRow.append(cell);
  }
  head.append(headRow);

  const body = document.createElement("tbody");
  for (const order of ordenes) {
    const row = document.createElement("tr");
    row.className = "border-t border-zinc-800 bg-zinc-950/70";
    const values = [
      new Intl.DateTimeFormat("es-MX", {
        timeZone,
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(order.fecha)),
      order.cliente_nombre,
      order.origen,
      money.format(order.total),
    ];
    for (const value of values) {
      const cell = document.createElement("td");
      cell.className = "whitespace-nowrap px-3 py-3";
      cell.textContent = value;
      row.append(cell);
    }
    const actionCell = document.createElement("td");
    actionCell.className = "px-3 py-3 text-right";
    const ticketButton = document.createElement("button");
    ticketButton.className = "text-orange-400 hover:text-orange-300";
    ticketButton.textContent = "Ver ticket";
    ticketButton.addEventListener("click", async () => {
      try {
        const data = await api(`/api/orders/${encodeURIComponent(order.id)}`);
        buildTicket(data.orden);
      } catch (error) {
        showToast(error.message, true);
      }
    });
    actionCell.append(ticketButton);
    row.append(actionCell);
    body.append(row);
  }

  table.append(head, body);
  $("#recentOrders").replaceChildren(table);
}

$("#loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({
        username: $("#username").value,
        password: $("#password").value,
      }),
    });
    $("#password").value = "";
    setLoggedIn(true, result.usuario);
    await loadMenu();
    await loadRecentOrders();
    showToast("Sesión iniciada.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$("#logoutButton").addEventListener("click", async () => {
  await api("/api/login", { method: "DELETE" });
  cart.splice(0, cart.length);
  renderCart();
  setLoggedIn(false);
});

$("#search").addEventListener("input", renderMenu);

$("#modifierForm").addEventListener("submit", (event) => {
  if (event.submitter?.id !== "addWithModifiers") return;
  event.preventDefault();
  if (selectedProduct) {
    const modifiers = [...$("#modifierOptions").querySelectorAll("input:checked")].map(
      (input) => input.value,
    );
    addToCart(selectedProduct, modifiers);
  }
  $("#modifierDialog").close();
});

$("#clearCart").addEventListener("click", () => {
  cart.splice(0, cart.length);
  renderCart();
});

$("#orderForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (cart.length === 0) return;
  const button = $("#checkoutButton");
  button.disabled = true;
  try {
    const data = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        cliente_nombre: $("#customerName").value,
        cliente_telefono: $("#customerPhone").value,
        cliente_correo: $("#customerEmail").value,
        cliente_direccion: $("#customerAddress").value,
        origen: $("#origin").value,
        metodo_pago: $("#paymentMethod").value,
        productos: cart.map((item) => ({
          producto_id: item.id,
          cantidad: item.quantity,
          modificadores: item.modifiers,
        })),
      }),
    });
    buildTicket(data.orden);
    cart.splice(0, cart.length);
    renderCart();
    $("#customerName").value = "";
    $("#customerPhone").value = "";
    $("#customerEmail").value = "";
    $("#customerAddress").value = "";
    await loadRecentOrders();
    showToast("Orden guardada y cobrada.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = cart.length === 0;
  }
});

$("#printTicket").addEventListener("click", () => window.print());
$("#closeTicket").addEventListener("click", () => $("#ticketDialog").close());

renderCart();
