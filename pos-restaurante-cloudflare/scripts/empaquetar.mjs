// Empaqueta public/ dentro de functions/_shared/assets.gen.js para que la
// Function sirva el sitio completo (HTML, JS y CSS) sin subir archivos
// estáticos aparte. Ejecútalo antes de `wrangler pages dev` o de publicar.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { transform } from "esbuild";

// Lo que se sirve va minificado: sin comentarios y con nombres internos
// revueltos, para que el código fuente de public/ quede legible pero lo
// publicado no se lea como una lista. Las cadenas de texto no se tocan.
async function comprimir(texto, ext) {
  try {
    if (ext === ".js") return (await transform(texto, { loader: "js", minify: true, legalComments: "none", charset: "utf8", target: "es2019" })).code;
    if (ext === ".css") return (await transform(texto, { loader: "css", minify: true, legalComments: "none", charset: "utf8" })).code;
  } catch { return texto; }
  if (ext === ".html") return texto.replace(/<!--[\s\S]*?-->/g, "").replace(/\n\s*\n/g, "\n").trim() + "\n";
  return texto;
}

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
  if (BINARIOS.has(ext)) {
    const etag = `"${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}"`;
    activos[`/${nombre}`] = { tipo, etag, b64: bytes.toString("base64") };
    continue;
  }
  const cuerpo = await comprimir(bytes.toString("utf8"), ext);
  const etag = `"${createHash("sha256").update(cuerpo).digest("hex").slice(0, 16)}"`;
  activos[`/${nombre}`] = { tipo, etag, cuerpo };
}
activos["/"] = activos["/index.html"];

writeFileSync(
  join(RAIZ, "functions/_shared/assets.gen.js"),
  `// Generado por scripts/empaquetar.mjs: no lo edites a mano.\nexport const ACTIVOS = ${JSON.stringify(activos)};\n`,
);
console.log(`Empaquetados ${Object.keys(activos).length - 1} archivos.`);
