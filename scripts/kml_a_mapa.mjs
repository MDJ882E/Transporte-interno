#!/usr/bin/env node
// Convierte el KML de la red vial de una sede (vías y centroides) en el JSON compacto que usa el mapa
// de la app: node scripts/kml_a_mapa.mjs <archivo.kml> <SEDE> [--excluir=B2-B15,B20] [--preferir=B28,B26,B59:0.85]
// --excluir quita bloques que no mueve el tractor (en Caribe, B2 a B15 son de esquejes y usan otro
// transporte; el B1 ya produce flor). Las rutas a poscosecha del KML no se usan: la app calcula siempre el camino más corto.
// --preferir marca una vía (los puntos que recorre, en orden) para que la app la elija aunque sea un poco
// más larga: el factor multiplica su largo al comparar caminos (0,85 = 15 % de ventaja; más de 1 = evitar).
// Se puede repetir. La salida queda en web/mapas/<SEDE>.json, que está en .gitignore: la cartografía de la finca
// es información de la empresa y este repositorio es público.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const [archivo, sede] = args.filter((a) => !a.startsWith('--'));
const excluir = new Set();
for (const parte of (args.find((a) => a.startsWith('--excluir='))?.slice(10) ?? '').split(',')) {
  const r = parte.trim().match(/^B(\d+)(?:-B?(\d+))?$/i);
  if (!r) continue;
  for (let n = Number(r[1]); n <= Number(r[2] ?? r[1]); n++) excluir.add(`B${n}`);
}
const preferencias = args
  .filter((a) => a.startsWith('--preferir='))
  .map((a) => {
    const [por, factor] = a.slice(11).split(':');
    return { por: por.split(',').map((x) => x.trim().toUpperCase()), factor: Number(factor ?? 0.85) };
  })
  .filter((p) => p.por.length >= 2 && p.factor > 0);
if (!archivo || !sede) {
  console.error('Uso: node scripts/kml_a_mapa.mjs <archivo.kml> <SEDE>');
  process.exit(1);
}
const kml = readFileSync(archivo, 'utf8');
const texto = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, '').trim();
const coordenadas = (s) =>
  s
    .trim()
    .split(/\s+/)
    .map((c) =>
      c
        .split(',')
        .slice(0, 2)
        .map((x) => Math.round(Number(x) * 1e7) / 1e7),
    );

const carpetas = {};
for (const [, nombre, cuerpo] of kml.matchAll(/<Folder>\s*<name>(.*?)<\/name>([\s\S]*?)<\/Folder>/g))
  carpetas[texto(nombre)] = [...cuerpo.matchAll(/<Placemark>([\s\S]*?)<\/Placemark>/g)].map(([, p]) => ({
    nombre: texto(p.match(/<name>([\s\S]*?)<\/name>/)?.[1] ?? ''),
    coords: coordenadas(p.match(/<coordinates>([\s\S]*?)<\/coordinates>/)?.[1] ?? ''),
  }));

const buscar = (patron) => Object.entries(carpetas).find(([n]) => patron.test(n))?.[1] ?? [];
// Código del punto: "B12 - 419 m" o "Ruta Bloque 12 - 419 m" → B12; la poscosecha → POS.
const codigo = (nombre) => {
  const n = nombre
    .replace(/\s*-\s*[\d.,]+\s*m$/i, '')
    .replace(/^Ruta\s+/i, '')
    .trim();
  if (/^p[o]?stcosecha|^poscosecha/i.test(n)) return 'POS';
  const b = n.match(/^(?:Bloque\s*|B)(\d+)$/i);
  return b ? `B${b[1]}` : n;
};

const vias = buscar(/red vial|vías|vias/i)
  .map((p) => p.coords)
  .filter((c) => c.length > 1);
const puntos = {};
for (const p of buscar(/centroide/i)) {
  const c = codigo(p.nombre);
  if (p.coords[0] && !excluir.has(c)) puntos[c] = p.coords[0];
}

if (!vias.length || !puntos.POS) {
  console.error('No encontré la red vial o el punto de la poscosecha en el KML.');
  process.exit(1);
}
const salida = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'mapas', `${sede}.json`);
mkdirSync(dirname(salida), { recursive: true });
for (const p of preferencias)
  for (const c of p.por)
    if (!puntos[c]) console.warn(`Aviso: --preferir nombra ${c}, que no está en el mapa.`);
writeFileSync(
  salida,
  JSON.stringify({ sede, vias, puntos, ...(preferencias.length ? { preferencias } : {}) }),
);
console.log(
  `${salida}: ${vias.length} vías, ${Object.keys(puntos).length} puntos (${excluir.size} bloques excluidos, ${preferencias.length} vías preferidas).`,
);
