// Servidor simulado para la demo: atiende /api/* dentro del navegador, con datos FICTICIOS guardados
// en este navegador. Reproduce las reglas principales de la API (permisos por rol, validaciones,
// emparejamiento de lecturas, correcciones con historial e indicadores) para probar la app sin servidor.
// No se usa en producción: solo entra en la compilación con `vite build --mode demo`.
import {
  EVENTOS_VIAJE,
  LoteLecturasSchema,
  LoteSyncSchema,
  ROLES,
  ROLES_GLOBALES,
  type Indicadores,
  type Maestros,
  type Operacion,
  type ResultadoImportacion,
  type ResultadoSync,
  type Rol,
  type TipoEvento,
} from '@shared/dominio';
import { calcularIndicadores, type ViajeEntrada } from '../../../api/src/indicadores';
import { emparejar, VENTANA_EMPAREJAR_MIN } from '../../../api/src/emparejar';
import { Red, type MapaSede } from '../lib/mapa/red';
import type { Producto } from '../lib/trailers';

// Mapa de Caribe (web/mapas/FE.json, fuera del repositorio). Si está, la demo usa todos sus bloques y
// las distancias reales por la red vial; si no, quedan los cuatro bloques ficticios.
const MAPAS = import.meta.glob<MapaSede>(['../../mapas/*.json', '!../../mapas/*.parametros.json'], {
  eager: true,
  import: 'default',
});
// Parámetros reales de la sede (productos y número de trailers), también fuera del repositorio. Sin el
// archivo se usan valores ficticios.
const PARAMETROS = import.meta.glob<{
  productos?: Producto[];
  trailers?: number;
  capacidad_tractor?: number;
  costo_trailer_cop?: number;
}>('../../mapas/*.parametros.json', { eager: true, import: 'default' });
const parametrosDe = (sede: string) =>
  Object.entries(PARAMETROS).find(([k]) => k.endsWith(`/${sede}.parametros.json`))?.[1] ?? {};
const PRODUCTOS_FICTICIOS: Producto[] = [
  // Valores redondos inventados para la demo; los reales se configuran por sede.
  { codigo: 'P1', nombre: 'Producto uno', rendimiento: 500, tallos_trailer: 1500 },
  { codigo: 'P2', nombre: 'Producto dos', rendimiento: 500, tallos_trailer: 2000 },
  { codigo: 'P3', nombre: 'Producto tres', rendimiento: 300, tallos_trailer: 2000 },
];
let bloquesMapa: { codigo: string; metros: number }[] | null | undefined;
function bloquesDelMapa(sede: string) {
  if (bloquesMapa !== undefined) return bloquesMapa;
  const mapa = Object.entries(MAPAS).find(([k]) => k.endsWith(`/${sede}.json`))?.[1];
  if (!mapa) return (bloquesMapa = null);
  const red = new Red(mapa);
  bloquesMapa = Object.keys(mapa.puntos)
    .filter((c) => /^B\d+$/.test(c))
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
    .map((codigo) => {
      return { codigo, metros: Math.round(red.tramo('POS', codigo).metros) };
    });
  return bloquesMapa;
}

/** Igual que en la API: sin ceros a la izquierda ni minúsculas. */
const normalizarCodigo = (c: string) =>
  c
    .trim()
    .toUpperCase()
    .replace(/^0+(?=.)/, '');

const OFFSET = '-05:00';
const OFFSET_MS = -5 * 3_600_000;
const CLAVE = 'transporte-demo-v2';

type Medio = 'cable_via' | 'tractor';
interface Sede {
  id: string;
  nombre: string;
  medio: Medio;
  horas_jornada: number;
  min_cargue_estandar: number;
  min_descargue_estandar: number;
}
interface Usuario {
  id: number;
  documento: string;
  nombre: string;
  rol: Rol;
  sede_id: string | null;
  pin: string;
  codigo_barras: string | null;
  activo: boolean;
}
interface Punto {
  id: number;
  sede_id: string;
  codigo: string;
  nombre: string;
  tipo: 'bloque' | 'poscosecha';
  activo: boolean;
}
interface Recurso {
  id: number;
  sede_id: string;
  codigo: string;
  tipo: string;
  capacidad: number | null;
  activo: boolean;
}
interface Viaje {
  id: string;
  sede_id: string;
  transportador_id: number;
  recurso_id: number | null;
  llamado_id: string | null;
  origen_id: number;
  destino_id: number;
  producto: string;
  cantidad: number;
  unidad: string;
  creado_en: string;
  anulado: boolean;
  eventos: Partial<Record<TipoEvento, string>>;
  /** Eventos que vienen de una lectura de poscosecha (se quitan si la lectura se libera). */
  desde_lectura: TipoEvento[];
  contenido: { cuenta: string; baldes: number }[];
}
interface Llamado {
  id: string;
  sede_id: string;
  bloque_id: number;
  producto: string;
  cantidad_estimada: number;
  estado: 'pendiente' | 'asignado' | 'atendido' | 'cancelado';
  creado_en: string;
  creado_por: number;
  asignado_a: number | null;
}
interface Intervalo {
  id: string;
  sede_id: string;
  usuario_id: number;
  inicio: string;
  fin: string | null;
}
interface Falla extends Intervalo {
  recurso_id: number | null;
  punto_id: number | null;
  tipo: string;
  descripcion: string | null;
}
interface Recibo {
  id: string;
  viaje_id: string;
  ocurrido_en: string;
  cantidad: number;
  novedad: string | null;
}
interface Lectura {
  id: number;
  sede_id: string;
  codigo: string;
  transportador_id: number | null;
  baldes: number;
  ocurrido_en: string;
  novedad: string | null;
  viaje_id: string | null;
}
interface Cambio {
  id: number;
  sede_id: string;
  tabla: 'viaje' | 'recurso';
  registro_id: string;
  accion: string;
  antes: unknown;
  despues: unknown;
  motivo: string | null;
  usuario_id: number;
  en: string;
}
interface Parada {
  bloque_id: number;
  baldes_plan: number;
  viaje_id: string | null;
  llegada: string | null;
  salida: string | null;
  baldes_real: number | null;
}
interface Ruta {
  id: string;
  sede_id: string;
  transportador_id: number;
  recurso_id: number | null;
  hora_plan: string;
  destino_id: number;
  paradas: Parada[];
  estado: 'programada' | 'en_curso' | 'completada' | 'cancelada';
  llegada_poscosecha: string | null;
  fin_descargue: string | null;
  nota: string | null;
  creado_por: number;
  creado_en: string;
}
interface TrailerE {
  id: number;
  sede_id: string;
  codigo: string;
  carga: 'vacio' | 'lleno';
  punto_id: number | null;
  transportador_id: number | null;
  /** Bloque donde se llenó, para medir de dónde viene la flor. */
  origen_id: number | null;
  producto: string | null;
  lleno_en: string | null;
  recogido_en: string | null;
}
interface FrenteE {
  id: string;
  sede_id: string;
  lider_id: number;
  bloque_id: number;
  producto: string;
  cortadores: number;
  desde: string;
  hasta: string | null;
}
interface EntregaE {
  id: string;
  sede_id: string;
  transportador_id: number;
  en: string;
  trailers: { codigo: string; bloque_id: number | null; producto: string | null; lleno_en: string | null }[];
}
interface PlanE {
  sede_id: string;
  transportador_id: number;
  cargar: number;
  paradas: { bloque_id: number; dejar: number; recoger: number }[];
  creado_en: string;
  creado_por: number;
}
interface Estado {
  sedes: Sede[];
  productos: (Producto & { sede_id: string })[];
  trailers: TrailerE[];
  frentes: FrenteE[];
  entregas: EntregaE[];
  planes: PlanE[];
  usuarios: Usuario[];
  puntos: Punto[];
  distancias: { origen_id: number; destino_id: number; metros: number; ciclo_estandar_min: number }[];
  recursos: Recurso[];
  cuentas: { codigo: string; nombre: string; activo: boolean }[];
  viajes: Viaje[];
  llamados: Llamado[];
  turnos: (Intervalo & { recurso_id: number | null })[];
  esperas: (Intervalo & { causa: string })[];
  fallas: Falla[];
  recibos: Recibo[];
  lecturas: Lectura[];
  cambios: Cambio[];
  rutas: Ruta[];
  ops: string[];
  sec: number;
}

const CAUSAS = [
  ['flor_no_lista', 'Flor no lista'],
  ['cola_recibo', 'Cola en recibo'],
  ['encuentro_via', 'Encuentro en la vía'],
  ['cambio_agua', 'Cambio de agua'],
  ['falla_equipo', 'Falla del equipo'],
  ['pausa', 'Pausa personal'],
  ['otra', 'Otra'],
].map(([codigo, nombre]) => ({ codigo: codigo!, nombre: nombre! }));

const TIPOS_FALLA = [
  { codigo: 'cable_danado', nombre: 'Cable dañado', medio: 'cable_via' },
  { codigo: 'garrucha_danada', nombre: 'Garrucha dañada', medio: 'cable_via' },
  { codigo: 'tramo_bloqueado', nombre: 'Tramo bloqueado', medio: 'cable_via' },
  { codigo: 'falla_mecanica', nombre: 'Falla mecánica', medio: 'tractor' },
  { codigo: 'combustible', nombre: 'Sin combustible', medio: 'tractor' },
  { codigo: 'via_mal_estado', nombre: 'Vía en mal estado', medio: 'tractor' },
  { codigo: 'otra', nombre: 'Otra', medio: null },
];

const TIPOS_RECURSO: Record<Medio, string[]> = { cable_via: ['garrucha'], tractor: ['tractor', 'remolque'] };

// ------------------------------------------------------------------ utilidades

const uuid = () => crypto.randomUUID();
/** Hora de la operación: al reproducir el registro compartido es la hora en que se hizo, no la actual. */
let reloj: number | null = null;
const ahora = () => reloj ?? Date.now();
/** Id generado por el servidor simulado: determinístico, para que todos los equipos lleguen al mismo estado. */
const idServidor = (e: Estado) => `00000000-0000-4000-8000-${String(e.sec++).padStart(12, '0')}`;
const hoyLocal = () => new Date(Date.now() + OFFSET_MS).toISOString().slice(0, 10);
const ventanaDia = (fecha: string) => {
  const desde = new Date(`${fecha}T00:00:00${OFFSET}`).getTime();
  return { desde, hasta: desde + 86_400_000 };
};
const t = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString();

class Http extends Error {
  constructor(
    public estado: number,
    mensaje: string,
  ) {
    super(mensaje);
  }
}
class Rechazo extends Error {}

// ------------------------------------------------------------------ datos iniciales (ficticios)

function datosIniciales(conMovimiento = true): Estado {
  const e: Estado = {
    sedes: [
      {
        id: 'OL',
        nombre: 'Olas',
        medio: 'cable_via',
        horas_jornada: 7,
        min_cargue_estandar: 5,
        min_descargue_estandar: 5,
      },
      {
        id: 'MT',
        nombre: 'Manantiales',
        medio: 'cable_via',
        horas_jornada: 7,
        min_cargue_estandar: 5,
        min_descargue_estandar: 5,
      },
      {
        id: 'FE',
        nombre: 'Caribe',
        medio: 'tractor',
        horas_jornada: 7,
        min_cargue_estandar: 10,
        min_descargue_estandar: 10,
      },
    ],
    usuarios: [],
    puntos: [],
    distancias: [],
    recursos: [],
    cuentas: [
      { codigo: 'C01', nombre: 'Cuenta demo 1', activo: true },
      { codigo: 'C02', nombre: 'Cuenta demo 2', activo: true },
      { codigo: 'C03', nombre: 'Cuenta demo 3', activo: true },
    ],
    viajes: [],
    llamados: [],
    turnos: [],
    esperas: [],
    fallas: [],
    recibos: [],
    lecturas: [],
    cambios: [],
    rutas: [],
    productos: [],
    trailers: [],
    frentes: [],
    entregas: [],
    planes: [],
    ops: [],
    sec: 1,
  };
  const usuario = (
    documento: string,
    nombre: string,
    rol: Rol,
    sede: string | null,
    codigo: string | null = null,
  ) =>
    e.usuarios.push({
      id: Number(documento),
      documento,
      nombre,
      rol,
      sede_id: sede,
      pin: '1234',
      codigo_barras: codigo,
      activo: true,
    });
  usuario('100', 'Administrador demo', 'admin', null);
  usuario('101', 'Gerencia demo', 'gerencia', null);
  usuario('110', 'Jefe Olas demo', 'jefe_sede', 'OL');
  usuario('111', 'Anotador Olas demo', 'lider_corte', 'OL');
  usuario('112', 'Recibidor Olas demo', 'recibidor', 'OL');
  usuario('113', 'Transportador uno', 'transportador', 'OL', 'T113');
  usuario('114', 'Transportador dos', 'transportador', 'OL', 'T114');
  usuario('120', 'Jefe Caribe demo', 'jefe_sede', 'FE');
  usuario('121', 'Anotador Caribe demo', 'lider_corte', 'FE');
  usuario('122', 'Recibidor Caribe demo', 'recibidor', 'FE');
  usuario('123', 'Tractorista uno', 'transportador', 'FE', 'T123');
  usuario('124', 'Tractorista dos', 'transportador', 'FE', 'T124');
  usuario('125', 'Tractorista tres', 'transportador', 'FE', 'T125');

  let pid = 1;
  const punto = (sede: string, codigo: string, nombre: string, tipo: Punto['tipo']) => {
    e.puntos.push({ id: pid, sede_id: sede, codigo, nombre, tipo, activo: true });
    return pid++;
  };
  const distancia = (o: number, d: number, metros: number, velocidad: number, fijo: number) => {
    const ciclo = Math.round((2 * metros) / velocidad + fijo);
    e.distancias.push({ origen_id: o, destino_id: d, metros, ciclo_estandar_min: ciclo });
    e.distancias.push({ origen_id: d, destino_id: o, metros, ciclo_estandar_min: ciclo });
  };
  // Olas: cable vía, dos poscosechas, cuatro bloques.
  const p1 = punto('OL', 'POS1', 'Poscosecha Olas1', 'poscosecha');
  const p2 = punto('OL', 'POS2', 'Poscosecha Olas2', 'poscosecha');
  const bOL = [1, 2, 3, 4].map((n) => punto('OL', `B${n}`, `Bloque ${n}`, 'bloque'));
  [300, 420, 600, 750].forEach((m, i) => distancia(bOL[i]!, p1, m, 55, 10));
  [700, 560, 380, 250].forEach((m, i) => distancia(bOL[i]!, p2, m, 55, 10));
  // Caribe: tractor, una poscosecha, cuatro bloques.
  const pFE = punto('FE', 'POS', 'Poscosecha Caribe', 'poscosecha');
  let bFE = [10, 11, 12, 13].map((n) => punto('FE', `B${n}`, `Bloque ${n}`, 'bloque'));
  [900, 1300, 1700, 2100].forEach((m, i) => distancia(bFE[i]!, pFE, m, 200, 20));
  // Manantiales: solo la estructura, sin movimiento.
  punto('MT', 'POS', 'Poscosecha Manantiales', 'poscosecha');
  punto('MT', 'B1', 'Bloque 1', 'bloque');

  let rid = 1;
  const recurso = (sede: string, codigo: string, tipo: string, capacidad: number | null) =>
    e.recursos.push({ id: rid++, sede_id: sede, codigo, tipo, capacidad, activo: true });
  ['G01', 'G02', 'G03'].forEach((c) => recurso('OL', c, 'garrucha', 1));
  recurso('FE', 'TR1', 'tractor', 96);
  recurso('FE', 'TR2', 'tractor', 96);
  recurso('FE', 'RM1', 'remolque', 80);
  recurso('FE', 'RM2', 'remolque', 80);

  // Bloques reales de Caribe desde el mapa: se agregan al final para no cambiar los ids de lo anterior.
  const delMapa = bloquesDelMapa('FE');
  if (delMapa) {
    const idsFE = new Set(e.puntos.filter((x) => x.sede_id === 'FE').map((x) => x.id));
    e.distancias = e.distancias.filter((d) => !idsFE.has(d.origen_id));
    for (const b of delMapa) {
      const id =
        e.puntos.find((x) => x.sede_id === 'FE' && x.codigo === b.codigo)?.id ??
        punto('FE', b.codigo, `Bloque ${b.codigo.slice(1)}`, 'bloque');
      distancia(id, pFE, b.metros, 200, 20);
    }
    // Los bloques ficticios que no están en el mapa quedan inactivos (no los mueve el tractor).
    const enMapa = new Set(delMapa.map((b) => b.codigo));
    for (const x of e.puntos)
      if (x.sede_id === 'FE' && x.tipo === 'bloque' && !enMapa.has(x.codigo)) x.activo = false;
    bFE = e.puntos
      .filter((x) => x.sede_id === 'FE' && x.tipo === 'bloque' && x.activo)
      .slice(0, 4)
      .map((x) => x.id);
  }

  recurso('FE', 'TR3', 'tractor', 96);

  // Trailers de Caribe: todos vacíos en la poscosecha al empezar el día; productos configurables.
  const param = parametrosDe('FE');
  for (const p of param.productos ?? PRODUCTOS_FICTICIOS) e.productos.push({ ...p, sede_id: 'FE' });
  for (let i = 1; i <= (param.trailers ?? 40); i++)
    e.trailers.push({
      id: i,
      sede_id: 'FE',
      codigo: `T${String(i).padStart(2, '0')}`,
      carga: 'vacio',
      punto_id: pFE,
      transportador_id: null,
      origen_id: null,
      producto: null,
      lleno_en: null,
      recogido_en: null,
    });

  // En el piloto en seco se parte sin movimiento: solo lo que registren las personas.
  if (!conMovimiento) return e;

  // Movimiento simulado del día: viajes con sus eventos hasta la hora actual.
  const ahora = Date.now();
  const inicio = ventanaDia(hoyLocal()).desde + (6 * 60 + 30) * 60_000;
  const simular = (
    sede: string,
    transportadores: number[],
    bloques: number[],
    destino: (b: number) => number,
    porViaje: number,
  ) => {
    transportadores.forEach((tr, k) => {
      let reloj = inicio + k * 12 * 60_000;
      for (let n = 0; n < 14; n++) {
        const b = bloques[(n + k) % bloques.length]!;
        const d = destino(b);
        const ciclo = e.distancias.find((x) => x.origen_id === b && x.destino_id === d)!.ciclo_estandar_min;
        const variacion = ((n * 7 + k * 5) % 9) - 3; // minutos de más o de menos, determinístico
        const llegada = reloj;
        const salida = llegada + (porViaje + Math.max(0, variacion)) * 60_000;
        const destinoEn = salida + (ciclo / 2) * 60_000;
        if (destinoEn > ahora - 5 * 60_000 || llegada > inicio + 6.5 * 3_600_000) break;
        const v: Viaje = {
          id: uuid(),
          sede_id: sede,
          transportador_id: tr,
          recurso_id: null,
          llamado_id: null,
          origen_id: b,
          destino_id: d,
          producto: 'flor',
          cantidad: 0,
          unidad: 'balde',
          creado_en: iso(llegada - 60_000),
          anulado: false,
          eventos: { llegada_bloque: iso(llegada), salida_bloque: iso(salida) },
          desde_lectura: [],
          contenido: [],
        };
        const baldes = sede === 'FE' ? 60 + ((n * 11 + k * 3) % 21) : 14 + ((n + k) % 5);
        const c1 = Math.round(baldes * 0.6);
        v.contenido = [
          { cuenta: 'C01', baldes: c1 },
          { cuenta: n % 2 ? 'C02' : 'C03', baldes: baldes - c1 },
        ];
        v.cantidad = baldes;
        e.viajes.push(v);
        // Lectura del código de barras en poscosecha (se omite una para mostrar un viaje sin recibir).
        if (!(k === 1 && n === 2)) {
          const lectura: Lectura = {
            id: e.sec++,
            sede_id: sede,
            codigo: e.usuarios.find((u) => u.id === tr)!.codigo_barras!,
            transportador_id: tr,
            baldes: n === 4 && k === 0 ? baldes - 1 : baldes,
            ocurrido_en: iso(destinoEn),
            novedad: null,
            viaje_id: null,
          };
          e.lecturas.push(lectura);
        }
        reloj = llegada + (ciclo + Math.max(0, variacion)) * 60_000;
      }
    });
  };
  simular('OL', [113, 114], bOL, (b) => (bOL.indexOf(b) < 2 ? p1 : p2), 5);
  simular('FE', [123, 124], bFE, () => pFE, 12);
  for (const s of ['OL', 'FE']) emparejarPendientes(e, s, 0, Date.now() + 60_000, 112);

  // Un llamado pendiente en cada sede y una falla abierta en Olas.
  e.llamados.push({
    id: uuid(),
    sede_id: 'OL',
    bloque_id: bOL[2]!,
    producto: 'flor',
    cantidad_estimada: 16,
    estado: 'pendiente',
    creado_en: iso(ahora - 8 * 60_000),
    creado_por: 111,
    asignado_a: null,
  });
  e.llamados.push({
    id: uuid(),
    sede_id: 'FE',
    bloque_id: bFE[1]!,
    producto: 'flor',
    cantidad_estimada: 70,
    estado: 'pendiente',
    creado_en: iso(ahora - 15 * 60_000),
    creado_por: 121,
    asignado_a: null,
  });
  e.fallas.push({
    id: uuid(),
    sede_id: 'OL',
    usuario_id: 113,
    recurso_id: 3,
    punto_id: null,
    tipo: 'garrucha_danada',
    descripcion: 'Rueda con juego (dato de ejemplo)',
    inicio: iso(ahora - 50 * 60_000),
    fin: null,
  });
  return e;
}

// ------------------------------------------------------------------ persistencia en el navegador

let memoria: Estado | null = null;

/**
 * Piloto en seco: varios equipos comparten los datos. Cada cambio (POST, PATCH) se guarda como una
 * operación en una base compartida, y cada equipo llega al mismo estado reproduciendo las operaciones
 * en orden sobre los mismos datos maestros, con la hora en que se hicieron.
 */
export interface OperacionCompartida {
  id: string;
  ts: number;
  metodo: string;
  ruta: string;
  cuerpo: string | null;
  usuario_id: number;
}
let compartido: {
  ops: Map<string, OperacionCompartida>;
  escribir: (op: OperacionCompartida) => Promise<void>;
} | null = null;

export function usarCompartido(escribir: (op: OperacionCompartida) => Promise<void>) {
  compartido = { ops: new Map(), escribir };
  memoria = null;
}

/** Recibe las operaciones guardadas (propias y de otros equipos) y rehace el estado. */
export function recibirOperaciones(lista: OperacionCompartida[]) {
  if (!compartido) return;
  let nuevas = false;
  for (const op of lista)
    if (!compartido.ops.has(op.id)) {
      compartido.ops.set(op.id, op);
      nuevas = true;
    }
  if (nuevas) memoria = null;
  return nuevas;
}

export function esCompartido() {
  return compartido !== null;
}

function reproducir(ops: Iterable<OperacionCompartida>): Estado {
  const e = datosIniciales(false);
  const ordenadas = [...ops].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  for (const op of ordenadas) aplicarOperacion(e, op);
  return e;
}

function aplicarOperacion(e: Estado, op: OperacionCompartida) {
  const u = e.usuarios.find((x) => x.id === op.usuario_id && x.activo) ?? null;
  reloj = op.ts;
  try {
    atender(
      e,
      op.metodo,
      new URL(op.ruta, 'https://demo.local'),
      op.cuerpo ? JSON.parse(op.cuerpo) : undefined,
      u,
    );
  } catch {
    /* una operación que hoy se rechaza también se rechazó al hacerla */
  } finally {
    reloj = null;
  }
}

function cargar(): Estado {
  if (memoria) return memoria;
  if (compartido) return (memoria = reproducir(compartido.ops.values()));
  try {
    const guardado = localStorage.getItem(CLAVE);
    if (guardado) {
      const e = JSON.parse(guardado) as Estado & { dia?: string };
      if (e.dia === hoyLocal()) {
        e.rutas ??= [];
        return (memoria = e);
      }
    }
  } catch {
    /* sin almacenamiento: se trabaja en memoria */
  }
  memoria = datosIniciales();
  persistir();
  return memoria;
}

function persistir() {
  if (compartido) return;
  try {
    localStorage.setItem(CLAVE, JSON.stringify({ ...memoria, dia: hoyLocal() }));
  } catch {
    /* sin almacenamiento */
  }
}

export function reiniciarDemo() {
  memoria = datosIniciales();
  persistir();
}

// ------------------------------------------------------------------ reglas compartidas

function emparejarPendientes(e: Estado, sede: string, desde: number, hasta: number, usuarioId: number) {
  void usuarioId;
  const pendientes = e.lecturas.filter(
    (l) =>
      l.sede_id === sede &&
      !l.viaje_id &&
      l.transportador_id !== null &&
      t(l.ocurrido_en) >= desde &&
      t(l.ocurrido_en) <= hasta,
  );
  const conLectura = new Set(e.lecturas.map((l) => l.viaje_id).filter(Boolean));
  const abiertos = e.viajes
    .filter(
      (v) =>
        v.sede_id === sede &&
        !v.anulado &&
        v.eventos.salida_bloque &&
        t(v.eventos.salida_bloque) >= desde - VENTANA_EMPAREJAR_MIN * 60_000 &&
        t(v.eventos.salida_bloque) <= hasta &&
        !v.eventos.llegada_destino &&
        !conLectura.has(v.id),
    )
    .map((v) => ({
      id: v.id,
      transportador_id: v.transportador_id,
      salida_bloque: new Date(v.eventos.salida_bloque!),
    }));
  const pares = emparejar(
    abiertos,
    pendientes.map((l) => ({
      clave: l.id,
      transportador_id: l.transportador_id!,
      ocurrido_en: new Date(l.ocurrido_en),
    })),
  );
  for (const [clave, viajeId] of pares) {
    const l = pendientes.find((x) => x.id === clave)!;
    const v = e.viajes.find((x) => x.id === viajeId)!;
    l.viaje_id = viajeId;
    if (!v.eventos.llegada_destino) {
      v.eventos.llegada_destino = l.ocurrido_en;
      v.desde_lectura = [...v.desde_lectura, 'llegada_destino'];
    }
    if (!e.recibos.some((r) => r.viaje_id === viajeId))
      e.recibos.push({
        id: idServidor(e),
        viaje_id: viajeId,
        ocurrido_en: l.ocurrido_en,
        cantidad: l.baldes,
        novedad: l.novedad,
      });
  }
  return { pendientes: pendientes.length, emparejadas: pares.size };
}

function nombre(e: Estado, id: number | null) {
  return e.usuarios.find((u) => u.id === id)?.nombre ?? '';
}
function punto(e: Estado, id: number) {
  return e.puntos.find((p) => p.id === id);
}
function ciclo(e: Estado, o: number, d: number) {
  return e.distancias.find((x) => x.origen_id === o && x.destino_id === d)?.ciclo_estandar_min ?? null;
}

function viajesDelDia(e: Estado, sede: string, fecha: string, transportador?: number, anulados = false) {
  const { desde, hasta } = ventanaDia(fecha);
  return e.viajes
    .filter(
      (v) =>
        v.sede_id === sede &&
        t(v.creado_en) >= desde &&
        t(v.creado_en) < hasta &&
        (anulados || !v.anulado) &&
        (transportador === undefined || v.transportador_id === transportador),
    )
    .sort((a, b) => t(b.creado_en) - t(a.creado_en))
    .map((v) => ({
      id: v.id,
      transportador: nombre(e, v.transportador_id),
      transportador_id: v.transportador_id,
      origen: punto(e, v.origen_id)?.nombre ?? '',
      origen_id: v.origen_id,
      destino: punto(e, v.destino_id)?.nombre ?? '',
      destino_id: v.destino_id,
      producto: v.producto,
      cantidad: v.cantidad,
      unidad: v.unidad,
      llamado_id: v.llamado_id,
      creado_en: v.creado_en,
      eventos: { ...v.eventos },
      recibido: e.recibos.some((r) => r.viaje_id === v.id),
      anulado: v.anulado,
      contenido: v.contenido,
    }));
}

function indicadores(e: Estado, sede: string, fecha: string): Indicadores | null {
  const s = e.sedes.find((x) => x.id === sede);
  if (!s) return null;
  const { desde, hasta } = ventanaDia(fecha);
  const enDia = (inicio: string, fin: string | null) => t(inicio) < hasta && (fin === null || t(fin) > desde);
  const viajes = e.viajes.filter(
    (v) => v.sede_id === sede && !v.anulado && t(v.creado_en) >= desde && t(v.creado_en) < hasta,
  );
  const entrada: ViajeEntrada[] = viajes.map((v) => ({
    id: v.id,
    transportador_id: v.transportador_id,
    bloque: punto(e, v.origen_id)?.nombre ?? '',
    llamado_creado_en: v.llamado_id
      ? new Date(e.llamados.find((l) => l.id === v.llamado_id)?.creado_en ?? v.creado_en)
      : null,
    ciclo_estandar_min: ciclo(e, v.origen_id, v.destino_id),
    eventos: Object.fromEntries(Object.entries(v.eventos).map(([k, x]) => [k, new Date(x)])),
  }));
  const ids = new Set(viajes.map((v) => v.id));
  return calcularIndicadores(
    {
      sede_id: sede,
      fecha,
      min_cargue_estandar: s.min_cargue_estandar,
      min_descargue_estandar: s.min_descargue_estandar,
      horas_jornada: s.horas_jornada,
      ventana_inicio: new Date(desde),
      ventana_fin: new Date(hasta),
      ahora: new Date(),
    },
    entrada,
    e.turnos
      .filter((x) => x.sede_id === sede && enDia(x.inicio, x.fin))
      .map((x) => ({
        usuario_id: x.usuario_id,
        inicio: new Date(x.inicio),
        fin: x.fin ? new Date(x.fin) : null,
      })),
    e.fallas
      .filter((f) => f.sede_id === sede && f.recurso_id !== null && enDia(f.inicio, f.fin))
      .map((f) => ({ inicio: new Date(f.inicio), fin: f.fin ? new Date(f.fin) : null })),
    e.recursos.filter((r) => r.sede_id === sede && r.activo).length,
    {
      baldes_anotados: viajes.reduce((a, v) => a + v.contenido.reduce((b, c) => b + c.baldes, 0), 0),
      baldes_recibidos: e.lecturas
        .filter((l) => l.viaje_id && ids.has(l.viaje_id))
        .reduce((a, l) => a + l.baldes, 0),
      lecturas_sin_emparejar: e.lecturas.filter(
        (l) => l.sede_id === sede && !l.viaje_id && t(l.ocurrido_en) >= desde && t(l.ocurrido_en) < hasta,
      ).length,
    },
  );
}

// ------------------------------------------------------------------ operaciones capturadas en el teléfono

const PERMISOS: Record<Operacion['tipo'], readonly Rol[]> = {
  turno_inicio: ['transportador', 'jefe_sede'],
  turno_fin: ['transportador', 'jefe_sede'],
  viaje: ['transportador', 'lider_corte', 'jefe_sede'],
  evento: ['transportador', 'lider_corte', 'jefe_sede'],
  contenido: ['transportador', 'lider_corte', 'jefe_sede'],
  espera_inicio: ['transportador', 'jefe_sede'],
  espera_fin: ['transportador', 'jefe_sede'],
  llamado: ['lider_corte', 'jefe_sede'],
  llamado_cancelar: ['lider_corte', 'jefe_sede'],
  recibo: ['recibidor', 'jefe_sede'],
  falla: ['transportador', 'lider_corte', 'recibidor', 'jefe_sede'],
  falla_fin: ['transportador', 'lider_corte', 'recibidor', 'jefe_sede'],
};

function validarHora(h: string) {
  const x = t(h);
  if (x > ahora() + 10 * 60_000)
    throw new Rechazo('La hora del teléfono está adelantada; revise la hora del equipo.');
  if (x < ahora() - 72 * 3_600_000)
    throw new Rechazo('Registro con más de 72 horas; debe corregirlo el jefe de sede.');
}

function exigirPunto(e: Estado, id: number, sede: string) {
  if (!e.puntos.some((p) => p.id === id && p.sede_id === sede && p.activo))
    throw new Rechazo(`El punto ${id} no pertenece a la sede.`);
}

function exigirViaje(e: Estado, id: string, u: Usuario, propio: boolean) {
  const v = e.viajes.find((x) => x.id === id && x.sede_id === u.sede_id);
  if (!v) throw new Rechazo('El viaje no existe en la sede (¿se envió primero el viaje?).');
  if (propio && u.rol === 'transportador' && v.transportador_id !== u.id)
    throw new Rechazo('El viaje es de otro transportador.');
  return v;
}

function guardarContenido(e: Estado, v: Viaje, contenido: { cuenta: string; baldes: number }[]) {
  const faltan = [...new Set(contenido.map((c) => c.cuenta))].filter(
    (k) => !e.cuentas.some((c) => c.codigo === k && c.activo),
  );
  if (faltan.length) throw new Rechazo(`Cuenta desconocida: ${faltan.join(', ')}`);
  const porCuenta = new Map<string, number>();
  for (const c of contenido) porCuenta.set(c.cuenta, (porCuenta.get(c.cuenta) ?? 0) + c.baldes);
  v.contenido = [...porCuenta].map(([cuenta, baldes]) => ({ cuenta, baldes }));
  v.cantidad = contenido.reduce((a, c) => a + c.baldes, 0);
  v.unidad = 'balde';
}

function aplicar(e: Estado, op: Operacion, u: Usuario) {
  const sede = u.sede_id!;
  switch (op.tipo) {
    case 'turno_inicio':
      validarHora(op.inicio);
      if (!e.turnos.some((x) => x.id === op.id))
        e.turnos.push({
          id: op.id,
          sede_id: sede,
          usuario_id: u.id,
          recurso_id: op.recurso_id,
          inicio: op.inicio,
          fin: null,
        });
      return;
    case 'turno_fin': {
      validarHora(op.fin);
      const x = e.turnos.find((z) => z.id === op.id && (u.rol === 'jefe_sede' || z.usuario_id === u.id));
      if (!x || t(x.inicio) >= t(op.fin)) throw new Rechazo('Turno no encontrado o fin anterior al inicio.');
      x.fin = op.fin;
      return;
    }
    case 'llamado':
      validarHora(op.creado_en);
      exigirPunto(e, op.bloque_id, sede);
      if (!e.llamados.some((x) => x.id === op.id))
        e.llamados.push({
          id: op.id,
          sede_id: sede,
          bloque_id: op.bloque_id,
          producto: op.producto,
          cantidad_estimada: op.cantidad_estimada,
          estado: 'pendiente',
          creado_en: op.creado_en,
          creado_por: u.id,
          asignado_a: null,
        });
      return;
    case 'llamado_cancelar': {
      const l = e.llamados.find((x) => x.id === op.id && x.sede_id === sede);
      if (l && (l.estado === 'pendiente' || l.estado === 'asignado')) l.estado = 'cancelado';
      return;
    }
    case 'viaje': {
      validarHora(op.creado_en);
      exigirPunto(e, op.origen_id, sede);
      exigirPunto(e, op.destino_id, sede);
      let transportador = u.id;
      if (u.rol !== 'transportador') {
        if (op.transportador_id === null) throw new Rechazo('Indique el transportador del viaje.');
        if (
          !e.usuarios.some(
            (x) =>
              x.id === op.transportador_id && x.sede_id === sede && x.rol === 'transportador' && x.activo,
          )
        )
          throw new Rechazo('El transportador no existe o no es de la sede.');
        transportador = op.transportador_id;
      }
      if (e.viajes.some((x) => x.id === op.id)) return;
      const v: Viaje = {
        id: op.id,
        sede_id: sede,
        transportador_id: transportador,
        recurso_id: op.recurso_id,
        llamado_id: op.llamado_id,
        origen_id: op.origen_id,
        destino_id: op.destino_id,
        producto: op.producto,
        cantidad: op.cantidad,
        unidad: op.unidad,
        creado_en: op.creado_en,
        anulado: false,
        eventos: {},
        desde_lectura: [],
        contenido: [],
      };
      if (op.contenido.length) guardarContenido(e, v, op.contenido);
      e.viajes.push(v);
      const l = e.llamados.find((x) => x.id === op.llamado_id && x.estado === 'pendiente');
      if (l) Object.assign(l, { estado: 'asignado', asignado_a: transportador });
      return;
    }
    case 'contenido':
      guardarContenido(e, exigirViaje(e, op.viaje_id, u, true), op.contenido);
      return;
    case 'evento': {
      validarHora(op.ocurrido_en);
      const v = exigirViaje(e, op.viaje_id, u, true);
      if (!v.eventos[op.evento]) v.eventos[op.evento] = op.ocurrido_en;
      if (op.evento === 'salida_bloque') {
        const l = e.llamados.find(
          (x) => x.id === v.llamado_id && (x.estado === 'pendiente' || x.estado === 'asignado'),
        );
        if (l) l.estado = 'atendido';
      }
      return;
    }
    case 'espera_inicio':
      validarHora(op.inicio);
      if (op.viaje_id) exigirViaje(e, op.viaje_id, u, true);
      if (!e.esperas.some((x) => x.id === op.id))
        e.esperas.push({
          id: op.id,
          sede_id: sede,
          usuario_id: u.id,
          causa: op.causa,
          inicio: op.inicio,
          fin: null,
        });
      return;
    case 'espera_fin': {
      validarHora(op.fin);
      const x = e.esperas.find((z) => z.id === op.id && (u.rol === 'jefe_sede' || z.usuario_id === u.id));
      if (!x || t(x.inicio) > t(op.fin)) throw new Rechazo('Espera no encontrada o fin anterior al inicio.');
      x.fin = op.fin;
      return;
    }
    case 'recibo':
      validarHora(op.ocurrido_en);
      exigirViaje(e, op.viaje_id, u, false);
      if (!e.recibos.some((r) => r.id === op.id || r.viaje_id === op.viaje_id))
        e.recibos.push({
          id: op.id,
          viaje_id: op.viaje_id,
          ocurrido_en: op.ocurrido_en,
          cantidad: op.cantidad,
          novedad: op.novedad,
        });
      return;
    case 'falla':
      validarHora(op.inicio);
      if (op.punto_id !== null) exigirPunto(e, op.punto_id, sede);
      if (!e.fallas.some((f) => f.id === op.id))
        e.fallas.push({
          id: op.id,
          sede_id: sede,
          usuario_id: u.id,
          recurso_id: op.recurso_id,
          punto_id: op.punto_id,
          tipo: op.tipo_falla,
          descripcion: op.descripcion,
          inicio: op.inicio,
          fin: null,
        });
      return;
    case 'falla_fin': {
      validarHora(op.fin);
      const f = e.fallas.find((z) => z.id === op.id && z.sede_id === sede);
      if (!f || t(f.inicio) > t(op.fin)) throw new Rechazo('Falla no encontrada o fin anterior al inicio.');
      f.fin = op.fin;
      return;
    }
  }
}

// ------------------------------------------------------------------ correcciones del jefe de sede

function corregirViaje(e: Estado, id: string, u: Usuario, c: Record<string, unknown>) {
  const motivo = typeof c.motivo === 'string' ? c.motivo.trim() : '';
  if (motivo.length < 3) throw new Http(400, 'Escriba el motivo del cambio.');
  const v = e.viajes.find((x) => x.id === id);
  if (!v || !(u.rol === 'admin' || u.sede_id === v.sede_id))
    throw new Http(404, 'Viaje no encontrado en su sede.');
  const antes = {
    anulado: v.anulado,
    transportador_id: v.transportador_id,
    origen_id: v.origen_id,
    destino_id: v.destino_id,
    eventos: { ...v.eventos },
  };
  const nuevo = { ...antes, eventos: { ...v.eventos } };
  if (typeof c.anulado === 'boolean') nuevo.anulado = c.anulado;
  if (typeof c.transportador_id === 'number') nuevo.transportador_id = c.transportador_id;
  if (typeof c.origen_id === 'number') nuevo.origen_id = c.origen_id;
  if (typeof c.destino_id === 'number') nuevo.destino_id = c.destino_id;
  for (const [tipo, hora] of Object.entries((c.eventos ?? {}) as Record<TipoEvento, string | null>)) {
    if (hora === null) delete nuevo.eventos[tipo as TipoEvento];
    else nuevo.eventos[tipo as TipoEvento] = iso(t(hora));
  }
  const campos = (['anulado', 'transportador_id', 'origen_id', 'destino_id'] as const).filter(
    (k) => nuevo[k] !== antes[k],
  );
  const eventos = EVENTOS_VIAJE.filter((x) => nuevo.eventos[x] !== antes.eventos[x]);
  if (!campos.length && !eventos.length) throw new Http(400, 'No hay cambios que guardar.');
  if (
    nuevo.transportador_id !== antes.transportador_id &&
    !e.usuarios.some(
      (x) => x.id === nuevo.transportador_id && x.sede_id === v.sede_id && x.rol === 'transportador',
    )
  )
    throw new Http(400, 'El transportador no existe o no es de la sede.');
  for (const k of ['origen_id', 'destino_id'] as const)
    if (
      nuevo[k] !== antes[k] &&
      !e.puntos.some((p) => p.id === nuevo[k] && p.sede_id === v.sede_id && p.activo)
    )
      throw new Http(400, 'El bloque o la poscosecha no es de la sede.');
  if (nuevo.origen_id === nuevo.destino_id) throw new Http(400, 'El origen y el destino son el mismo.');
  let previo = -Infinity;
  for (const tipo of EVENTOS_VIAJE) {
    const h = nuevo.eventos[tipo];
    if (!h) continue;
    if (t(h) > ahora() + 10 * 60_000) throw new Http(400, 'Una hora corregida está en el futuro.');
    if (t(h) < previo)
      throw new Http(400, 'Las horas deben seguir el orden del viaje (llegada, salida, poscosecha…).');
    previo = t(h);
  }

  Object.assign(v, {
    transportador_id: nuevo.transportador_id,
    origen_id: nuevo.origen_id,
    destino_id: nuevo.destino_id,
    eventos: nuevo.eventos,
  });
  v.desde_lectura = v.desde_lectura.filter((x) => !eventos.includes(x));
  const lectura = e.lecturas.find((l) => l.viaje_id === id);
  const liberar = !!lectura && (nuevo.anulado || nuevo.transportador_id !== antes.transportador_id);
  if (lectura && liberar) {
    lectura.viaje_id = null;
    e.recibos = e.recibos.filter((r) => !(r.viaje_id === id && r.ocurrido_en === lectura.ocurrido_en));
    if (v.desde_lectura.includes('llegada_destino')) {
      delete v.eventos.llegada_destino;
      v.desde_lectura = v.desde_lectura.filter((x) => x !== 'llegada_destino');
    }
  }
  v.anulado = nuevo.anulado;
  const base = t(nuevo.eventos.salida_bloque ?? v.creado_en);
  const desde = (lectura && liberar ? Math.min(base, t(lectura.ocurrido_en)) : base) - 60_000;
  const hasta = Math.max(base, lectura ? t(lectura.ocurrido_en) : 0) + (VENTANA_EMPAREJAR_MIN + 1) * 60_000;
  emparejarPendientes(e, v.sede_id, desde, hasta, u.id);

  const accion =
    nuevo.anulado && !antes.anulado ? 'anular' : !nuevo.anulado && antes.anulado ? 'restaurar' : 'corregir';
  registrarCambio(
    e,
    v.sede_id,
    'viaje',
    id,
    accion,
    antes,
    { ...nuevo, eventos: { ...v.eventos } },
    motivo,
    u.id,
  );
  return { accion };
}

function registrarCambio(
  e: Estado,
  sede: string,
  tabla: Cambio['tabla'],
  id: string | number,
  accion: string,
  antes: unknown,
  despues: unknown,
  motivo: string | null,
  usuario: number,
) {
  e.cambios.push({
    id: e.sec++,
    sede_id: sede,
    tabla,
    registro_id: String(id),
    accion,
    antes,
    despues,
    motivo,
    usuario_id: usuario,
    en: iso(ahora()),
  });
}

function vistaRuta(e: Estado, r: Ruta) {
  const recurso = e.recursos.find((x) => x.id === r.recurso_id);
  return {
    ...r,
    transportador: nombre(e, r.transportador_id),
    recurso: recurso?.codigo ?? null,
    capacidad: recurso?.capacidad ?? null,
    destino: punto(e, r.destino_id)?.nombre ?? '',
    destino_codigo: punto(e, r.destino_id)?.codigo ?? '',
    paradas: r.paradas.map((p) => ({
      ...p,
      bloque: punto(e, p.bloque_id)?.nombre ?? '',
      codigo: punto(e, p.bloque_id)?.codigo ?? '',
    })),
  };
}

// ------------------------------------------------------------------ enrutador

function requiere(u: Usuario | null, ...roles: Rol[]): Usuario {
  if (!u) throw new Http(401, 'Sesión vencida. Ingrese de nuevo.');
  if (roles.length && !roles.includes(u.rol)) throw new Http(403, 'Su rol no tiene acceso a esta función.');
  return u;
}

function sedeConsulta(u: Usuario, pedida: string | null) {
  const s = u.sede_id ?? pedida;
  if (!s) throw new Http(400, 'Indique la sede.');
  return s;
}

type Respuesta = { estado?: number; cuerpo: unknown; csv?: string };

function atender(e: Estado, metodo: string, url: URL, cuerpo: unknown, u: Usuario | null): Respuesta {
  const ruta = url.pathname;
  const q = url.searchParams;
  const b = (cuerpo ?? {}) as Record<string, unknown>;
  let m: RegExpMatchArray | null;

  if (metodo === 'GET' && ruta === '/api/salud') return { cuerpo: { ok: true, demo: true } };

  if (metodo === 'POST' && ruta === '/api/sesion') {
    const x = e.usuarios.find((z) => z.documento === String(b.documento ?? '').trim() && z.activo);
    // Los PIN se guardan como huella (ver huellaPin); los usuarios iniciales de la demo traen el PIN tal cual.
    if (!x || (x.pin !== b.pin && x.pin !== b.pin_huella)) throw new Http(401, 'Documento o PIN incorrecto.');
    const usuario = { id: x.id, nombre: x.nombre, rol: x.rol, sede_id: x.sede_id };
    return { cuerpo: { token: `demo.${x.id}`, usuario } };
  }

  if (metodo === 'GET' && ruta === '/api/maestros') {
    const yo = requiere(u);
    const enSede = <T extends { sede_id: string }>(x: T) => !yo.sede_id || x.sede_id === yo.sede_id;
    const puntos = e.puntos.filter((p) => p.activo && enSede(p));
    const sugerido: Record<number, number> = {};
    for (const p of puntos.filter((x) => x.tipo === 'bloque')) {
      const mejor = e.distancias
        .filter((d) => d.origen_id === p.id && punto(e, d.destino_id)?.tipo === 'poscosecha')
        .sort((a, z) => a.ciclo_estandar_min - z.ciclo_estandar_min)[0];
      if (mejor) sugerido[p.id] = mejor.destino_id;
    }
    const maestros: Maestros = {
      sedes: e.sedes
        .filter((s) => !yo.sede_id || s.id === yo.sede_id)
        .map(({ id, nombre, medio }) => ({ id, nombre, medio })),
      puntos: puntos
        .sort(
          (a, z) =>
            a.sede_id.localeCompare(z.sede_id) ||
            a.tipo.localeCompare(z.tipo) ||
            a.codigo.length - z.codigo.length ||
            a.codigo.localeCompare(z.codigo),
        )
        .map(({ id, sede_id, codigo, nombre, tipo }) => ({ id, sede_id, codigo, nombre, tipo })),
      recursos: e.recursos
        .filter((r) => r.activo && enSede(r))
        .map(({ id, sede_id, codigo, tipo }) => ({ id, sede_id, codigo, tipo })),
      causas_espera: CAUSAS,
      tipos_falla: TIPOS_FALLA,
      cuentas: e.cuentas.filter((c) => c.activo).map(({ codigo, nombre }) => ({ codigo, nombre })),
      transportadores: e.usuarios
        .filter((x) => x.rol === 'transportador' && x.activo && (!yo.sede_id || x.sede_id === yo.sede_id))
        .map((x) => ({ id: x.id, nombre: x.nombre, sede_id: x.sede_id! })),
      destino_sugerido: sugerido,
    };
    return { cuerpo: maestros };
  }

  if (metodo === 'POST' && ruta === '/api/sync') {
    const yo = requiere(u);
    if (!yo.sede_id) throw new Http(403, 'Los usuarios sin sede no registran operación.');
    const lote = LoteSyncSchema.safeParse(cuerpo);
    if (!lote.success) throw new Http(400, 'Lote inválido');
    const r: ResultadoSync = { aplicadas: [], rechazadas: [], reintentar: [] };
    for (const op of lote.data.operaciones) {
      if (!PERMISOS[op.tipo].includes(yo.rol)) {
        r.rechazadas.push({ id: op.id, motivo: 'Su rol no puede registrar esta operación.' });
        continue;
      }
      try {
        if (!e.ops.includes(op.id)) aplicar(e, op, yo);
        e.ops.push(op.id);
        r.aplicadas.push(op.id);
      } catch (err) {
        r.rechazadas.push({ id: op.id, motivo: err instanceof Error ? err.message : 'Error' });
      }
    }
    return { cuerpo: r };
  }

  if (metodo === 'GET' && ruta === '/api/llamados') {
    const sede = sedeConsulta(requiere(u), q.get('sede'));
    return {
      cuerpo: e.llamados
        .filter(
          (l) =>
            l.sede_id === sede &&
            (l.estado === 'pendiente' || l.estado === 'asignado') &&
            t(l.creado_en) > Date.now() - 86_400_000,
        )
        .sort((a, z) => t(a.creado_en) - t(z.creado_en))
        .map((l) => ({
          ...l,
          bloque: punto(e, l.bloque_id)?.nombre,
          asignado_nombre: nombre(e, l.asignado_a) || null,
          creado_por_nombre: nombre(e, l.creado_por),
        })),
    };
  }

  if (metodo === 'GET' && ruta === '/api/viajes') {
    const yo = requiere(u);
    const sede = sedeConsulta(yo, q.get('sede'));
    const anulados = q.get('anulados') === '1' && (yo.rol === 'jefe_sede' || yo.rol === 'admin');
    return {
      cuerpo: viajesDelDia(
        e,
        sede,
        q.get('fecha') ?? hoyLocal(),
        yo.rol === 'transportador' ? yo.id : undefined,
        anulados,
      ),
    };
  }

  if (metodo === 'GET' && ruta === '/api/fallas') {
    const sede = sedeConsulta(requiere(u), q.get('sede'));
    return {
      cuerpo: e.fallas
        .filter((f) => f.sede_id === sede && !f.fin)
        .map((f) => ({
          id: f.id,
          tipo: f.tipo,
          tipo_nombre: TIPOS_FALLA.find((x) => x.codigo === f.tipo)?.nombre ?? f.tipo,
          descripcion: f.descripcion,
          inicio: f.inicio,
          recurso: e.recursos.find((r) => r.id === f.recurso_id)?.codigo ?? null,
          punto: f.punto_id ? (punto(e, f.punto_id)?.nombre ?? null) : null,
          reportado_por: nombre(e, f.usuario_id),
        })),
    };
  }

  if (metodo === 'GET' && ruta === '/api/tablero') {
    const sede = sedeConsulta(requiere(u, 'lider_corte', 'jefe_sede', 'gerencia', 'admin'), q.get('sede'));
    const r = indicadores(e, sede, q.get('fecha') ?? hoyLocal());
    if (!r) throw new Http(404, 'Sede no encontrada.');
    return { cuerpo: r };
  }

  if (metodo === 'GET' && ruta === '/api/tablero/sedes') {
    requiere(u, 'gerencia', 'admin');
    const fecha = q.get('fecha') ?? hoyLocal();
    return { cuerpo: e.sedes.map((s) => indicadores(e, s.id, fecha)) };
  }

  if (metodo === 'GET' && ruta === '/api/exportar/viajes.csv') {
    const sede = sedeConsulta(requiere(u, 'jefe_sede', 'gerencia', 'admin'), q.get('sede'));
    const filas = viajesDelDia(e, sede, q.get('desde') ?? hoyLocal()).reverse();
    const lineas = [
      ['id', 'transportador', 'origen', 'destino', 'cantidad', 'unidad', ...EVENTOS_VIAJE].join(';'),
      ...filas.map((v) =>
        [
          v.id,
          v.transportador,
          v.origen,
          v.destino,
          v.cantidad,
          v.unidad,
          ...EVENTOS_VIAJE.map((x) => v.eventos[x] ?? ''),
        ].join(';'),
      ),
    ];
    return { cuerpo: null, csv: '﻿' + lineas.join('\r\n') };
  }

  if (ruta === '/api/lecturas' && metodo === 'POST') {
    const yo = requiere(u, 'recibidor', 'jefe_sede', 'admin');
    const lote = LoteLecturasSchema.safeParse(cuerpo);
    if (!lote.success) throw new Http(400, 'Lecturas inválidas');
    const sede = sedeConsulta(yo, lote.data.sede_id ?? null);
    const porCodigo = new Map(
      e.usuarios
        .filter((x) => x.sede_id === sede && x.codigo_barras)
        .map((x) => [normalizarCodigo(x.codigo_barras!), x.id]),
    );
    const codigos = [...new Set(lote.data.lecturas.map((l) => l.codigo_transportador))];
    let nuevas = 0;
    for (const l of lote.data.lecturas) {
      const tr = porCodigo.get(normalizarCodigo(l.codigo_transportador)) ?? null;
      const existente = e.lecturas.find(
        (x) =>
          x.sede_id === sede && x.codigo === l.codigo_transportador && t(x.ocurrido_en) === t(l.ocurrido_en),
      );
      if (existente) {
        existente.transportador_id ??= tr;
        continue;
      }
      e.lecturas.push({
        id: e.sec++,
        sede_id: sede,
        codigo: l.codigo_transportador,
        transportador_id: tr,
        baldes: l.baldes,
        ocurrido_en: iso(t(l.ocurrido_en)),
        novedad: l.novedad,
        viaje_id: null,
      });
      nuevas++;
    }
    const tiempos = lote.data.lecturas.map((l) => t(l.ocurrido_en));
    const r = emparejarPendientes(
      e,
      sede,
      Math.min(...tiempos) - 86_400_000,
      Math.max(...tiempos) + 60_000,
      yo.id,
    );
    const resultado: ResultadoImportacion = {
      leidas: lote.data.lecturas.length,
      nuevas,
      emparejadas: r.emparejadas,
      sin_transportador: codigos.filter((k) => !porCodigo.has(normalizarCodigo(k))),
      sin_viaje: r.pendientes - r.emparejadas,
    };
    return { cuerpo: resultado };
  }

  if ((m = ruta.match(/^\/api\/viajes\/([0-9a-f-]+)$/i)) && metodo === 'PATCH') {
    const yo = requiere(u, 'jefe_sede', 'admin');
    return { cuerpo: corregirViaje(e, m[1]!.toLowerCase(), yo, b) };
  }

  if ((m = ruta.match(/^\/api\/historial\/(viaje|recurso)\/(.+)$/)) && metodo === 'GET') {
    const yo = requiere(u, 'jefe_sede', 'admin');
    return {
      cuerpo: e.cambios
        .filter(
          (c) =>
            c.tabla === m![1] &&
            c.registro_id === m![2]!.toLowerCase() &&
            (yo.rol === 'admin' || c.sede_id === yo.sede_id),
        )
        .sort((a, z) => t(z.en) - t(a.en))
        .map((c) => ({
          id: c.id,
          accion: c.accion,
          antes: c.antes,
          despues: c.despues,
          motivo: c.motivo,
          en: c.en,
          usuario: nombre(e, c.usuario_id),
        })),
    };
  }

  // Usuarios, cuentas y equipos
  if (ruta === '/api/usuarios' && metodo === 'GET') {
    const yo = requiere(u, 'jefe_sede', 'admin');
    return {
      cuerpo: e.usuarios
        .filter((x) => !yo.sede_id || x.sede_id === yo.sede_id)
        .map(({ id, documento, nombre: n, rol, sede_id, activo, codigo_barras }) => ({
          id,
          documento,
          nombre: n,
          rol,
          sede_id,
          activo,
          codigo_barras,
        })),
    };
  }
  if (ruta === '/api/usuarios' && metodo === 'POST') {
    const yo = requiere(u, 'jefe_sede', 'admin');
    const rol = b.rol as Rol;
    const sede = (b.sede_id as string | null) ?? null;
    const documento = String(b.documento ?? '').trim();
    const codigo = b.codigo_barras ? String(b.codigo_barras).trim() : null;
    if (
      documento.length < 3 ||
      String(b.nombre ?? '').trim().length < 3 ||
      !ROLES.includes(rol) ||
      !PIN_VALIDO.test(String(b.pin))
    )
      throw new Http(400, 'Datos inválidos');
    if (
      yo.rol === 'jefe_sede' &&
      (sede !== yo.sede_id || !['transportador', 'lider_corte', 'recibidor'].includes(rol))
    )
      throw new Http(403, 'Un jefe de sede solo crea transportadores, líderes y recibidores de su sede.');
    if (!sede && !ROLES_GLOBALES.includes(rol)) throw new Http(400, 'Este rol necesita sede.');
    if (e.usuarios.some((x) => x.documento === documento || (codigo && x.codigo_barras === codigo)))
      throw new Http(409, 'Ya existe un usuario con ese documento o código de barras.');
    const id = Math.max(...e.usuarios.map((x) => x.id)) + 1;
    e.usuarios.push({
      id,
      documento,
      nombre: String(b.nombre).trim(),
      rol,
      sede_id: sede,
      pin: String(b.pin),
      codigo_barras: codigo,
      activo: true,
    });
    return { estado: 201, cuerpo: { id } };
  }
  if ((m = ruta.match(/^\/api\/usuarios\/(\d+)$/)) && metodo === 'PATCH') {
    const yo = requiere(u, 'jefe_sede', 'admin');
    const x = e.usuarios.find((z) => z.id === Number(m![1]) && (!yo.sede_id || z.sede_id === yo.sede_id));
    if (!x) throw new Http(404, 'Usuario no encontrado.');
    if (typeof b.activo === 'boolean') x.activo = b.activo;
    if (typeof b.pin === 'string') {
      if (!PIN_VALIDO.test(b.pin)) throw new Http(400, 'El PIN debe tener de 4 a 6 dígitos.');
      x.pin = b.pin;
    }
    if (typeof b.codigo_barras === 'string') x.codigo_barras = b.codigo_barras.trim();
    return { cuerpo: { ok: true } };
  }
  if (ruta === '/api/cuentas' && metodo === 'GET') {
    requiere(u, 'jefe_sede', 'admin');
    return {
      cuerpo: [...e.cuentas].sort(
        (a, z) => Number(z.activo) - Number(a.activo) || a.nombre.localeCompare(z.nombre),
      ),
    };
  }
  if (ruta === '/api/cuentas' && metodo === 'POST') {
    requiere(u, 'jefe_sede', 'admin');
    const codigo = String(b.codigo ?? '').trim();
    const n = String(b.nombre ?? '').trim();
    if (!codigo || n.length < 2) throw new Http(400, 'Código y nombre son obligatorios.');
    const c = e.cuentas.find((x) => x.codigo === codigo);
    if (c) Object.assign(c, { nombre: n, activo: true });
    else e.cuentas.push({ codigo, nombre: n, activo: true });
    return { estado: 201, cuerpo: { ok: true } };
  }
  if ((m = ruta.match(/^\/api\/cuentas\/(.+)$/)) && metodo === 'PATCH') {
    requiere(u, 'jefe_sede', 'admin');
    const c = e.cuentas.find((x) => x.codigo === decodeURIComponent(m![1]!));
    if (typeof b.activo !== 'boolean') throw new Http(400, 'Indique activo: true o false.');
    if (!c) throw new Http(404, 'Cuenta no encontrada.');
    c.activo = b.activo;
    return { cuerpo: { ok: true } };
  }
  if (ruta === '/api/recursos' && metodo === 'GET') {
    const yo = requiere(u, 'jefe_sede', 'admin');
    const sede = yo.sede_id ?? q.get('sede');
    return {
      cuerpo: e.recursos
        .filter((r) => !sede || r.sede_id === sede)
        .sort(
          (a, z) =>
            a.sede_id.localeCompare(z.sede_id) ||
            Number(z.activo) - Number(a.activo) ||
            a.codigo.length - z.codigo.length ||
            a.codigo.localeCompare(z.codigo),
        ),
    };
  }
  if (ruta === '/api/recursos' && metodo === 'POST') {
    const yo = requiere(u, 'jefe_sede', 'admin');
    const sede = yo.sede_id ?? (b.sede_id as string | undefined);
    const codigo = String(b.codigo ?? '').trim();
    if (!codigo || !b.tipo) throw new Http(400, 'Indique código y tipo del equipo.');
    const s = e.sedes.find((x) => x.id === sede);
    if (!s) throw new Http(400, 'Indique la sede.');
    if (!TIPOS_RECURSO[s.medio].includes(String(b.tipo)))
      throw new Http(400, `En esta sede los equipos son: ${TIPOS_RECURSO[s.medio].join(', ')}.`);
    if (e.recursos.some((r) => r.sede_id === s.id && r.codigo === codigo))
      throw new Http(409, `Ya existe el equipo ${codigo} en la sede.`);
    const id = Math.max(0, ...e.recursos.map((r) => r.id)) + 1;
    const capacidad = typeof b.capacidad === 'number' ? b.capacidad : null;
    e.recursos.push({ id, sede_id: s.id, codigo, tipo: String(b.tipo), capacidad, activo: true });
    registrarCambio(
      e,
      s.id,
      'recurso',
      id,
      'crear',
      null,
      { codigo, tipo: b.tipo, capacidad, sede_id: s.id },
      null,
      yo.id,
    );
    return { estado: 201, cuerpo: { id } };
  }
  if ((m = ruta.match(/^\/api\/recursos\/(\d+)$/)) && metodo === 'PATCH') {
    const yo = requiere(u, 'jefe_sede', 'admin');
    const r = e.recursos.find((x) => x.id === Number(m![1]));
    if (!r || !(yo.rol === 'admin' || yo.sede_id === r.sede_id))
      throw new Http(404, 'Equipo no encontrado en su sede.');
    const antes = { codigo: r.codigo, capacidad: r.capacidad, activo: r.activo };
    const nuevo = { ...antes };
    if (typeof b.codigo === 'string') nuevo.codigo = b.codigo.trim();
    if (b.capacidad === null || typeof b.capacidad === 'number')
      nuevo.capacidad = b.capacidad as number | null;
    if (typeof b.activo === 'boolean') nuevo.activo = b.activo;
    if (
      nuevo.codigo !== r.codigo &&
      e.recursos.some((x) => x.sede_id === r.sede_id && x.codigo === nuevo.codigo && x.id !== r.id)
    )
      throw new Http(409, `Ya existe el equipo ${nuevo.codigo} en la sede.`);
    Object.assign(r, nuevo);
    registrarCambio(e, r.sede_id, 'recurso', r.id, 'editar', antes, nuevo, null, yo.id);
    return { cuerpo: { ok: true } };
  }

  // Rutas asignadas por el jefe de sede al tractorista (piloto en seco de Caribe)
  if (ruta === '/api/rutas' && metodo === 'GET') {
    const yo = requiere(u);
    const sede = sedeConsulta(yo, q.get('sede'));
    const { desde, hasta } = ventanaDia(q.get('fecha') ?? hoyLocal());
    return {
      cuerpo: e.rutas
        .filter(
          (r) =>
            r.sede_id === sede &&
            t(r.hora_plan) >= desde &&
            t(r.hora_plan) < hasta &&
            (yo.rol !== 'transportador' || r.transportador_id === yo.id),
        )
        .sort((a, z) => t(a.hora_plan) - t(z.hora_plan))
        .map((r) => vistaRuta(e, r)),
    };
  }
  if (ruta === '/api/rutas' && metodo === 'POST') {
    const yo = requiere(u, 'jefe_sede', 'admin');
    const sede = yo.sede_id ?? (b.sede_id as string | undefined) ?? null;
    if (!sede) throw new Http(400, 'Indique la sede.');
    const paradas = Array.isArray(b.paradas)
      ? (b.paradas as { bloque_id: number; baldes_plan: number }[])
      : [];
    const transportador = e.usuarios.find(
      (x) => x.id === b.transportador_id && x.sede_id === sede && x.rol === 'transportador' && x.activo,
    );
    if (!transportador) throw new Http(400, 'Elija el tractorista.');
    if (!paradas.length) throw new Http(400, 'Agregue al menos un bloque.');
    if (new Set(paradas.map((p) => p.bloque_id)).size !== paradas.length)
      throw new Http(400, 'Un bloque está repetido en la ruta.');
    for (const p of paradas) {
      if (
        !e.puntos.some((x) => x.id === p.bloque_id && x.sede_id === sede && x.tipo === 'bloque' && x.activo)
      )
        throw new Http(400, 'Un bloque no es de la sede.');
      if (!Number.isInteger(p.baldes_plan) || p.baldes_plan < 0) throw new Http(400, 'Baldes inválidos.');
    }
    const recurso = b.recurso_id === null || b.recurso_id === undefined ? null : Number(b.recurso_id);
    if (recurso !== null && !e.recursos.some((r) => r.id === recurso && r.sede_id === sede))
      throw new Http(400, 'El equipo no es de la sede.');
    const destino = e.puntos.find((x) => x.sede_id === sede && x.tipo === 'poscosecha' && x.activo);
    if (!destino) throw new Http(400, 'La sede no tiene poscosecha.');
    if (typeof b.hora_plan !== 'string' || Number.isNaN(t(b.hora_plan)))
      throw new Http(400, 'Indique la hora.');
    const id = typeof b.id === 'string' && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id.toLowerCase() : idServidor(e);
    if (e.rutas.some((r) => r.id === id)) return { estado: 201, cuerpo: { id } };
    e.rutas.push({
      id,
      sede_id: sede,
      transportador_id: transportador.id,
      recurso_id: recurso,
      hora_plan: iso(t(b.hora_plan)),
      destino_id: destino.id,
      paradas: paradas.map((p) => ({
        bloque_id: p.bloque_id,
        baldes_plan: p.baldes_plan,
        viaje_id: null,
        llegada: null,
        salida: null,
        baldes_real: null,
      })),
      estado: 'programada',
      llegada_poscosecha: null,
      fin_descargue: null,
      nota: typeof b.nota === 'string' && b.nota.trim() ? b.nota.trim().slice(0, 200) : null,
      creado_por: yo.id,
      creado_en: iso(ahora()),
    });
    return { estado: 201, cuerpo: { id } };
  }
  if ((m = ruta.match(/^\/api\/rutas\/([0-9a-f-]+)$/i)) && metodo === 'PATCH') {
    const yo = requiere(u, 'jefe_sede', 'admin');
    const r = e.rutas.find((x) => x.id === m![1]!.toLowerCase());
    if (!r || !(yo.rol === 'admin' || yo.sede_id === r.sede_id)) throw new Http(404, 'Ruta no encontrada.');
    if (b.estado === 'cancelada') {
      if (r.estado === 'completada') throw new Http(400, 'La ruta ya se completó.');
      r.estado = 'cancelada';
    }
    return { cuerpo: vistaRuta(e, r) };
  }
  if ((m = ruta.match(/^\/api\/rutas\/([0-9a-f-]+)\/avance$/i)) && metodo === 'POST') {
    const yo = requiere(u, 'transportador', 'jefe_sede', 'admin');
    const r = e.rutas.find((x) => x.id === m![1]!.toLowerCase());
    if (
      !r ||
      (yo.rol === 'transportador'
        ? r.transportador_id !== yo.id
        : yo.rol === 'jefe_sede' && yo.sede_id !== r.sede_id)
    )
      throw new Http(404, 'Ruta no encontrada.');
    if (r.estado === 'cancelada' || r.estado === 'completada')
      throw new Http(400, 'La ruta ya no está activa.');
    const cuando = typeof b.ocurrido_en === 'string' ? iso(t(b.ocurrido_en)) : iso(ahora());
    if (t(cuando) > ahora() + 10 * 60_000) throw new Http(400, 'La hora del teléfono está adelantada.');
    const enBloque = r.paradas.find((p) => p.llegada && !p.salida);
    const parada = r.paradas.find((p) => p.bloque_id === b.bloque_id);
    const evento = (v: Viaje, tipo: TipoEvento) => {
      if (!v.eventos[tipo]) v.eventos[tipo] = cuando;
    };
    switch (b.accion) {
      case 'llegada_bloque': {
        if (!parada) throw new Http(400, 'El bloque no está en la ruta.');
        if (enBloque)
          throw new Http(400, `Primero registre la salida de ${punto(e, enBloque.bloque_id)?.nombre}.`);
        if (parada.llegada) throw new Http(400, 'Ya registró la llegada a ese bloque.');
        if (r.llegada_poscosecha) throw new Http(400, 'La ruta ya llegó a poscosecha.');
        const v: Viaje = {
          id: idServidor(e),
          sede_id: r.sede_id,
          transportador_id: r.transportador_id,
          recurso_id: r.recurso_id,
          llamado_id: null,
          origen_id: parada.bloque_id,
          destino_id: r.destino_id,
          producto: 'flor',
          cantidad: parada.baldes_plan,
          unidad: 'balde',
          creado_en: cuando,
          anulado: false,
          eventos: {},
          desde_lectura: [],
          contenido: [],
        };
        e.viajes.push(v);
        evento(v, 'llegada_bloque');
        parada.viaje_id = v.id;
        parada.llegada = cuando;
        r.estado = 'en_curso';
        break;
      }
      case 'salida_bloque': {
        if (!parada || parada !== enBloque) throw new Http(400, 'Registre primero la llegada a ese bloque.');
        const baldes = Number(b.baldes);
        if (!Number.isInteger(baldes) || baldes < 0) throw new Http(400, 'Indique los baldes cargados.');
        parada.salida = cuando;
        parada.baldes_real = baldes;
        const v = e.viajes.find((x) => x.id === parada.viaje_id)!;
        v.cantidad = baldes;
        evento(v, 'salida_bloque');
        break;
      }
      case 'llegada_poscosecha': {
        if (enBloque)
          throw new Http(400, `Primero registre la salida de ${punto(e, enBloque.bloque_id)?.nombre}.`);
        if (!r.paradas.some((p) => p.salida)) throw new Http(400, 'Aún no ha cargado en ningún bloque.');
        if (r.llegada_poscosecha) throw new Http(400, 'Ya registró la llegada a poscosecha.');
        r.llegada_poscosecha = cuando;
        for (const p of r.paradas)
          if (p.viaje_id)
            evento(
              e.viajes.find((x) => x.id === p.viaje_id)!,
              'llegada_destino',
            );
        break;
      }
      case 'fin_descargue': {
        if (!r.llegada_poscosecha) throw new Http(400, 'Registre primero la llegada a poscosecha.');
        r.fin_descargue = cuando;
        r.estado = 'completada';
        for (const p of r.paradas)
          if (p.viaje_id)
            evento(
              e.viajes.find((x) => x.id === p.viaje_id)!,
              'fin_descargue',
            );
        break;
      }
      default:
        throw new Http(400, 'Acción desconocida.');
    }
    return { cuerpo: vistaRuta(e, r) };
  }

  // Trailers de la sede con tractores: frentes de corte, trailers llenos y movimientos del tractor.
  if (ruta === '/api/trailers' && metodo === 'GET') {
    const yo = requiere(u);
    return { cuerpo: vistaTrailers(e, sedeConsulta(yo, q.get('sede'))) };
  }
  if (ruta === '/api/productos' && metodo === 'POST') {
    const yo = requiere(u, 'jefe_sede', 'admin');
    const sede = yo.sede_id ?? (b.sede_id as string | undefined) ?? null;
    if (!sede) throw new Http(400, 'Indique la sede.');
    const codigo = String(b.codigo ?? '')
      .trim()
      .toUpperCase();
    const nombreP = String(b.nombre ?? '').trim();
    const rendimiento = Number(b.rendimiento);
    const tallos = Number(b.tallos_trailer);
    if (!codigo || !nombreP) throw new Http(400, 'Escriba el código y el nombre del producto.');
    if (!(rendimiento > 0) || !(tallos > 0))
      throw new Http(400, 'El rendimiento y los tallos deben ser mayores que cero.');
    const x = e.productos.find((p) => p.sede_id === sede && p.codigo === codigo);
    if (x) Object.assign(x, { nombre: nombreP, rendimiento, tallos_trailer: tallos });
    else e.productos.push({ sede_id: sede, codigo, nombre: nombreP, rendimiento, tallos_trailer: tallos });
    return { cuerpo: { ok: true } };
  }
  if (ruta === '/api/frentes' && metodo === 'POST') {
    const yo = requiere(u, 'lider_corte', 'jefe_sede', 'admin');
    const sede = yo.sede_id ?? (b.sede_id as string | undefined) ?? null;
    if (!sede) throw new Http(400, 'Indique la sede.');
    const bloque = Number(b.bloque_id);
    if (!e.puntos.some((p) => p.id === bloque && p.sede_id === sede && p.tipo === 'bloque' && p.activo))
      throw new Http(400, 'El bloque no es de la sede.');
    if (!e.productos.some((p) => p.sede_id === sede && p.codigo === b.producto))
      throw new Http(400, 'Elija un producto configurado.');
    const cortadores = Number(b.cortadores);
    if (!Number.isInteger(cortadores) || cortadores < 1 || cortadores > 300)
      throw new Http(400, 'Indique cuántos cortadores hay (1 a 300).');
    // El jefe puede registrar el frente de otro líder (por ejemplo, el plan antes de empezar).
    const lider = typeof b.lider_id === 'number' && yo.rol !== 'lider_corte' ? b.lider_id : yo.id;
    const cuando = iso(ahora());
    // Un líder corta en un solo bloque a la vez: al pasarse, se cierra el anterior. El jefe puede
    // registrar varios cortes a su nombre (uno por bloque) mientras los líderes no los reportan.
    for (const f of e.frentes)
      if (
        f.sede_id === sede &&
        !f.hasta &&
        (yo.rol === 'lider_corte' ? f.lider_id === lider : f.lider_id === lider && f.bloque_id === bloque)
      )
        f.hasta = cuando;
    e.frentes.push({
      id: idServidor(e),
      sede_id: sede,
      lider_id: lider,
      bloque_id: bloque,
      producto: String(b.producto),
      cortadores,
      desde: cuando,
      hasta: null,
    });
    return { cuerpo: vistaTrailers(e, sede) };
  }
  if (ruta === '/api/frentes/fin' && metodo === 'POST') {
    const yo = requiere(u, 'lider_corte', 'jefe_sede', 'admin');
    const abierto =
      typeof b.frente_id === 'string' && yo.rol !== 'lider_corte'
        ? e.frentes.find((f) => f.id === b.frente_id && !f.hasta && (!yo.sede_id || f.sede_id === yo.sede_id))
        : e.frentes.find((f) => f.lider_id === yo.id && !f.hasta);
    if (!abierto) throw new Http(400, 'No hay un corte activo.');
    abierto.hasta = iso(ahora());
    return { cuerpo: vistaTrailers(e, abierto.sede_id) };
  }
  if (ruta === '/api/trailers/llenos' && metodo === 'POST') {
    const yo = requiere(u, 'lider_corte', 'jefe_sede', 'admin');
    const bloque = Number(b.bloque_id);
    const p = e.puntos.find((x) => x.id === bloque && x.tipo === 'bloque');
    if (!p || (yo.sede_id && p.sede_id !== yo.sede_id)) throw new Http(400, 'El bloque no es de la sede.');
    const cantidad = Number(b.cantidad ?? 1);
    if (!Number.isInteger(cantidad) || cantidad < 1) throw new Http(400, 'Cantidad inválida.');
    const vacios = e.trailers.filter((x) => x.punto_id === bloque && x.carga === 'vacio');
    if (vacios.length < cantidad)
      throw new Http(
        400,
        vacios.length
          ? `En el bloque solo hay ${vacios.length} vacíos.`
          : 'No hay trailers vacíos en el bloque.',
      );
    const frente = e.frentes.find((f) => f.bloque_id === bloque && !f.hasta);
    const cuando = iso(ahora());
    for (const x of vacios.slice(0, cantidad))
      Object.assign(x, {
        carga: 'lleno',
        lleno_en: cuando,
        origen_id: bloque,
        producto: frente?.producto ?? null,
      });
    return { cuerpo: vistaTrailers(e, p.sede_id) };
  }
  if (ruta === '/api/trailers/plan' && metodo === 'POST') {
    const yo = requiere(u, 'transportador', 'jefe_sede', 'admin');
    const tr = yo.rol === 'transportador' ? yo.id : Number(b.transportador_id);
    const persona = e.usuarios.find((x) => x.id === tr && x.rol === 'transportador' && x.activo);
    if (!persona || (yo.sede_id && persona.sede_id !== yo.sede_id))
      throw new Http(400, 'Tractorista inválido.');
    const sede = persona.sede_id!;
    e.planes = e.planes.filter((x) => x.transportador_id !== tr);
    const paradas = Array.isArray(b.paradas) ? (b.paradas as PlanE['paradas']) : [];
    if (paradas.length)
      e.planes.push({
        sede_id: sede,
        transportador_id: tr,
        cargar: Number(b.cargar) || 0,
        paradas: paradas.map((x) => ({
          bloque_id: Number(x.bloque_id),
          dejar: Number(x.dejar) || 0,
          recoger: Number(x.recoger) || 0,
        })),
        creado_en: iso(ahora()),
        creado_por: yo.id,
      });
    return { cuerpo: vistaTrailers(e, sede) };
  }
  if (ruta === '/api/trailers/movimiento' && metodo === 'POST') {
    const yo = requiere(u, 'transportador', 'jefe_sede', 'admin');
    const tr = yo.rol === 'transportador' ? yo.id : Number(b.transportador_id);
    const persona = e.usuarios.find((x) => x.id === tr && x.rol === 'transportador' && x.activo);
    if (!persona || (yo.sede_id && persona.sede_id !== yo.sede_id))
      throw new Http(400, 'Tractorista inválido.');
    const sede = persona.sede_id!;
    const pos = e.puntos.find((x) => x.sede_id === sede && x.tipo === 'poscosecha' && x.activo);
    if (!pos) throw new Http(400, 'La sede no tiene poscosecha.');
    const abordo = e.trailers.filter((x) => x.transportador_id === tr);
    const cantidad = Number(b.cantidad ?? 0);
    const cuando =
      typeof b.ocurrido_en === 'string' ? iso(Math.min(t(b.ocurrido_en), ahora())) : iso(ahora());
    const capacidad = parametrosDe(sede).capacidad_tractor ?? CAPACIDAD_TRACTOR;
    const exigirCantidad = () => {
      if (!Number.isInteger(cantidad) || cantidad < 1) throw new Http(400, 'Indique cuántos trailers.');
    };
    const bloque = () => {
      const id = Number(b.bloque_id);
      if (!e.puntos.some((x) => x.id === id && x.sede_id === sede && x.tipo === 'bloque' && x.activo))
        throw new Http(400, 'El bloque no es de la sede.');
      return id;
    };
    const nombreB = (id: number) => punto(e, id)?.nombre ?? 'el bloque';
    switch (b.accion) {
      case 'enganchar_vacios': {
        exigirCantidad();
        if (abordo.length + cantidad > capacidad)
          throw new Http(400, `El tractor lleva máximo ${capacidad} trailers; ya tiene ${abordo.length}.`);
        const libres = e.trailers.filter((x) => x.punto_id === pos.id && x.carga === 'vacio');
        if (libres.length < cantidad) throw new Http(400, `En poscosecha solo hay ${libres.length} vacíos.`);
        for (const x of libres.slice(0, cantidad)) Object.assign(x, { punto_id: null, transportador_id: tr });
        break;
      }
      case 'dejar_vacios': {
        exigirCantidad();
        const id = bloque();
        const vacios = abordo.filter((x) => x.carga === 'vacio');
        if (vacios.length < cantidad) throw new Http(400, `Solo lleva ${vacios.length} vacíos.`);
        for (const x of vacios.slice(0, cantidad)) Object.assign(x, { punto_id: id, transportador_id: null });
        break;
      }
      case 'recoger_llenos': {
        exigirCantidad();
        const id = bloque();
        if (abordo.length + cantidad > capacidad)
          throw new Http(400, `El tractor lleva máximo ${capacidad} trailers; ya tiene ${abordo.length}.`);
        // Los que se llenaron primero salen primero. Si el líder no marcó todos, se toman los vacíos que
        // el tractorista ve llenos y quedan registrados como llenos a esa hora.
        const llenos = e.trailers
          .filter((x) => x.punto_id === id && x.carga === 'lleno')
          .sort((a, z) => t(a.lleno_en ?? cuando) - t(z.lleno_en ?? cuando));
        const vacios = e.trailers.filter((x) => x.punto_id === id && x.carga === 'vacio');
        if (llenos.length + vacios.length < cantidad)
          throw new Http(400, `En ${nombreB(id)} solo hay ${llenos.length + vacios.length} trailers.`);
        const frente = e.frentes.find((f) => f.bloque_id === id && !f.hasta);
        const tomar = [...llenos, ...vacios].slice(0, cantidad);
        for (const x of tomar) {
          if (x.carga === 'vacio')
            Object.assign(x, {
              carga: 'lleno',
              lleno_en: null,
              origen_id: id,
              producto: frente?.producto ?? null,
            });
          Object.assign(x, { punto_id: null, transportador_id: tr, recogido_en: cuando });
        }
        break;
      }
      case 'descargar': {
        const llenos = abordo.filter((x) => x.carga === 'lleno');
        if (!llenos.length) throw new Http(400, 'No lleva trailers llenos.');
        e.entregas.push({
          id: idServidor(e),
          sede_id: sede,
          transportador_id: tr,
          en: cuando,
          trailers: llenos.map((x) => ({
            codigo: x.codigo,
            bloque_id: x.origen_id,
            producto: x.producto,
            lleno_en: x.lleno_en,
          })),
        });
        // Descargados, quedan vacíos en poscosecha (con el agua cambiada) para el siguiente viaje.
        for (const x of abordo)
          Object.assign(x, {
            carga: 'vacio',
            punto_id: pos.id,
            transportador_id: null,
            origen_id: null,
            producto: null,
            lleno_en: null,
            recogido_en: null,
          });
        e.planes = e.planes.filter((x) => x.transportador_id !== tr);
        break;
      }
      case 'soltar_vacios': {
        for (const x of abordo.filter((z) => z.carga === 'vacio'))
          Object.assign(x, { punto_id: pos.id, transportador_id: null });
        if (!abordo.some((x) => x.carga === 'lleno'))
          e.planes = e.planes.filter((x) => x.transportador_id !== tr);
        break;
      }
      default:
        throw new Http(400, 'Acción desconocida.');
    }
    return { cuerpo: vistaTrailers(e, sede) };
  }

  throw new Http(404, 'Función no disponible en la demo.');
}

const CAPACIDAD_TRACTOR = 8;

function vistaTrailers(e: Estado, sede: string) {
  const pos = e.puntos.find((x) => x.sede_id === sede && x.tipo === 'poscosecha' && x.activo);
  const { desde } = ventanaDia(hoyLocal());
  return {
    sede_id: sede,
    poscosecha_id: pos?.id ?? 0,
    capacidad_tractor: parametrosDe(sede).capacidad_tractor ?? CAPACIDAD_TRACTOR,
    costo_trailer_cop: parametrosDe(sede).costo_trailer_cop ?? null,
    productos: e.productos.filter((p) => p.sede_id === sede).map(({ sede_id: _, ...p }) => p),
    trailers: e.trailers.filter((x) => x.sede_id === sede).map(({ sede_id: _, origen_id: __, ...x }) => x),
    frentes: e.frentes
      .filter((f) => f.sede_id === sede && (!f.hasta || t(f.hasta) >= desde))
      .map(({ sede_id: _, ...f }) => ({ ...f, lider: nombre(e, f.lider_id) })),
    entregas: e.entregas
      .filter((x) => x.sede_id === sede && t(x.en) >= desde)
      .map(({ sede_id: _, ...x }) => x),
    planes: e.planes
      .filter((x) => x.sede_id === sede)
      .map(({ sede_id: _, ...x }) => ({ ...x, transportador: nombre(e, x.transportador_id) })),
  };
}

/** Atiende una petición a /api/* como lo haría el servidor. */
/** PIN de 4 a 6 dígitos, o su huella si ya pasó por huellaPin. */
const PIN_VALIDO = /^(\d{4,6}|h:[0-9a-f]{64})$/;

/**
 * Huella SHA-256 del PIN. La base compartida guarda cada operación tal como llegó, y cualquiera con el
 * enlace del piloto puede leerla: así ningún PIN nuevo queda escrito allí.
 */
export async function huellaPin(pin: string): Promise<string> {
  const datos = new TextEncoder().encode(`transporte-interno:${pin}`);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', datos));
  return 'h:' + [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export async function responder(entrada: string, init: RequestInit = {}): Promise<Response> {
  await new Promise((r) => setTimeout(r, 120)); // latencia aproximada de la red
  const e = cargar();
  const url = new URL(entrada, 'https://demo.local');
  const metodo = (init.method ?? 'GET').toUpperCase();
  const auth = new Headers(init.headers).get('authorization') ?? '';
  const id = Number(auth.match(/^Bearer demo\.(\d+)$/)?.[1]);
  const u = e.usuarios.find((x) => x.id === id && x.activo) ?? null;
  let cuerpo: unknown = undefined;
  if (typeof init.body === 'string') {
    try {
      cuerpo = JSON.parse(init.body);
    } catch {
      return json(400, { error: 'Cuerpo inválido' });
    }
  }
  // El PIN nunca sale del teléfono: al ingresar se compara su huella, y al crear o cambiar un usuario
  // se guarda la huella en lugar del PIN.
  const c = cuerpo as Record<string, unknown> | undefined;
  if (c && typeof c.pin === 'string' && /^\d{4,6}$/.test(c.pin)) {
    if (url.pathname === '/api/sesion') c.pin_huella = await huellaPin(c.pin);
    else if (url.pathname.startsWith('/api/usuarios')) {
      c.pin = await huellaPin(c.pin);
      init = { ...init, body: JSON.stringify(c) };
    }
  }
  const cambia = metodo !== 'GET' && url.pathname !== '/api/sesion';
  const op: OperacionCompartida | null =
    compartido && cambia && u
      ? {
          id: uuid(),
          ts: Date.now(),
          metodo,
          ruta: url.pathname + url.search,
          cuerpo: typeof init.body === 'string' ? init.body : null,
          usuario_id: u.id,
        }
      : null;
  try {
    if (op) reloj = op.ts;
    const r = atender(e, metodo, url, cuerpo, u);
    reloj = null;
    if (op && compartido) {
      // Se guarda antes de responder: si no se pudo guardar, el teléfono lo reintenta.
      try {
        await compartido.escribir(op);
        compartido.ops.set(op.id, op);
      } catch {
        memoria = null;
        return json(503, { error: 'No se pudo guardar en la base compartida. Se reintentará.' });
      }
    }
    persistir();
    if (r.csv !== undefined)
      return new Response(r.csv, { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8' } });
    return json(r.estado ?? 200, r.cuerpo);
  } catch (err) {
    reloj = null;
    // Un rechazo pudo dejar cambios a medias en memoria: se rehace el estado.
    if (compartido) memoria = null;
    else persistir();
    if (err instanceof Http) return json(err.estado, { error: err.message });
    console.error(err);
    return json(500, { error: 'Error interno de la demo.' });
  }
}

function json(estado: number, cuerpo: unknown) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { 'content-type': 'application/json' },
  });
}
