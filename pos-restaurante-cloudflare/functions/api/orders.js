import { requireSession } from "../_shared/auth.js";
import { json, readJson } from "../_shared/http.js";

const ORIGINS = new Set(["Mostrador", "Teléfono", "DoorDash", "Uber Eats"]);
const PAYMENT_METHODS = new Set(["Efectivo", "Tarjeta", "Transferencia", "Plataforma"]);
const ESTADOS = new Set(["pendiente", "completado", "cancelado"]);

function invalid(message) {
  return json({ error: message }, 400);
}

export async function onRequestGet({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para consultar las órdenes." }, 401);
  }

  const url = new URL(request.url);
  let limite = Number(url.searchParams.get("limite") || 30);
  let offset = Number(url.searchParams.get("offset") || 0);
  if (!Number.isFinite(limite) || limite < 1 || limite > 100) limite = 30;
  if (!Number.isFinite(offset) || offset < 0) offset = 0;
  const estado = url.searchParams.get("estado");
  const filtroEstado = ESTADOS.has(estado) ? estado : null;

  try {
    const result = await env.DB.prepare(
      filtroEstado
        ? `SELECT id, fecha, total, cliente_nombre, cliente_telefono, origen, metodo_pago, estado
           FROM ordenes
           WHERE estado = ?
           ORDER BY fecha DESC
           LIMIT ? OFFSET ?`
        : `SELECT id, fecha, total, cliente_nombre, cliente_telefono, origen, metodo_pago, estado
           FROM ordenes
           ORDER BY fecha DESC
           LIMIT ? OFFSET ?`,
    )
      .bind(...(filtroEstado ? [filtroEstado, limite, offset] : [limite, offset]))
      .all();
    return json({ ordenes: result.results });
  } catch (error) {
    console.error("No fue posible consultar las órdenes recientes.", error);
    return json({ error: "No se pudieron consultar las órdenes." }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión antes de cobrar." }, 401);
  }

  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) {
      return invalid("El contenido de la orden no es válido.");
    }
    console.error("No fue posible leer la orden.", error);
    return json({ error: "No se pudo leer la orden." }, 500);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return invalid("El contenido de la orden no es válido.");
  }

  const nombre = typeof body.cliente_nombre === "string" ? body.cliente_nombre.trim() : "";
  const telefono = typeof body.cliente_telefono === "string" ? body.cliente_telefono.trim() : "";
  const correo = typeof body.cliente_correo === "string" ? body.cliente_correo.trim() : "";
  const direccion = typeof body.cliente_direccion === "string" ? body.cliente_direccion.trim() : "";
  if (nombre.length < 2 || nombre.length > 100) return invalid("Escribe el nombre del cliente.");
  if (!/^\+?[0-9 ()-]{7,20}$/u.test(telefono)) return invalid("El teléfono no tiene un formato válido.");
  if (correo && (correo.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(correo))) {
    return invalid("El correo no tiene un formato válido.");
  }
  if (direccion.length > 200) return invalid("La dirección es demasiado larga.");
  if (!ORIGINS.has(body.origen)) return invalid("Selecciona un origen de pedido válido.");
  if (!PAYMENT_METHODS.has(body.metodo_pago)) return invalid("Selecciona un método de pago válido.");
  if (!Array.isArray(body.productos) || body.productos.length < 1 || body.productos.length > 40) {
    return invalid("La orden debe contener entre 1 y 40 productos.");
  }

  try {
    const lineas = [];
    for (const item of body.productos) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return invalid("Uno de los productos de la orden no es válido.");
      }
      const productoId = Number(item.producto_id);
      const cantidad = Number(item.cantidad);
      if (!Number.isSafeInteger(productoId) || productoId < 1) return invalid("Producto inválido.");
      if (!Number.isSafeInteger(cantidad) || cantidad < 1 || cantidad > 50) {
        return invalid("La cantidad debe ser de 1 a 50 por producto.");
      }
      if (!Array.isArray(item.modificadores) || item.modificadores.length > 12) {
        return invalid("Los modificadores seleccionados no son válidos.");
      }

      const producto = await env.DB.prepare(
        `SELECT id, nombre, precio, modificadores_disponibles
         FROM productos
         WHERE id = ? AND activo = 1`,
      ).bind(productoId).first();
      if (!producto) return invalid("Uno de los productos ya no está disponible.");

      const disponibles = JSON.parse(producto.modificadores_disponibles);
      if (!Array.isArray(disponibles)) {
        console.error(`Los modificadores del producto ${producto.id} no son una lista.`);
        return json({ error: "La configuración de un producto no es válida." }, 500);
      }
      const seleccionados = [...new Set(item.modificadores)];
      if (
        seleccionados.some(
          (modificador) =>
            typeof modificador !== "string" || !disponibles.includes(modificador),
        )
      ) {
        return invalid(`Los modificadores de ${producto.nombre} no son válidos.`);
      }

      const precioCentavos = Math.round(Number(producto.precio) * 100);
      if (!Number.isSafeInteger(precioCentavos) || precioCentavos < 0 || precioCentavos > 100_000_000) {
        console.error(`El precio del producto ${producto.id} no es válido.`);
        return json({ error: "La configuración de un producto no es válida." }, 500);
      }
      lineas.push({
        id: producto.id,
        nombre: producto.nombre,
        cantidad,
        modificadores: seleccionados,
        precioCentavos,
        subtotalCentavos: precioCentavos * cantidad,
      });
    }

    const subtotalCentavos = lineas.reduce((total, linea) => total + linea.subtotalCentavos, 0);
    if (!Number.isSafeInteger(subtotalCentavos)) {
      return invalid("El importe total excede el límite permitido.");
    }
    const iva = Number(env.IVA_RATE ?? "0.16");
    if (!Number.isFinite(iva) || iva < 0 || iva > 0.25) {
      console.error("IVA_RATE debe ser un número entre 0 y 0.25.");
      return json({ error: "La configuración de impuestos no es válida." }, 500);
    }

    const impuestoCentavos = Math.round(subtotalCentavos * iva);
    const totalCentavos = subtotalCentavos + impuestoCentavos;
    const id = crypto.randomUUID();
    const fecha = new Date().toISOString();
    const codigoRecogida = id.slice(0, 6).toUpperCase();

    const statements = [
      env.DB.prepare(
        `INSERT INTO ordenes (
           id, fecha, enviado_en, subtotal, impuesto, total, cliente_nombre,
           cliente_telefono, cliente_correo, cliente_direccion, origen, metodo_pago, estado, codigo_recogida
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completado', ?)`,
      ).bind(
        id,
        fecha,
        fecha,
        subtotalCentavos / 100,
        impuestoCentavos / 100,
        totalCentavos / 100,
        nombre,
        telefono,
        correo || null,
        direccion || null,
        body.origen,
        body.metodo_pago,
        codigoRecogida,
      ),
      ...lineas.map((linea) =>
        env.DB.prepare(
          `INSERT INTO detalle_orden (
             orden_id, producto_id, nombre_producto, cantidad, precio_unitario,
             subtotal, modificadores_seleccionados
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          id,
          linea.id,
          linea.nombre,
          linea.cantidad,
          linea.precioCentavos / 100,
          linea.subtotalCentavos / 100,
          JSON.stringify(linea.modificadores),
        ),
      ),
      env.DB.prepare(
        `INSERT INTO clientes (nombre, telefono, correo, direccion, primera_compra, ultima_compra, pedidos_total, gastado_total)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(telefono) DO UPDATE SET
           nombre = excluded.nombre,
           correo = COALESCE(NULLIF(excluded.correo, ''), clientes.correo),
           direccion = COALESCE(NULLIF(excluded.direccion, ''), clientes.direccion),
           ultima_compra = excluded.ultima_compra,
           pedidos_total = pedidos_total + 1,
           gastado_total = gastado_total + excluded.gastado_total`,
      ).bind(nombre, telefono, correo || null, direccion || null, fecha, fecha, totalCentavos / 100),
    ];

    await env.DB.batch(statements);

    return json(
      {
        orden: {
          id,
          fecha,
          enviado_en: fecha,
          subtotal: subtotalCentavos / 100,
          impuesto: impuestoCentavos / 100,
          total: totalCentavos / 100,
          cliente_nombre: nombre,
          cliente_telefono: telefono,
          cliente_correo: correo || null,
          cliente_direccion: direccion || null,
          origen: body.origen,
          metodo_pago: body.metodo_pago,
          codigo_recogida: codigoRecogida,
          productos: lineas.map((linea) => ({
            producto_id: linea.id,
            nombre: linea.nombre,
            cantidad: linea.cantidad,
            precio_unitario: linea.precioCentavos / 100,
            subtotal: linea.subtotalCentavos / 100,
            modificadores: linea.modificadores,
          })),
        },
      },
      201,
    );
  } catch (error) {
    console.error("No fue posible registrar la orden.", error);
    return json({ error: "No se pudo registrar la orden. No se completó el cobro." }, 500);
  }
}
