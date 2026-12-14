# POS Pro — punto de venta en Cloudflare (Workers + D1)

Punto de venta general para supermercado, minisúper o abarrotes. Corre completo en Cloudflare: un Worker sirve la app y la API, y los datos viven en D1. No hay servidor propio que mantener.

## Qué incluye

**Caja (pantalla de cobro)**
- Lector de código de barras (USB o teclado) y cámara del celular (BarcodeDetector). Multiplicador `3*código`.
- Búsqueda por nombre y verificador de precios (F1).
- Venta a granel por peso o por importe ("dame $30 de plátano").
- Etiquetas de báscula EAN-13 (`20` + PLU + gramos). También se pueden configurar en modo precio.
- Precio de mayoreo automático por cantidad. Promociones: porcentaje por producto, categoría o toda la tienda, y NxM (3x2).
- Descuentos por renglón o generales, con límite por rol. Si se pasa del límite pide autorización de gerente con PIN. El cambio de precio también la pide.
- Pago mixto: efectivo con billetes sugeridos y cambio, tarjeta, transferencia, vales, crédito de la tienda (fiado) y puntos.
- Clientes con puntos de lealtad y límite de crédito.
- **Billetes y monedas:** en el cobro se toca cada billete que entrega el cliente (con los colores de los billetes mexicanos) y el POS muestra el cambio desglosado (p. ej. 1 × $200 · 1 × $100 · 1 × $2).
- **Cotizaciones** con folio, vigencia e impresión. Se cargan después para cobrarlas y quedan marcadas como vendidas.
- **Pantalla para el cliente** en un segundo monitor, con productos, total, ahorro, lo recibido y el cambio.
- Ventas en espera (F6/F7). Ticket térmico de 58/80 mm, envío por WhatsApp y ticket público en `/t/:uid`.
- Atajos de teclado tipo caja de supermercado: F1–F12, flechas, +/−, Supr.
- **Sin internet:** la app abre igual (service worker) y las ventas se guardan en el equipo. Se envían solas al volver la conexión; el `uid` evita duplicados.

**Caja y cortes**
- Varias cajas por tienda, con apertura y fondo inicial. El fondo se puede contar por billetes y monedas con botones + y −.
- Entradas y salidas de efectivo (retiros o sangrías), también con conteo por denominación.
- Corte X (parcial) y corte Z con arqueo por denominación, sobrante o faltante, e historial.

**Ventas:** historial con filtros, detalle, reimpresión, cancelación con motivo y devoluciones parciales. Ambas regresan el inventario y ajustan crédito y puntos.

**Catálogo e inventario**
- Productos con código, SKU y PLU, categorías, proveedores, costo, margen, IVA 16/8/0 y mínimos/máximos.
- Importación y exportación CSV, y etiquetas de anaquel con código de barras.
- Kardex por producto, ajustes, mermas y conteo físico.
- Entradas de mercancía con costo promedio ponderado.
- Pedido sugerido por proveedor.

**Reportes:** ventas, utilidad y margen, ticket promedio y variación contra el periodo anterior. También por día, hora, método de pago, categoría y cajero, más top de productos y clientes, cartera de crédito y exportación CSV.

**Telegram (bot)**
- El administrador conecta su bot de @BotFather en el menú Telegram y cada usuario vincula su chat con un código de un solo uso.
- Alertas al momento: ventas grandes, cancelaciones y devoluciones, cortes con sobrante o faltante y su arqueo, retiros de efectivo, productos que llegan al mínimo, entradas de administradores y bloqueos por intentos fallidos.
- Consultas: `/hoy`, `/ayer`, `/semana`, `/mes`, `/cajas`, `/cajon`, `/ultimas`, `/ticket`, `/precio`, `/stock`, `/top`, `/deudores` y `/faker`. Cada usuario solo ve lo que su rol permite.
- Botones fijos abajo del chat (Hoy, Cajas, Últimas, Stock, Top, Reporte, Datos de prueba, Menú) y palabras sin diagonal: `hoy`, `cajas`, `stock`, `cambiar precio coca 21.50`… Lo que no es comando se busca como producto.
- Operación desde el chat: `/cambiar_precio` (con botón de confirmar, aviso si queda debajo del costo y protección si alguien lo cambió mientras), `/entrada` y `/merma` (mueven el kardex), `/inventario`, `/cliente` y `/reporte hoy|semana|mes|productos` (archivo CSV para Excel). Todo queda en la bitácora con origen «telegram».
- Datos de prueba desde el chat: `/faker clientes 50`, `fake productos 20 json` (sin diagonal también) o `/faker todo` para recibir los 8 tipos. Si no pones tipo, salen botones.
- Resumen del día a la hora configurada (cron cada hora).

**Generador de datos de prueba (faker):** clientes, productos (con EAN-13 válido), ventas, empleados, proveedores, direcciones, usuarios y tarjetas de prueba (marcadores inválidos). Los correos son `@gmail.com` inventados. Se descargan en CSV, JSON o SQL desde la web o desde Telegram; los productos, clientes y proveedores también se pueden cargar a la tienda para practicar. Desde Telegram: `/faker cargar productos 20`.

**Novedades 3.0**
- **Inicio en vivo** (dueños y gerentes entran aquí): meta del día con anillo de avance, ventas acumuladas por hora contra ayer, utilidad bruta y neta, últimas ventas, cajas abiertas con su efectivo, lo más vendido y avisos. Se actualiza cada 30 s.
- **Buscador universal (Ctrl+K)**: páginas, acciones (registrar gasto, etiquetas, tema, pantalla completa…), productos con su ficha, clientes y tickets por folio (`#125`).
- **Centro de avisos** (campana): productos agotados o en mínimo, cajas abiertas más de 14 h, cotizaciones por vencer, clientes pasados de crédito, administradores sin 2FA y Telegram sin vincular.
- **Gastos**: renta, luz, sueldos, etc. por categoría; si se pagan con efectivo de la caja, salen del cajón y el corte cuadra (al cancelar regresan). Los reportes muestran la **utilidad neta**. Desde Telegram: `/gasto 250 gasolina`.
- **Etiquetas de precio** con código de barras (EAN-13, EAN-8 o Code 128) en 3 tamaños, en hoja carta o rollo; atajos para los productos que cambiaron esta semana o toda una categoría.
- **Verificador de precios**: pantalla completa para que el cliente escanee y vea precio, mayoreo y promociones.
- **QR del ticket digital**: impreso en el ticket, en la pantalla del cliente al terminar y con el botón 📱 QR.
- **Pago por transferencia con QR**: configura tu CLABE y se muestra en la caja y en la pantalla del cliente.
- Diseño renovado: animaciones suaves, esqueletos de carga, barra lateral con buscador y campana, y una versión para celular.

**Bot de Telegram 3.1**
- Los resúmenes (`/hoy`, `/ayer`, `/semana`, `/mes`, `/horas`) traen botones para cambiar de periodo o actualizar: **editan el mismo mensaje** en lugar de llenar el chat.
- `/horas`: ventas por hora de hoy contra ayer y cuánto llevabas ayer a esta misma hora. `/meta 15000` pone o muestra la meta del día.
- **Ficha de producto** al buscar (nombre o código de barras): precio, margen, existencia, vendido en 30 días y para cuántos días alcanza, con botones 🏷 precio, 📥 entrada y 🗑 merma. El bot pregunta la cantidad y basta con contestarle.
- `/surtir`: qué comprar y cuánto para dos semanas según lo que vendes (también en Excel).
- `/cortes` (faltantes y sobrantes), `/gastos` (gastos del mes y utilidad neta), `/avisos` (lo mismo que la campana).
- `/abono juan 200` o 💵 en `/deudores`; `/cancelar 125 motivo` o ❌ en el ticket. Ambos piden confirmación y quedan en la bitácora.
- Horas en la zona de la tienda, botón de ticket digital y alertas con botones (Ver ticket, Qué surtir, Últimos cortes).
- Se entiende escrito natural: *cuánto vendí*, *cómo vamos*, *por hora*, *qué surtir*…

**Billetes y monedas 3.2 (cajón en vivo)**
- **Cajón en vivo**: el POS lleva la cuenta de cuántos billetes y monedas hay de cada denominación. Usa el fondo contado, lo que dio cada cliente, el cambio que se le regresó, las entradas, los retiros, los abonos y las devoluciones. Se ve en Caja y cortes, con el botón 🗃 Cajón de la pantalla de cobro y en Telegram con `/cajon`. Trae totales de billetes y monedas, número de piezas y una **precisión**: qué parte del efectivo se registró pieza por pieza y cuánto es estimado.
- **Cambio inteligente**: el desglose del cambio sale de lo que de verdad hay en el cajón. Si no alcanza, avisa qué falta, por ejemplo "faltan 2 monedas de $1". Cada venta guarda qué billetes dio el cliente y qué cambio se entregó (migración `0005_cajon.sql`).
- **Menos monedas**: al cobrar sugiere cuánto pedirle al cliente para que el cambio salga redondo. Por ejemplo, si te da $2 más, le regresas $20 en lugar de 4 piezas.
- **Poco cambio**: avisa cuando quedan menos de 3 piezas de las denominaciones de $1 a $50.
- **Tope de efectivo** (Configuración → Meta, tope de caja y gastos): al pasarlo, la caja sugiere un **retiro de billetes grandes** que deja al menos el fondo, y lo registra con un clic y las piezas ya contadas. También avisa una vez por Telegram.
- **Corte Z con arqueo por denominación**: casilla para ver cuántas piezas debería haber de cada una (sin marcar es conteo a ciegas). Marca en verde o rojo la pieza que sobra o falta, separa billetes y monedas, y acepta las flechas ↑ ↓ para contar. El historial, el corte impreso y la alerta de Telegram comparan lo contado contra lo estimado.
- Monedas con su metal: la de $10 es bimetálica, las de $5, $2 y $1 son de acero y los centavos son dorados. La tabla de movimientos muestra las piezas de cada entrada o retiro.

**Panel y gráficos 3.3**
- **Billetes y monedas ilustrados**: cada denominación tiene su propio dibujo (SVG original, estilizado, no copia de billetes reales) con color, figura y brillo. Se ven en el cobro, el cambio, el corte Z, el arqueo y el cajón.
- **Cajón en pilas**: cada denominación se dibuja como una pila que crece con las piezas, con barra de billetes contra monedas.
- **Inicio renovado**: encabezado con reloj en vivo, anillo de la meta, tarjetas con mini-gráfica de 7 días, ventas por hora (barras + acumulado contra ayer, con detalle al pasar el dedo o el mouse), dona de formas de pago, últimos 7 días, lo más vendido con medallas, cajas abiertas con su efectivo en billetes y monedas, y confeti cuando llegas a la meta.
- **Números que cuentan**: los totales suben animados y al refrescar parten del valor anterior. Si el equipo tiene activado «reducir movimiento», no hay animaciones.

**Modo oscuro:** en Mi cuenta → Tema (claro, oscuro o automático según el sistema), por equipo.

**Administración**
- Usuarios con roles (admin, gerente, cajero), contraseña y PIN rápido.
- Configuración de tienda y ticket, bitácora de auditoría y respaldo completo en JSON.
- Tamaño de pantalla por equipo (compacto, normal, grande o extra grande) en «Mi cuenta».

**Simulación de compras** (Configuración → 🎲 Simulación de compras, o `/simulacion` en Telegram)
- Un cron cada 5 minutos crea ventas de prueba en esta tienda y órdenes en el restaurante (base `pos-restaurante-db`, enlazada como `REST_DB`) a intervalos al azar (15–40 min por defecto, un poco más seguido de 13 a 16 h y de 19 a 21 h), solo dentro del horario configurado (9 a 22 h).
- Quedan marcadas (`ventas.simulada`, `ordenes.simulada`, 🧪), las firma el usuario `simulador` (desactivado, sin contraseña válida) y no entran a ninguna caja, así que no descuadran cortes ni el cajón.
- Las órdenes simuladas del restaurante avanzan solas por la cocina (nueva → preparando → lista → entregada) y aparecen en la pantalla de pedidos.
- Telegram junta las compras en un solo mensaje como máximo cada 60 min (configurable). `/simulacion on|off|ya|borrar`.
- «Borrar compras simuladas» elimina todas las de las dos tiendas, regresa la existencia y no toca las ventas reales.

## Seguridad
- Contraseñas y PIN con PBKDF2-SHA256 (100,000 iteraciones). Sesión firmada con HMAC en una cookie `HttpOnly; Secure; SameSite=Strict`.
- Bloqueo tras 5 intentos fallidos durante 15 minutos, por usuario y por IP.
- Cabecera `X-POS` obligatoria en escrituras (anti-CSRF). CSP estricta sin recursos externos, HSTS y `X-Frame-Options`.
- El servidor recalcula todos los precios y totales: el navegador nunca decide cuánto se cobra.
- Instalación protegida con `SETUP_TOKEN`, un secreto del Worker. Sin ese código nadie puede reclamar la tienda antes que el dueño.
- Verificación en dos pasos (TOTP, compatible con Google Authenticator, Microsoft Authenticator y Authy) desde «Mi cuenta». Aplica también al acceso con PIN y no acepta repetir un código ya usado. Si alguien pierde el celular, un administrador puede quitársela desde Usuarios.
- «Cerrar sesión en todos los demás equipos» desde «Mi cuenta».
- `robots.txt` con `Disallow: /` y `X-Robots-Tag: noindex`, para que el POS no aparezca en buscadores.
- En Cloudflare (WAF) hay dos reglas para `tienda.jsemanper.win`:
  1. Se bloquean herramientas automatizadas (curl, python, sqlmap, nikto, etc.).
  2. Las visitas desde fuera de México pasan el reto de Cloudflare. Quedan fuera del reto los tickets públicos (`/t/`), los archivos estáticos y `/api/salud`, que usa el monitor.

## Desarrollo local
```bash
npm install
npx wrangler d1 migrations apply pos-pro-db --local
npm run dev            # empaqueta public/ y arranca en http://localhost:8787
```

## Publicar
```bash
npx wrangler d1 migrations apply pos-pro-db --remote
npx wrangler secret put SETUP_TOKEN    # código de instalación de un solo uso
npm run deploy
```
`public/` se empaqueta dentro del Worker (`src/assets.gen.js`) con `scripts/empaquetar.mjs`.
