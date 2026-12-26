// Base compartida del piloto en seco publicado con Lovable: el registro de operaciones de la demo se
// guarda en la tabla `ops` de Supabase (ver supabase/migrations) y cada equipo recibe las de los demás
// en tiempo real. Es el mismo esquema que usa la demo de Claude con su base `db`.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { OperacionCompartida } from './servidor';

export interface ConexionSupabase {
  url: string;
  clave: string;
}

/** URL y clave pública del proyecto, si la compilación las trae (Lovable Cloud las define solo). */
export function conexionSupabase(): ConexionSupabase | null {
  const env = import.meta.env;
  const url = env.VITE_SUPABASE_URL as string | undefined;
  const clave = (env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_ANON_KEY) as string | undefined;
  return url && clave ? { url, clave } : null;
}

interface Fila {
  id: string;
  coleccion: string;
  op: OperacionCompartida;
}

const POR_PAGINA = 1000;

/** Lee todas las operaciones de las colecciones dadas, en páginas (Supabase entrega máximo 1.000). */
export async function leerOperaciones(
  db: SupabaseClient,
  colecciones: string[],
): Promise<OperacionCompartida[]> {
  const fuera: OperacionCompartida[] = [];
  for (let desde = 0; ; desde += POR_PAGINA) {
    const { data, error } = await db
      .from('ops')
      .select('id, coleccion, op')
      .in('coleccion', colecciones)
      .order('ts', { ascending: true })
      .order('id', { ascending: true })
      .range(desde, desde + POR_PAGINA - 1);
    if (error) throw new Error(error.message);
    const filas = (data ?? []) as Fila[];
    for (const f of filas) if (f.op && typeof f.op.ts === 'number') fuera.push(f.op);
    if (filas.length < POR_PAGINA) return fuera;
  }
}

/**
 * Conecta la demo a Supabase. `alRecibir` se llama con las operaciones nuevas de otros equipos.
 * Devuelve la función que guarda una operación propia, o lanza un error si la base no responde.
 */
export async function conectarSupabase(
  conexion: ConexionSupabase,
  colecciones: string[],
  coleccionDe: (op: OperacionCompartida) => string,
  alRecibir: (ops: OperacionCompartida[]) => void,
): Promise<{ iniciales: OperacionCompartida[]; escribir: (op: OperacionCompartida) => Promise<void> }> {
  const { createClient } = await import('@supabase/supabase-js');
  const db = createClient(conexion.url, conexion.clave, {
    auth: { persistSession: true, storageKey: 'transporte-piloto-sesion' },
  });
  // La base solo deja leer a sesiones autenticadas: cada equipo abre una sesión anónima de Supabase
  // (se guarda en el equipo y se reutiliza). El rol de la persona sigue siendo el de su documento y PIN.
  const { data: sesion } = await db.auth.getSession();
  if (!sesion.session) {
    const { error } = await db.auth.signInAnonymously();
    if (error) throw new Error(`no se pudo abrir la sesión anónima (${error.message})`);
  }

  // Primero la suscripción, luego la lectura: así no se pierde nada de lo que llegue entre las dos.
  const quiero = new Set(colecciones);
  db.channel('ops')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ops' }, (cambio) => {
      const f = cambio.new as Fila;
      if (quiero.has(f.coleccion) && f.op && typeof f.op.ts === 'number') alRecibir([f.op]);
    })
    .subscribe();

  const iniciales = await leerOperaciones(db, colecciones);
  // Respaldo por si el tiempo real se cae (red del campo, permisos): relee todo cada 15 s.
  setInterval(() => {
    leerOperaciones(db, colecciones).then(alRecibir, () => {
      /* sin señal: se intenta en la siguiente vuelta */
    });
  }, 15_000);
  return {
    iniciales,
    escribir: async (op) => {
      const { error } = await db
        .from('ops')
        .upsert(
          { id: op.id, coleccion: coleccionDe(op), ts: op.ts, op },
          { onConflict: 'id', ignoreDuplicates: true },
        );
      if (error) throw new Error(error.message);
    },
  };
}
