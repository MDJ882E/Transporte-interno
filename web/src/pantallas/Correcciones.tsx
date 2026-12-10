// Correcciones del jefe de sede: anular, restaurar o corregir los viajes de un día.
// Cada cambio exige un motivo y queda en el historial; los indicadores se recalculan con lo corregido.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { EVENTOS_VIAJE, type Maestros, type Sesion, type TipoEvento } from '@shared/dominio';
import { api, ErrorApi } from '../lib/api';
import { Hoja, hora } from '../ui';

/** Zona horaria de las sedes (Colombia, sin horario de verano). */
const OFFSET = '-05:00';
const OFFSET_MS = -5 * 3_600_000;

const EVENTO_NOMBRE: Record<TipoEvento, string> = {
  llegada_bloque: 'Llegada al bloque',
  salida_bloque: 'Salida del bloque',
  llegada_destino: 'Llegada a poscosecha',
  fin_descargue: 'Fin de descargue',
  regreso: 'Regreso',
};

const ACCION_NOMBRE: Record<string, string> = {
  anular: 'Anuló el viaje',
  restaurar: 'Restauró el viaje',
  corregir: 'Corrigió el viaje',
};

interface Viaje {
  id: string;
  transportador: string;
  transportador_id: number;
  origen: string;
  origen_id: number;
  destino: string;
  destino_id: number;
  cantidad: number;
  unidad: string;
  creado_en: string;
  eventos: Partial<Record<TipoEvento, string>>;
  recibido: boolean;
  anulado: boolean;
  contenido: { cuenta: string; baldes: number }[];
}

interface Cambio {
  id: number;
  accion: string;
  motivo: string | null;
  en: string;
  usuario: string;
}

const hoy = () => new Date(Date.now() + OFFSET_MS).toISOString().slice(0, 10);
/** Fecha local (AAAA-MM-DD) y hora local (HH:MM) de un instante, en la zona de las sedes. */
const fechaLocal = (iso: string) => new Date(Date.parse(iso) + OFFSET_MS).toISOString().slice(0, 10);
const horaLocal = (iso: string | undefined) =>
  iso ? new Date(Date.parse(iso) + OFFSET_MS).toISOString().slice(11, 16) : '';

export function Correcciones(props: { sesion: Sesion; maestros: Maestros }) {
  const [sede, setSede] = useState(props.sesion.usuario.sede_id ?? props.maestros.sedes[0]?.id ?? 'OL');
  const [fecha, setFecha] = useState(hoy());
  const [viajes, setViajes] = useState<Viaje[]>([]);
  const [filtro, setFiltro] = useState('');
  const [elegido, setElegido] = useState<Viaje | null>(null);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      setViajes(await api<Viaje[]>(`/api/viajes?sede=${sede}&fecha=${fecha}&anulados=1`));
    } catch (e) {
      setMensaje({
        ok: false,
        texto: e instanceof ErrorApi ? e.message : 'No se pudieron cargar los viajes.',
      });
    }
  }, [sede, fecha]);
  useEffect(() => void cargar(), [cargar]);

  const visibles = useMemo(() => {
    const t = filtro.trim().toLowerCase();
    return t
      ? viajes.filter((v) => `${v.transportador} ${v.origen} ${v.destino}`.toLowerCase().includes(t))
      : viajes;
  }, [viajes, filtro]);

  return (
    <main className="contenedor ancho pila">
      <div className="fila entre">
        <h1>Correcciones</h1>
        <div className="fila">
          {!props.sesion.usuario.sede_id && (
            <select value={sede} onChange={(e) => setSede(e.target.value)} aria-label="Sede">
              {props.maestros.sedes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          )}
          <input
            type="date"
            value={fecha}
            max={hoy()}
            onChange={(e) => e.target.value && setFecha(e.target.value)}
            aria-label="Fecha"
          />
        </div>
      </div>
      <p className="suave">
        Anule los viajes registrados por error y corrija horas, bloque, poscosecha o transportador. Cada
        cambio pide un motivo y queda en el historial. Si un viaje anulado tenía lectura de poscosecha, la
        lectura se une al viaje correcto.
      </p>
      {mensaje && <div className={`aviso ${mensaje.ok ? 'ok' : 'error'}`}>{mensaje.texto}</div>}

      <input
        type="search"
        placeholder="Buscar por transportador o bloque"
        value={filtro}
        onChange={(e) => setFiltro(e.target.value)}
        aria-label="Buscar viaje"
      />

      <ul className="lista-viajes" aria-label="Viajes del día">
        {visibles.map((v) => (
          <li key={v.id}>
            <button className={`tarjeta viaje${v.anulado ? ' anulado' : ''}`} onClick={() => setElegido(v)}>
              <span className="fila entre">
                <strong>
                  {hora(v.eventos.salida_bloque ?? v.creado_en)} · {v.transportador}
                </strong>
                {v.anulado && <span className="etiqueta peligro">Anulado</span>}
              </span>
              <span className="tachable">
                {v.origen} → {v.destino} · {v.cantidad} {v.unidad === 'balde' ? 'baldes' : v.unidad}
              </span>
              <span className="pequeno suave">
                {Object.keys(v.eventos).length} de {EVENTOS_VIAJE.length} horas registradas
                {v.recibido ? ' · leído en poscosecha' : ' · sin lectura de poscosecha'}
              </span>
            </button>
          </li>
        ))}
        {!visibles.length && <li className="suave">Sin viajes en la fecha.</li>}
      </ul>

      {elegido && (
        <CorregirViaje
          viaje={elegido}
          sede={sede}
          maestros={props.maestros}
          alCerrar={() => setElegido(null)}
          alGuardar={async (texto) => {
            setElegido(null);
            setMensaje({ ok: true, texto });
            await cargar();
          }}
        />
      )}
    </main>
  );
}

function CorregirViaje(props: {
  viaje: Viaje;
  sede: string;
  maestros: Maestros;
  alCerrar: () => void;
  alGuardar: (mensaje: string) => Promise<void>;
}) {
  const v = props.viaje;
  const dia = fechaLocal(v.eventos.salida_bloque ?? v.creado_en);
  const original = useMemo(
    () =>
      Object.fromEntries(EVENTOS_VIAJE.map((t) => [t, horaLocal(v.eventos[t])])) as Record<
        TipoEvento,
        string
      >,
    [v],
  );
  const [horas, setHoras] = useState(original);
  const [transportador, setTransportador] = useState(v.transportador_id);
  const [origen, setOrigen] = useState(v.origen_id);
  const [destino, setDestino] = useState(v.destino_id);
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [historial, setHistorial] = useState<Cambio[] | null>(null);

  useEffect(() => {
    void api<Cambio[]>(`/api/historial/viaje/${v.id}`)
      .then(setHistorial)
      .catch(() => setHistorial([]));
  }, [v.id]);

  const puntos = props.maestros.puntos.filter((p) => p.sede_id === props.sede);
  const origenes = puntos.filter((p) => p.tipo === 'bloque' || p.tipo === 'banco');
  const destinos = puntos.filter((p) => p.tipo === 'poscosecha' || p.tipo === 'compostera');
  const transportadores = props.maestros.transportadores.filter((t) => t.sede_id === props.sede);
  // Un transportador desactivado ya no aparece en los maestros: se conserva como opción.
  if (!transportadores.some((t) => t.id === v.transportador_id))
    transportadores.unshift({ id: v.transportador_id, nombre: v.transportador, sede_id: props.sede });

  const eventosCambiados = EVENTOS_VIAJE.filter((t) => horas[t] !== original[t]);
  const hayCambios =
    eventosCambiados.length > 0 ||
    transportador !== v.transportador_id ||
    origen !== v.origen_id ||
    destino !== v.destino_id;

  async function enviar(cuerpo: Record<string, unknown>, ok: string) {
    if (motivo.trim().length < 3) return setError('Escriba el motivo del cambio.');
    setEnviando(true);
    setError(null);
    try {
      await api(`/api/viajes/${v.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...cuerpo, motivo: motivo.trim() }),
      });
      await props.alGuardar(ok);
    } catch (e) {
      setError(e instanceof ErrorApi ? e.message : 'No se pudo guardar.');
    } finally {
      setEnviando(false);
    }
  }

  function guardarCorreccion() {
    const cuerpo: Record<string, unknown> = {};
    if (transportador !== v.transportador_id) cuerpo.transportador_id = transportador;
    if (origen !== v.origen_id) cuerpo.origen_id = origen;
    if (destino !== v.destino_id) cuerpo.destino_id = destino;
    if (eventosCambiados.length)
      cuerpo.eventos = Object.fromEntries(
        eventosCambiados.map((t) => [t, horas[t] ? `${dia}T${horas[t]}:00${OFFSET}` : null]),
      );
    void enviar(cuerpo, 'Corrección guardada.');
  }

  return (
    <Hoja titulo={`${v.origen} → ${v.destino}`} alCerrar={props.alCerrar}>
      {v.anulado && (
        <div className="aviso error">Este viaje está anulado y no cuenta en los indicadores.</div>
      )}
      {v.contenido.length > 0 && (
        <p className="suave">Contenido: {v.contenido.map((c) => `${c.baldes} de ${c.cuenta}`).join(', ')}</p>
      )}

      <fieldset className="pila" disabled={v.anulado || enviando}>
        <div className="kpis">
          <label>
            Transportador
            <select value={transportador} onChange={(e) => setTransportador(Number(e.target.value))}>
              {transportadores.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nombre}
                </option>
              ))}
            </select>
          </label>
          <label>
            Bloque
            <select value={origen} onChange={(e) => setOrigen(Number(e.target.value))}>
              {origenes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </select>
          </label>
          <label>
            Destino
            <select value={destino} onChange={(e) => setDestino(Number(e.target.value))}>
              {destinos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </select>
          </label>
        </div>

        <h3>Horas del {dia}</h3>
        <div className="kpis">
          {EVENTOS_VIAJE.map((t) => (
            <div key={t} className="campo">
              <label htmlFor={`hora-${t}`}>{EVENTO_NOMBRE[t]}</label>
              <div className="fila">
                <input
                  id={`hora-${t}`}
                  type="time"
                  value={horas[t]}
                  onChange={(e) => setHoras({ ...horas, [t]: e.target.value })}
                  style={{ flex: 1 }}
                  className={horas[t] !== original[t] ? 'cambiado' : undefined}
                />
                {horas[t] && (
                  <button
                    type="button"
                    className="enlace"
                    aria-label={`Quitar ${EVENTO_NOMBRE[t]}`}
                    onClick={() => setHoras({ ...horas, [t]: '' })}
                  >
                    Quitar
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </fieldset>

      <label>
        Motivo del cambio (obligatorio)
        <textarea
          rows={2}
          maxLength={300}
          value={motivo}
          onChange={(e) => {
            setMotivo(e.target.value);
            setError(null);
          }}
          placeholder="Ej.: el anotador registró la salida dos veces"
        />
      </label>
      {error && <div className="aviso error">{error}</div>}

      <div className="fila">
        {!v.anulado && (
          <button
            className="boton primario"
            style={{ flex: 1 }}
            disabled={!hayCambios || enviando}
            onClick={guardarCorreccion}
          >
            Guardar corrección
          </button>
        )}
        {v.anulado ? (
          <button
            className="boton primario"
            style={{ flex: 1 }}
            disabled={enviando}
            onClick={() => void enviar({ anulado: false }, 'Viaje restaurado.')}
          >
            Restaurar viaje
          </button>
        ) : (
          <button
            className="boton peligro"
            style={{ flex: 1 }}
            disabled={enviando}
            onClick={() => void enviar({ anulado: true }, 'Viaje anulado.')}
          >
            Anular viaje
          </button>
        )}
      </div>

      <section className="pila">
        <h3>Historial</h3>
        {historial === null && <p className="suave">Cargando…</p>}
        {historial?.length === 0 && <p className="suave">Sin cambios desde que se registró.</p>}
        {historial?.map((c) => (
          <div key={c.id} className="pequeno">
            <strong>{ACCION_NOMBRE[c.accion] ?? c.accion}</strong> · {c.usuario} ·{' '}
            {new Date(c.en).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })}
            {c.motivo && <div className="suave">{c.motivo}</div>}
          </div>
        ))}
      </section>
    </Hoja>
  );
}
