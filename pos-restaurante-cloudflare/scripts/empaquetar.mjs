// Empaqueta public/ dentro de functions/_shared/assets.gen.js para que la
// Function sirva el sitio completo (HTML, JS y CSS) sin subir archivos
// estáticos aparte. Ejecútalo antes de `wrangler pages dev` o de publicar.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";

const RAIZ = new URL("..", import.meta.url).pathname;
const PUBLICO = join(RAIZ, "public");
const TIPOS = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".txt": "text/plain; charset=utf-8",
};
const BINARIOS = new Set([".webp", ".png", ".jpg"]);

/** Lista los archivos de public/ (incluidas subcarpetas como img/). */
function archivos(dir, prefijo = "") {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((e) =>
    e.isDirectory() ? archivos(join(dir, e.name), `${prefijo}${e.name}/`) : [`${prefijo}${e.name}`]);
}

const activos = {};
for (const nombre of archivos(PUBLICO)) {
  const ext = extname(nombre);
  const tipo = TIPOS[ext];
  if (!tipo) continue;
  const bytes = readFileSync(join(PUBLICO, nombre));
  const etag = `"${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}"`;
  activos[`/${nombre}`] = BINARIOS.has(ext)
    ? { tipo, etag, b64: bytes.toString("base64") }
    : { tipo, etag, cuerpo: bytes.toString("utf8") };
}
activos["/"] = activos["/index.html"];

writeFileSync(
  join(RAIZ, "functions/_shared/assets.gen.js"),
  `// Generado por scripts/empaquetar.mjs: no lo edites a mano.\nexport const ACTIVOS = ${JSON.stringify(activos)};\n`,
);
console.log(`Empaquetados ${Object.keys(activos).length - 1} archivos.`);
