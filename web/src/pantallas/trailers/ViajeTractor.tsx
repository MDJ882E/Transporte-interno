// Pantalla del tractorista en la sede con trailers: la app le sugiere el siguiente viaje (cuántos vacíos
// enganchar, dónde dejarlos y qué llenos recoger), lo ve en el mapa y confirma cada paso con un toque.
// La cantidad de cada paso se puede corregir: manda lo que realmente pasó en el campo.
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import type { Maestros, Sesion } from '@shared/dominio';
import { ErrorApi } from '../../lib/api';
import { hayMapa } from '../../lib/mapa/datos';
import { sugerirViaje, type EstadoTrailers, type PlanTractor } from '../../lib/trailers';
import { vibrar } from '../../lib/vocabulario';
import { Contador, Hoja, avisar, useReloj } from '../../ui';
import type { ParadaMapa } from '../../lib/mapa/recorrido';
import { nombrePunto, plural, textoMinutos, useDistancias, useTrailers } from './comun';

const MapaRuta = lazy(() => import('../MapaRuta'));

type Accion = 'enganchar_vacios' | 'dejar_vacios' | 'recoger_llenos' | 'descargar' | 'soltar_vacios';
interface Paso {
  accion: Accion;
  bloque_id: number | null;
  cantidad: number;
  /** Parada del plan a la que pertenece (-1 = poscosecha al salir, paradas.length = poscosecha al volver). */
  parada: number;
}

/** Pasos de un plan en orden. */
function pasosDe(plan: PlanTractor): Paso[] {
  const p: Paso[] = [];
  if (plan.cargar > 0)
    p.push({ accion: 'enganchar_vacios', bloque_id: null, cantidad: plan.cargar, parada: -1 });
  plan.paradas.forEach((x, i) => {
    if (x.dejar > 0) p.push({ accion: 'dejar_vacios', bloque_id: x.bloque_id, cantidad: x.dejar, parada: i });
    if (x.recoger > 0)
      p.push({ accion: 'recoger_llenos', bloque_id: x.bloque_id, cantidad: x.recoger, parada: i });
  });
  // Sin llenos que recoger (por ejemplo, el reparto del inicio) el viaje termina al volver.
  const conLlenos = plan.paradas.some((x) => x.recoger > 0);
  p.push({
    accion: conLlenos ? 'descargar' : 'soltar_vacios',
    bloque_id: null,
    cantidad: 0,
    parada: plan.paradas.length,
  });
  return p;
}

export function ViajeTractor(props: { sesion: Sesion; maestros: Maestros }) {
  const yo = props.sesion.usuario.id;
  const sede = props.sesion.usuario.sede_id ?? '';
  const { estado, error, enviar, setError } = useTrailers(sede);
  const { distancia } = useDistancias(sede, props.maestros);
  const ahora = useReloj(30_000);
  const [enviando, setEnviando] = useState(false);
  const [ajustar, setAjustar] = useState<Paso | null>(null);
  // Con viaje y mapa, el tractorista ve el mapa a pantalla completa; "resumen" muestra la lista clásica.
  const [resumen, setResumen] = useState(false);
  const plan = estado?.planes.find((p) => p.transportador_id === yo) ?? null;
  // Avance del plan en este teléfono (el servidor guarda los movimientos; aquí solo el paso en que va).
  const clave = plan ? `viaje:${yo}:${plan.creado_en}` : null;
  const [hecho, setHecho] = useState(0);
  useEffect(() => {
    setHecho(clave ? Number(localStorage.getItem(clave) ?? 0) : 0);
  }, [clave]);
  const avanzar = (n: number) => {
    setHecho(n);
    if (clave) localStorage.setItem(clave, String(n));
  };

  const rotulo = (p: Paso) =>
    p.accion === 'enganchar_vacios'
      ? `Enganchar ${plural(p.cantidad, 'vacío', 'vacíos')} en poscosecha`
      : p.accion === 'dejar_vacios'
        ? `Dejar ${plural(p.cantidad, 'vacío', 'vacíos')} en ${nombrePunto(props.maestros, p.bloque_id!)}`
        : p.accion === 'recoger_llenos'
          ? `Recoger ${plural(p.cantidad, 'lleno', 'llenos')} en ${nombrePunto(props.maestros, p.bloque_id!)}`
          : p.accion === 'descargar'
            ? 'Descargar en poscosecha'
            : 'Volver a poscosecha';
  const abordo = estado?.trailers.filter((t) => t.transportador_id === yo) ?? [];
  const vaciosAbordo = abordo.filter((t) => t.carga === 'vacio').length;
  const llenosAbordo = abordo.length - vaciosAbordo;

  const sugerencia = useMemo(() => {
    if (!estado || plan) return null;
    const reservados = new Set(estado.planes.flatMap((p) => p.paradas.map((x) => x.bloque_id)));
    return sugerirViaje(estado, { ahora, distancia, reservados });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estado, plan, ahora, distancia]);

  async function mandar(ruta: string, cuerpo: unknown, aviso: string) {
    setEnviando(true);
    setError(null);
    try {
      await enviar(ruta, cuerpo);
      vibrar();
      avisar(aviso);
      return true;
    } catch (e) {
      setError(
        e instanceof ErrorApi ? e.message : 'No se pudo registrar. Revise la señal e intente de nuevo.',
      );
      return false;
    } finally {
      setEnviando(false);
    }
  }

  if (!estado) return error ? <div className="aviso error">{error}</div> : null;
  const nombre = (id: number | null) => (id === null ? 'Poscosecha' : nombrePunto(props.maestros, id));

  // ---------- con viaje en curso
  if (plan) {
    const pasos = pasosDe(plan);
    const paso = pasos[Math.min(hecho, pasos.length - 1)]!;
    const texto: Record<Accion, (p: Paso) => { boton: string; ayuda: string }> = {
      enganchar_vacios: (p) => ({
        boton: `Enganché ${plural(p.cantidad, 'vacío', 'vacíos')}`,
        ayuda: 'En poscosecha, antes de salir',
      }),
      dejar_vacios: (p) => ({
        boton: `Dejé ${plural(p.cantidad, 'vacío', 'vacíos')} en ${nombre(p.bloque_id)}`,
        ayuda: 'Desenganchados en el bloque',
      }),
      recoger_llenos: (p) => ({
        boton: `Recogí ${plural(p.cantidad, 'lleno', 'llenos')} en ${nombre(p.bloque_id)}`,
        ayuda: 'Enganchados para llevar a poscosecha',
      }),
      descargar: () => ({
        boton: 'Llegué y descargué en poscosecha',
        ayuda: `Entrega ${plural(llenosAbordo, 'trailer lleno', 'trailers llenos')}`,
      }),
      soltar_vacios: () => ({ boton: 'Volví a poscosecha', ayuda: 'Termina este viaje' }),
    };
    const t = texto[paso.accion](paso);
    // Tramo del mapa: hacia la parada del paso actual; en el bloque mientras hay pasos pendientes en él.
    const paradasMapa: ParadaMapa[] = [
      ...plan.paradas.map((x, i) => ({
        codigo: props.maestros.puntos.find((p) => p.id === x.bloque_id)?.codigo ?? '',
        nombre: nombre(x.bloque_id),
        estado: (paso.parada > i
          ? 'hecha'
          : paso.parada === i
            ? 'actual'
            : 'pendiente') as ParadaMapa['estado'],
      })),
      {
        codigo: 'POS',
        nombre: 'Poscosecha',
        estado: paso.parada === plan.paradas.length ? 'actual' : 'pendiente',
      },
    ];
    const anterior = pasos[hecho - 1];
    const enBloque =
      !!anterior && anterior.parada === paso.parada && paso.parada >= 0 && paso.parada < plan.paradas.length;
    const tramo = paso.parada < 0 ? -1 : paso.parada;
    const boton = (
      <button
        className="boton primario gigante"
        disabled={enviando}
        onClick={() =>
          paso.accion === 'descargar' || paso.accion === 'soltar_vacios'
            ? void mandar(
                '/api/trailers/movimiento',
                { accion: paso.accion, ocurrido_en: new Date().toISOString() },
                paso.accion === 'descargar' ? 'Entrega registrada. ¡Buen trabajo!' : 'Viaje terminado',
              ).then((ok) => ok && avanzar(0))
            : setAjustar(paso)
        }
      >
        <span className="texto">
          {enviando ? 'Registrando…' : t.boton}
          <small>{t.ayuda}</small>
        </span>
      </button>
    );
    const lista = (
      <ol className="paradas">
        {pasos.map((p, i) => (
          <li key={i} className={i < hecho ? 'hecho' : i === hecho ? 'actual' : ''}>
            <b>{rotulo(p)}</b>
          </li>
        ))}
      </ol>
    );
    const cancelar = (
      <button
        className="enlace peligro"
        disabled={enviando}
        onClick={() =>
          void mandar('/api/trailers/plan', { paradas: [] }, 'Viaje cancelado').then((ok) => ok && avanzar(0))
        }
      >
        Cancelar este viaje
      </button>
    );
    const ajuste = ajustar && (
      <AjustarPaso
        titulo={texto[ajustar.accion](ajustar).boton}
        paso={ajustar}
        enviando={enviando}
        alCerrar={() => setAjustar(null)}
        alConfirmar={(cantidad) => {
          const p = ajustar;
          setAjustar(null);
          void mandar(
            '/api/trailers/movimiento',
            { accion: p.accion, bloque_id: p.bloque_id, cantidad, ocurrido_en: new Date().toISOString() },
            `${texto[p.accion]({ ...p, cantidad }).boton}`,
          ).then((ok) => ok && avanzar(hecho + 1));
        }}
      />
    );

    if (hayMapa(sede) && !resumen)
      return (
        <section aria-label="Mi viaje">
          <Suspense fallback={<div className="mapa-ruta completo" />}>
            <MapaRuta
              sede={sede}
              paradas={paradasMapa}
              tramoActual={tramo}
              enBloque={enBloque}
              navegar
              pantalla
              accion={boton}
              aviso={error && <div className="aviso error">{error}</div>}
              detalle={
                <>
                  <p className="suave">
                    Lleva {plural(vaciosAbordo, 'vacío', 'vacíos')} ·{' '}
                    {plural(llenosAbordo, 'lleno', 'llenos')}
                  </p>
                  {lista}
                  <div className="fila entre">
                    <button className="enlace" onClick={() => setResumen(true)}>
                      Salir del mapa
                    </button>
                    {cancelar}
                  </div>
                </>
              }
            />
          </Suspense>
          {ajuste}
        </section>
      );

    return (
      <section className="pila" aria-label="Mi viaje">
        <div className="fila entre">
          <h2>Mi viaje</h2>
          <span className="chip activo">
            Lleva {vaciosAbordo} vacíos · {llenosAbordo} llenos
          </span>
        </div>
        {error && <div className="aviso error">{error}</div>}
        <article className="tarjeta pila ruta-mia">
          {hayMapa(sede) && (
            <button className="boton secundario" onClick={() => setResumen(false)}>
              Volver al mapa
            </button>
          )}
          {lista}
          {boton}
          {cancelar}
        </article>
        {ajuste}
      </section>
    );
  }

  // ---------- sin viaje: sugerencia
  return (
    <section className="pila" aria-label="Siguiente viaje">
      <h2>Siguiente viaje</h2>
      {error && <div className="aviso error">{error}</div>}
      {abordo.length > 0 && (
        <div className="aviso">
          Lleva {plural(abordo.length, 'trailer', 'trailers')} enganchados sin viaje.{' '}
          <button
            className="enlace"
            onClick={() =>
              void mandar(
                '/api/trailers/movimiento',
                { accion: llenosAbordo ? 'descargar' : 'soltar_vacios' },
                llenosAbordo ? 'Entrega registrada' : 'Vacíos devueltos a poscosecha',
              )
            }
          >
            {llenosAbordo ? 'Descargar en poscosecha' : 'Dejarlos en poscosecha'}
          </button>
        </div>
      )}
      {sugerencia ? (
        <article className="tarjeta pila ruta-mia">
          <div className="tarjeta-cabeza">
            <h2>{sugerencia.paradas.map((p) => nombre(p.bloque_id)).join(' y ')}</h2>
            <span className="chip espera">~{textoMinutos(sugerencia.minutos)}</span>
          </div>
          <div className="aviso">{sugerencia.motivo}</div>
          {hayMapa(sede) && (
            <Suspense fallback={<div className="mapa-ruta" style={{ height: 220 }} />}>
              <MapaRuta
                sede={sede}
                alto={220}
                tramoActual={-1}
                paradas={[
                  ...sugerencia.paradas.map((x) => ({
                    codigo: props.maestros.puntos.find((p) => p.id === x.bloque_id)?.codigo ?? '',
                    nombre: nombre(x.bloque_id),
                    estado: 'pendiente' as const,
                  })),
                  { codigo: 'POS', nombre: 'Poscosecha', estado: 'pendiente' as const },
                ]}
              />
            </Suspense>
          )}
          <ol className="paradas">
            {sugerencia.cargar > 0 && (
              <li>
                <b>Enganchar {plural(sugerencia.cargar, 'vacío', 'vacíos')}</b>
                <span>En poscosecha</span>
              </li>
            )}
            {sugerencia.paradas.map((p) => (
              <li key={p.bloque_id}>
                <b>{nombre(p.bloque_id)}</b>
                <span>
                  {[
                    p.dejar ? `dejar ${plural(p.dejar, 'vacío', 'vacíos')}` : '',
                    p.recoger ? `recoger ${plural(p.recoger, 'lleno', 'llenos')}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </li>
            ))}
            <li>
              <b>Poscosecha</b>
              <span>Descargar</span>
            </li>
          </ol>
          <button
            className="boton primario gigante"
            disabled={enviando}
            onClick={() =>
              void mandar(
                '/api/trailers/plan',
                { cargar: sugerencia.cargar, paradas: sugerencia.paradas },
                'Viaje aceptado',
              )
            }
          >
            <span className="texto">
              {enviando ? 'Guardando…' : 'Hacer este viaje'}
              <small>Lo verá en el mapa paso a paso</small>
            </span>
          </button>
        </article>
      ) : (
        <div className="vacio">
          <strong>Por ahora no hay flor por recoger</strong>
          <span>Cuando un grupo empiece a cortar o se llene un trailer, aquí aparece el viaje.</span>
        </div>
      )}
    </section>
  );
}

function AjustarPaso(props: {
  titulo: string;
  paso: Paso;
  enviando: boolean;
  alCerrar: () => void;
  alConfirmar: (cantidad: number) => void;
}) {
  const [n, setN] = useState(props.paso.cantidad);
  return (
    <Hoja
      titulo={props.titulo}
      alCerrar={props.alCerrar}
      pie={
        <button
          className="boton primario gigante"
          disabled={props.enviando || n < 1}
          onClick={() => props.alConfirmar(n)}
        >
          Confirmar · {plural(n, 'trailer', 'trailers')}
        </button>
      }
    >
      <p className="suave">La app sugirió {props.paso.cantidad}. Si fue otra cantidad, corríjala.</p>
      <Contador etiqueta="Trailers" valor={n} min={1} alCambiar={setN} />
    </Hoja>
  );
}
