import { describe, expect, it } from 'vitest';
import {
  distribucionInicial,
  floresEnCampo,
  resumenBloques,
  ritmoFrente,
  sugerirViaje,
  type EstadoTrailers,
  type Trailer,
} from '../src/lib/trailers';

// Datos ficticios: poscosecha 1, bloques 10 (cerca), 20 (lejos) y 21 (junto al 20).
const POS = 1;
const coord: Record<number, number> = { 1: 0, 10: 300, 20: 1500, 21: 1600 };
const distancia = (a: number, b: number) => Math.abs(coord[a]! - coord[b]!);
const productos = [{ codigo: 'X', nombre: 'Producto X', rendimiento: 600, tallos_trailer: 1500 }];
const AHORA = Date.parse('2026-12-28T08:00:00-05:00');
const hace = (min: number) => new Date(AHORA - min * 60_000).toISOString();

function estado(
  trailers: Partial<Trailer>[],
  frentes: { bloque_id: number; cortadores: number }[],
): EstadoTrailers {
  let id = 1;
  const lista: Trailer[] = trailers.map((t) => ({
    id: id,
    codigo: `T${id++}`,
    carga: 'vacio',
    punto_id: POS,
    transportador_id: null,
    producto: null,
    lleno_en: null,
    recogido_en: null,
    ...t,
  }));
  while (lista.length < 30)
    lista.push({
      id,
      codigo: `T${id++}`,
      carga: 'vacio',
      punto_id: POS,
      transportador_id: null,
      producto: null,
      lleno_en: null,
      recogido_en: null,
    });
  return {
    sede_id: 'X',
    poscosecha_id: POS,
    capacidad_tractor: 8,
    costo_trailer_cop: null,
    productos,
    trailers: lista,
    frentes: frentes.map((f, i) => ({
      id: `f${i}`,
      lider_id: 1,
      lider: 'Líder',
      bloque_id: f.bloque_id,
      producto: 'X',
      cortadores: f.cortadores,
      desde: hace(60),
      hasta: null,
    })),
    entregas: [],
    planes: [],
  };
}

describe('trailers', () => {
  it('calcula el ritmo de llenado de un frente', () => {
    // 10 cortadores × 600 tallos/h ÷ 1500 tallos por trailer = 4 trailers por hora.
    expect(ritmoFrente({ producto: 'X', cortadores: 10 }, productos)).toBe(4);
  });

  it('resume la flor esperando por bloque', () => {
    const e = estado(
      [
        { carga: 'lleno', punto_id: 20, lleno_en: hace(30) },
        { carga: 'lleno', punto_id: 20, lleno_en: hace(10) },
        { carga: 'vacio', punto_id: 20 },
      ],
      [{ bloque_id: 20, cortadores: 10 }],
    );
    const r = resumenBloques(e, AHORA).find((x) => x.bloque_id === 20)!;
    expect(r.llenos).toBe(2);
    expect(r.espera_min).toBe(40);
    expect(r.espera_max).toBe(30);
    expect(r.autonomia).toBe(15); // 1 vacío ÷ 4 por hora
  });

  it('manda primero al bloque con más flor esperando y lleva los vacíos que necesita', () => {
    const e = estado(
      [
        { carga: 'lleno', punto_id: 20, lleno_en: hace(40) },
        { carga: 'lleno', punto_id: 20, lleno_en: hace(25) },
        { carga: 'lleno', punto_id: 20, lleno_en: hace(5) },
        { carga: 'vacio', punto_id: 10 },
        { carga: 'vacio', punto_id: 10 },
        { carga: 'vacio', punto_id: 10 },
        { carga: 'vacio', punto_id: 10 },
        { carga: 'vacio', punto_id: 10 },
      ],
      [
        { bloque_id: 20, cortadores: 10 },
        { bloque_id: 10, cortadores: 2 },
      ],
    );
    const v = sugerirViaje(e, { ahora: AHORA, distancia })!;
    expect(v.paradas[0]!.bloque_id).toBe(20);
    expect(v.paradas[0]!.recoger).toBeGreaterThanOrEqual(3);
    expect(v.paradas[0]!.dejar).toBe(4); // 4 por hora en el horizonte de 60 min, sin vacíos allí
    expect(v.cargar).toBeLessThanOrEqual(8);
  });

  it('nunca lleva más de 8 trailers enganchados', () => {
    const llenos = Array.from({ length: 12 }, (_, i) => ({
      carga: 'lleno' as const,
      punto_id: 20,
      lleno_en: hace(20 + i),
    }));
    const e = estado(
      [
        ...llenos,
        ...Array.from({ length: 3 }, () => ({ carga: 'lleno' as const, punto_id: 21, lleno_en: hace(15) })),
      ],
      [
        { bloque_id: 20, cortadores: 30 },
        { bloque_id: 21, cortadores: 10 },
      ],
    );
    const v = sugerirViaje(e, { ahora: AHORA, distancia })!;
    let abordo = v.cargar;
    for (const p of v.paradas) {
      abordo -= p.dejar;
      abordo += p.recoger;
      expect(abordo).toBeLessThanOrEqual(8);
    }
    expect(v.cargar).toBeLessThanOrEqual(8);
  });

  it('suma una segunda parada cercana si sobra cupo', () => {
    const e = estado(
      [
        { carga: 'lleno', punto_id: 20, lleno_en: hace(30) },
        { carga: 'lleno', punto_id: 21, lleno_en: hace(20) },
      ],
      [],
    );
    const v = sugerirViaje(e, { ahora: AHORA, distancia })!;
    expect(v.paradas.map((p) => p.bloque_id).sort()).toEqual([20, 21]);
    expect(v.paradas.reduce((a, p) => a + p.recoger, 0)).toBe(2);
    // 3.200 m a 200 m/min = 16 min, más 5 min de maniobra en campo para todo el viaje y 5 en poscosecha.
    expect(v.minutos).toBe(26);
  });

  it('reparte los vacíos del inicio sin pasar de los disponibles', () => {
    const d = distribucionInicial(
      [
        { bloque_id: 10, producto: 'X', cortadores: 10 },
        { bloque_id: 20, producto: 'X', cortadores: 20 },
      ],
      productos,
      { disponibles: 10, capacidad: 8, horizonteMin: 60, tractoristas: [7, 8] },
    );
    expect(d.reparto.reduce((a, r) => a + r.vacios, 0)).toBeLessThanOrEqual(10);
    expect(d.reparto.every((r) => r.vacios >= 1)).toBe(true);
    for (const v of d.viajes) expect(v.paradas.reduce((a, p) => a + p.vacios, 0)).toBeLessThanOrEqual(8);
    expect(d.viajes.map((v) => v.tractorista)).toEqual([7, 8]);
  });

  it('mide la flor en campo de cada trailer entregado', () => {
    const m = floresEnCampo([
      {
        id: 'e',
        transportador_id: 1,
        en: hace(0),
        trailers: [{ codigo: 'T1', bloque_id: 20, producto: 'X', lleno_en: hace(35) }],
      },
    ]);
    expect(m).toEqual([35]);
  });
});
