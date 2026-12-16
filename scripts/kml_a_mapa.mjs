#!/usr/bin/env node
// Convierte el KML de la red vial de una sede (vías, rutas a poscosecha y centroides) en el JSON
// compacto que usa el mapa de la app: node scripts/kml_a_mapa.mjs <archivo.kml> <SEDE>
// La salida queda en web/mapas/<SEDE>.json, que está en .gitignore: la cartografía de la finca
// es información de la empresa y este repositorio es público.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [archivo, sede] = process.argv.slice(2);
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
for (const p of buscar(/centroide/i)) if (p.coords[0]) puntos[codigo(p.nombre)] = p.coords[0];
const rutas = {};
for (const p of buscar(/rutas?/i)) if (p.coords.length > 1) rutas[codigo(p.nombre)] = p.coords;

if (!vias.length || !puntos.POS) {
  console.error('No encontré la red vial o el punto de la poscosecha en el KML.');
  process.exit(1);
}
const salida = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'mapas', `${sede}.json`);
mkdirSync(dirname(salida), { recursive: true });
writeFileSync(salida, JSON.stringify({ sede, vias, puntos, rutas }));
console.log(
  `${salida}: ${vias.length} vías, ${Object.keys(puntos).length} puntos, ${Object.keys(rutas).length} rutas oficiales.`,
);
