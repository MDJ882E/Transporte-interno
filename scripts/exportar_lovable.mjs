// Copia la app del piloto en seco a un repositorio de Lovable (plantilla TanStack Start). Uso:
//   node scripts/exportar_lovable.mjs <repo-lovable> [--con-mapas]
// Escribe solo app/, shared/ y api-src/ y suma las dependencias que falten en package.json. La ruta
// src/routes/index.tsx (que monta la app) y vite.config.ts se ajustaron una vez a mano en ese repositorio.
// --con-mapas copia web/mapas (cartografía y parámetros reales, fuera de este repositorio público): úselo
// solo si el repositorio de Lovable es privado. La tabla de Supabase la crea Lovable (ver
// supabase/migrations/20261226000000_ops_piloto.sql aquí), no este script.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [destinoArg, ...resto] = process.argv.slice(2);
if (!destinoArg || !existsSync(join(resolve(destinoArg), 'package.json'))) {
  console.error('Uso: node scripts/exportar_lovable.mjs <repo-lovable> [--con-mapas]');
  process.exit(1);
}
const destino = resolve(destinoArg);
const conMapas = resto.includes('--con-mapas');

for (const p of ['app', 'shared', 'api-src']) rmSync(join(destino, p), { recursive: true, force: true });

const web = join(raiz, 'web');
cpSync(join(web, 'src'), join(destino, 'app/src'), {
  recursive: true,
  filter: (p) => !p.endsWith(join('src', 'main.tsx')),
});
cpSync(join(web, 'public/icono.svg'), join(destino, 'public/icono.svg'));
if (conMapas && existsSync(join(web, 'mapas')))
  cpSync(join(web, 'mapas'), join(destino, 'app/mapas'), { recursive: true });
else mkdirSync(join(destino, 'app/mapas'), { recursive: true });
cpSync(join(raiz, 'shared/src'), join(destino, 'shared/src'), { recursive: true });
// El servidor simulado reutiliza dos módulos puros de la API (indicadores y emparejamiento).
mkdirSync(join(destino, 'api-src'), { recursive: true });
for (const m of ['indicadores.ts', 'emparejar.ts'])
  cpSync(join(raiz, 'api/src', m), join(destino, 'api-src', m));
const servidor = join(destino, 'app/src/demo/servidor.ts');
writeFileSync(
  servidor,
  readFileSync(servidor, 'utf8').replaceAll("'../../../api/src/", "'../../../api-src/"),
);

// Arranque para la ruta de TanStack: monta la app en un elemento ya pintado por la plantilla.
writeFileSync(
  join(destino, 'app/src/arranque.tsx'),
  `// Generado por scripts/exportar_lovable.mjs (repositorio Transporte-interno): no editar aquí.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { iniciarDemo } from './demo/iniciar';
import './estilos.css';

let montada = false;

/** Arranca el servidor simulado (datos en Supabase) y monta la app en #raiz. */
export async function montarApp() {
  if (montada) return;
  montada = true;
  await iniciarDemo();
  createRoot(document.getElementById('raiz')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
`,
);

// Dependencias de la app que la plantilla no trae.
const pkgWeb = JSON.parse(readFileSync(join(web, 'package.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(destino, 'package.json'), 'utf8'));
const faltan = [];
for (const [n, v] of Object.entries({
  ...pkgWeb.dependencies,
  'fake-indexeddb': pkgWeb.devDependencies['fake-indexeddb'],
}))
  if (!pkg.dependencies?.[n]) ((pkg.dependencies[n] = v), faltan.push(n));
for (const n of ['@types/leaflet'])
  if (!pkg.devDependencies?.[n]) ((pkg.devDependencies[n] = pkgWeb.devDependencies[n]), faltan.push(n));
writeFileSync(join(destino, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
console.log(
  `Exportado en ${destino}${conMapas ? ' (con mapas)' : ' (sin mapas)'}.` +
    (faltan.length ? ` Dependencias nuevas: ${faltan.join(', ')} (correr bun install).` : ''),
);
