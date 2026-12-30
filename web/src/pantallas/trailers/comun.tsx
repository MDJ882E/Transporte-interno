// Piezas comunes de las pantallas de trailers: carga del estado compartido de la sede, distancias por la
// red vial entre puntos y textos cortos.
import { useCallback, useEffect, useState } from 'react';
import type { Maestros } from '@shared/dominio';
import { api, ErrorApi, post } from '../../lib/api';
import { redDe } from '../../lib/mapa/datos';
import type { Red } from '../../lib/mapa/red';
import { alCambiarDatos } from '../../lib/rutas';
import type { EstadoTrailers } from '../../lib/trailers';

/** Estado de trailers de la sede, refrescado cada 10 s y cuando otro equipo cambia algo. */
export function useTrailers(sede: string) {
  const [estado, setEstado] = useState<EstadoTrailers | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cargar = useCallback(async () => {
    try {
      setEstado(await api<EstadoTrailers>(`/api/trailers?sede=${sede}`));
      setError(null);
    } catch (e) {
      setError(e instanceof ErrorApi ? e.message : 'Sin conexión: se muestra lo último que se cargó.');
    }
  }, [sede]);
  useEffect(() => {
    void cargar();
    const i = setInterval(() => void cargar(), 10_000);
    const quitar = alCambiarDatos(() => void cargar());
    return () => {
      clearInterval(i);
      quitar();
    };
  }, [cargar]);
  /** Envía un cambio y deja en pantalla el estado que devuelve el servidor. */
  const enviar = useCallback(
    async (ruta: string, cuerpo: unknown) => {
      const nuevo = await post<EstadoTrailers>(ruta, cuerpo);
      if (nuevo && typeof nuevo === 'object' && 'trailers' in nuevo) setEstado(nuevo);
      else await cargar();
    },
    [cargar],
  );
  return { estado, error, cargar, enviar, setError };
}

/** Red vial de la sede y distancia en metros entre dos puntos por su id (0 si no hay mapa). */
export function useDistancias(sede: string, maestros: Maestros) {
  const [red, setRed] = useState<Red | null | undefined>(undefined);
  useEffect(() => {
    let vivo = true;
    void redDe(sede).then((r) => vivo && setRed(r));
    return () => {
      vivo = false;
    };
  }, [sede]);
  const codigo = (id: number) => maestros.puntos.find((p) => p.id === id)?.codigo ?? '';
  const distancia = (a: number, b: number) => {
    if (a === b || !red) return 0;
    try {
      return red.tramo(codigo(a), codigo(b)).metros;
    } catch {
      return 0;
    }
  };
  return { red, distancia, codigo };
}

export const nombrePunto = (maestros: Maestros, id: number) =>
  maestros.puntos.find((p) => p.id === id)?.nombre ?? `Punto ${id}`;

/** "hace 12 min", o "recién" si fue hace menos de un minuto. */
export const hace = (m: number) => (m < 1 ? 'recién' : `hace ${textoMinutos(m)}`);

export const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** "45 min", "1 h 20 min". */
export function textoMinutos(m: number): string {
  if (!Number.isFinite(m)) return '—';
  const r = Math.max(0, Math.round(m));
  return r < 60 ? `${r} min` : `${Math.floor(r / 60)} h${r % 60 ? ` ${r % 60} min` : ''}`;
}
