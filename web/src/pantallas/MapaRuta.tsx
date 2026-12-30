// Mapa de la finca con la ruta del tractor, al estilo de un navegador: el tramo que sigue en azul, los
// bloques numerados en orden, las indicaciones de giro y, si el celular lo permite, la posición GPS.
// Todo es gratuito y local: Leaflet (licencia BSD) dibuja las vías del KML de la finca, sin teselas ni
// servicios de pago, así que funciona también con poca señal.
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { redDe, METROS_POR_MINUTO } from '../lib/mapa/datos';
import {
  TEXTO_MANIOBRA,
  avanceEnTramo,
  textoDistancia,
  type LonLat,
  type Maniobra,
  type Red,
  type Tramo,
} from '../lib/mapa/red';
import type { ParadaMapa } from '../lib/mapa/recorrido';

const ICONO: Record<Maniobra, string> = {
  salida: '↑',
  izquierda: '↰',
  derecha: '↱',
  leve_izquierda: '↖',
  leve_derecha: '↗',
  llegada: '◎',
};

const ll = (p: LonLat): L.LatLngTuple => [p[1], p[0]];

/**
 * Centra el mapa en la posición sin saltos: desplazamiento animado, el zoom que el usuario dejó (al menos
 * 17) y, en navegación, el tractor en el tercio de abajo para ver más camino por delante.
 */
function seguirA(m: L.Map, p: LonLat, navegacion: boolean) {
  const z = Math.max(m.getZoom(), 17);
  const alto = m.getSize().y;
  const punto = m.project(ll(p), z).subtract([0, navegacion ? alto * 0.18 : 0]);
  const centro = m.unproject(punto, z);
  if (z !== m.getZoom()) m.setView(centro, z, { animate: true });
  else m.panTo(centro, { animate: true, duration: 0.8, easeLinearity: 0.5 });
}

export default function MapaRuta(props: {
  sede: string;
  paradas: ParadaMapa[];
  /** Índice del tramo que se está haciendo (-1: ninguno). */
  tramoActual: number;
  /** Está cargando en un bloque: el tramo actual aún no empieza. */
  enBloque?: boolean;
  /** Con GPS e indicaciones (tractorista) o solo el dibujo de la ruta (jefe). */
  navegar?: boolean;
  alto?: number;
  /** Botón de la acción siguiente, para mostrarlo también en pantalla completa. */
  accion?: ReactNode;
  /**
   * Vista de navegación (tractorista con viaje): el mapa ocupa toda la pantalla, como en Waze, con una
   * tarjeta de giro arriba y una hoja abajo con la acción; el resto (pasos, cancelar) se despliega.
   */
  pantalla?: boolean;
  /** Contenido que se despliega en la hoja inferior de la vista de navegación. */
  detalle?: ReactNode;
  /** Mensaje de error encima de la acción en la vista de navegación. */
  aviso?: ReactNode;
  alCalcular?: (resumen: { metros: number; minutos: number }) => void;
}) {
  const [red, setRed] = useState<Red | null | undefined>(undefined);
  const [completoManual, setCompleto] = useState(false);
  const completo = completoManual || !!props.pantalla;
  const [gps, setGps] = useState<{ p: LonLat; precision: number } | null>(null);
  // En la vista de navegación el GPS se pide al abrir, como en cualquier navegador.
  const [gpsPedido, setGpsPedido] = useState(!!props.pantalla);
  const [abierta, setAbierta] = useState(false);
  const [gpsEstado, setGpsEstado] = useState<'apagado' | 'buscando' | 'activo' | 'negado'>('apagado');
  const [seguir, setSeguir] = useState(true);
  const [verIndicaciones, setVerIndicaciones] = useState(false);
  const contenedor = useRef<HTMLDivElement>(null);
  const mapa = useRef<L.Map | null>(null);
  const capaRuta = useRef<L.LayerGroup | null>(null);
  const capaGps = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    let vivo = true;
    void redDe(props.sede).then((r) => vivo && setRed(r));
    return () => {
      vivo = false;
    };
  }, [props.sede]);

  // Tramos de la ruta sobre la red vial.
  const claveParadas = props.paradas.map((p) => p.codigo).join('>');
  const { tramos, error } = useMemo<{ tramos: Tramo[]; error: string | null }>(() => {
    if (!red) return { tramos: [], error: null };
    try {
      const codigos = ['POS', ...claveParadas.split('>')];
      const t: Tramo[] = [];
      for (let i = 1; i < codigos.length; i++) t.push(red.tramo(codigos[i - 1]!, codigos[i]!));
      return { tramos: t, error: null };
    } catch (e) {
      return { tramos: [], error: e instanceof Error ? e.message : 'No se pudo calcular la ruta.' };
    }
  }, [red, claveParadas]);

  const total = tramos.reduce((a, t) => a + t.metros, 0);
  const { alCalcular } = props;
  useEffect(() => {
    if (tramos.length && alCalcular)
      alCalcular({ metros: total, minutos: Math.round(total / METROS_POR_MINUTO) });
  }, [tramos, total, alCalcular]);

  const actual = props.tramoActual >= 0 ? tramos[props.tramoActual] : undefined;
  const destinoActual = props.tramoActual >= 0 ? props.paradas[props.tramoActual] : undefined;

  // Con GPS: avance sobre el tramo y, si se salió, camino nuevo desde donde está.
  const nav = useMemo(() => {
    if (!actual || !gps || !red || props.enBloque) return null;
    const a = avanceEnTramo(actual, gps.p);
    if (a.fuera <= Math.max(40, gps.precision)) return { ...a, desvio: null as Tramo | null };
    const c = red.camino(gps.p, actual.puntos[actual.puntos.length - 1]!);
    const desvio: Tramo = {
      desde: 'GPS',
      hasta: actual.hasta,
      puntos: c.puntos,
      metros: c.metros,
      indicaciones: red.indicaciones(c.puntos),
    };
    return { ...avanceEnTramo(desvio, gps.p), desvio };
  }, [actual, gps, red, props.enBloque]);

  // Crear el mapa una vez.
  useEffect(() => {
    if (!red || !contenedor.current || mapa.current) return;
    const m = L.map(contenedor.current, {
      zoomControl: false,
      attributionControl: true,
      maxZoom: 20,
      minZoom: 14,
      zoomSnap: 0.25,
    });
    m.attributionControl.setPrefix('Leaflet').addAttribution('Vías: KML de la finca');
    const renderer = L.canvas({ padding: 0.5 });
    // Vías: borde gris y relleno blanco, como en los navegadores.
    for (const v of red.mapa.vias)
      L.polyline(v.map(ll), { color: '#b9bdb3', weight: 9, renderer, interactive: false }).addTo(m);
    for (const v of red.mapa.vias)
      L.polyline(v.map(ll), { color: '#ffffff', weight: 6, renderer, interactive: false }).addTo(m);
    // Bloques: punto y número.
    for (const [codigo, p] of Object.entries(red.mapa.puntos)) {
      if (codigo === 'POS') continue;
      L.marker(ll(p), {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: 'mapa-bloque',
          html: `<span>${/^B\d+$/.test(codigo) ? codigo.slice(1) : codigo}</span>`,
          iconSize: [26, 18],
        }),
      }).addTo(m);
    }
    const pos = red.mapa.puntos.POS;
    if (pos)
      L.marker(ll(pos), {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({ className: 'mapa-pos', html: '<span>P</span>', iconSize: [30, 30] }),
      }).addTo(m);
    capaRuta.current = L.layerGroup().addTo(m);
    capaGps.current = L.layerGroup().addTo(m);
    m.on('dragstart', () => setSeguir(false));
    mapa.current = m;
    return () => {
      m.remove();
      mapa.current = null;
    };
  }, [red]);

  // Dibujar la ruta y encuadrar.
  useEffect(() => {
    const m = mapa.current;
    const capa = capaRuta.current;
    if (!m || !capa || !red) return;
    capa.clearLayers();
    const renderer = L.canvas({ padding: 0.5 });
    // En el bloque, el tramo que llegó ya está hecho y se resalta el que sigue.
    const vigente = props.enBloque ? props.tramoActual + 1 : props.tramoActual;
    tramos.forEach((t, i) => {
      const pts = t.puntos.map(ll);
      if (i < vigente || (props.tramoActual === -1 && props.paradas[i]?.estado === 'hecha')) {
        L.polyline(pts, {
          color: '#8a9389',
          weight: 5,
          dashArray: '2 8',
          renderer,
          interactive: false,
        }).addTo(capa);
      } else if (i === vigente && !nav?.desvio) {
        L.polyline(pts, { color: '#0b4fae', weight: 11, renderer, interactive: false }).addTo(capa);
        L.polyline(pts, { color: '#1a73e8', weight: 7, renderer, interactive: false }).addTo(capa);
      } else {
        L.polyline(pts, { color: '#7fb0f0', weight: 5, opacity: 0.9, renderer, interactive: false }).addTo(
          capa,
        );
      }
    });
    if (nav?.desvio) {
      const pts = nav.desvio.puntos.map(ll);
      L.polyline(pts, { color: '#0b4fae', weight: 11, renderer, interactive: false }).addTo(capa);
      L.polyline(pts, { color: '#1a73e8', weight: 7, renderer, interactive: false }).addTo(capa);
    }
    props.paradas.forEach((p, i) => {
      const punto = red.mapa.puntos[p.codigo];
      if (!punto || p.codigo === 'POS') return;
      L.marker(ll(punto), {
        keyboard: false,
        interactive: false,
        zIndexOffset: 500,
        icon: L.divIcon({
          className: `mapa-parada ${p.estado}`,
          html: `<span>${p.estado === 'hecha' ? '✓' : i + 1}</span><b>${p.nombre}</b>`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        }),
      }).addTo(capa);
    });
    // Encuadre: el tramo actual si lo hay; si no, toda la ruta.
    if (!seguir || !gps) {
      const siguienteTramo = tramos[props.tramoActual + 1];
      const foco =
        actual && !props.enBloque ? [actual] : props.enBloque && siguienteTramo ? [siguienteTramo] : tramos;
      const pts = foco.flatMap((t) => t.puntos.map(ll));
      if (pts.length)
        m.fitBounds(
          L.latLngBounds(pts),
          props.pantalla
            ? { paddingTopLeft: [24, 110], paddingBottomRight: [24, 190], maxZoom: 18, animate: true }
            : { paddingTopLeft: [30, 30], paddingBottomRight: [70, 40], maxZoom: 18 },
        );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [red, tramos, props.tramoActual, props.enBloque, nav?.desvio, claveParadas]);

  // Posición GPS.
  useEffect(() => {
    const m = mapa.current;
    const capa = capaGps.current;
    if (!m || !capa) return;
    capa.clearLayers();
    if (!gps) return;
    L.circle(ll(gps.p), {
      radius: gps.precision,
      color: '#1a73e8',
      weight: 1,
      fillOpacity: 0.12,
      interactive: false,
    }).addTo(capa);
    L.circleMarker(ll(gps.p), {
      radius: 8,
      color: '#fff',
      weight: 3,
      fillColor: '#1a73e8',
      fillOpacity: 1,
      interactive: false,
    }).addTo(capa);
    if (seguir) seguirA(m, gps.p, !!props.pantalla);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gps, seguir]);

  // Al pasar a pantalla completa, Leaflet debe recalcular el tamaño.
  useEffect(() => {
    const t = setTimeout(() => mapa.current?.invalidateSize(), 60);
    return () => clearTimeout(t);
  }, [completo]);

  // Activar y apagar el GPS.
  useEffect(() => {
    if (!gpsPedido) return;
    setGpsEstado('buscando');
    if (!('geolocation' in navigator)) {
      setGpsEstado('negado');
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (x) => {
        setGps({ p: [x.coords.longitude, x.coords.latitude], precision: x.coords.accuracy });
        setGpsEstado('activo');
      },
      () => {
        setGpsEstado('negado');
        setGpsPedido(false);
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [gpsPedido]);

  if (red === null) return null; // la sede no tiene mapa
  const alto = props.alto ?? 260;
  const tramoVista = nav?.desvio ?? actual;
  const siguiente = nav?.siguiente ?? actual?.indicaciones.find((x) => x.maniobra !== 'salida');
  const falta = nav ? nav.restante : actual?.metros;
  const lejos = gps && red && nav === null && actual && !props.enBloque;
  const minutos = falta !== undefined ? Math.max(1, Math.round(falta / METROS_POR_MINUTO)) : 0;

  if (props.pantalla) {
    // En el bloque: el tramo actual termina aquí; lo que sigue es el tramo siguiente.
    const enBloqueNombre = destinoActual?.nombre ?? 'el bloque';
    const luego = props.paradas[props.tramoActual + 1];
    const tramoLuego = tramos[props.tramoActual + 1];
    const pasos = (tramoVista?.indicaciones ?? []).filter((x) => x.maniobra !== 'salida');
    const giro =
      !props.enBloque && siguiente && siguiente.maniobra !== 'llegada' && !nav?.desvio ? siguiente : null;
    const aGiro = giro && nav ? Math.max(0, giro.en - nav.recorrido) : null;
    return (
      <div className="mapa-ruta completo nav">
        <div ref={contenedor} className="mapa-lienzo" aria-label="Mapa de la finca con la ruta" role="img" />
        {red === undefined && <div className="mapa-cargando">Cargando mapa…</div>}
        {error && <div className="aviso error mapa-error">{error}</div>}

        {destinoActual && actual && (
          <button
            type="button"
            className={`nav-giro ${props.enBloque ? 'pausa' : ''} ${nav?.desvio ? 'desvio' : ''}`}
            role="status"
            aria-live="polite"
            aria-expanded={verIndicaciones}
            onClick={() => !props.enBloque && pasos.length > 1 && setVerIndicaciones((v) => !v)}
          >
            <span className="flecha" aria-hidden="true">
              {props.enBloque ? '⏸' : ICONO[giro?.maniobra ?? 'llegada']}
            </span>
            <span className="nav-giro-texto">
              {props.enBloque ? (
                <strong>En {enBloqueNombre}</strong>
              ) : nav?.desvio ? (
                <strong>Nuevo camino</strong>
              ) : giro ? (
                <>
                  {aGiro !== null && <b>{textoDistancia(aGiro)}</b>}
                  <strong>{TEXTO_MANIOBRA[giro.maniobra]}</strong>
                </>
              ) : (
                <strong>Siga hasta {destinoActual.nombre}</strong>
              )}
            </span>
          </button>
        )}
        {verIndicaciones && !props.enBloque && (
          <ol className="nav-pasos" onClick={() => setVerIndicaciones(false)}>
            {pasos.map((x, i, lista) => (
              <li key={i}>
                <span aria-hidden="true">{ICONO[x.maniobra]}</span>
                {x.maniobra === 'llegada' ? `Llega a ${destinoActual?.nombre}` : TEXTO_MANIOBRA[x.maniobra]}
                <small>{textoDistancia(x.en - (i ? lista[i - 1]!.en : 0))}</small>
              </li>
            ))}
          </ol>
        )}

        {(!seguir || gpsEstado !== 'activo') && gpsEstado !== 'negado' && (
          <button
            type="button"
            className="nav-centrar"
            onClick={() => {
              setSeguir(true);
              if (!gpsPedido) setGpsPedido(true);
              else if (gps && mapa.current) seguirA(mapa.current, gps.p, true);
            }}
          >
            ◎ {gpsEstado === 'buscando' ? 'Buscando GPS…' : 'Centrar'}
          </button>
        )}

        <div className={`nav-hoja ${abierta ? 'abierta' : ''}`}>
          <button
            type="button"
            className="nav-resumen"
            aria-expanded={abierta}
            aria-label={abierta ? 'Ocultar detalles del viaje' : 'Ver detalles del viaje'}
            onClick={() => setAbierta((a) => !a)}
          >
            <span className="nav-asa" aria-hidden="true" />
            {destinoActual && actual ? (
              props.enBloque ? (
                <span>
                  Luego <b>{luego?.nombre ?? 'Poscosecha'}</b>
                  {tramoLuego ? ` · ${textoDistancia(tramoLuego.metros)}` : ''}
                </span>
              ) : (
                <span>
                  <b className="nav-min">{minutos} min</b> · {textoDistancia(falta ?? 0)} ·{' '}
                  <b>{destinoActual.nombre}</b>
                  {lejos ? ' · lejos de la ruta' : ''}
                </span>
              )
            ) : (
              <span>En poscosecha</span>
            )}
          </button>
          {gpsEstado === 'negado' && <p className="nav-nota">Sin GPS: siga la línea azul.</p>}
          {props.aviso}
          {props.accion}
          {abierta && <div className="nav-detalle">{props.detalle}</div>}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`mapa-ruta ${completo ? 'completo' : ''}`}
      style={completo ? undefined : { height: alto }}
    >
      {props.navegar && destinoActual && actual && (
        <div className="mapa-banda" role="status" aria-live="polite">
          {props.enBloque ? (
            <div className="mapa-instruccion">
              <span className="flecha" aria-hidden="true">
                ⏸
              </span>
              <div>
                <strong>Cargando en {destinoActual.nombre}</strong>
                <small>
                  Luego: {props.paradas[props.tramoActual + 1]?.nombre ?? 'Poscosecha'}
                  {tramos[props.tramoActual + 1]
                    ? ` · ${textoDistancia(tramos[props.tramoActual + 1]!.metros)}`
                    : ''}
                </small>
              </div>
            </div>
          ) : (
            <div className="mapa-instruccion">
              <span className="flecha" aria-hidden="true">
                {ICONO[siguiente?.maniobra ?? 'llegada']}
              </span>
              <div>
                <strong>
                  {nav?.desvio
                    ? 'Fuera de la ruta · nuevo camino'
                    : siguiente && siguiente.maniobra !== 'llegada'
                      ? `${nav ? `En ${textoDistancia(Math.max(0, siguiente.en - nav.recorrido))} · ` : ''}${TEXTO_MANIOBRA[siguiente.maniobra]}`
                      : `Siga hasta ${destinoActual.nombre}`}
                </strong>
                <small>
                  Hacia {destinoActual.nombre} · {textoDistancia(falta ?? 0)} · ~{minutos} min
                  {lejos ? ' · lejos de la ruta' : ''}
                </small>
              </div>
            </div>
          )}
          {tramoVista && tramoVista.indicaciones.length > 2 && !props.enBloque && (
            <button type="button" className="enlace" onClick={() => setVerIndicaciones((v) => !v)}>
              {verIndicaciones ? 'Ocultar' : 'Indicaciones'}
            </button>
          )}
        </div>
      )}
      {verIndicaciones && tramoVista && (
        <ol className="mapa-pasos">
          {tramoVista.indicaciones
            .filter((x) => x.maniobra !== 'salida')
            .map((x, i, lista) => (
              <li key={i}>
                <span aria-hidden="true">{ICONO[x.maniobra]}</span>
                {x.maniobra === 'llegada' ? `Llega a ${destinoActual?.nombre}` : TEXTO_MANIOBRA[x.maniobra]}
                <small>{textoDistancia(x.en - (i ? lista[i - 1]!.en : 0))}</small>
              </li>
            ))}
        </ol>
      )}
      <div ref={contenedor} className="mapa-lienzo" aria-label="Mapa de la finca con la ruta" role="img" />
      {red === undefined && <div className="mapa-cargando">Cargando mapa…</div>}
      {error && <div className="aviso error mapa-error">{error}</div>}
      <div className="mapa-botones">
        <button
          type="button"
          className="mapa-boton"
          aria-label={completo ? 'Salir de pantalla completa' : 'Pantalla completa'}
          onClick={() => setCompleto((c) => !c)}
        >
          {completo ? '✕' : '⤢'}
        </button>
        {props.navegar && (
          <button
            type="button"
            className={`mapa-boton ${gpsEstado === 'activo' && seguir ? 'activo' : ''}`}
            aria-label="Mi ubicación"
            title={gpsEstado === 'negado' ? 'El GPS no está disponible aquí' : 'Mi ubicación'}
            onClick={() => {
              setSeguir(true);
              if (!gpsPedido) setGpsPedido(true);
              else if (gps) mapa.current?.setView(ll(gps.p), 18);
            }}
          >
            ◎
          </button>
        )}
      </div>
      {gpsEstado === 'negado' && props.navegar && (
        <div className="mapa-nota">
          Sin GPS: siga la línea azul. Active la ubicación del celular para guiarlo.
        </div>
      )}
      {completo && props.accion && <div className="mapa-accion">{props.accion}</div>}
      {!props.navegar && tramos.length > 0 && (
        <div className="mapa-nota">
          {textoDistancia(total)} · ~{Math.round(total / METROS_POR_MINUTO)} min de recorrido
        </div>
      )}
    </div>
  );
}
