// Mapas de las sedes. Los archivos salen del KML de cada finca con scripts/kml_a_mapa.mjs y quedan en
// web/mapas/, fuera del repositorio (es cartografía de la empresa). Si no están, la app funciona igual,
// solo que sin mapa ni recorridos.
import { Red, type MapaSede } from './red';

/**
 * Velocidad media del tractor para estimar tiempos: 200 m/min (12 km/h), la misma que usa el estándar
 * de ciclo de la demo. Es un supuesto; debe reemplazarse por la medida en el piloto.
 */
export const METROS_POR_MINUTO = 200;

const archivos = import.meta.glob<MapaSede>(['../../../mapas/*.json', '!../../../mapas/*.parametros.json'], {
  import: 'default',
});
const redes = new Map<string, Promise<Red | null>>();

export const hayMapa = (sede: string) => Object.keys(archivos).some((k) => k.endsWith(`/${sede}.json`));

/** Red vial de la sede, o null si no hay mapa. Se carga una sola vez. */
export function redDe(sede: string): Promise<Red | null> {
  let r = redes.get(sede);
  if (!r) {
    const clave = Object.keys(archivos).find((k) => k.endsWith(`/${sede}.json`));
    r = clave ? archivos[clave]!().then((m) => new Red(m)) : Promise.resolve(null);
    redes.set(sede, r);
  }
  return r;
}
