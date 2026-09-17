const store = { products: [], cart: [], category: '' };
const $ = (selector) => document.querySelector(selector);
const money = (value) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(value || 0));

async function request(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || 'No pudimos completar la solicitud');
  return data;
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.style.display = 'block';
  setTimeout(() => { element.style.display = 'none'; }, 3500);
}

async function loadProducts() {
  try {
    store.products = await request('/api/tienda/productos');
    const categories = [...new Set(store.products.map((product) => product.categoria).filter(Boolean))];
    $('#category-list').innerHTML = categories.map((category) => `<button class="category" data-category="${category}">${category}</button>`).join('');
    document.querySelectorAll('.category').forEach((button) => button.addEventListener('click', () => {
      store.category = button.dataset.category;
      document.querySelectorAll('.category').forEach((item) => item.classList.toggle('active', item === button));
      renderProducts();
    }));
    renderProducts();
  } catch (error) {
    $('#products').innerHTML = `<div class="empty">${error.message}</div>`;
  }
}

function renderProducts() {
  const query = ($('#store-search').value || '').toLowerCase();
  const products = store.products.filter((product) => {
    const matchesText = `${product.nombre} ${product.descripcion || ''}`.toLowerCase().includes(query);
    return matchesText && (!store.category || product.categoria === store.category);
  });
  $('#products').innerHTML = products.length ? products.map((product) => `
    <article class="product">
      <div class="product-image">${product.imagen_url ? `<img src="${product.imagen_url}" alt="${product.nombre}">` : '✦'}</div>
      <div class="product-body">
        <span class="product-category">${product.categoria || 'Destacado'}</span>
        <div class="product-name">${product.nombre}</div>
        <small class="muted">${product.descripcion || 'Disponible para entrega local'}</small>
        <div class="product-footer"><span class="product-price">${money(product.precio_venta)}</span><button class="add" data-add="${product.id}">Agregar</button></div>
      </div>
    </article>
  `).join('') : '<div class="empty">No encontramos productos con esa búsqueda.</div>';
  document.querySelectorAll('[data-add]').forEach((button) => button.addEventListener('click', () => addToCart(Number(button.dataset.add))));
}

function addToCart(productId) {
  const product = store.products.find((item) => item.id === productId);
  const line = store.cart.find((item) => item.id === productId);
  if (!product) return;
  if (line) {
    if (line.quantity >= Number(product.stock_actual)) return toast('No hay más existencias disponibles');
    line.quantity += 1;
  } else {
    store.cart.push({ id: product.id, name: product.nombre, price: Number(product.precio_venta), quantity: 1, stock: Number(product.stock_actual) });
  }
  renderCart();
  openCart();
}

function cartTotal() {
  return store.cart.reduce((total, item) => total + item.price * item.quantity, 0);
}

function renderCart() {
  $('#cart-count').textContent = store.cart.reduce((total, item) => total + item.quantity, 0);
  $('#cart-lines').innerHTML = store.cart.length ? store.cart.map((item, index) => `
    <div class="cart-line">
      <div><b>${item.name}</b><small>${money(item.price)} cada uno</small></div>
      <div class="qty"><button data-minus="${index}">−</button><b>${item.quantity}</b><button data-plus="${index}">+</button></div>
    </div>
  `).join('') : '<div class="empty">Tu carrito está vacío.</div>';
  $('#cart-summary').innerHTML = store.cart.length ? `<div class="summary"><div class="summary-row"><span>Subtotal</span><b>${money(cartTotal())}</b></div><div class="summary-row"><span>IVA incluido</span><b>Calculado en el pedido</b></div><div class="total">Total ${money(cartTotal())}</div></div>` : '';
  document.querySelectorAll('[data-minus]').forEach((button) => button.addEventListener('click', () => changeQuantity(Number(button.dataset.minus), -1)));
  document.querySelectorAll('[data-plus]').forEach((button) => button.addEventListener('click', () => changeQuantity(Number(button.dataset.plus), 1)));
  $('#checkout').disabled = !store.cart.length;
}

function changeQuantity(index, amount) {
  const item = store.cart[index];
  item.quantity += amount;
  if (item.quantity <= 0) store.cart.splice(index, 1);
  if (amount > 0 && item.quantity > item.stock) item.quantity = item.stock;
  renderCart();
}

function openCart() {
  $('#cart-drawer').classList.add('open');
  $('#overlay').classList.add('show');
}

function closeCart() {
  $('#cart-drawer').classList.remove('open');
  $('#overlay').classList.remove('show');
}

async function submitOrder(event) {
  event.preventDefault();
  const form = new FormData(event.target);
  const data = Object.fromEntries(form.entries());
  data.items = store.cart.map((item) => ({ producto_id: item.id, cantidad: item.quantity }));
  try {
    const order = await request('/api/tienda/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    $('#order-result').innerHTML = `<div class="summary"><b>Pedido confirmado</b><p class="hint">Tu folio es <strong>${order.folio}</strong>. Te contactaremos para confirmar la entrega.</p></div>`;
    store.cart = [];
    renderCart();
    event.target.reset();
    setTimeout(() => { $('#checkout-modal').classList.add('hidden'); closeCart(); $('#order-result').innerHTML = ''; }, 4500);
  } catch (error) {
    toast(error.message);
  }
}

$('#store-search').addEventListener('input', renderProducts);
$('#open-cart').addEventListener('click', openCart);
$('#close-cart').addEventListener('click', closeCart);
$('#overlay').addEventListener('click', closeCart);
$('#checkout').addEventListener('click', () => { if (store.cart.length) $('#checkout-modal').classList.remove('hidden'); });
document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => $('#checkout-modal').classList.add('hidden')));
$('#order-form').addEventListener('submit', submitOrder);
renderCart();
loadProducts();
