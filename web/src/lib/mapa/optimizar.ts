// Propuesta de viajes del día a partir de la demanda de cada bloque (baldes por recoger): agrupa bloques
// en viajes que caben en la capacidad del tractor y ordena las paradas para recorrer lo menos posible.
// Es un problema de ruteo con capacidad (CVRP). Se resuelve con el método de ahorros de Clarke y Wright
// y luego se ordena cada viaje por fuerza bruta (o 2-opt si tiene muchas paradas). No garantiza el óptimo
// global, pero en fincas de este tamaño suele quedar muy cerca y corre en milisegundos en el celular.

export interface Demanda {
  codigo: string;
  baldes: number;
}

export interface ViajePropuesto {
  paradas: Demanda[];
  baldes: number;
  metros: number;
}

export interface Parametros {
  capacidad: number;
  /** Metros recorridos de un punto a otro (puede ser asimétrica). */
  distancia: (desde: string, hasta: string) => number;
  /** Código de la poscosecha, donde empieza y termina cada viaje. */
  base?: string;
  /** Máximo de bloques por viaje (cargar en muchos bloques también cuesta tiempo). */
  maxParadas?: number;
}

export function costoViaje(orden: string[], p: Parametros): number {
  const base = p.base ?? 'POS';
  let m = 0;
  let previo = base;
  for (const c of orden) {
    m += p.distancia(previo, c);
    previo = c;
  }
  return m + (orden.length ? p.distancia(previo, base) : 0);
}

export function proponerViajes(demandas: Demanda[], p: Parametros): ViajePropuesto[] {
  const base = p.base ?? 'POS';
  const cap = p.capacidad;
  const maxParadas = p.maxParadas ?? 4;
  if (!(cap > 0)) throw new Error('La capacidad debe ser mayor que cero.');
  const viajes: ViajePropuesto[] = [];
  const resto: Demanda[] = [];

  // 1. Bloques que llenan el tractor solos: viajes directos, sin compartir.
  for (const d of demandas) {
    if (!(d.baldes > 0)) continue;
    const llenos = Math.floor(d.baldes / cap);
    for (let i = 0; i < llenos; i++)
      viajes.push({ paradas: [{ codigo: d.codigo, baldes: cap }], baldes: cap, metros: 0 });
    const r = d.baldes - llenos * cap;
    if (r > 0) resto.push({ codigo: d.codigo, baldes: r });
  }

  // 2. Ahorros de Clarke y Wright con lo que sobra.
  let grupos = resto.map((d) => ({ orden: [d.codigo], carga: d.baldes }));
  const carga = new Map(resto.map((d) => [d.codigo, d.baldes]));
  const ahorros: { i: string; j: string; s: number }[] = [];
  for (const a of resto)
    for (const b of resto)
      if (a.codigo !== b.codigo)
        ahorros.push({
          i: a.codigo,
          j: b.codigo,
          s: p.distancia(a.codigo, base) + p.distancia(base, b.codigo) - p.distancia(a.codigo, b.codigo),
        });
  ahorros.sort((x, y) => y.s - x.s || (x.i + x.j).localeCompare(y.i + y.j));
  for (const { i, j, s } of ahorros) {
    if (s <= 0) break;
    const gi = grupos.find((g) => g.orden[g.orden.length - 1] === i);
    const gj = grupos.find((g) => g.orden[0] === j);
    if (!gi || !gj || gi === gj) continue;
    if (gi.carga + gj.carga > cap || gi.orden.length + gj.orden.length > maxParadas) continue;
    gi.orden.push(...gj.orden);
    gi.carga += gj.carga;
    grupos = grupos.filter((g) => g !== gj);
  }

  // 3. Mejor orden dentro de cada viaje.
  for (const g of grupos) {
    const orden = mejorOrden(g.orden, p);
    viajes.push({
      paradas: orden.map((c) => ({ codigo: c, baldes: carga.get(c)! })),
      baldes: g.carga,
      metros: 0,
    });
  }
  for (const v of viajes)
    v.metros = costoViaje(
      v.paradas.map((x) => x.codigo),
      p,
    );
  // Primero los viajes más cargados: mueven más flor por salida. Sin la hora de corte de cada bloque
  // no hay mejor criterio; cuando el plan de corte la traiga, este orden debe seguirla.
  return viajes.sort((a, b) => b.baldes - a.baldes || a.metros - b.metros);
}

/** Orden de las paradas de un viaje que recorre menos metros (sale y vuelve a la poscosecha). */
export function mejorOrden(orden: string[], p: Parametros): string[] {
  if (orden.length <= 1) return orden;
  if (orden.length <= 7) {
    let mejor = orden;
    let costo = costoViaje(orden, p);
    for (const perm of permutaciones(orden)) {
      const c = costoViaje(perm, p);
      if (c < costo - 1e-9) {
        mejor = perm;
        costo = c;
      }
    }
    return mejor;
  }
  // 2-opt para viajes largos.
  let mejor = [...orden];
  let costo = costoViaje(mejor, p);
  for (let mejoro = true; mejoro;) {
    mejoro = false;
    for (let i = 0; i < mejor.length - 1; i++)
      for (let k = i + 1; k < mejor.length; k++) {
        const prueba = [...mejor.slice(0, i), ...mejor.slice(i, k + 1).reverse(), ...mejor.slice(k + 1)];
        const c = costoViaje(prueba, p);
        if (c < costo - 1e-9) {
          mejor = prueba;
          costo = c;
          mejoro = true;
        }
      }
  }
  return mejor;
}

function* permutaciones<T>(xs: T[]): Generator<T[]> {
  if (xs.length <= 1) {
    yield [...xs];
    return;
  }
  for (let i = 0; i < xs.length; i++)
    for (const resto of permutaciones([...xs.slice(0, i), ...xs.slice(i + 1)])) yield [xs[i]!, ...resto];
}

/**
 * Reparte los viajes entre los tractoristas: cada viaje va a quien quede libre primero, y su hora de
 * salida es cuando termina el anterior (recorrido + cargue en cada bloque + descargue).
 */
export function repartir(
  viajes: ViajePropuesto[],
  personas: number[],
  inicioMs: number,
  tiempos: { metrosPorMinuto: number; cargueMin: number; descargueMin: number },
): { viaje: ViajePropuesto; persona: number; salidaMs: number; minutos: number }[] {
  const libre = new Map(personas.map((p) => [p, inicioMs]));
  return viajes.map((v) => {
    const minutos = Math.round(
      v.metros / tiempos.metrosPorMinuto + v.paradas.length * tiempos.cargueMin + tiempos.descargueMin,
    );
    let persona = personas[0]!;
    for (const p of personas) if (libre.get(p)! < libre.get(persona)!) persona = p;
    const salidaMs = libre.get(persona)!;
    // Redondeado al siguiente múltiplo de 5 minutos, que es como se programa en la práctica.
    libre.set(persona, Math.ceil((salidaMs + minutos * 60_000) / 300_000) * 300_000);
    return { viaje: v, persona, salidaMs, minutos };
  });
}
