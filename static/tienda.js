const STORE_CART_KEY = 'pos_store_cart';
const store = { products: [], cart: [], category: '', iva: 0.16, submitting: false };
const $ = (selector) => document.querySelector(selector);
const money = (value) => new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
}).format(Number(value || 0));

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

async function request(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.detail || 'No pudimos completar la solicitud');
    error.status = response.status;
    throw error;
  }
  return data;
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.style.display = 'block';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { element.style.display = 'none'; }, 3500);
}

function safeImageUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value, location.origin);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function normalizeSearch(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function persistCart() {
  try {
    localStorage.setItem(STORE_CART_KEY, JSON.stringify(store.cart.map(({ id, quantity }) => ({ id, quantity }))));
  } catch {
    toast('No se pudo guardar el carrito en este navegador.');
  }
}

function restoreCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_CART_KEY) || '[]');
    if (!Array.isArray(saved)) return;
    store.cart = saved.flatMap((line) => {
      const product = store.products.find((item) => item.id === Number(line.id));
      const quantity = Math.floor(Number(line.quantity));
      if (!product || !Number.isFinite(quantity) || quantity < 1) return [];
      return [{
        id: product.id,
        name: product.nombre,
        price: Number(product.precio_venta),
        quantity: Math.min(quantity, Number(product.stock_actual)),
        stock: Number(product.stock_actual),
      }];
    }).filter((line) => line.quantity > 0);
  } catch {
    store.cart = [];
    try {
      localStorage.removeItem(STORE_CART_KEY);
    } catch {
      toast('No se pudo restaurar el carrito de este navegador.');
    }
  }
}

async function loadProducts() {
  try {
    const catalog = await request('/api/tienda/productos');
    store.products = catalog.productos;
    store.iva = Number(catalog.iva);
    restoreCart();
    const categories = [...new Set(store.products.map((product) => product.categoria).filter(Boolean))];
    $('#category-list').innerHTML = categories.map((category) => `
      <button class="category" type="button" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button>
    `).join('');
    renderProducts();
    renderCart();
  } catch (error) {
    $('#products').innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
  }
}

function renderProducts() {
  const query = normalizeSearch($('#store-search').value);
  const products = store.products.filter((product) => {
    const content = normalizeSearch(`${product.nombre} ${product.descripcion || ''} ${product.categoria || ''}`);
    return content.includes(query) && (!store.category || product.categoria === store.category);
  });

  $('#products').innerHTML = products.length ? products.map((product) => {
    const image = safeImageUrl(product.imagen_url);
    const stock = Number(product.stock_actual);
    return `
      <article class="product">
        <div class="product-image">
          ${image
            ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(product.nombre)}" loading="lazy">`
            : '<span class="product-placeholder" aria-hidden="true">✦</span>'}
        </div>
        <div class="product-body">
          <span class="product-category">${escapeHtml(product.categoria || 'Destacado')}</span>
          <div class="product-name">${escapeHtml(product.nombre)}</div>
          <div class="product-description">${escapeHtml(product.descripcion || 'Disponible para entrega local')}</div>
          <div class="product-footer">
            <div><div class="product-price">${money(product.precio_venta)}</div><span class="stock-label">${stock} disponibles</span></div>
            <button class="add" type="button" data-add="${Number(product.id)}" ${stock < 1 ? 'disabled' : ''}>
              ${stock < 1 ? 'Agotado' : 'Agregar'}
            </button>
          </div>
        </div>
      </article>
    `;
  }).join('') : '<div class="empty">No encontramos productos con esa búsqueda.</div>';
}

function addToCart(productId) {
  const product = store.products.find((item) => item.id === productId);
  if (!product) return;
  const line = store.cart.find((item) => item.id === productId);
  if (line) {
    if (line.quantity >= Number(product.stock_actual)) return toast('No hay más existencias disponibles.');
    line.quantity += 1;
  } else {
    store.cart.push({
      id: product.id,
      name: product.nombre,
      price: Number(product.precio_venta),
      quantity: 1,
      stock: Number(product.stock_actual),
    });
  }
  persistCart();
  renderCart();
  openCart();
}

function cartSubtotal() {
  return store.cart.reduce((total, item) => total + item.price * item.quantity, 0);
}

function renderCart() {
  $('#cart-count').textContent = store.cart.reduce((total, item) => total + item.quantity, 0);
  $('#cart-lines').innerHTML = store.cart.length ? store.cart.map((item, index) => `
    <div class="cart-line">
      <div><b class="cart-line-name">${escapeHtml(item.name)}</b><small>${money(item.price)} cada uno</small></div>
      <div class="qty">
        <button type="button" data-minus="${index}" aria-label="Quitar una unidad de ${escapeHtml(item.name)}">−</button>
        <b>${item.quantity}</b>
        <button type="button" data-plus="${index}" aria-label="Agregar una unidad de ${escapeHtml(item.name)}">+</button>
      </div>
    </div>
  `).join('') : '<div class="empty">Tu carrito está vacío. Explora el catálogo para empezar.</div>';

  const subtotal = cartSubtotal();
  const iva = subtotal * store.iva;
  const total = subtotal + iva;
  $('#cart-summary').innerHTML = store.cart.length ? `
    <div class="summary">
      <div class="summary-row"><span>Subtotal</span><b>${money(subtotal)}</b></div>
      <div class="summary-row"><span>IVA (${(store.iva * 100).toLocaleString('es-MX')}%)</span><b>${money(iva)}</b></div>
      <div class="total"><span>Total</span><strong>${money(total)}</strong></div>
    </div>
  ` : '';
  $('#checkout').disabled = !store.cart.length || store.submitting;
}

function changeQuantity(index, amount) {
  const item = store.cart[index];
  if (!item) return;
  item.quantity += amount;
  if (item.quantity <= 0) store.cart.splice(index, 1);
  if (amount > 0 && item.quantity > item.stock) {
    item.quantity = item.stock;
    toast('No hay más existencias disponibles.');
  }
  persistCart();
  renderCart();
}

function openCart() {
  $('#cart-drawer').classList.add('open');
  $('#overlay').classList.add('show');
  $('#cart-drawer').setAttribute('aria-hidden', 'false');
  $('#close-cart').focus();
}

function closeCart() {
  $('#cart-drawer').classList.remove('open');
  $('#overlay').classList.remove('show');
  $('#cart-drawer').setAttribute('aria-hidden', 'true');
}

function toggleAddress() {
  const delivery = $('#delivery-type').value === 'entrega';
  $('#address-field').hidden = !delivery;
  $('#delivery-address').required = delivery;
}

async function submitOrder(event) {
  event.preventDefault();
  if (store.submitting || !store.cart.length) return;
  const checkoutForm = event.currentTarget;
  const button = checkoutForm.querySelector('button[type="submit"]');
  const originalLabel = button.textContent;
  const form = new FormData(checkoutForm);
  const data = Object.fromEntries(form.entries());
  data.items = store.cart.map((item) => ({ producto_id: item.id, cantidad: item.quantity }));
  store.submitting = true;
  button.disabled = true;
  button.textContent = 'Enviando pedido...';

  try {
    const itemsResumen = store.cart.map((item) => `${item.quantity} x ${item.name}`);
    const order = await request('/api/tienda/pedidos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const comprobanteUrl = new URL(order.ticket_url, window.location.origin).href;
    const mensajeWhatsapp = [
      `*Pedido ${order.folio}*`,
      ...itemsResumen,
      `Total: ${money(order.total)}`,
      `Comprobante: ${comprobanteUrl}`,
    ].join('\n');
    const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(mensajeWhatsapp)}`;
    $('#order-result').innerHTML = `
      <div class="success-box">
        <strong>¡Pedido confirmado!</strong>
        Tu folio es <b>${escapeHtml(order.folio)}</b>. Te contactaremos para coordinar la entrega.
        Total: <b>${money(order.total)}</b>
        <p class="order-result-actions">
          <a href="${escapeHtml(order.ticket_url)}" target="_blank" rel="noopener">Abrir comprobante del pedido</a>
          <a href="${whatsappUrl}" target="_blank" rel="noopener" class="whatsapp-share">Compartir por WhatsApp</a>
        </p>
      </div>
    `;
    store.cart = [];
    persistCart();
    renderCart();
    checkoutForm.reset();
    toggleAddress();
  } catch (error) {
    toast(error.message);
    if (error.status === 409) await loadProducts();
  } finally {
    store.submitting = false;
    button.textContent = originalLabel;
    renderCart();
  }
}

$('#store-search').addEventListener('input', renderProducts);
$('#category-list').addEventListener('click', (event) => {
  const button = event.target.closest('[data-category]');
  if (!button) return;
  store.category = button.dataset.category;
  document.querySelectorAll('.category').forEach((item) => item.classList.toggle('active', item === button));
  renderProducts();
});
$('#products').addEventListener('click', (event) => {
  const button = event.target.closest('[data-add]');
  if (button) addToCart(Number(button.dataset.add));
});
$('#cart-lines').addEventListener('click', (event) => {
  const minus = event.target.closest('[data-minus]');
  const plus = event.target.closest('[data-plus]');
  if (minus) changeQuantity(Number(minus.dataset.minus), -1);
  if (plus) changeQuantity(Number(plus.dataset.plus), 1);
});
$('#open-cart').addEventListener('click', openCart);
$('#close-cart').addEventListener('click', closeCart);
$('#overlay').addEventListener('click', closeCart);
$('#checkout').addEventListener('click', () => {
  if (store.cart.length) {
    $('#order-result').innerHTML = '';
    $('#checkout-modal').classList.remove('hidden');
  }
});
document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => {
  $('#checkout-modal').classList.add('hidden');
}));
$('#delivery-type').addEventListener('change', toggleAddress);
$('#order-form').addEventListener('submit', submitOrder);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    $('#checkout-modal').classList.add('hidden');
    closeCart();
  }
});

$('#cart-drawer').setAttribute('aria-hidden', 'true');
toggleAddress();
renderCart();
loadProducts();
