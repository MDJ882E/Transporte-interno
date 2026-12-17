// Rutas asignadas al tractorista: ve los bloques en orden con los baldes esperados y marca cada paso
// (llegada y salida de cada bloque, llegada a poscosecha y fin del descargue).
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import type { Sesion } from '@shared/dominio';
import { api, ErrorApi, post } from '../lib/api';
import { hayMapa } from '../lib/mapa/datos';
import { recorridoDeRuta } from '../lib/mapa/recorrido';
import { alCambiarDatos, baldesPlan, siguientePaso, type AccionRuta, type Ruta } from '../lib/rutas';
import { vibrar } from '../lib/vocabulario';
import { Contador, Hoja, avisar, hora } from '../ui';

// El mapa (Leaflet y la red vial) se descarga solo cuando hay una ruta que mostrar.
const MapaRuta = lazy(() => import('./MapaRuta'));

const hoy = () => new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10);

export function MisRutas(props: { sesion: Sesion }) {
  const [rutas, setRutas] = useState<Ruta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [salida, setSalida] = useState<{
    ruta: Ruta;
    bloque_id: number;
    bloque: string;
    plan: number;
  } | null>(null);
  const [enviando, setEnviando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      setRutas(await api<Ruta[]>(`/api/rutas?fecha=${hoy()}`));
    } catch {
      /* sin señal: se conserva la última lista */
    }
  }, []);
  useEffect(() => {
    void cargar();
    const i = setInterval(() => void cargar(), 15_000);
    const quitar = alCambiarDatos(() => void cargar());
    return () => {
      clearInterval(i);
      quitar();
    };
  }, [cargar]);

  async function avanzar(r: Ruta, accion: AccionRuta, extra: { bloque_id?: number; baldes?: number } = {}) {
    setEnviando(true);
    setError(null);
    try {
      await post(`/api/rutas/${r.id}/avance`, { accion, ...extra, ocurrido_en: new Date().toISOString() });
      vibrar();
      avisar(
        accion === 'llegada_bloque'
          ? 'Llegada al bloque registrada'
          : accion === 'salida_bloque'
            ? `Salida registrada · ${extra.baldes} baldes`
            : accion === 'llegada_poscosecha'
              ? 'Llegada a poscosecha registrada'
              : 'Ruta terminada. ¡Buen trabajo!',
      );
      await cargar();
    } catch (e) {
      setError(
        e instanceof ErrorApi ? e.message : 'No se pudo registrar. Revise la señal e intente de nuevo.',
      );
    } finally {
      setEnviando(false);
    }
  }

  if (!rutas || !rutas.length) return null;
  const abiertas = rutas.filter((r) => r.estado === 'en_curso' || r.estado === 'programada');
  const actual = abiertas.find((r) => r.estado === 'en_curso') ?? abiertas[0];
  const siguientes = abiertas.filter((r) => r !== actual);
  const hechas = rutas.filter((r) => r.estado === 'completada');

  return (
    <section className="pila" aria-label="Mis rutas de hoy">
      <div className="fila entre">
        <h2>Mis rutas de hoy</h2>
        <span className="chip">
          {hechas.length} de {rutas.filter((r) => r.estado !== 'cancelada').length} hechas
        </span>
      </div>
      {error && <div className="aviso error">{error}</div>}

      {actual ? (
        <RutaActual
          ruta={actual}
          enviando={enviando}
          alAvanzar={(accion, extra) => void avanzar(actual, accion, extra)}
          alSalir={(p) =>
            setSalida({ ruta: actual, bloque_id: p.bloque_id, bloque: p.bloque, plan: p.baldes_plan })
          }
        />
      ) : (
        <div className="vacio">
          <strong>Terminó todas sus rutas de hoy</strong>
          <span>Si el jefe le asigna otra, aparecerá aquí.</span>
        </div>
      )}

      {siguientes.length > 0 && (
        <ul className="lista-simple" aria-label="Siguientes rutas">
          {siguientes.map((r) => (
            <li key={r.id}>
              <strong>
                {hora(r.hora_plan)} · {r.paradas.map((p) => p.bloque).join(' → ')}
              </strong>
              <span className="cifra">{baldesPlan(r)}</span>
              <span className="suave pequeno">Siguiente ruta · baldes esperados</span>
            </li>
          ))}
        </ul>
      )}

      {salida && (
        <SalidaBloque
          bloque={salida.bloque}
          plan={salida.plan}
          enviando={enviando}
          alCerrar={() => setSalida(null)}
          alConfirmar={(baldes) => {
            const s = salida;
            setSalida(null);
            void avanzar(s.ruta, 'salida_bloque', { bloque_id: s.bloque_id, baldes });
          }}
        />
      )}
    </section>
  );
}

function RutaActual(props: {
  ruta: Ruta;
  enviando: boolean;
  alAvanzar: (accion: AccionRuta, extra?: { bloque_id?: number }) => void;
  alSalir: (p: Ruta['paradas'][number]) => void;
}) {
  const r = props.ruta;
  const paso = siguientePaso(r);
  const boton = !paso
    ? null
    : paso.accion === 'llegada_bloque'
      ? { texto: `Llegué a ${paso.parada!.bloque}`, ayuda: `Recoger ${paso.parada!.baldes_plan} baldes` }
      : paso.accion === 'salida_bloque'
        ? { texto: `Salí de ${paso.parada!.bloque}`, ayuda: 'Anotar los baldes cargados' }
        : paso.accion === 'llegada_poscosecha'
          ? { texto: `Llegué a ${r.destino}`, ayuda: 'Toda la carga va a poscosecha' }
          : { texto: 'Terminé de descargar', ayuda: 'Cierra la ruta' };
  const pendientes = r.paradas.filter((p) => !p.llegada);
  const accion = boton && paso && (
    <button
      className="boton primario gigante"
      disabled={props.enviando}
      onClick={() =>
        paso.accion === 'salida_bloque'
          ? props.alSalir(paso.parada!)
          : props.alAvanzar(paso.accion, paso.parada ? { bloque_id: paso.parada.bloque_id } : {})
      }
    >
      <span className="texto">
        {props.enviando ? 'Registrando…' : boton.texto}
        <small>{boton.ayuda}</small>
      </span>
    </button>
  );
  const recorrido = recorridoDeRuta(r);

  return (
    <article className="tarjeta pila ruta-mia">
      <div className="tarjeta-cabeza">
        <h2>Ruta de las {hora(r.hora_plan)}</h2>
        <span className={`chip ${r.estado === 'en_curso' ? 'activo' : 'espera'}`}>
          {r.estado === 'en_curso' ? 'En curso' : 'Por iniciar'}
        </span>
      </div>
      <p className="suave pequeno">
        {r.recurso ?? 'Equipo libre'} · {baldesPlan(r)} baldes esperados en {r.paradas.length}{' '}
        {r.paradas.length === 1 ? 'bloque' : 'bloques'}
      </p>
      {r.nota && <div className="aviso">Nota del jefe: {r.nota}</div>}
      {hayMapa(r.sede_id) && (
        <Suspense fallback={<div className="mapa-ruta" style={{ height: 260 }} />}>
          <MapaRuta
            sede={r.sede_id}
            paradas={recorrido.paradas}
            tramoActual={recorrido.tramoActual}
            enBloque={recorrido.enBloque}
            navegar
            accion={accion}
          />
        </Suspense>
      )}
      <ol className="paradas">
        {r.paradas.map((p) => (
          <li
            key={p.bloque_id}
            className={p.salida ? 'hecho' : paso?.parada?.bloque_id === p.bloque_id ? 'actual' : ''}
          >
            <b>{p.bloque}</b>
            <span>
              {p.salida
                ? `Cargó ${p.baldes_real} baldes · salió ${hora(p.salida)}`
                : p.llegada
                  ? `Cargando · llegó ${hora(p.llegada)}`
                  : `${p.baldes_plan} baldes esperados`}
            </span>
          </li>
        ))}
        <li className={r.fin_descargue ? 'hecho' : r.llegada_poscosecha ? 'actual' : ''}>
          <b>{r.destino}</b>
          <span>{r.llegada_poscosecha ? `Llegó ${hora(r.llegada_poscosecha)}` : 'Descargar'}</span>
        </li>
      </ol>
      {accion}
      {paso?.accion === 'llegada_bloque' && pendientes.length > 1 && r.paradas.some((p) => p.salida) && (
        <button
          className="boton secundario bloque"
          disabled={props.enviando}
          onClick={() => props.alAvanzar('llegada_poscosecha')}
        >
          Ya voy lleno: ir a {r.destino}
        </button>
      )}
    </article>
  );
}

function SalidaBloque(props: {
  bloque: string;
  plan: number;
  enviando: boolean;
  alCerrar: () => void;
  alConfirmar: (baldes: number) => void;
}) {
  const [baldes, setBaldes] = useState(props.plan);
  return (
    <Hoja
      titulo={`Salida de ${props.bloque}`}
      alCerrar={props.alCerrar}
      pie={
        <button
          className="boton primario gigante"
          disabled={props.enviando}
          onClick={() => props.alConfirmar(baldes)}
        >
          Confirmar salida · {baldes} baldes
        </button>
      }
    >
      <p className="suave">El jefe esperaba {props.plan} baldes. Ajuste a lo que realmente cargó.</p>
      <Contador
        etiqueta={`Baldes cargados en ${props.bloque}`}
        valor={baldes}
        atajos={[5, 10]}
        alCambiar={setBaldes}
      />
    </Hoja>
  );
}
