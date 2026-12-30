// Red vial de una sede y cálculo de recorridos sobre ella, sin servicios externos: el mapa sale del KML
// de la finca (scripts/kml_a_mapa.mjs) y el camino más corto se calcula en el equipo con Dijkstra.
// Todo aquí es puro para poder probarlo sin navegador.

export type LonLat = [number, number];

export interface MapaSede {
  sede: string;
  /** Polilíneas de las vías por donde puede andar el tractor. */
  vias: LonLat[][];
  /** Centroides por código de punto: POS para la poscosecha, B12 para el Bloque 12… */
  puntos: Record<string, LonLat>;
  /**
   * Vías que conviene usar o evitar aunque no sean las más cortas (más anchas, en mejor estado…). `por`
   * es la secuencia de puntos que recorre la vía (B28, B26, B59) y `factor` multiplica su largo al
   * elegir el camino: 0,85 la hace parecer 15 % más corta; 1,5, 50 % más larga. Los metros que se
   * muestran siguen siendo los reales.
   */
  preferencias?: { por: string[]; factor: number }[];
}

export type Maniobra = 'salida' | 'izquierda' | 'derecha' | 'leve_izquierda' | 'leve_derecha' | 'llegada';

export interface Indicacion {
  maniobra: Maniobra;
  /** Metros desde el inicio del tramo hasta la maniobra. */
  en: number;
  punto: LonLat;
}

export interface Tramo {
  desde: string;
  hasta: string;
  puntos: LonLat[];
  metros: number;
  indicaciones: Indicacion[];
}

const R = 6_371_000;
const rad = (g: number) => (g * Math.PI) / 180;

/** Distancia en metros entre dos puntos cercanos (aproximación plana, suficiente dentro de una finca). */
export function metros(a: LonLat, b: LonLat): number {
  const lat = rad((a[1] + b[1]) / 2);
  return R * Math.hypot(rad(b[0] - a[0]) * Math.cos(lat), rad(b[1] - a[1]));
}

export function largo(puntos: LonLat[]): number {
  let m = 0;
  for (let i = 1; i < puntos.length; i++) m += metros(puntos[i - 1]!, puntos[i]!);
  return m;
}

/** Rumbo en grados (0 = norte, 90 = este). */
function rumbo(a: LonLat, b: LonLat): number {
  const x = rad(b[0] - a[0]) * Math.cos(rad((a[1] + b[1]) / 2));
  const y = rad(b[1] - a[1]);
  return (Math.atan2(x, y) * 180) / Math.PI;
}

/** Punto más cercano a p sobre el segmento a-b y la fracción t (0 = a, 1 = b). */
function proyectar(p: LonLat, a: LonLat, b: LonLat): { punto: LonLat; t: number } {
  const c = Math.cos(rad(p[1]));
  const ax = a[0] * c,
    ay = a[1],
    bx = b[0] * c,
    by = b[1];
  const dx = bx - ax,
    dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] * c - ax) * dx + (p[1] - ay) * dy) / l2));
  return { punto: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], t };
}

interface Arista {
  a: number;
  b: number;
  m: number;
  /** Factor de preferencia de la vía (1 = normal). */
  f: number;
}

export interface Enganche {
  arista: number;
  punto: LonLat;
  /** Metros del punto original a la vía. */
  acceso: number;
  /** Metros de la vía desde el punto de enganche hasta cada extremo de la arista. */
  aA: number;
  aB: number;
}

export class Red {
  readonly nodos: LonLat[] = [];
  readonly aristas: Arista[] = [];
  private readonly ady: { a: number; m: number; arista: number }[][] = [];
  private readonly indice = new Map<string, number>();
  private readonly cache = new Map<string, Tramo>();

  constructor(readonly mapa: MapaSede) {
    for (const via of mapa.vias)
      for (let i = 1; i < via.length; i++) {
        const a = this.nodo(via[i - 1]!);
        const b = this.nodo(via[i]!);
        if (a === b) continue;
        const m = metros(this.nodos[a]!, this.nodos[b]!);
        const id = this.aristas.push({ a, b, m, f: 1 }) - 1;
        this.ady[a]!.push({ a: b, m, arista: id });
        this.ady[b]!.push({ a, m, arista: id });
      }
    for (const pref of mapa.preferencias ?? []) this.preferir(pref.por, pref.factor);
  }

  /** Marca con un factor las aristas del camino más corto que une los puntos dados, en orden. */
  private preferir(por: string[], factor: number) {
    if (!(factor > 0)) return;
    const marcar = new Set<number>();
    for (let i = 1; i < por.length; i++) {
      const a = this.mapa.puntos[por[i - 1]!];
      const b = this.mapa.puntos[por[i]!];
      if (!a || !b) continue;
      const o = this.enganchar(a);
      const d = this.enganchar(b);
      marcar.add(o.arista).add(d.arista);
      for (const id of this.camino(o.punto, d.punto).aristas) marcar.add(id);
    }
    for (const id of marcar) {
      const ar = this.aristas[id]!;
      ar.f = factor;
      for (const [x, y] of [
        [ar.a, ar.b],
        [ar.b, ar.a],
      ] as const) {
        const v = this.ady[x]!.find((z) => z.arista === id && z.a === y);
        if (v) v.m = ar.m * factor;
      }
    }
  }

  private nodo(p: LonLat): number {
    // Los extremos que coinciden a ~1 cm se toman como el mismo cruce.
    const k = `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
    let i = this.indice.get(k);
    if (i === undefined) {
      i = this.nodos.push(p) - 1;
      this.indice.set(k, i);
      this.ady.push([]);
    }
    return i;
  }

  /** Grado del nodo en ese punto exacto (cruces = 3 o más), o 0 si el punto no es un nodo. */
  grado(p: LonLat): number {
    const i = this.indice.get(`${p[0].toFixed(7)},${p[1].toFixed(7)}`);
    return i === undefined ? 0 : this.ady[i]!.length;
  }

  /** Punto de la red vial más cercano a p. */
  enganchar(p: LonLat): Enganche {
    let mejor: Enganche | null = null;
    this.aristas.forEach((ar, i) => {
      const A = this.nodos[ar.a]!;
      const B = this.nodos[ar.b]!;
      const { punto, t } = proyectar(p, A, B);
      const acceso = metros(p, punto);
      if (!mejor || acceso < mejor.acceso)
        mejor = { arista: i, punto, acceso, aA: ar.m * t, aB: ar.m * (1 - t) };
    });
    if (!mejor) throw new Error('La red vial está vacía.');
    return mejor;
  }

  /** Camino más corto por la red vial entre dos puntos cualesquiera (se enganchan a la vía más cercana). */
  camino(desde: LonLat, hasta: LonLat): { puntos: LonLat[]; metros: number; aristas: number[] } {
    const o = this.enganchar(desde);
    const d = this.enganchar(hasta);
    const ao = this.aristas[o.arista]!;
    const ad = this.aristas[d.arista]!;
    // Mismo tramo de vía: se va derecho por él.
    let directo = Infinity;
    if (o.arista === d.arista) directo = Math.abs(o.aA - d.aA) * ao.f;

    const dist = new Float64Array(this.nodos.length).fill(Infinity);
    const previo = new Int32Array(this.nodos.length).fill(-1);
    const porArista = new Int32Array(this.nodos.length).fill(-1);
    const monticulo = new Monticulo();
    const sembrar = (n: number, m: number) => {
      if (m < dist[n]!) {
        dist[n] = m;
        monticulo.meter(n, m);
      }
    };
    sembrar(ao.a, o.aA * ao.f);
    sembrar(ao.b, o.aB * ao.f);
    while (monticulo.tam) {
      const [u, du] = monticulo.sacar();
      if (du > dist[u]!) continue;
      for (const v of this.ady[u]!) {
        const nd = du + v.m;
        if (nd < dist[v.a]!) {
          dist[v.a] = nd;
          previo[v.a] = u;
          porArista[v.a] = v.arista;
          monticulo.meter(v.a, nd);
        }
      }
    }
    const porA = dist[ad.a]! + d.aA * ad.f;
    const porB = dist[ad.b]! + d.aB * ad.f;
    const viaRed = Math.min(porA, porB);
    if (directo <= viaRed) {
      return {
        puntos: [desde, o.punto, d.punto, hasta],
        metros: o.acceso + Math.abs(o.aA - d.aA) + d.acceso,
        aristas: [o.arista],
      };
    }
    if (!Number.isFinite(viaRed)) throw new Error('No hay camino por la red vial entre esos puntos.');
    const fin = porA <= porB ? ad.a : ad.b;
    const nodos: LonLat[] = [];
    const aristas = [o.arista, d.arista];
    let real = (porA <= porB ? d.aA : d.aB) + d.acceso + o.acceso;
    for (let n = fin; n !== -1; n = previo[n]!) {
      nodos.push(this.nodos[n]!);
      if (porArista[n]! >= 0) {
        aristas.push(porArista[n]!);
        real += this.aristas[porArista[n]!]!.m;
      } else real += n === ao.a ? o.aA : o.aB;
    }
    nodos.reverse();
    return { puntos: [desde, o.punto, ...nodos, d.punto, hasta], metros: real, aristas };
  }

  /** Tramo más corto por la red vial entre dos puntos del mapa por código (B12, POS), en ambos sentidos. */
  tramo(desde: string, hasta: string): Tramo {
    const clave = `${desde}>${hasta}`;
    const guardado = this.cache.get(clave);
    if (guardado) return guardado;
    const a = this.mapa.puntos[desde];
    const b = this.mapa.puntos[hasta];
    if (!a || !b) throw new Error(`El mapa no tiene el punto ${!a ? desde : hasta}.`);
    const c = this.camino(a, b);
    const puntos = limpiar(c.puntos);
    const m = c.metros;
    const t: Tramo = {
      desde,
      hasta,
      puntos,
      metros: m,
      indicaciones: this.indicaciones(puntos),
    };
    this.cache.set(clave, t);
    return t;
  }

  /** Giros a lo largo de una polilínea, al estilo de un navegador. */
  indicaciones(puntos: LonLat[]): Indicacion[] {
    const fuera: Indicacion[] = [{ maniobra: 'salida', en: 0, punto: puntos[0]! }];
    let acumulado = 0;
    for (let i = 1; i < puntos.length - 1; i++) {
      acumulado += metros(puntos[i - 1]!, puntos[i]!);
      const antes = buscarAtras(puntos, i, 8);
      const despues = buscarAdelante(puntos, i, 8);
      if (!antes || !despues) continue;
      let giro = rumbo(puntos[i]!, despues) - rumbo(antes, puntos[i]!);
      while (giro > 180) giro -= 360;
      while (giro < -180) giro += 360;
      const cruce = this.grado(puntos[i]!) >= 3;
      const abs = Math.abs(giro);
      // En un cruce cuenta un giro moderado; fuera de cruces solo los giros cerrados (curvas fuertes).
      if (abs < (cruce ? 30 : 65)) continue;
      const maniobra: Maniobra =
        abs < 55 ? (giro < 0 ? 'leve_izquierda' : 'leve_derecha') : giro < 0 ? 'izquierda' : 'derecha';
      const ultima = fuera[fuera.length - 1]!;
      // Curvas seguidas en pocos metros son una sola maniobra.
      if (ultima.maniobra !== 'salida' && acumulado - ultima.en < 15) continue;
      fuera.push({ maniobra, en: acumulado, punto: puntos[i]! });
    }
    fuera.push({ maniobra: 'llegada', en: largo(puntos), punto: puntos[puntos.length - 1]! });
    return fuera;
  }
}

/** Quita puntos repetidos seguidos. */
function limpiar(p: LonLat[]): LonLat[] {
  return p.filter((x, i) => i === 0 || metros(p[i - 1]!, x) > 0.05);
}

/** Primer punto hacia atrás a más de `min` metros, para medir el rumbo sin el ruido de vértices cortos. */
function buscarAtras(p: LonLat[], i: number, min: number): LonLat | null {
  for (let j = i - 1; j >= 0; j--) if (metros(p[j]!, p[i]!) >= min) return p[j]!;
  return i > 0 ? p[0]! : null;
}
function buscarAdelante(p: LonLat[], i: number, min: number): LonLat | null {
  for (let j = i + 1; j < p.length; j++) if (metros(p[j]!, p[i]!) >= min) return p[j]!;
  return i < p.length - 1 ? p[p.length - 1]! : null;
}

/** Posición sobre un tramo: metros recorridos, distancia a la ruta y siguiente indicación. */
export function avanceEnTramo(
  t: Tramo,
  p: LonLat,
): { recorrido: number; fuera: number; restante: number; siguiente: Indicacion } {
  let mejor = { fuera: Infinity, recorrido: 0 };
  let acumulado = 0;
  for (let i = 1; i < t.puntos.length; i++) {
    const a = t.puntos[i - 1]!;
    const b = t.puntos[i]!;
    const { punto, t: f } = proyectar(p, a, b);
    const d = metros(p, punto);
    const m = metros(a, b);
    if (d < mejor.fuera) mejor = { fuera: d, recorrido: acumulado + m * f };
    acumulado += m;
  }
  const siguiente =
    t.indicaciones.find((x) => x.maniobra !== 'salida' && x.en > mejor.recorrido + 3) ??
    t.indicaciones[t.indicaciones.length - 1]!;
  return { ...mejor, restante: Math.max(0, acumulado - mejor.recorrido), siguiente };
}

export const TEXTO_MANIOBRA: Record<Maniobra, string> = {
  salida: 'Sale',
  izquierda: 'Gire a la izquierda',
  derecha: 'Gire a la derecha',
  leve_izquierda: 'Tome a la izquierda',
  leve_derecha: 'Tome a la derecha',
  llegada: 'Llega',
};

/** Distancia para mostrar: "350 m", "1,2 km". */
export function textoDistancia(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}

class Monticulo {
  private n: number[] = [];
  private p: number[] = [];
  get tam() {
    return this.n.length;
  }
  meter(n: number, p: number) {
    this.n.push(n);
    this.p.push(p);
    let i = this.n.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (this.p[j]! <= this.p[i]!) break;
      this.cambiar(i, j);
      i = j;
    }
  }
  sacar(): [number, number] {
    const r: [number, number] = [this.n[0]!, this.p[0]!];
    const un = this.n.pop()!;
    const up = this.p.pop()!;
    if (this.n.length) {
      this.n[0] = un;
      this.p[0] = up;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const d = l + 1;
        let m = i;
        if (l < this.n.length && this.p[l]! < this.p[m]!) m = l;
        if (d < this.n.length && this.p[d]! < this.p[m]!) m = d;
        if (m === i) break;
        this.cambiar(i, m);
        i = m;
      }
    }
    return r;
  }
  private cambiar(i: number, j: number) {
    [this.n[i], this.n[j]] = [this.n[j]!, this.n[i]!];
    [this.p[i], this.p[j]] = [this.p[j]!, this.p[i]!];
  }
}
