import { describe, expect, it } from 'vitest';
import { Red, avanceEnTramo, metros, type LonLat, type MapaSede } from '../src/lib/mapa/red';
import { costoViaje, proponerViajes, repartir } from '../src/lib/mapa/optimizar';

// Finca ficticia: una cuadrícula de vías de 100 m (1e-3° de latitud ≈ 111 m) cerca del ecuador.
const g = (x: number, y: number): LonLat => [x * 0.0009, y * 0.0009];
const mapa: MapaSede = {
  sede: 'X',
  vias: [
    [g(0, 0), g(1, 0), g(2, 0), g(3, 0)],
    [g(0, 1), g(1, 1), g(2, 1), g(3, 1)],
    [g(1, 0), g(1, 1)],
    [g(3, 0), g(3, 1)],
  ],
  puntos: {
    POS: [g(0, 0)[0] - 0.0001, g(0, 0)[1]],
    B1: [g(3, 1)[0] + 0.0001, g(3, 1)[1]],
    B2: [g(2, 1)[0], g(2, 1)[1] + 0.0001],
    B3: [g(3, 0)[0], g(3, 0)[1] - 0.0001],
  },
};

describe('red vial', () => {
  const red = new Red(mapa);
  const lado = metros(g(0, 0), g(1, 0));

  it('prefiere una vía marcada cuando empata, y muestra los metros reales', () => {
    // De POS al B1 hay dos caminos de cuatro lados: por abajo (pasa por B3) y por arriba (pasa por B2).
    const accesos = metros(g(0, 0), mapa.puntos.POS!) + metros(g(3, 1), mapa.puntos.B1!);
    const pasa = (r: Red, p: LonLat) => r.tramo('POS', 'B1').puntos.some((q) => metros(q, p) < 1);
    for (const [por, sí, no] of [
      [['B2', 'B1'], g(2, 1), g(3, 0)],
      [['POS', 'B3'], g(3, 0), g(2, 1)],
    ] as const) {
      const r = new Red({ ...mapa, preferencias: [{ por: [...por], factor: 0.8 }] });
      expect(pasa(r, sí)).toBe(true);
      expect(pasa(r, no)).toBe(false);
      expect(r.tramo('POS', 'B1').metros).toBeCloseTo(4 * lado + accesos, 0);
    }
  });

  it('encuentra el camino más corto por las vías, no en línea recta', () => {
    const t = red.tramo('POS', 'B2');
    // POS → (0,0) → (1,0) → (1,1) → (2,1) → B2: tres lados más los accesos.
    expect(t.metros).toBeCloseTo(
      3 * lado + metros(g(0, 0), mapa.puntos.POS!) + metros(g(2, 1), mapa.puntos.B2!),
      0,
    );
  });

  it('marca los giros en los cruces', () => {
    const t = red.tramo('POS', 'B2');
    const giros = t.indicaciones.filter((i) => i.maniobra !== 'salida' && i.maniobra !== 'llegada');
    expect(giros.map((x) => x.maniobra)).toEqual(['izquierda', 'derecha', 'izquierda']); // la última es la entrada al bloque
  });

  it('va y vuelve por el mismo camino más corto', () => {
    expect(red.tramo('B3', 'POS').metros).toBeCloseTo(red.tramo('POS', 'B3').metros, 6);
  });

  it('sigue el avance del tractor sobre el tramo', () => {
    const t = red.tramo('POS', 'B2');
    const a = avanceEnTramo(t, [g(1, 0)[0], g(1, 0)[1] + 0.0002]);
    // Va subiendo por la vía (1,0)-(1,1): lo siguiente es girar a la derecha.
    expect(a.fuera).toBeLessThan(1);
    expect(a.siguiente.maniobra).toBe('derecha');
    expect(a.restante).toBeLessThan(t.metros);
  });
});

describe('propuesta de viajes', () => {
  // Distancias simétricas de juguete: A y B están juntos y lejos; C está cerca de la poscosecha.
  const pos: Record<string, [number, number]> = { POS: [0, 0], A: [1000, 0], B: [1000, 100], C: [0, 200] };
  const distancia = (a: string, b: string) => Math.hypot(pos[a]![0] - pos[b]![0], pos[a]![1] - pos[b]![1]);
  const p = { capacidad: 80, distancia };

  it('junta bloques cercanos en un viaje si caben', () => {
    const v = proponerViajes(
      [
        { codigo: 'A', baldes: 30 },
        { codigo: 'B', baldes: 40 },
        { codigo: 'C', baldes: 50 },
      ],
      p,
    );
    expect(v).toHaveLength(2);
    const ab = v.find((x) => x.paradas.length === 2)!;
    expect(ab.paradas.map((x) => x.codigo).sort()).toEqual(['A', 'B']);
    expect(ab.baldes).toBe(70);
  });

  it('nunca excede la capacidad y reparte toda la demanda', () => {
    const demandas = [
      { codigo: 'A', baldes: 170 },
      { codigo: 'B', baldes: 45 },
      { codigo: 'C', baldes: 60 },
    ];
    const v = proponerViajes(demandas, p);
    for (const x of v) expect(x.baldes).toBeLessThanOrEqual(80);
    const total = (c: string) =>
      v
        .flatMap((x) => x.paradas)
        .filter((y) => y.codigo === c)
        .reduce((a, y) => a + y.baldes, 0);
    for (const d of demandas) expect(total(d.codigo)).toBe(d.baldes);
    expect(v.filter((x) => x.paradas.length === 1 && x.baldes === 80)).toHaveLength(2);
  });

  it('ordena las paradas para recorrer menos', () => {
    const v = proponerViajes(
      [
        { codigo: 'C', baldes: 10 },
        { codigo: 'A', baldes: 10 },
        { codigo: 'B', baldes: 10 },
      ],
      { ...p, maxParadas: 3 },
    );
    expect(v).toHaveLength(1);
    const orden = v[0]!.paradas.map((x) => x.codigo);
    expect(costoViaje(orden, p)).toBeLessThanOrEqual(costoViaje(['A', 'C', 'B'], p));
  });

  it('reparte los viajes al tractorista que queda libre primero', () => {
    const v = proponerViajes(
      [
        { codigo: 'A', baldes: 80 },
        { codigo: 'B', baldes: 80 },
        { codigo: 'C', baldes: 80 },
      ],
      p,
    );
    const r = repartir(v, [1, 2], 0, { metrosPorMinuto: 200, cargueMin: 10, descargueMin: 10 });
    expect(r.map((x) => x.persona)).toEqual([1, 2, expect.any(Number)]);
    expect(r[2]!.salidaMs).toBeGreaterThan(0);
  });
});
