// Arranque de la demo: el navegador atiende /api/* con el servidor simulado y se muestra un aviso
// con los usuarios de prueba. Solo entra en la compilación `vite build --mode demo`.
import {
  recibirOperaciones,
  reiniciarDemo,
  responder,
  usarCompartido,
  type OperacionCompartida,
} from './servidor';
import { conectarSupabase, conexionSupabase } from './supabase';

/** Lo mínimo que se usa de la base compartida del visor de Claude (capacidad `db`). */
interface Consulta {
  onSnapshot(
    next: (s: {
      docs: { data(): Record<string, unknown> | undefined }[];
      metadata: { fromCache: boolean };
    }) => void,
    error?: (e: { code: string }) => void,
  ): () => void;
}
interface BaseCompartida {
  collection(
    path: string,
  ): Consulta & { doc(id: string): { set(d: Record<string, unknown>): Promise<void> } };
}

const hoyLocal = () => new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10);

/** Los cambios de usuarios, cuentas, equipos y productos valen todos los días; el resto se guarda por día. */
const coleccion = (op: OperacionCompartida) =>
  /^\/api\/(usuarios|cuentas|recursos|productos)/.test(op.ruta)
    ? 'maestros_ops'
    : `dias/${new Date(op.ts - 5 * 3_600_000).toISOString().slice(0, 10)}/ops`;

/**
 * Intenta usar la base compartida del visor. Devuelve false si no hay (demo abierta fuera de Claude,
 * sin sesión o sin permiso): entonces cada equipo guarda sus datos por separado.
 */
async function conectarCompartida(estado: (texto: string) => void): Promise<boolean> {
  const claude = (window as unknown as { claude?: { use(n: string): Promise<unknown> } }).claude;
  if (!claude?.use) return false;
  estado('Conectando con la base compartida…');
  const db = (await Promise.race([
    claude.use('db').catch(() => null),
    new Promise((r) => setTimeout(() => r(null), 8000)),
  ])) as BaseCompartida | null;
  if (!db) return false;

  usarCompartido(async (op) => {
    await db
      .collection(coleccion(op))
      .doc(op.id)
      .set({ ...op });
  });
  const leer = (docs: { data(): Record<string, unknown> | undefined }[]) =>
    docs.map((d) => d.data() as unknown as OperacionCompartida).filter((o) => o && typeof o.ts === 'number');

  // Primera lectura completa de las dos colecciones antes de mostrar la app (máximo 10 s).
  let pendientes = 2;
  await new Promise<void>((listo) => {
    const tope = setTimeout(listo, 10_000);
    for (const ruta of ['maestros_ops', `dias/${hoyLocal()}/ops`]) {
      let primera = true;
      db.collection(ruta).onSnapshot(
        (s) => {
          if (recibirOperaciones(leer(s.docs))) window.dispatchEvent(new Event('demo:datos'));
          if (primera && !s.metadata.fromCache) {
            primera = false;
            if (--pendientes === 0) {
              clearTimeout(tope);
              listo();
            }
          }
        },
        () => {
          if (primera) {
            primera = false;
            if (--pendientes === 0) {
              clearTimeout(tope);
              listo();
            }
          }
        },
      );
    }
  });
  return true;
}

/** Piloto publicado con Lovable: usa Supabase si la compilación trae su URL y clave. */
async function conectarPiloto(estado: (texto: string) => void): Promise<boolean> {
  const conexion = conexionSupabase();
  if (!conexion) return false;
  estado('Conectando con la base del piloto…');
  try {
    const { iniciales, escribir } = await conectarSupabase(
      conexion,
      ['maestros_ops', `dias/${hoyLocal()}/ops`],
      coleccion,
      (ops) => {
        if (recibirOperaciones(ops)) window.dispatchEvent(new Event('demo:datos'));
      },
    );
    usarCompartido(escribir);
    recibirOperaciones(iniciales);
    return true;
  } catch (e) {
    estado(`No se pudo conectar con la base del piloto: ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
}

export async function iniciarDemo() {
  // Algunos visores bloquean IndexedDB: en ese caso se usa una versión en memoria.
  try {
    await new Promise<void>((ok, falla) => {
      const r = indexedDB.open('prueba-demo');
      r.onsuccess = () => {
        r.result.close();
        ok();
      };
      r.onerror = () => falla(r.error);
    });
  } catch {
    const f = await import('fake-indexeddb');
    Object.assign(globalThis, { indexedDB: f.indexedDB, IDBKeyRange: f.IDBKeyRange });
  }

  // El visor de la demo bloquea los cuadros del navegador; la confirmación de salida se da por aceptada.
  window.confirm = () => true;

  const original = window.fetch.bind(window);
  window.fetch = (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
    return url.startsWith('/api/') ? responder(url, init) : original(entrada, init);
  };

  const raiz = document.getElementById('raiz')!;
  const estado = (texto: string) => {
    raiz.innerHTML = '<p class="cargando"></p>';
    raiz.querySelector('p')!.textContent = texto;
  };
  const piloto = await conectarPiloto(estado);
  const compartida = piloto || (await conectarCompartida(estado));
  raiz.innerHTML = '';

  const aviso = document.createElement('div');
  aviso.className = 'aviso-demo';
  aviso.setAttribute('role', 'note');
  if (compartida) {
    aviso.innerHTML = '<span>Piloto en seco · datos compartidos</span>';
    document.body.prepend(aviso);
    return;
  }
  aviso.innerHTML =
    '<span>Demo · datos ficticios en este equipo</span><button type="button">Reiniciar</button>';
  aviso.querySelector('button')!.addEventListener('click', () => {
    reiniciarDemo();
    try {
      indexedDB.deleteDatabase('transporte-interno');
    } catch {
      /* nada que borrar */
    }
    location.reload();
  });
  document.body.prepend(aviso);
}
