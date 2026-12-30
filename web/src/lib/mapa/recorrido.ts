// Paradas de una ruta en el orden en que se recorren, para dibujarla en el mapa.
import { siguientePaso, type Ruta } from '../rutas';

export interface ParadaMapa {
  codigo: string;
  nombre: string;
  estado: 'hecha' | 'actual' | 'pendiente';
}

/** Paradas de una ruta en el orden real: lo visitado primero, luego lo pendiente, y la poscosecha al final. */
export function recorridoDeRuta(r: Ruta): { paradas: ParadaMapa[]; tramoActual: number; enBloque: boolean } {
  const paso = siguientePaso(r);
  const visitadas = r.paradas.filter((p) => p.llegada);
  const pendientes = r.llegada_poscosecha ? [] : r.paradas.filter((p) => !p.llegada);
  const destino = r.destino_codigo || 'POS';
  const paradas: ParadaMapa[] = [
    ...visitadas.map((p) => ({
      codigo: p.codigo ?? '',
      nombre: p.bloque,
      estado: p.salida ? ('hecha' as const) : ('actual' as const),
    })),
    ...pendientes.map((p, i) => ({
      codigo: p.codigo ?? '',
      nombre: p.bloque,
      estado: i === 0 && paso?.accion === 'llegada_bloque' ? ('actual' as const) : ('pendiente' as const),
    })),
    {
      codigo: destino,
      nombre: r.destino,
      estado: r.fin_descargue
        ? 'hecha'
        : paso?.accion === 'llegada_poscosecha' || paso?.accion === 'fin_descargue'
          ? 'actual'
          : 'pendiente',
    },
  ];
  // Tramo i = de la parada i-1 (o la poscosecha) a la parada i.
  const enBloque = paso?.accion === 'salida_bloque';
  // Si está cargando en un bloque, el tramo actual es el que sigue al salir de él.
  const tramoActual = !paso || paso.accion === 'fin_descargue' ? -1 : visitadas.length;
  return { paradas, tramoActual, enBloque };
}
