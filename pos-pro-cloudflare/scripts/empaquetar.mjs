// Empaqueta public/ dentro de src/assets.gen.js para servirlo desde el Worker.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, relative } from 'node:path';
import { createHash } from 'node:crypto';

const raiz = new URL('..', import.meta.url).pathname;
const pub = join(raiz, 'public');
const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};
const archivos = {};
const recorrer = (dir) => {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) recorrer(p);
    else archivos['/' + relative(pub, p).replaceAll('\\', '/')] = p;
  }
};
recorrer(pub);
const version = createHash('sha256');
for (const r of Object.keys(archivos).sort()) version.update(readFileSync(archivos[r]));
const ver = version.digest('hex').slice(0, 10);
let salida = '// Generado por scripts/empaquetar.mjs — no editar a mano.\nexport const ASSETS = {\n';
for (const [ruta, p] of Object.entries(archivos).sort()) {
  const tipo = TIPOS[extname(p)] || 'application/octet-stream';
  let cuerpo = readFileSync(p, 'utf8').replaceAll('__VERSION__', ver);
  const hash = createHash('sha256').update(cuerpo).digest('hex').slice(0, 16);
  salida += `  ${JSON.stringify(ruta)}: { tipo: ${JSON.stringify(tipo)}, hash: ${JSON.stringify(hash)}, cuerpo: ${JSON.stringify(cuerpo)} },\n`;
}
salida += '};\n';
writeFileSync(join(raiz, 'src/assets.gen.js'), salida);
console.log(`Empaquetados ${Object.keys(archivos).length} archivos (versión ${ver})`);
