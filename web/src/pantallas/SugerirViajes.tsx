// Propuesta de viajes del día desde la demanda de cada bloque: el jefe anota los baldes por recoger en
// cada bloque (del plan de corte validado), la app arma viajes que llenan el tractor recorriendo lo menos
// posible por la red vial, los reparte entre los tractoristas con hora de salida, y el jefe los asigna.
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import type { Maestros } from '@shared/dominio';
import { api, ErrorApi, post } from '../lib/api';
import { METROS_POR_MINUTO, redDe } from '../lib/mapa/datos';
import { proponerViajes, repartir, type ViajePropuesto } from '../lib/mapa/optimizar';
import { textoDistancia } from '../lib/mapa/red';
import { nuevoId } from '../lib/registro';
import { CAPACIDAD_POR_DEFECTO, hoyLocal, porNumero, proximoCuarto, type RecursoSede } from '../lib/rutas';
import { vibrar, vocabulario } from '../lib/vocabulario';
import { Contador, Hoja, Opciones, avisar, hora } from '../ui';

const MapaRuta = lazy(() => import('./MapaRuta'));

/** Supuestos de tiempo por parada y por descargue (estándar de la demo para Caribe; validar en el piloto). */
const CARGUE_MIN = 10;
const DESCARGUE_MIN = 10;

interface Propuesta {
  viaje: ViajePropuesto;
  persona: number;
  salidaMs: number;
  minutos: number;
}

/** "2026-12-16T07:30:00-05:00" a partir de una marca de tiempo. */
function isoLocal(ms: number) {
  return new Date(ms - 5 * 3_600_000).toISOString().slice(0, 19) + '-05:00';
}

export default function SugerirViajes(props: {
  maestros: Maestros;
  sede: string;
  alCerrar: () => void;
  alGuardar: () => void;
}) {
  const voc = vocabulario(props.maestros, props.sede);
  const bloques = props.maestros.puntos
    .filter((p) => p.sede_id === props.sede && p.tipo === 'bloque')
    .sort(porNumero);
  const personas = props.maestros.transportadores.filter((t) => t.sede_id === props.sede);
  const [demanda, setDemanda] = useState<{ bloque_id: number; baldes: number }[]>([]);
  const [buscar, setBuscar] = useState('');
  const [elegidas, setElegidas] = useState<number[]>(() => personas.map((p) => p.id));
  const [inicio, setInicio] = useState(proximoCuarto);
  const [equipos, setEquipos] = useState<RecursoSede[]>([]);
  const [propuestas, setPropuestas] = useState<Propuesta[] | null>(null);
  const [vista, setVista] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (propuestas) titulo.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [propuestas]);

  useEffect(() => {
    void api<RecursoSede[]>(`/api/recursos?sede=${props.sede}`)
      .then((r) => setEquipos(r.filter((x) => x.activo && x.sede_id === props.sede && x.tipo !== 'remolque')))
      .catch(() => setEquipos([]));
  }, [props.sede]);

  const capacidad = equipos[0]?.capacidad ?? CAPACIDAD_POR_DEFECTO;
  const total = demanda.reduce((a, d) => a + d.baldes, 0);
  const bloque = (id: number) => bloques.find((b) => b.id === id);
  const porCodigo = useMemo(() => new Map(bloques.map((b) => [b.codigo, b])), [bloques]);
  const visibles = buscar.trim()
    ? bloques.filter((b) => b.nombre.toLowerCase().includes(buscar.trim().toLowerCase()))
    : bloques;
  // Si la demanda cambia, la propuesta anterior ya no vale.
  useEffect(() => setPropuestas(null), [demanda, elegidas, inicio]);

  const alternar = (id: number) =>
    setDemanda((ds) =>
      ds.some((d) => d.bloque_id === id)
        ? ds.filter((d) => d.bloque_id !== id)
        : [...ds, { bloque_id: id, baldes: 0 }],
    );

  async function calcular() {
    setError(null);
    try {
      const red = await redDe(props.sede);
      if (!red) throw new Error('Esta sede no tiene mapa para calcular recorridos.');
      const viajes = proponerViajes(
        demanda
          .filter((d) => d.baldes > 0)
          .map((d) => ({ codigo: bloque(d.bloque_id)!.codigo, baldes: d.baldes })),
        { capacidad, distancia: (a, b) => red.tramo(a, b).metros },
      );
      const inicioMs = Date.parse(`${hoyLocal()}T${inicio}:00-05:00`);
      setPropuestas(
        repartir(viajes, elegidas, inicioMs, {
          metrosPorMinuto: METROS_POR_MINUTO,
          cargueMin: CARGUE_MIN,
          descargueMin: DESCARGUE_MIN,
        }),
      );
      setVista(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo calcular.');
    }
  }

  async function asignar() {
    if (!propuestas) return;
    setEnviando(true);
    setError(null);
    let hechas = 0;
    try {
      for (const p of propuestas) {
        const i = elegidas.indexOf(p.persona);
        await post('/api/rutas', {
          id: nuevoId(),
          sede_id: props.sede,
          transportador_id: p.persona,
          recurso_id: equipos.length ? equipos[i % equipos.length]!.id : null,
          hora_plan: isoLocal(p.salidaMs),
          paradas: p.viaje.paradas.map((x) => ({
            bloque_id: porCodigo.get(x.codigo)!.id,
            baldes_plan: x.baldes,
          })),
          nota: 'Sugerida por la app según la demanda de los bloques',
        });
        hechas++;
      }
      vibrar();
      avisar(`${hechas} ${hechas === 1 ? 'ruta asignada' : 'rutas asignadas'}`);
      props.alGuardar();
    } catch (e) {
      setError(
        `${hechas ? `Se asignaron ${hechas} de ${propuestas.length}. ` : ''}${
          e instanceof ErrorApi ? e.message : 'No se pudieron asignar las rutas.'
        }`,
      );
    } finally {
      setEnviando(false);
    }
  }

  const nombrePersona = (id: number) => personas.find((p) => p.id === id)?.nombre ?? '';
  const falta = !demanda.length
    ? 'Elija los bloques con corte'
    : demanda.some((d) => d.baldes === 0)
      ? 'Anote los baldes de cada bloque'
      : !elegidas.length
        ? `Elija al menos un ${voc.persona}`
        : null;
  const elegida = propuestas?.[vista];
  const kmTotal = (propuestas ?? []).reduce((a, p) => a + p.viaje.metros, 0);

  return (
    <Hoja
      titulo="Sugerir viajes del día"
      alCerrar={props.alCerrar}
      pie={
        <>
          {error && <div className="aviso error">{error}</div>}
          {propuestas ? (
            <button className="boton primario gigante" disabled={enviando} onClick={() => void asignar()}>
              {enviando
                ? 'Asignando…'
                : `Asignar ${propuestas.length} ${propuestas.length === 1 ? 'ruta' : 'rutas'}`}
            </button>
          ) : (
            <button className="boton primario gigante" disabled={!!falta} onClick={() => void calcular()}>
              {falta ?? `Calcular viajes · ${total} baldes`}
            </button>
          )}
        </>
      }
    >
      <p className="suave">
        Anote los baldes por recoger en cada bloque (plan de corte validado). La app arma viajes que llenan el{' '}
        {voc.equipo} hasta {capacidad} baldes recorriendo lo menos posible, y los reparte entre los{' '}
        {voc.personas}.
      </p>

      <h3>1. Demanda por bloque</h3>
      <input
        type="search"
        inputMode="numeric"
        aria-label="Buscar bloque"
        placeholder="Buscar bloque por número"
        value={buscar}
        onChange={(e) => setBuscar(e.target.value)}
      />
      <div className="cuadricula">
        {visibles.map((b) => (
          <button
            key={b.id}
            type="button"
            className="opcion"
            aria-pressed={demanda.some((d) => d.bloque_id === b.id)}
            onClick={() => alternar(b.id)}
          >
            {b.nombre}
          </button>
        ))}
      </div>
      {demanda.map((d) => (
        <div key={d.bloque_id} className="cuenta-fila">
          <div className="nombre">
            <strong>{bloque(d.bloque_id)?.nombre}</strong>
            <button type="button" className="enlace" onClick={() => alternar(d.bloque_id)}>
              Quitar
            </button>
          </div>
          <Contador
            etiqueta={`Baldes por recoger en ${bloque(d.bloque_id)?.nombre}`}
            valor={d.baldes}
            atajos={[5, 10]}
            alCambiar={(n) =>
              setDemanda((ds) => ds.map((x) => (x.bloque_id === d.bloque_id ? { ...x, baldes: n } : x)))
            }
          />
        </div>
      ))}
      {total > 0 && (
        <p className="pequeno">
          Total {total} baldes · al menos {Math.ceil(total / capacidad)}{' '}
          {Math.ceil(total / capacidad) === 1 ? 'viaje' : 'viajes'} de {capacidad}
        </p>
      )}

      <h3>2. {voc.personas[0]!.toUpperCase() + voc.personas.slice(1)} y hora de inicio</h3>
      <div className="cuadricula">
        {personas.map((p) => (
          <button
            key={p.id}
            type="button"
            className="opcion"
            aria-pressed={elegidas.includes(p.id)}
            onClick={() =>
              setElegidas((es) => (es.includes(p.id) ? es.filter((x) => x !== p.id) : [...es, p.id]))
            }
          >
            {p.nombre}
          </button>
        ))}
      </div>
      <label>
        Primera salida
        <input type="time" value={inicio} onChange={(e) => setInicio(e.target.value)} />
      </label>

      {propuestas && (
        <>
          <h3 ref={titulo}>
            3. Propuesta: {propuestas.length} {propuestas.length === 1 ? 'viaje' : 'viajes'} ·{' '}
            {textoDistancia(kmTotal)}
          </h3>
          <Opciones
            opciones={propuestas.map((_, i) => ({ valor: i, texto: `Viaje ${i + 1}` }))}
            elegida={vista}
            alElegir={setVista}
          />
          {elegida && (
            <Suspense fallback={<div className="mapa-ruta" style={{ height: 220 }} />}>
              <MapaRuta
                sede={props.sede}
                paradas={[
                  ...elegida.viaje.paradas.map((x) => ({
                    codigo: x.codigo,
                    nombre: porCodigo.get(x.codigo)?.nombre ?? x.codigo,
                    estado: 'pendiente' as const,
                  })),
                  { codigo: 'POS', nombre: 'Poscosecha', estado: 'pendiente' as const },
                ]}
                tramoActual={-1}
                alto={220}
              />
            </Suspense>
          )}
          <ol className="paradas">
            {propuestas.map((p, i) => (
              <li key={i} className={i === vista ? 'actual' : ''}>
                <b>
                  Viaje {i + 1} · {hora(new Date(p.salidaMs))} · {nombrePersona(p.persona)}
                </b>
                <span>
                  {p.viaje.paradas.map((x) => `${porCodigo.get(x.codigo)?.nombre} (${x.baldes})`).join(' → ')}{' '}
                  · {p.viaje.baldes}/{capacidad} baldes · {textoDistancia(p.viaje.metros)} · ~{p.minutos} min
                </span>
              </li>
            ))}
          </ol>
          <p className="suave pequeno">
            Tiempos estimados con {(METROS_POR_MINUTO * 0.06).toFixed(0)} km/h, {CARGUE_MIN} min de cargue por
            bloque y {DESCARGUE_MIN} min de descargue: son supuestos para validar en el piloto.
          </p>
        </>
      )}
    </Hoja>
  );
}
