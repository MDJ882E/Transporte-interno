// Transporte con trailers (sede con tractores): el tractor deja trailers vacíos en los bloques y luego
// recoge los llenos. Aquí están los tipos que entrega la API y la lógica pura de sugerencia: cuánta flor
// espera en cada bloque, qué viaje conviene hacer ahora y cómo repartir los vacíos al empezar el día.
// Por ahora solo existe en la demo (piloto en seco de Caribe).
import { SIMULADO } from './modo';

export const TRAILERS_DISPONIBLES = SIMULADO;

export interface Producto {
  codigo: string;
  nombre: string;
  /** Tallos por hora que corta una persona. */
  rendimiento: number;
  tallos_trailer: number;
}

export interface Trailer {
  id: number;
  codigo: string;
  carga: 'vacio' | 'lleno';
  /** Punto donde está (poscosecha o bloque), o null si va enganchado a un tractor. */
  punto_id: number | null;
  transportador_id: number | null;
  producto: string | null;
  lleno_en: string | null;
  recogido_en: string | null;
}

export interface Frente {
  id: string;
  lider_id: number;
  lider: string;
  bloque_id: number;
  producto: string;
  cortadores: number;
  desde: string;
  hasta: string | null;
}

export interface Entrega {
  id: string;
  transportador_id: number;
  en: string;
  trailers: { codigo: string; bloque_id: number | null; producto: string | null; lleno_en: string | null }[];
}

export interface EstadoTrailers {
  sede_id: string;
  poscosecha_id: number;
  capacidad_tractor: number;
  /** Costo estimado por trailer transportado (COP), si la sede lo configuró. */
  costo_trailer_cop: number | null;
  productos: Producto[];
  trailers: Trailer[];
  frentes: Frente[];
  entregas: Entrega[];
  /** Viajes aceptados por cada tractorista y aún sin descargar. */
  planes: PlanTractor[];
}

export interface PlanTractor {
  transportador_id: number;
  transportador: string;
  cargar: number;
  paradas: ParadaSugerida[];
  creado_en: string;
}

export interface ResumenBloque {
  bloque_id: number;
  vacios: number;
  llenos: number;
  /** Minutos acumulados de flor esperando en los trailers llenos. */
  espera_min: number;
  /** Minutos que lleva esperando el trailer lleno más antiguo. */
  espera_max: number;
  /** Trailers por hora que se llenan con los frentes activos. */
  ritmo: number;
  /** Minutos hasta quedarse sin vacíos al ritmo actual (Infinity si no hay corte). */
  autonomia: number;
  frentes: Frente[];
}

const minutos = (desde: string, ahora: number) => Math.max(0, (ahora - Date.parse(desde)) / 60_000);

/** Trailers por hora de un frente: cortadores × rendimiento ÷ tallos por trailer. */
export function ritmoFrente(f: Pick<Frente, 'producto' | 'cortadores'>, productos: Producto[]): number {
  const p = productos.find((x) => x.codigo === f.producto);
  if (!p || p.tallos_trailer <= 0) return 0;
  return (f.cortadores * p.rendimiento) / p.tallos_trailer;
}

export function resumenBloques(est: EstadoTrailers, ahora = Date.now()): ResumenBloque[] {
  const m = new Map<number, ResumenBloque>();
  const de = (id: number) => {
    let r = m.get(id);
    if (!r) {
      r = {
        bloque_id: id,
        vacios: 0,
        llenos: 0,
        espera_min: 0,
        espera_max: 0,
        ritmo: 0,
        autonomia: Infinity,
        frentes: [],
      };
      m.set(id, r);
    }
    return r;
  };
  for (const t of est.trailers) {
    if (t.punto_id === null || t.punto_id === est.poscosecha_id) continue;
    const r = de(t.punto_id);
    if (t.carga === 'vacio') r.vacios++;
    else {
      r.llenos++;
      const w = t.lleno_en ? minutos(t.lleno_en, ahora) : 0;
      r.espera_min += w;
      r.espera_max = Math.max(r.espera_max, w);
    }
  }
  for (const f of est.frentes) {
    if (f.hasta) continue;
    const r = de(f.bloque_id);
    r.frentes.push(f);
    r.ritmo += ritmoFrente(f, est.productos);
  }
  for (const r of m.values()) r.autonomia = r.ritmo > 0 ? (r.vacios / r.ritmo) * 60 : Infinity;
  return [...m.values()].sort((a, b) => b.espera_min - a.espera_min || a.autonomia - b.autonomia);
}

export interface Tiempos {
  /** Metros por minuto del tractor en promedio (12 km/h = 200 m/min, supuesto hasta medir). */
  metrosPorMinuto: number;
  /**
   * Minutos de enganche y desenganche en campo para todo el viaje, sumadas todas las paradas (la operación
   * da 5 min como máximo para los 8 trailers, aunque visite dos o tres bloques).
   */
  maniobraMin: number;
  /** Minutos de enganche y desenganche en poscosecha en cada viaje (5 min según la operación). */
  maniobraPoscosechaMin: number;
  /** Horizonte en minutos para el que se dejan vacíos en un bloque. */
  horizonteMin: number;
}

export const TIEMPOS_POR_DEFECTO: Tiempos = {
  metrosPorMinuto: 200,
  maniobraMin: 5,
  maniobraPoscosechaMin: 5,
  horizonteMin: 60,
};

export interface ParadaSugerida {
  bloque_id: number;
  dejar: number;
  recoger: number;
}

export interface ViajeSugerido {
  /** Vacíos que debe enganchar en poscosecha antes de salir. */
  cargar: number;
  paradas: ParadaSugerida[];
  minutos: number;
  /** Explicación corta para el tractorista y el jefe. */
  motivo: string;
  /** Minutos de flor esperando que se recogen (para comparar alternativas). */
  espera_recogida: number;
}

/** Vacíos que conviene dejar en un bloque: lo que se llenará en el horizonte, menos lo que ya tiene. */
export function vaciosNecesarios(r: ResumenBloque, horizonteMin: number): number {
  if (r.ritmo <= 0) return 0;
  return Math.max(0, Math.ceil((r.ritmo * horizonteMin) / 60) - r.vacios);
}

/**
 * Siguiente viaje para un tractor que está en poscosecha. Elige el bloque más urgente: flor llena
 * esperando, o cortadores a punto de quedarse sin trailers vacíos. Si sobra capacidad y otro bloque queda
 * cerca, lo agrega. Respeta el máximo de trailers enganchados en todo el recorrido.
 */
export function sugerirViaje(
  est: EstadoTrailers,
  opciones: {
    ahora?: number;
    /** Metros por la red vial entre dos bloques o la poscosecha (ids de punto). */
    distancia: (desde: number, hasta: number) => number;
    tiempos?: Tiempos;
    /** Bloques que otro tractor ya va a atender. */
    reservados?: Set<number>;
    /** Vacíos disponibles en poscosecha. */
    vaciosPoscosecha?: number;
  },
): ViajeSugerido | null {
  const ahora = opciones.ahora ?? Date.now();
  const tp = opciones.tiempos ?? TIEMPOS_POR_DEFECTO;
  const cap = est.capacidad_tractor;
  const pos = est.poscosecha_id;
  const disponibles =
    opciones.vaciosPoscosecha ?? est.trailers.filter((t) => t.punto_id === pos && t.carga === 'vacio').length;
  const bloques = resumenBloques(est, ahora).filter((r) => !opciones.reservados?.has(r.bloque_id));
  const ida = (b: number) => opciones.distancia(pos, b) / tp.metrosPorMinuto;

  // Urgencia: minutos de flor esperando al llegar, más la penalización si se acaban los vacíos antes.
  const urgencia = (r: ResumenBloque) => {
    // Antes de salir engancha los vacíos en poscosecha; la maniobra en campo va al llegar.
    const llegada = tp.maniobraPoscosechaMin + ida(r.bloque_id) + tp.maniobraMin;
    const nuevos = Math.min(r.vacios, (r.ritmo * llegada) / 60);
    const espera = r.espera_min + r.llenos * llegada + (nuevos * llegada) / 2;
    const sinVacios = r.ritmo > 0 && r.autonomia < llegada + tp.horizonteMin / 2;
    // Cortadores parados por falta de trailer: cada minuto sin vacío detiene todo el frente.
    const parados = sinVacios ? (llegada + tp.horizonteMin / 2 - r.autonomia) * r.ritmo : 0;
    return { espera, parados, nuevos, total: espera + parados * 10 };
  };
  const candidatos = bloques
    .map((r) => ({ r, u: urgencia(r) }))
    .filter(({ r, u }) => r.llenos > 0 || u.nuevos >= 1 || vaciosNecesarios(r, tp.horizonteMin) > 0)
    .sort((a, b) => b.u.total - a.u.total);
  if (!candidatos.length) return null;

  const primero = candidatos[0]!;
  const llenosAlLlegar = (c: { r: ResumenBloque; u: { nuevos: number } }) =>
    Math.min(c.r.llenos + Math.floor(c.u.nuevos), c.r.llenos + c.r.vacios);
  // Recorrido con una o dos paradas: sale con todos los vacíos, deja y recoge en orden, y nunca lleva
  // más de `cap` trailers enganchados.
  const armar = (lista: typeof candidatos) => {
    let quedan = Math.min(cap, disponibles);
    const dejar = lista.map((c) => {
      const d = Math.min(vaciosNecesarios(c.r, tp.horizonteMin), quedan);
      quedan -= d;
      return d;
    });
    let abordo = dejar.reduce((a, d) => a + d, 0);
    const paradas: ParadaSugerida[] = lista.map((c, i) => {
      abordo -= dejar[i]!;
      const recoger = Math.min(llenosAlLlegar(c), cap - abordo);
      abordo += recoger;
      return { bloque_id: c.r.bloque_id, dejar: dejar[i]!, recoger };
    });
    return { cargar: dejar.reduce((a, d) => a + d, 0), paradas };
  };
  let plan = armar([primero]);
  const ocupado = plan.paradas[0]!.recoger;
  // Segunda parada si sobra cupo de regreso y el desvío cuesta menos que un viaje aparte.
  if (ocupado < cap) {
    let mejor: { c: (typeof candidatos)[number]; valor: number } | null = null;
    for (const c of candidatos.slice(1)) {
      const a = primero.r.bloque_id;
      const b = c.r.bloque_id;
      const extra = opciones.distancia(a, b) + opciones.distancia(b, pos) - opciones.distancia(a, pos);
      if (extra > 2 * opciones.distancia(pos, b)) continue;
      const valor = c.u.total / (1 + extra);
      if (!mejor || valor > mejor.valor) mejor = { c, valor };
    }
    if (mejor) {
      const doble = armar([primero, mejor.c]);
      const segunda = doble.paradas[1]!;
      if (segunda.dejar > 0 || segunda.recoger > 0) plan = doble;
    }
  }
  const { cargar, paradas } = plan;

  const recorrido =
    opciones.distancia(pos, paradas[0]!.bloque_id) +
    paradas.slice(1).reduce((m, p, i) => m + opciones.distancia(paradas[i]!.bloque_id, p.bloque_id), 0) +
    opciones.distancia(paradas[paradas.length - 1]!.bloque_id, pos);
  const minutosViaje = Math.round(
    recorrido / tp.metrosPorMinuto +
      (paradas.some((p) => p.dejar || p.recoger) ? tp.maniobraMin : 0) +
      tp.maniobraPoscosechaMin,
  );
  const r0 = primero.r;
  const motivo =
    primero.u.parados > 0
      ? `Los cortadores se quedan sin trailers vacíos en ${Math.max(0, Math.round(r0.autonomia))} min`
      : r0.llenos > 0
        ? `${r0.llenos} ${r0.llenos === 1 ? 'trailer lleno espera' : 'trailers llenos esperan'} hace ${Math.round(r0.espera_max)} min`
        : 'Trailers por llenarse en el bloque';
  return { cargar, paradas, minutos: minutosViaje, motivo, espera_recogida: Math.round(primero.u.espera) };
}

/**
 * Reparto de los vacíos al empezar el día (cambio de aguas): cada bloque con corte planeado recibe lo
 * que llenará en el horizonte, sin pasar de los trailers disponibles.
 */
export function repartoInicial(
  planes: { bloque_id: number; producto: string; cortadores: number }[],
  productos: Producto[],
  opciones: { disponibles: number; horizonteMin: number },
): { bloque_id: number; vacios: number }[] {
  const pedidos = planes
    .map((p) => ({ bloque_id: p.bloque_id, ritmo: ritmoFrente(p, productos) }))
    .filter((p) => p.ritmo > 0)
    .map((p) => ({
      bloque_id: p.bloque_id,
      vacios: Math.max(1, Math.ceil((p.ritmo * opciones.horizonteMin) / 60)),
    }));
  let total = pedidos.reduce((a, p) => a + p.vacios, 0);
  // Si no alcanzan, se recorta en proporción, sin dejar ningún bloque en cero.
  if (total > opciones.disponibles && pedidos.length) {
    const escala = opciones.disponibles / total;
    for (const p of pedidos) p.vacios = Math.max(1, Math.floor(p.vacios * escala));
    total = pedidos.reduce((a, p) => a + p.vacios, 0);
    for (const p of [...pedidos].sort((a, b) => b.vacios - a.vacios)) {
      if (total <= opciones.disponibles) break;
      if (p.vacios > 1) {
        p.vacios--;
        total--;
      }
    }
  }
  return pedidos;
}

/** Viajes de hasta `capacidad` vacíos, en el orden dado, asignados por turnos a los tractoristas. */
export function armarViajes(
  reparto: { bloque_id: number; vacios: number }[],
  capacidad: number,
  tractoristas: number[],
): { tractorista: number; paradas: { bloque_id: number; vacios: number }[] }[] {
  const viajes: { tractorista: number; paradas: { bloque_id: number; vacios: number }[] }[] = [];
  let actual: { bloque_id: number; vacios: number }[] = [];
  let cupo = capacidad;
  for (const r of reparto) {
    let falta = r.vacios;
    while (falta > 0) {
      const n = Math.min(falta, cupo);
      actual.push({ bloque_id: r.bloque_id, vacios: n });
      falta -= n;
      cupo -= n;
      if (cupo === 0) {
        viajes.push({ tractorista: 0, paradas: actual });
        actual = [];
        cupo = capacidad;
      }
    }
  }
  if (actual.length) viajes.push({ tractorista: 0, paradas: actual });
  viajes.forEach((v, i) => (v.tractorista = tractoristas[i % Math.max(1, tractoristas.length)] ?? 0));
  return viajes;
}

export function distribucionInicial(
  planes: { bloque_id: number; producto: string; cortadores: number }[],
  productos: Producto[],
  opciones: { disponibles: number; capacidad: number; horizonteMin: number; tractoristas: number[] },
) {
  const reparto = repartoInicial(planes, productos, opciones);
  return { reparto, viajes: armarViajes(reparto, opciones.capacidad, opciones.tractoristas) };
}

/** Minutos de flor en campo por trailer entregado: llegada a poscosecha − momento en que quedó lleno. */
export function floresEnCampo(entregas: Entrega[]): number[] {
  const fuera: number[] = [];
  for (const e of entregas)
    for (const t of e.trailers)
      if (t.lleno_en) fuera.push(Math.max(0, (Date.parse(e.en) - Date.parse(t.lleno_en)) / 60_000));
  return fuera;
}

export function mediana(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
