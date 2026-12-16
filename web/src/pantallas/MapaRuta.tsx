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
  alCalcular?: (resumen: { metros: number; minutos: number }) => void;
}) {
  const [red, setRed] = useState<Red | null | undefined>(undefined);
  const [completo, setCompleto] = useState(false);
  const [gps, setGps] = useState<{ p: LonLat; precision: number } | null>(null);
  const [gpsPedido, setGpsPedido] = useState(false);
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
      oficial: false,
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
    tramos.forEach((t, i) => {
      const pts = t.puntos.map(ll);
      if (i < props.tramoActual || (props.tramoActual === -1 && props.paradas[i]?.estado === 'hecha')) {
        L.polyline(pts, {
          color: '#8a9389',
          weight: 5,
          dashArray: '2 8',
          renderer,
          interactive: false,
        }).addTo(capa);
      } else if (i === props.tramoActual && !nav?.desvio) {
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
      const foco = actual && !props.enBloque ? [actual] : tramos;
      const pts = foco.flatMap((t) => t.puntos.map(ll));
      if (pts.length)
        m.fitBounds(L.latLngBounds(pts), {
          paddingTopLeft: [30, 30],
          paddingBottomRight: [70, 40],
          maxZoom: 18,
        });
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
    if (seguir) m.setView(ll(gps.p), Math.max(m.getZoom(), 18), { animate: true });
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
                <strong>Cargando en {props.paradas[props.tramoActual - 1]?.nombre ?? 'el bloque'}</strong>
                <small>
                  Luego: {destinoActual.nombre} · {textoDistancia(actual.metros)}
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
          {tramos.some((t) => t.oficial) ? ' · regreso por la ruta oficial' : ''}
        </div>
      )}
    </div>
  );
}
