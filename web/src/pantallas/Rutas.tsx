// Rutas del día para la sede con tractores: el jefe de sede asigna a cada tractorista los bloques que
// recoge, en orden y con los baldes esperados, y sigue el avance real de cada ruta.
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import type { Maestros, Sesion } from '@shared/dominio';
import { api, ErrorApi, post } from '../lib/api';
import { nuevoId } from '../lib/registro';
import { hayMapa, redDe } from '../lib/mapa/datos';
import { mejorOrden } from '../lib/mapa/optimizar';
import {
  CAPACIDAD_POR_DEFECTO,
  ESTADO_RUTA,
  alCambiarDatos,
  baldesPlan,
  baldesReal,
  hoyLocal,
  porNumero,
  proximoCuarto,
  siguientePaso,
  type RecursoSede,
  type Ruta,
} from '../lib/rutas';
import { vibrar, vocabulario } from '../lib/vocabulario';
import { Contador, Hoja, Opciones, OpcionesFila, avisar, hora, useReloj } from '../ui';

const hoy = hoyLocal;
type Recurso = RecursoSede;
// El mapa y la propuesta de viajes se descargan solo cuando se usan.
const MapaRuta = lazy(() => import('./MapaRuta'));
const SugerirViajes = lazy(() => import('./SugerirViajes'));

export function Rutas(props: { sesion: Sesion; maestros: Maestros }) {
  const sede =
    props.sesion.usuario.sede_id ?? props.maestros.sedes.find((s) => s.medio === 'tractor')?.id ?? '';
  const voc = vocabulario(props.maestros, sede);
  const [rutas, setRutas] = useState<Ruta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nueva, setNueva] = useState(false);
  const [sugerir, setSugerir] = useState(false);
  const ahora = useReloj(30_000);

  const cargar = useCallback(async () => {
    try {
      setRutas(await api<Ruta[]>(`/api/rutas?sede=${sede}&fecha=${hoy()}`));
      setError(null);
    } catch (e) {
      setError(e instanceof ErrorApi ? e.message : 'No se pudieron cargar las rutas.');
    }
  }, [sede]);
  useEffect(() => {
    void cargar();
    const i = setInterval(() => void cargar(), 20_000);
    const quitar = alCambiarDatos(() => void cargar());
    return () => {
      clearInterval(i);
      quitar();
    };
  }, [cargar]);

  async function cancelar(r: Ruta) {
    try {
      await api(`/api/rutas/${r.id}`, { method: 'PATCH', body: JSON.stringify({ estado: 'cancelada' }) });
      avisar(`Ruta de ${r.transportador} cancelada`);
      void cargar();
    } catch (e) {
      setError(e instanceof ErrorApi ? e.message : 'No se pudo cancelar.');
    }
  }

  const activas = (rutas ?? []).filter((r) => r.estado !== 'cancelada');
  const grupos: [string, Ruta[]][] = [
    ['En curso', activas.filter((r) => r.estado === 'en_curso')],
    ['Programadas', activas.filter((r) => r.estado === 'programada')],
    ['Completadas', activas.filter((r) => r.estado === 'completada')],
    ['Canceladas', (rutas ?? []).filter((r) => r.estado === 'cancelada')],
  ];

  return (
    <main className="contenedor pila">
      <div className="fila entre">
        <h1>Rutas de hoy</h1>
        {rutas && (
          <span className="chip">
            {activas.length} {activas.length === 1 ? 'ruta' : 'rutas'} ·{' '}
            {activas.reduce((a, r) => a + baldesPlan(r), 0)} baldes plan
          </span>
        )}
      </div>
      <p className="suave">
        Asigne a cada {voc.persona} los bloques que recoge, en orden. El {voc.persona} ve su ruta en el
        celular y marca cada parada; aquí ve el avance real.
      </p>
      <button className="boton primario gigante" onClick={() => setNueva(true)}>
        <span className="texto">
          Nueva ruta
          <small>
            {voc.persona}, {voc.equipo}, hora y bloques
          </small>
        </span>
      </button>
      {hayMapa(sede) && (
        <button className="boton secundario bloque" onClick={() => setSugerir(true)}>
          Sugerir viajes según la demanda de los bloques
        </button>
      )}
      {error && <div className="aviso error">{error}</div>}

      {rutas && !rutas.length && (
        <div className="vacio">
          <strong>Aún no hay rutas para hoy</strong>
          <span>Cree la primera con “Nueva ruta”.</span>
        </div>
      )}

      {grupos.map(
        ([titulo, lista]) =>
          lista.length > 0 && (
            <section key={titulo} className="pila" aria-label={titulo}>
              <h2>
                {titulo} ({lista.length})
              </h2>
              {lista.map((r) => (
                <TarjetaRuta key={r.id} ruta={r} ahora={ahora} alCancelar={() => void cancelar(r)} />
              ))}
            </section>
          ),
      )}

      {sugerir && (
        <Suspense fallback={null}>
          <SugerirViajes
            maestros={props.maestros}
            sede={sede}
            alCerrar={() => setSugerir(false)}
            alGuardar={() => {
              setSugerir(false);
              void cargar();
            }}
          />
        </Suspense>
      )}

      {nueva && (
        <NuevaRuta
          sesion={props.sesion}
          maestros={props.maestros}
          sede={sede}
          rutas={rutas ?? []}
          alCerrar={() => setNueva(false)}
          alGuardar={() => {
            setNueva(false);
            void cargar();
          }}
        />
      )}
    </main>
  );
}

function TarjetaRuta(props: { ruta: Ruta; ahora: number; alCancelar: () => void }) {
  const r = props.ruta;
  const estado = ESTADO_RUTA[r.estado];
  const plan = baldesPlan(r);
  const capacidad = r.capacidad ?? CAPACIDAD_POR_DEFECTO;
  const primeraLlegada =
    r.paradas
      .map((p) => p.llegada)
      .filter(Boolean)
      .sort()[0] ?? null;
  const retraso = Math.round(
    ((primeraLlegada ? Date.parse(primeraLlegada) : props.ahora) - Date.parse(r.hora_plan)) / 60_000,
  );
  const tarde = r.estado === 'programada' && retraso >= 15;
  const paso = siguientePaso(r);
  return (
    <article
      className={`tarjeta pila ${r.estado === 'en_curso' ? 'activa' : tarde ? 'alerta' : ''}`}
      style={r.estado === 'cancelada' ? { opacity: 0.7 } : undefined}
    >
      <div className="tarjeta-cabeza">
        <h2>
          {hora(r.hora_plan)} · {r.transportador}
        </h2>
        <span className={`chip ${tarde ? 'tarde' : estado.clase}`}>
          {tarde ? `Sin salir · ${retraso} min tarde` : estado.texto}
        </span>
      </div>
      <p className="suave pequeno">
        {r.recurso ?? 'Sin equipo'} · {plan} de {capacidad} baldes ({Math.round((plan / capacidad) * 100)} %)
        {primeraLlegada && r.estado !== 'programada' && (
          <>
            {' '}
            · inició {hora(primeraLlegada)}
            {retraso > 5 ? ` (${retraso} min después de lo previsto)` : ''}
          </>
        )}
      </p>
      <ol className="paradas">
        {r.paradas.map((p) => {
          const actual = paso?.parada?.bloque_id === p.bloque_id;
          return (
            <li key={p.bloque_id} className={p.salida ? 'hecho' : actual ? 'actual' : ''}>
              <b>{p.bloque}</b>
              <span>
                {p.salida
                  ? `${p.baldes_real} de ${p.baldes_plan} baldes · salió ${hora(p.salida)}`
                  : p.llegada
                    ? `Cargando desde ${hora(p.llegada)} · plan ${p.baldes_plan}`
                    : `${p.baldes_plan} baldes`}
              </span>
            </li>
          );
        })}
        <li className={r.fin_descargue ? 'hecho' : r.llegada_poscosecha ? 'actual' : ''}>
          <b>{r.destino}</b>
          <span>
            {r.fin_descargue
              ? `${baldesReal(r)} baldes · descargó ${hora(r.fin_descargue)}`
              : r.llegada_poscosecha
                ? `Llegó ${hora(r.llegada_poscosecha)} · descargando`
                : 'Descargue'}
          </span>
        </li>
      </ol>
      {r.nota && <p className="pequeno">Nota: {r.nota}</p>}
      {(r.estado === 'programada' || r.estado === 'en_curso') && (
        <button className="enlace peligro" onClick={props.alCancelar}>
          Cancelar ruta
        </button>
      )}
    </article>
  );
}

function NuevaRuta(props: {
  sesion: Sesion;
  maestros: Maestros;
  sede: string;
  rutas: Ruta[];
  alCerrar: () => void;
  alGuardar: () => void;
}) {
  const voc = vocabulario(props.maestros, props.sede);
  const personas = props.maestros.transportadores.filter((t) => t.sede_id === props.sede);
  const bloques = props.maestros.puntos
    .filter((p) => p.sede_id === props.sede && p.tipo === 'bloque')
    .sort(porNumero);
  const [buscar, setBuscar] = useState('');
  const [recorrido, setRecorrido] = useState<{ metros: number; minutos: number } | null>(null);
  const [equipos, setEquipos] = useState<Recurso[]>([]);
  const [persona, setPersona] = useState<number | null>(null);
  const [equipo, setEquipo] = useState<number | null>(null);
  const [horaPlan, setHoraPlan] = useState(proximoCuarto);
  const [paradas, setParadas] = useState<{ bloque_id: number; baldes_plan: number }[]>([]);
  const [nota, setNota] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    void api<Recurso[]>(`/api/recursos?sede=${props.sede}`)
      .then((r) => setEquipos(r.filter((x) => x.activo && x.sede_id === props.sede && x.tipo !== 'remolque')))
      .catch(() => setEquipos([]));
  }, [props.sede]);

  const capacidad = equipos.find((x) => x.id === equipo)?.capacidad ?? CAPACIDAD_POR_DEFECTO;
  const total = paradas.reduce((a, p) => a + p.baldes_plan, 0);
  const ocupacion = Math.round((total / capacidad) * 100);
  const rutasDe = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of props.rutas)
      if (r.estado !== 'cancelada') m.set(r.transportador_id, (m.get(r.transportador_id) ?? 0) + 1);
    return m;
  }, [props.rutas]);

  const alternar = (id: number) =>
    setParadas((ps) =>
      ps.some((p) => p.bloque_id === id)
        ? ps.filter((p) => p.bloque_id !== id)
        : [...ps, { bloque_id: id, baldes_plan: 0 }],
    );
  const mover = (i: number, d: -1 | 1) =>
    setParadas((ps) => {
      const n = [...ps];
      const [x] = n.splice(i, 1);
      n.splice(i + d, 0, x!);
      return n;
    });
  const nombre = (id: number) => bloques.find((b) => b.id === id)?.nombre ?? `Bloque ${id}`;
  const codigo = (id: number) => bloques.find((b) => b.id === id)?.codigo ?? '';
  const visibles = buscar.trim()
    ? bloques.filter(
        (b) =>
          b.nombre.toLowerCase().includes(buscar.trim().toLowerCase()) ||
          paradas.some((p) => p.bloque_id === b.id),
      )
    : bloques;

  async function ordenarPorRecorrido() {
    const red = await redDe(props.sede);
    if (!red || paradas.length < 2) return;
    const orden = mejorOrden(
      paradas.map((p) => codigo(p.bloque_id)),
      { capacidad: Infinity, distancia: (a, b) => red.tramo(a, b).metros },
    );
    setParadas((ps) => orden.map((c) => ps.find((p) => codigo(p.bloque_id) === c)!));
    avisar('Bloques ordenados por el recorrido más corto');
  }

  const falta =
    persona === null
      ? `Elija el ${voc.persona}`
      : !paradas.length
        ? 'Elija al menos un bloque'
        : paradas.some((p) => p.baldes_plan === 0)
          ? 'Anote los baldes de cada bloque'
          : null;

  async function guardar() {
    setEnviando(true);
    setError(null);
    try {
      const fecha = hoy();
      await post('/api/rutas', {
        id: nuevoId(),
        sede_id: props.sede,
        transportador_id: persona,
        recurso_id: equipo,
        hora_plan: `${fecha}T${horaPlan}:00-05:00`,
        paradas,
        nota: nota.trim() || null,
      });
      vibrar();
      avisar(`Ruta asignada a ${personas.find((p) => p.id === persona)?.nombre}`);
      props.alGuardar();
    } catch (e) {
      setError(e instanceof ErrorApi ? e.message : 'No se pudo guardar la ruta.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Hoja
      titulo="Nueva ruta"
      alCerrar={props.alCerrar}
      pie={
        <>
          {paradas.length > 0 && (
            <div className="medidor" aria-label={`Carga planeada: ${total} de ${capacidad} baldes`}>
              <div className="fila entre pequeno">
                <strong>
                  {total} de {capacidad} baldes
                </strong>
                <span className={ocupacion > 100 ? 'texto-peligro' : 'suave'}>
                  {ocupacion > 100
                    ? `Excede la capacidad en ${total - capacidad}`
                    : `${ocupacion} % de la capacidad`}
                </span>
              </div>
              <div className="pista">
                <div
                  className={`relleno ${ocupacion > 100 ? 'excedido' : ''}`}
                  style={{ width: `${Math.min(100, ocupacion)}%` }}
                />
              </div>
            </div>
          )}
          {error && <div className="aviso error">{error}</div>}
          <button
            className="boton primario gigante"
            disabled={!!falta || enviando}
            onClick={() => void guardar()}
          >
            {falta ??
              (enviando
                ? 'Guardando…'
                : `Asignar ruta · ${paradas.length} ${paradas.length === 1 ? 'bloque' : 'bloques'}`)}
          </button>
        </>
      }
    >
      <h3>{voc.persona[0]!.toUpperCase() + voc.persona.slice(1)}</h3>
      <OpcionesFila
        etiqueta={voc.personas}
        opciones={personas.map((p) => ({
          valor: p.id,
          texto: p.nombre,
          nota: rutasDe.get(p.id) ? `${rutasDe.get(p.id)} rutas hoy` : 'Sin rutas hoy',
        }))}
        elegida={persona}
        alElegir={setPersona}
      />

      <div className="dos-columnas">
        <label>
          Hora de salida
          <input type="time" value={horaPlan} onChange={(e) => setHoraPlan(e.target.value)} />
        </label>
        <div className="campo">
          <span style={{ fontWeight: 650 }}>{voc.equipo[0]!.toUpperCase() + voc.equipo.slice(1)}</span>
          <Opciones
            opciones={equipos.map((x) => ({ valor: x.id, texto: x.codigo }))}
            elegida={equipo}
            alElegir={(v) => setEquipo((e) => (e === v ? null : v))}
          />
        </div>
      </div>

      <h3>Bloques, en el orden en que los recoge</h3>
      {bloques.length > 12 && (
        <input
          type="search"
          inputMode="numeric"
          aria-label="Buscar bloque"
          placeholder="Buscar bloque por número"
          value={buscar}
          onChange={(e) => setBuscar(e.target.value)}
        />
      )}
      <div className="cuadricula">
        {visibles.map((b) => {
          const i = paradas.findIndex((p) => p.bloque_id === b.id);
          return (
            <button
              key={b.id}
              type="button"
              className="opcion numerada"
              aria-pressed={i >= 0}
              data-orden={i >= 0 ? i + 1 : undefined}
              onClick={() => alternar(b.id)}
            >
              {b.nombre}
            </button>
          );
        })}
      </div>

      {paradas.length > 0 && hayMapa(props.sede) && (
        <>
          <Suspense fallback={<div className="mapa-ruta" style={{ height: 220 }} />}>
            <MapaRuta
              sede={props.sede}
              paradas={[
                ...paradas.map((p) => ({
                  codigo: codigo(p.bloque_id),
                  nombre: nombre(p.bloque_id),
                  estado: 'pendiente' as const,
                })),
                { codigo: 'POS', nombre: 'Poscosecha', estado: 'pendiente' as const },
              ]}
              tramoActual={-1}
              alto={220}
              alCalcular={setRecorrido}
            />
          </Suspense>
          {paradas.length > 1 && (
            <button
              type="button"
              className="boton secundario bloque"
              onClick={() => void ordenarPorRecorrido()}
            >
              Ordenar por el recorrido más corto
              {recorrido ? ` (ahora ${(recorrido.metros / 1000).toFixed(1).replace('.', ',')} km)` : ''}
            </button>
          )}
        </>
      )}

      {paradas.length > 0 && (
        <div>
          {paradas.map((p, i) => (
            <div key={p.bloque_id} className="cuenta-fila">
              <div className="nombre">
                <strong>
                  {i + 1}. {nombre(p.bloque_id)}
                </strong>
                <span className="fila" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="enlace"
                    disabled={i === 0}
                    aria-label={`Subir ${nombre(p.bloque_id)}`}
                    onClick={() => mover(i, -1)}
                  >
                    ↑ Antes
                  </button>
                  <button
                    type="button"
                    className="enlace"
                    disabled={i === paradas.length - 1}
                    aria-label={`Bajar ${nombre(p.bloque_id)}`}
                    onClick={() => mover(i, 1)}
                  >
                    ↓ Después
                  </button>
                </span>
              </div>
              <Contador
                etiqueta={`Baldes esperados en ${nombre(p.bloque_id)}`}
                valor={p.baldes_plan}
                atajos={[5, 10]}
                alCambiar={(n) =>
                  setParadas((ps) =>
                    ps.map((x) => (x.bloque_id === p.bloque_id ? { ...x, baldes_plan: n } : x)),
                  )
                }
              />
            </div>
          ))}
        </div>
      )}

      <label>
        Nota para el {voc.persona} (opcional)
        <input
          value={nota}
          maxLength={200}
          onChange={(e) => setNota(e.target.value)}
          placeholder="Ej.: entrar por la vía de abajo"
        />
      </label>
    </Hoja>
  );
}
