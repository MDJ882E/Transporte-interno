// Arma una carpeta lista para un proyecto de Lovable (Vite + React + Supabase) con la app del piloto en
// seco: la interfaz de web/, el dominio de shared/ y la migración de Supabase. Uso:
//   node scripts/exportar_lovable.mjs <carpeta-destino> [--con-mapas]
// --con-mapas copia web/mapas (cartografía y parámetros reales, fuera de este repositorio): úselo solo
// si el repositorio de Lovable es privado.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [destinoArg, ...resto] = process.argv.slice(2);
if (!destinoArg) {
  console.error('Uso: node scripts/exportar_lovable.mjs <carpeta-destino> [--con-mapas]');
  process.exit(1);
}
const destino = resolve(destinoArg);
const conMapas = resto.includes('--con-mapas');

// Se reemplaza solo lo que genera este script; .git, .env y lo propio de Lovable se conservan.
for (const p of [
  'src',
  'shared',
  'api-src',
  'public',
  'test',
  'mapas',
  'supabase/migrations/20261226000000_ops_piloto.sql',
])
  rmSync(join(destino, p), { recursive: true, force: true });
mkdirSync(destino, { recursive: true });

const web = join(raiz, 'web');
for (const p of ['src', 'public', 'test', 'index.html'])
  cpSync(join(web, p), join(destino, p), { recursive: true });
cpSync(join(raiz, 'shared/src'), join(destino, 'shared/src'), { recursive: true });
// El servidor simulado reutiliza dos módulos puros de la API (indicadores y emparejamiento).
mkdirSync(join(destino, 'api-src'), { recursive: true });
for (const m of ['indicadores.ts', 'emparejar.ts'])
  cpSync(join(raiz, 'api/src', m), join(destino, 'api-src', m));
const servidor = join(destino, 'src/demo/servidor.ts');
writeFileSync(servidor, readFileSync(servidor, 'utf8').replaceAll("'../../../api/src/", "'../../api-src/"));
mkdirSync(join(destino, 'supabase/migrations'), { recursive: true });
cpSync(
  join(raiz, 'supabase/migrations/20261226000000_ops_piloto.sql'),
  join(destino, 'supabase/migrations/20261226000000_ops_piloto.sql'),
);
if (conMapas && existsSync(join(web, 'mapas')))
  cpSync(join(web, 'mapas'), join(destino, 'mapas'), { recursive: true });
else mkdirSync(join(destino, 'mapas'), { recursive: true });

const pkgWeb = JSON.parse(readFileSync(join(web, 'package.json'), 'utf8'));
writeFileSync(
  join(destino, 'package.json'),
  JSON.stringify(
    {
      name: 'transporte-interno-piloto',
      private: true,
      type: 'module',
      scripts: {
        dev: 'vite',
        build: 'vite build',
        'build:dev': 'vite build --mode development',
        preview: 'vite preview',
        typecheck: 'tsc -p tsconfig.json --noEmit',
        test: 'vitest run',
      },
      dependencies: pkgWeb.dependencies,
      devDependencies: { ...pkgWeb.devDependencies, '@types/node': '^22', typescript: '~5.9.3' },
    },
    null,
    2,
  ) + '\n',
);

writeFileSync(
  join(destino, 'tsconfig.json'),
  JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        strict: true,
        noUncheckedIndexedAccess: true,
        skipLibCheck: true,
        isolatedModules: true,
        resolveJsonModule: true,
        noEmit: true,
        baseUrl: '.',
        paths: { '@shared/*': ['./shared/src/*'] },
        lib: ['ES2023', 'DOM', 'DOM.Iterable', 'WebWorker'],
        jsx: 'react-jsx',
        types: ['vite/client', 'vite-plugin-pwa/client', 'node'],
      },
      include: ['src', 'test', 'shared/src', 'api-src', 'vite.config.ts'],
    },
    null,
    2,
  ) + '\n',
);

writeFileSync(
  join(destino, 'vite.config.ts'),
  `// Generado por scripts/exportar_lovable.mjs: no editar aquí, sino en el repositorio de origen.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // Piloto en seco: la app atiende /api/* en el navegador y guarda los datos en Supabase.
  define: { 'import.meta.env.VITE_PILOTO': JSON.stringify('1') },
  resolve: { alias: { '@shared': fileURLToPath(new URL('./shared/src', import.meta.url)) } },
  // Sin service worker en el piloto; el plugin queda solo para que resuelva su módulo virtual.
  plugins: [react(), VitePWA({ disable: true })],
  server: { host: '::', port: 8080 },
});
`,
);

writeFileSync(
  join(destino, 'LEEME_PILOTO.md'),
  `# Transporte interno · piloto en seco

Generado desde el repositorio de la app con \`scripts/exportar_lovable.mjs\`. Los cambios de la app se
hacen allá y se vuelven a exportar; lo que se edite aquí se pierde en la siguiente exportación.

- Base de datos: Supabase, tabla \`ops\` (\`supabase/migrations\`). Las variables
  \`VITE_SUPABASE_URL\` y \`VITE_SUPABASE_PUBLISHABLE_KEY\` las pone Lovable Cloud.
- Ingreso: número de documento y PIN. Los usuarios iniciales tienen PIN 1234; el administrador
  debe cambiarlos en Administración antes de entregar los celulares.
- Seguridad: es un piloto en seco. Quien tenga el enlace puede leer las operaciones guardadas.
  No registre datos personales reales.
`,
);
console.log(
  `Exportado en ${destino}${conMapas ? ' (con mapas)' : ' (sin mapas: la demo usa datos ficticios)'}`,
);
