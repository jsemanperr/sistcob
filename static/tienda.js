const STORE_CART_KEY = 'pos_store_cart';
const FALLBACK_IMAGE = '/static/productos/producto.svg';
// Si una foto no carga, se pone la ilustración genérica (sin manejadores en línea, por la CSP).
document.addEventListener('error', (event) => {
  const img = event.target;
  if (img instanceof HTMLImageElement && !img.dataset.respaldo) {
    img.dataset.respaldo = '1';
    img.src = FALLBACK_IMAGE;
  }
}, true);
const store = { products: [], cart: [], category: '', query: '', iva: 0.16, submitting: false, quick: null };
const $ = (selector) => document.querySelector(selector);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const money = (value) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(value || 0));

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

async function request(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = Array.isArray(data.detail) ? data.detail.map((d) => d.msg).join('. ') : data.detail;
    const error = new Error(detail || 'No pudimos completar la solicitud');
    error.status = response.status;
    throw error;
  }
  return data;
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove('show'), 3200);
}

function safeImageUrl(value) {
  if (!value) return FALLBACK_IMAGE;
  try {
    const url = new URL(value, location.origin);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : FALLBACK_IMAGE;
  } catch {
    return FALLBACK_IMAGE;
  }
}

const normalizeSearch = (value) => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const productById = (id) => store.products.find((item) => item.id === id);
const lineById = (id) => store.cart.find((item) => item.id === id);
const cartCount = () => store.cart.reduce((total, item) => total + item.quantity, 0);
const cartSubtotal = () => store.cart.reduce((total, item) => total + item.price * item.quantity, 0);

/* ---------------- Persistencia ---------------- */
function persistCart() {
  try {
    localStorage.setItem(STORE_CART_KEY, JSON.stringify(store.cart.map(({ id, quantity }) => ({ id, quantity }))));
  } catch {
    /* El carrito sigue funcionando en memoria. */
  }
}

function restoreCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_CART_KEY) || '[]');
    if (!Array.isArray(saved)) return;
    store.cart = saved.flatMap((line) => {
      const product = productById(Number(line.id));
      const quantity = Math.floor(Number(line.quantity));
      if (!product || !Number.isFinite(quantity) || quantity < 1) return [];
      return [lineFromProduct(product, Math.min(quantity, Number(product.stock_actual)))];
    }).filter((line) => line.quantity > 0);
  } catch {
    store.cart = [];
  }
}

function lineFromProduct(product, quantity) {
  return {
    id: product.id,
    name: product.nombre,
    price: Number(product.precio_venta),
    quantity,
    stock: Number(product.stock_actual),
    image: safeImageUrl(product.imagen_url),
  };
}

/* ---------------- Catálogo ---------------- */
async function loadProducts() {
  try {
    const catalog = await request('/api/tienda/productos');
    store.products = catalog.productos;
    store.iva = Number(catalog.iva);
    restoreCart();
    renderCategories();
    renderProducts();
    renderCart();
    $('#stat-productos').textContent = store.products.length;
    $('#stat-categorias').textContent = new Set(store.products.map((p) => p.categoria).filter(Boolean)).size;
  } catch (error) {
    $('#products').innerHTML = `<div class="empty"><span class="empty-icon">⚠️</span><b>No pudimos cargar el catálogo</b><span>${escapeHtml(error.message)}</span><button class="link-button" type="button" data-retry>Reintentar</button></div>`;
    $('#results-label').textContent = 'Sin conexión con la tienda';
  }
}

function renderCategories() {
  const counts = new Map();
  store.products.forEach((product) => {
    if (!product.categoria) return;
    const entry = counts.get(product.categoria) || { n: 0, image: safeImageUrl(product.imagen_url) };
    entry.n += 1;
    counts.set(product.categoria, entry);
  });
  $('#categories').innerHTML = `
    <button class="category all ${store.category ? '' : 'active'}" type="button" data-category="" aria-pressed="${!store.category}">Todo <span class="cat-n">${store.products.length}</span></button>
    ${[...counts].map(([name, { n, image }]) => `
      <button class="category ${store.category === name ? 'active' : ''}" type="button" data-category="${escapeHtml(name)}" aria-pressed="${store.category === name}">
        <img src="${escapeHtml(image)}" alt="" loading="lazy">${escapeHtml(name)} <span class="cat-n">${n}</span>
      </button>`).join('')}
  `;
}

function filteredProducts() {
  const query = normalizeSearch(store.query);
  return store.products.filter((product) => {
    const content = normalizeSearch(`${product.nombre} ${product.descripcion || ''} ${product.categoria || ''}`);
    return content.includes(query) && (!store.category || product.categoria === store.category);
  });
}

function actionHtml(product) {
  const stock = Number(product.stock_actual);
  const line = lineById(product.id);
  if (stock < 1) return '<button class="add" type="button" disabled>Agotado</button>';
  if (line) {
    return `<div class="stepper" role="group" aria-label="Cantidad de ${escapeHtml(product.nombre)}">
      <button type="button" data-dec="${product.id}" aria-label="Quitar uno">−</button>
      <b aria-live="polite">${line.quantity}</b>
      <button type="button" data-inc="${product.id}" aria-label="Agregar uno">+</button>
    </div>`;
  }
  return `<button class="add" type="button" data-add="${product.id}"><span aria-hidden="true">+</span> Agregar</button>`;
}

function badgeHtml(stock) {
  if (stock < 1) return '<span class="badge out">Agotado</span>';
  if (stock <= 5) return `<span class="badge low">¡Quedan ${stock}!</span>`;
  return '';
}

function renderProducts() {
  const products = filteredProducts();
  const label = store.query || store.category
    ? `${products.length} ${products.length === 1 ? 'resultado' : 'resultados'}${store.category ? ` en ${store.category}` : ''}`
    : 'Productos de calidad para todos los días.';
  $('#results-label').textContent = label;

  $('#products').innerHTML = products.length ? products.map((product, index) => {
    const stock = Number(product.stock_actual);
    return `
      <article class="product" style="--i:${Math.min(index, 12)}" data-product="${product.id}">
        <button class="product-image" type="button" data-view="${product.id}" aria-label="Ver detalles de ${escapeHtml(product.nombre)}">
          ${badgeHtml(stock)}
          ${product.en_oferta ? '<span class="badge-offer">OFERTA</span>' : ''}
          <img src="${escapeHtml(safeImageUrl(product.imagen_url))}" alt="${escapeHtml(product.nombre)}" loading="lazy">
        </button>
        <div class="product-body">
          <span class="product-category">${escapeHtml(product.categoria || 'Destacado')}</span>
          <div class="product-name">${escapeHtml(product.nombre)}</div>
          <div class="product-description">${escapeHtml(product.descripcion || 'Disponible para entrega local')}</div>
          <div class="product-footer">
            <div class="product-price">${product.en_oferta ? `<s class="price-before">${money(product.precio_normal)}</s> <span class="price-offer">${money(product.precio_venta)}</span>` : money(product.precio_venta)}</div>
            <div class="product-action">${actionHtml(product)}</div>
          </div>
        </div>
      </article>`;
  }).join('') : `
    <div class="empty">
      <span class="empty-icon">🔍</span>
      <b>No encontramos “${escapeHtml(store.query || store.category)}”</b>
      <span>Prueba con otra palabra o revisa todas las categorías.</span>
      <button class="link-button" type="button" data-reset>Ver todo el catálogo</button>
    </div>`;
}

function refreshProductAction(id) {
  const product = productById(id);
  const slot = document.querySelector(`[data-product="${id}"] .product-action`);
  if (product && slot) slot.innerHTML = actionHtml(product);
}

/* ---------------- Carrito ---------------- */
function setQuantity(id, quantity, { fromElement } = {}) {
  const product = productById(id);
  if (!product) return;
  const stock = Number(product.stock_actual);
  let line = lineById(id);
  if (quantity > stock) {
    toast(`Solo hay ${stock} disponibles de ${product.nombre}.`);
    quantity = stock;
  }
  const adding = !line || quantity > line.quantity;
  if (!line && quantity > 0) {
    line = lineFromProduct(product, quantity);
    store.cart.push(line);
  } else if (line) {
    line.quantity = quantity;
    if (quantity <= 0) store.cart = store.cart.filter((item) => item.id !== id);
  }
  persistCart();
  refreshProductAction(id);
  renderCart();
  if (adding && quantity > 0) {
    if (fromElement) flyToCart(fromElement);
    bumpCart();
  }
}

function changeBy(id, delta, fromElement) {
  const line = lineById(id);
  setQuantity(id, (line?.quantity || 0) + delta, { fromElement });
}

function bumpCart() {
  const button = $('#open-cart');
  const count = $('#cart-count');
  button.classList.remove('bump');
  count.classList.remove('pop');
  void button.offsetWidth;
  button.classList.add('bump');
  count.classList.add('pop');
}

function flyToCart(sourceImage) {
  if (reduceMotion || !sourceImage) return;
  const mobileBar = $('#mobile-cart-bar');
  const target = mobileBar.offsetParent ? mobileBar : $('#open-cart');
  const from = sourceImage.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  if (!from.width) return;
  const flyer = document.createElement('img');
  flyer.src = sourceImage.currentSrc || sourceImage.src;
  flyer.className = 'flyer';
  Object.assign(flyer.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  document.body.append(flyer);
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  requestAnimationFrame(() => {
    flyer.style.transform = `translate(${dx}px, ${dy}px) scale(.12) rotate(20deg)`;
    flyer.style.opacity = '.4';
  });
  flyer.addEventListener('transitionend', () => flyer.remove(), { once: true });
  setTimeout(() => flyer.remove(), 1000);
}

function renderCart() {
  const count = cartCount();
  const subtotal = cartSubtotal();
  const iva = subtotal * store.iva;
  const total = subtotal + iva;
  $('#cart-count').textContent = count;
  $('#mcb-count').textContent = count;
  $('#mcb-total').textContent = money(total);
  $('#mobile-cart-bar').hidden = count === 0 || $('#cart-drawer').classList.contains('open');

  $('#cart-lines').innerHTML = store.cart.length ? store.cart.map((item) => `
    <div class="cart-line" data-line="${item.id}">
      <img src="${escapeHtml(item.image)}" alt="">
      <div><b class="cart-line-name">${escapeHtml(item.name)}</b><small>${money(item.price)} c/u</small></div>
      <div class="cart-line-right">
        <span class="cart-line-total">${money(item.price * item.quantity)}</span>
        <div class="stepper" role="group" aria-label="Cantidad de ${escapeHtml(item.name)}">
          <button type="button" data-dec="${item.id}" aria-label="${item.quantity === 1 ? 'Quitar' : 'Quitar uno de'} ${escapeHtml(item.name)}">${item.quantity === 1 ? '🗑' : '−'}</button>
          <b>${item.quantity}</b>
          <button type="button" data-inc="${item.id}" aria-label="Agregar uno de ${escapeHtml(item.name)}">+</button>
        </div>
      </div>
    </div>`).join('') : `
    <div class="cart-empty"><span class="bag">🛒</span><b>Tu carrito está vacío</b><span>Agrega productos del catálogo para empezar.</span><button class="link-button" type="button" data-close-cart>Explorar productos</button></div>`;

  $('#cart-summary').innerHTML = store.cart.length ? `
    <div class="summary-row"><span>Subtotal</span><b>${money(subtotal)}</b></div>
    <div class="summary-row"><span>IVA (${(store.iva * 100).toLocaleString('es-MX')}%)</span><b>${money(iva)}</b></div>
    <div class="total"><span>Total</span><strong>${money(total)}</strong></div>` : '';
  $('#checkout').disabled = !store.cart.length || store.submitting;
}

/* ---------------- Paneles ---------------- */
let lastFocus = null;
function lockScroll(lock) { document.body.classList.toggle('locked', lock); }

function openCart() {
  lastFocus = document.activeElement;
  $('#cart-drawer').classList.add('open');
  $('#overlay').classList.add('show');
  $('#cart-drawer').setAttribute('aria-hidden', 'false');
  $('#mobile-cart-bar').hidden = true;
  lockScroll(true);
  setTimeout(() => $('#close-cart').focus(), 50);
}

function closeCart() {
  if (!$('#cart-drawer').classList.contains('open')) return;
  $('#cart-drawer').classList.remove('open');
  $('#overlay').classList.remove('show');
  $('#cart-drawer').setAttribute('aria-hidden', 'true');
  lockScroll(false);
  renderCart();
  lastFocus?.focus?.();
}

function openModal(id) {
  $(id).classList.remove('hidden');
  lockScroll(true);
}

function closeModals() {
  document.querySelectorAll('.modal').forEach((modal) => modal.classList.add('hidden'));
  if (!$('#cart-drawer').classList.contains('open')) lockScroll(false);
}

function openQuickView(id) {
  const product = productById(id);
  if (!product) return;
  const stock = Number(product.stock_actual);
  store.quick = { id, qty: Math.max(1, Math.min(lineById(id)?.quantity || 1, stock)) };
  $('#qv-img').src = safeImageUrl(product.imagen_url);
  $('#qv-img').alt = product.nombre;
  $('#qv-category').textContent = product.categoria || 'Destacado';
  $('#qv-name').textContent = product.nombre;
  $('#qv-description').textContent = product.descripcion || 'Disponible para entrega local.';
  $('#qv-price').textContent = money(product.precio_venta);
  $('#qv-stock').textContent = stock > 0 ? `${stock} disponibles` : 'Agotado';
  $('#qv-add').disabled = stock < 1;
  $('#qv-add').textContent = lineById(id) ? 'Actualizar carrito' : 'Agregar al carrito';
  $('#qv-qty').textContent = store.quick.qty;
  openModal('#quick-view');
}

function quickStep(delta) {
  const product = productById(store.quick?.id);
  if (!product) return;
  store.quick.qty = Math.max(1, Math.min(Number(product.stock_actual), store.quick.qty + delta));
  $('#qv-qty').textContent = store.quick.qty;
}

/* ---------------- Checkout ---------------- */
function openCheckout() {
  if (!store.cart.length) return;
  $('#order-result').innerHTML = '';
  $('#checkout-step').hidden = false;
  $('#form-error').hidden = true;
  const subtotal = cartSubtotal();
  $('#checkout-mini').innerHTML = `
    <span class="thumbs">${store.cart.slice(0, 4).map((i) => `<img src="${escapeHtml(i.image)}" alt="">`).join('')}</span>
    <span>${cartCount()} artículo${cartCount() === 1 ? '' : 's'}</span>
    <b>${money(subtotal * (1 + store.iva))}</b>`;
  closeCart();
  openModal('#checkout-modal');
  setTimeout(() => $('#customer-name').focus(), 300);
}

function toggleAddress() {
  const delivery = document.querySelector('input[name="entrega_tipo"]:checked')?.value === 'entrega';
  $('#address-field').hidden = !delivery;
  $('#delivery-address').required = delivery;
}

function validateForm(form) {
  let firstInvalid = null;
  form.querySelectorAll('.field').forEach((field) => field.classList.remove('invalid'));
  form.querySelectorAll('input[required], textarea[required]').forEach((input) => {
    if (input.closest('[hidden]')) return;
    if (!input.checkValidity()) {
      input.closest('.field')?.classList.add('invalid');
      firstInvalid ||= input;
    }
  });
  const email = $('#customer-email');
  if (email.value && !email.checkValidity()) {
    email.closest('.field').classList.add('invalid');
    firstInvalid ||= email;
  }
  if (firstInvalid) {
    const messages = {
      'customer-name': 'Escribe tu nombre (mínimo 2 letras).',
      'customer-phone': 'Escribe un teléfono válido (mínimo 7 dígitos).',
      'customer-email': 'Revisa el formato de tu correo.',
      'delivery-address': 'Necesitamos tu dirección para la entrega.',
    };
    $('#form-error').textContent = messages[firstInvalid.id] || 'Revisa los datos marcados.';
    $('#form-error').hidden = false;
    firstInvalid.focus();
    return false;
  }
  $('#form-error').hidden = true;
  return true;
}

async function submitOrder(event) {
  event.preventDefault();
  if (store.submitting || !store.cart.length) return;
  const checkoutForm = event.currentTarget;
  if (!validateForm(checkoutForm)) return;
  const button = checkoutForm.querySelector('button[type="submit"]');
  const data = Object.fromEntries(new FormData(checkoutForm).entries());
  data.items = store.cart.map((item) => ({ producto_id: item.id, cantidad: item.quantity }));
  store.submitting = true;
  button.disabled = true;
  button.innerHTML = '<span class="spinner" aria-hidden="true"></span> Enviando pedido…';

  try {
    const itemsResumen = store.cart.map((item) => `${item.quantity} x ${item.name}`);
    const order = await request('/api/tienda/pedidos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const comprobanteUrl = new URL(order.ticket_url, window.location.origin).href;
    const mensajeWhatsapp = [`*Pedido ${order.folio}*`, ...itemsResumen, `Total: ${money(order.total)}`, `Comprobante: ${comprobanteUrl}`].join('\n');
    const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(mensajeWhatsapp)}`;
    $('#checkout-step').hidden = true;
    $('#order-result').innerHTML = `
      <div class="success">
        <svg class="check" viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="39"/><path d="M26 43 L37 54 L59 31"/></svg>
        <h2>¡Pedido confirmado!</h2>
        <p>Te contactaremos para coordinar ${data.entrega_tipo === 'recoger' ? 'la recolección' : 'la entrega'}.</p>
        <span class="folio">${escapeHtml(order.folio)}</span>
        <p>Total a pagar al recibir: <b>${money(order.total)}</b></p>
        <div class="success-actions">
          <a href="${escapeHtml(order.ticket_url)}" target="_blank" rel="noopener">🧾 Ver comprobante</a>
          <a href="${whatsappUrl}" target="_blank" rel="noopener" class="whatsapp-share">Compartir por WhatsApp</a>
          <button type="button" data-close>Seguir comprando</button>
        </div>
      </div>`;
    $('#order-result').querySelector('[data-close]').addEventListener('click', closeModals);
    confetti();
    store.cart = [];
    persistCart();
    checkoutForm.reset();
    toggleAddress();
    await loadProducts();
  } catch (error) {
    $('#form-error').textContent = error.message;
    $('#form-error').hidden = false;
    if (error.status === 409) await loadProducts();
  } finally {
    store.submitting = false;
    button.disabled = false;
    button.innerHTML = '<span class="btn-label">Confirmar pedido</span>';
    renderCart();
  }
}

function confetti() {
  if (reduceMotion) return;
  const colors = ['#0f7a5f', '#c9ec6b', '#ffb547', '#ff7a59', '#5cc7a4', '#7c5cff'];
  for (let i = 0; i < 90; i += 1) {
    const piece = document.createElement('span');
    piece.className = 'confetti';
    piece.style.left = `${Math.random() * 100}vw`;
    piece.style.background = colors[i % colors.length];
    piece.style.animationDuration = `${1.6 + Math.random() * 1.6}s`;
    piece.style.animationDelay = `${Math.random() * 0.4}s`;
    piece.style.transform = `rotate(${Math.random() * 360}deg)`;
    document.body.append(piece);
    setTimeout(() => piece.remove(), 3800);
  }
}

/* ---------------- Eventos ---------------- */
function onSearch(event) {
  store.query = event.target.value;
  const other = event.target.id === 'store-search' ? $('#store-search-mobile') : $('#store-search');
  other.value = store.query;
  clearTimeout(onSearch.timer);
  onSearch.timer = setTimeout(renderProducts, 120);
}

$('#store-search').addEventListener('input', onSearch);
$('#store-search-mobile').addEventListener('input', onSearch);
$('#store-search').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') document.getElementById('catalogo').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
});

$('#categories').addEventListener('click', (event) => {
  const button = event.target.closest('[data-category]');
  if (!button) return;
  store.category = button.dataset.category;
  renderCategories();
  renderProducts();
});

$('#products').addEventListener('click', (event) => {
  const card = event.target.closest('[data-product]');
  const image = card?.querySelector('.product-image img');
  const add = event.target.closest('[data-add]');
  const inc = event.target.closest('[data-inc]');
  const dec = event.target.closest('[data-dec]');
  const view = event.target.closest('[data-view]');
  if (add) changeBy(Number(add.dataset.add), 1, image);
  else if (inc) changeBy(Number(inc.dataset.inc), 1, image);
  else if (dec) changeBy(Number(dec.dataset.dec), -1);
  else if (view) openQuickView(Number(view.dataset.view));
  else if (event.target.closest('[data-reset]')) {
    store.query = '';
    store.category = '';
    $('#store-search').value = '';
    $('#store-search-mobile').value = '';
    renderCategories();
    renderProducts();
  } else if (event.target.closest('[data-retry]')) loadProducts();
});

$('#cart-lines').addEventListener('click', (event) => {
  const inc = event.target.closest('[data-inc]');
  const dec = event.target.closest('[data-dec]');
  if (inc) changeBy(Number(inc.dataset.inc), 1);
  if (dec) {
    const id = Number(dec.dataset.dec);
    const row = dec.closest('.cart-line');
    if (lineById(id)?.quantity === 1 && row && !reduceMotion) {
      row.classList.add('removing');
      row.addEventListener('animationend', () => changeBy(id, -1), { once: true });
    } else {
      changeBy(id, -1);
    }
  }
  if (event.target.closest('[data-close-cart]')) {
    closeCart();
    document.getElementById('catalogo').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
  }
});

$('#qv-minus').addEventListener('click', () => quickStep(-1));
$('#qv-plus').addEventListener('click', () => quickStep(1));
$('#qv-add').addEventListener('click', () => {
  const { id, qty } = store.quick || {};
  if (!id) return;
  const image = $('#qv-img');
  setQuantity(id, qty, { fromElement: image });
  closeModals();
  toast('Carrito actualizado ✓');
});

$('#open-cart').addEventListener('click', openCart);
$('#mobile-cart-bar').addEventListener('click', openCart);
$('#close-cart').addEventListener('click', closeCart);
$('#overlay').addEventListener('click', closeCart);
$('#checkout').addEventListener('click', openCheckout);
document.querySelectorAll('.modal').forEach((modal) => {
  modal.addEventListener('click', (event) => {
    if (event.target === modal || event.target.closest('[data-close]')) closeModals();
  });
});
document.querySelectorAll('input[name="entrega_tipo"]').forEach((radio) => radio.addEventListener('change', toggleAddress));
$('#order-form').addEventListener('submit', submitOrder);
$('#order-form').addEventListener('input', (event) => event.target.closest('.field')?.classList.remove('invalid'));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    closeModals();
    closeCart();
  }
});

window.addEventListener('scroll', () => {
  $('.store-header').classList.toggle('scrolled', window.scrollY > 10);
}, { passive: true });

if ('IntersectionObserver' in window && !reduceMotion) {
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.15 });
  document.querySelectorAll('.reveal').forEach((element) => observer.observe(element));
} else {
  document.querySelectorAll('.reveal').forEach((element) => element.classList.add('visible'));
}

toggleAddress();
renderCart();
loadProducts();
