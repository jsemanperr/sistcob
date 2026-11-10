// Validación compartida por POST /api/productos y PUT /api/productos/{id}.

function parseModificadores(valor) {
  if (!Array.isArray(valor)) return null;
  if (valor.length > 12) return null;
  const limpios = [];
  for (const item of valor) {
    if (typeof item !== "string") return null;
    const texto = item.trim();
    if (!texto || texto.length > 60) return null;
    limpios.push(texto);
  }
  return [...new Set(limpios)];
}

// Devuelve { error } o { producto } con los datos normalizados.
export function validarProducto(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "El contenido del producto no es válido." };
  }
  const nombre = typeof body.nombre === "string" ? body.nombre.trim() : "";
  const categoria = typeof body.categoria === "string" ? body.categoria.trim() : "";
  const precioNumero = typeof body.precio === "number" ? body.precio : Number(body.precio);
  const modificadores = parseModificadores(body.modificadores ?? []);

  if (nombre.length < 2 || nombre.length > 100) {
    return { error: "Escribe un nombre válido (2-100 caracteres)." };
  }
  if (categoria.length < 2 || categoria.length > 60) {
    return { error: "Escribe una categoría válida (2-60 caracteres)." };
  }
  if (body.precio === "" || body.precio === null || !Number.isFinite(precioNumero) || precioNumero < 0 || precioNumero > 100_000) {
    return { error: "El precio debe ser un número entre 0 y 100,000." };
  }
  if (!modificadores) {
    return { error: "Los modificadores no son válidos (máximo 12, de hasta 60 caracteres)." };
  }
  if (body.activo !== undefined && typeof body.activo !== "boolean") {
    return { error: "El estado del producto no es válido." };
  }

  return {
    producto: {
      nombre,
      categoria,
      // Precio redondeado a centavos.
      precio: Math.round(precioNumero * 100) / 100,
      modificadores,
      activo: body.activo !== false,
    },
  };
}

export function parseProductoId(value) {
  if (!/^[1-9][0-9]{0,9}$/u.test(String(value))) return null;
  return Number(value);
}
