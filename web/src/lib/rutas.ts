// Rutas asignadas por el jefe de sede a un tractorista: bloques en orden con los baldes esperados.
// Por ahora solo existen en la demo (piloto en seco de Caribe); la API real las tendrá con el
// planificador de transporte (ver plans/ en la rama de planificación).
import { SIMULADO } from './modo';

export const RUTAS_DISPONIBLES = SIMULADO;

export interface ParadaRuta {
  bloque_id: number;
  bloque: string;
  /** Código del punto en el mapa de la sede (B12). */
  codigo?: string;
  baldes_plan: number;
  viaje_id: string | null;
  llegada: string | null;
  salida: string | null;
  baldes_real: number | null;
}

export interface Ruta {
  id: string;
  sede_id: string;
  transportador_id: number;
  transportador: string;
  recurso_id: number | null;
  recurso: string | null;
  capacidad: number | null;
  hora_plan: string;
  destino: string;
  destino_codigo?: string;
  paradas: ParadaRuta[];
  estado: 'programada' | 'en_curso' | 'completada' | 'cancelada';
  llegada_poscosecha: string | null;
  fin_descargue: string | null;
  nota: string | null;
}

export const ESTADO_RUTA: Record<Ruta['estado'], { texto: string; clase: string }> = {
  programada: { texto: 'Programada', clase: '' },
  en_curso: { texto: 'En curso', clase: 'activo' },
  completada: { texto: 'Completada', clase: 'activo' },
  cancelada: { texto: 'Cancelada', clase: 'tarde' },
};

export type AccionRuta = 'llegada_bloque' | 'salida_bloque' | 'llegada_poscosecha' | 'fin_descargue';

/** Lo siguiente que debe registrar el tractorista en su ruta, o null si terminó. */
export function siguientePaso(r: Ruta): { accion: AccionRuta; parada?: ParadaRuta } | null {
  if (r.estado === 'cancelada' || r.estado === 'completada') return null;
  const enBloque = r.paradas.find((p) => p.llegada && !p.salida);
  if (enBloque) return { accion: 'salida_bloque', parada: enBloque };
  if (r.llegada_poscosecha) return { accion: 'fin_descargue' };
  const siguiente = r.paradas.find((p) => !p.llegada);
  if (siguiente) return { accion: 'llegada_bloque', parada: siguiente };
  return { accion: 'llegada_poscosecha' };
}

export const baldesPlan = (r: Ruta) => r.paradas.reduce((a, p) => a + p.baldes_plan, 0);
export const baldesReal = (r: Ruta) => r.paradas.reduce((a, p) => a + (p.baldes_real ?? 0), 0);

/** Avisa a las pantallas abiertas que otro equipo cambió los datos (solo en el piloto en seco). */
export function alCambiarDatos(f: () => void): () => void {
  window.addEventListener('demo:datos', f);
  return () => window.removeEventListener('demo:datos', f);
}

const OFFSET_MS = -5 * 3_600_000;
/** Fecha de hoy en Colombia (YYYY-MM-DD). */
export const hoyLocal = () => new Date(Date.now() + OFFSET_MS).toISOString().slice(0, 10);
/** Próximo cuarto de hora, en hora local (HH:MM). */
export function proximoCuarto() {
  const local = new Date(Date.now() + OFFSET_MS + 15 * 60_000);
  local.setUTCMinutes(Math.ceil(local.getUTCMinutes() / 15) * 15, 0, 0);
  return local.toISOString().slice(11, 16);
}
/** Capacidad del tractor cuando el equipo no la tiene registrada (dato ficticio de la demo). */
export const CAPACIDAD_POR_DEFECTO = 80;

export interface RecursoSede {
  id: number;
  sede_id: string;
  codigo: string;
  tipo: string;
  capacidad: number | null;
  activo: boolean;
}

/** Bloques ordenados por número (Bloque 2 antes que Bloque 10). */
export const porNumero = (a: { nombre: string }, b: { nombre: string }) =>
  a.nombre.localeCompare(b.nombre, 'es', { numeric: true });
