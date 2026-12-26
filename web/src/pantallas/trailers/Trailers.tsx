// Vista del jefe de la sede con trailers: dónde está cada trailer, cuánta flor espera en cada bloque,
// qué hace cada tractor, el reparto de vacíos para empezar el día y los productos configurables.
import { useState } from 'react';
import type { Maestros, Sesion } from '@shared/dominio';
import { ErrorApi } from '../../lib/api';
import {
  armarViajes,
  floresEnCampo,
  mediana,
  repartoInicial,
  resumenBloques,
  TIEMPOS_POR_DEFECTO,
  type EstadoTrailers,
  type Producto,
} from '../../lib/trailers';
import { vibrar } from '../../lib/vocabulario';
import { Hoja, avisar, hora, useReloj } from '../../ui';
import { HojaFrente } from './Corte';
import { hace, nombrePunto, plural, textoMinutos, useDistancias, useTrailers } from './comun';

export function Trailers(props: { sesion: Sesion; maestros: Maestros }) {
  const sede =
    props.sesion.usuario.sede_id ?? props.maestros.sedes.find((s) => s.medio === 'tractor')?.id ?? '';
  const { estado, error, enviar, setError } = useTrailers(sede);
  const { distancia } = useDistancias(sede, props.maestros);
  const ahora = useReloj(30_000);
  const [hoja, setHoja] = useState<'reparto' | 'frente' | 'productos' | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function mandar(ruta: string, cuerpo: unknown, aviso: string) {
    setEnviando(true);
    try {
      await enviar(ruta, cuerpo);
      vibrar();
      avisar(aviso);
      return true;
    } catch (e) {
      setError(e instanceof ErrorApi ? e.message : 'No se pudo guardar.');
      return false;
    } finally {
      setEnviando(false);
    }
  }

  if (!estado)
    return (
      <main className="contenedor">{error ? <div className="aviso error">{error}</div> : 'Cargando…'}</main>
    );
  const bloques = resumenBloques(estado, ahora);
  const enPos = estado.trailers.filter((t) => t.punto_id === estado.poscosecha_id).length;
  const enTractor = estado.trailers.filter((t) => t.transportador_id !== null).length;
  const enBloques = estado.trailers.length - enPos - enTractor;
  const llenos = bloques.reduce((a, r) => a + r.llenos, 0);
  const esperaMax = bloques.reduce((a, r) => Math.max(a, r.espera_max), 0);
  const campo = mediana(floresEnCampo(estado.entregas));
  const entregados = estado.entregas.reduce((a, e) => a + e.trailers.length, 0);
  const tallos = estado.entregas.reduce(
    (a, e) =>
      a +
      e.trailers.reduce(
        (b, t) => b + (estado.productos.find((p) => p.codigo === t.producto)?.tallos_trailer ?? 0),
        0,
      ),
    0,
  );
  const nombreProd = (c: string) => estado.productos.find((p) => p.codigo === c)?.nombre ?? c;

  return (
    <main className="contenedor pila">
      <div className="fila entre">
        <h1>Trailers</h1>
        <span className="chip">{plural(estado.trailers.length, 'trailer', 'trailers')}</span>
      </div>
      {error && <div className="aviso error">{error}</div>}

      <div className="kpis">
        <div className={`cifra-caja ${esperaMax >= 20 ? 'alerta' : ''}`}>
          <strong>{llenos}</strong>
          <span>llenos esperando{llenos ? ` · el más antiguo ${textoMinutos(esperaMax)}` : ''}</span>
        </div>
        <div className="cifra-caja">
          <strong>{campo === null ? '—' : textoMinutos(campo)}</strong>
          <span>flor en campo hoy (mediana)</span>
        </div>
        <div className="cifra-caja">
          <strong>{entregados}</strong>
          <span>entregados · {tallos.toLocaleString('es-CO')} tallos</span>
        </div>
        {estado.costo_trailer_cop !== null && (
          <div className="cifra-caja">
            <strong>{(entregados * estado.costo_trailer_cop).toLocaleString('es-CO')}</strong>
            <span>
              COP de transporte hoy (≈ {estado.costo_trailer_cop.toLocaleString('es-CO')} por trailer,
              estimado)
            </span>
          </div>
        )}
      </div>
      <p className="suave pequeno">
        Flota: {enPos} en poscosecha · {enBloques} en bloques · {enTractor} en tractores
      </p>

      <div className="dos-columnas">
        <button className="boton primario" onClick={() => setHoja('reparto')}>
          Repartir vacíos del inicio
        </button>
        <button className="boton secundario" onClick={() => setHoja('frente')}>
          Registrar un corte
        </button>
      </div>

      <section className="pila" aria-label="Tractores">
        <h2>Tractores</h2>
        <ul className="lista-simple">
          {props.maestros.transportadores
            .filter((t) => t.sede_id === sede)
            .map((t) => {
              const plan = estado.planes.find((p) => p.transportador_id === t.id);
              const lleva = estado.trailers.filter((x) => x.transportador_id === t.id);
              return (
                <li key={t.id}>
                  <strong>{t.nombre}</strong>
                  <span className="cifra">{lleva.length}</span>
                  <span className="suave pequeno">
                    {plan
                      ? `En viaje: ${plan.paradas.map((p) => nombrePunto(props.maestros, p.bloque_id)).join(' y ')} · desde ${hora(plan.creado_en)}`
                      : 'Sin viaje asignado'}{' '}
                    · trailers enganchados
                  </span>
                </li>
              );
            })}
        </ul>
      </section>

      <section className="pila" aria-label="Bloques">
        <h2>Bloques</h2>
        {!bloques.length && (
          <div className="vacio">
            <strong>Aún no hay trailers ni cortes en los bloques</strong>
            <span>Reparta los vacíos del inicio o pida a los líderes que registren su corte.</span>
          </div>
        )}
        {bloques.map((r) => (
          <article
            key={r.bloque_id}
            className={`tarjeta pila ${r.espera_max >= 20 || r.autonomia < 20 ? 'alerta' : ''}`}
          >
            <div className="tarjeta-cabeza">
              <h3>{nombrePunto(props.maestros, r.bloque_id)}</h3>
              {r.frentes.length > 0 && <span className="chip activo">Cortando</span>}
            </div>
            {r.frentes.map((f) => (
              <div key={f.id} className="fila entre pequeno">
                <span className="suave">
                  {f.lider} · {nombreProd(f.producto)} · {plural(f.cortadores, 'cortador', 'cortadores')}{' '}
                  desde {hora(f.desde)}
                </span>
                <button
                  className="enlace"
                  disabled={enviando}
                  onClick={() => void mandar('/api/frentes/fin', { frente_id: f.id }, 'Corte terminado')}
                >
                  Terminar
                </button>
              </div>
            ))}
            <p className="pequeno">
              <b>{r.vacios}</b> vacíos
              {Number.isFinite(r.autonomia) ? ` (alcanzan ~${textoMinutos(r.autonomia)})` : ''} ·{' '}
              <b>{r.llenos}</b> llenos
              {r.llenos ? ` · el primero lleno ${hace(r.espera_max)}` : ''}
              {r.ritmo > 0 ? ` · se llenan ~${r.ritmo.toFixed(1).replace('.', ',')} por hora` : ''}
            </p>
          </article>
        ))}
      </section>

      <section className="pila" aria-label="Productos">
        <div className="fila entre">
          <h2>Productos</h2>
          <button className="enlace" onClick={() => setHoja('productos')}>
            Editar
          </button>
        </div>
        <ul className="lista-simple">
          {estado.productos.map((p) => (
            <li key={p.codigo}>
              <strong>{p.nombre}</strong>
              <span className="cifra">{p.tallos_trailer.toLocaleString('es-CO')}</span>
              <span className="suave pequeno">
                {p.codigo} · {p.rendimiento} tallos/h por cortador · tallos por trailer
              </span>
            </li>
          ))}
        </ul>
      </section>

      {hoja === 'reparto' && (
        <Reparto
          estado={estado}
          maestros={props.maestros}
          sede={sede}
          distancia={distancia}
          enviando={enviando}
          alCerrar={() => setHoja(null)}
          alAsignar={async (planes) => {
            for (const p of planes) if (!(await mandar('/api/trailers/plan', p, 'Viaje asignado'))) return;
            avisar(`${plural(planes.length, 'viaje asignado', 'viajes asignados')}`);
            setHoja(null);
          }}
        />
      )}
      {hoja === 'frente' && (
        <HojaFrente
          titulo="Registrar un corte"
          maestros={props.maestros}
          sede={sede}
          estado={estado}
          actual={null}
          enviando={enviando}
          alCerrar={() => setHoja(null)}
          alGuardar={(f) =>
            void mandar(
              '/api/frentes',
              f,
              `Corte en ${nombrePunto(props.maestros, f.bloque_id)} registrado`,
            ).then((ok) => ok && setHoja(null))
          }
        />
      )}
      {hoja === 'productos' && (
        <EditarProductos
          productos={estado.productos}
          enviando={enviando}
          alCerrar={() => setHoja(null)}
          alGuardar={(p) => void mandar('/api/productos', p, `${p.nombre} guardado`)}
        />
      )}
    </main>
  );
}

function Reparto(props: {
  estado: EstadoTrailers;
  maestros: Maestros;
  sede: string;
  distancia: (a: number, b: number) => number;
  enviando: boolean;
  alCerrar: () => void;
  alAsignar: (
    planes: {
      transportador_id: number;
      cargar: number;
      paradas: { bloque_id: number; dejar: number; recoger: number }[];
    }[],
  ) => void;
}) {
  const est = props.estado;
  const activos = est.frentes.filter((f) => !f.hasta);
  const tractoristas = props.maestros.transportadores
    .filter((t) => t.sede_id === props.sede)
    .map((t) => t.id);
  const libres = tractoristas.filter((t) => !est.planes.some((p) => p.transportador_id === t));
  const disponibles = est.trailers.filter(
    (t) => t.punto_id === est.poscosecha_id && t.carga === 'vacio',
  ).length;
  // Bloques más cercanos primero: así cada viaje junta bloques vecinos.
  const ordenados = [...activos].sort(
    (a, b) =>
      props.distancia(est.poscosecha_id, a.bloque_id) - props.distancia(est.poscosecha_id, b.bloque_id),
  );
  // Los vacíos que ya hay en cada bloque se descuentan.
  const yaHay = (b: number) => est.trailers.filter((t) => t.punto_id === b && t.carga === 'vacio').length;
  const quienes = libres.length ? libres : tractoristas;
  const reparto = repartoInicial(ordenados, est.productos, {
    disponibles,
    horizonteMin: TIEMPOS_POR_DEFECTO.horizonteMin,
  })
    .map((r) => ({ ...r, vacios: Math.max(0, r.vacios - yaHay(r.bloque_id)) }))
    .filter((r) => r.vacios > 0);
  const armados = armarViajes(reparto, est.capacidad_tractor, quienes);
  const primeros = armados.filter(
    (v, i) =>
      armados.findIndex((x) => x.tractorista === v.tractorista) === i && libres.includes(v.tractorista),
  );
  const persona = (id: number) => props.maestros.transportadores.find((t) => t.id === id)?.nombre ?? '';
  const total = reparto.reduce((a, r) => a + r.vacios, 0);

  return (
    <Hoja
      titulo="Repartir vacíos del inicio"
      alCerrar={props.alCerrar}
      pie={
        <button
          className="boton primario gigante"
          disabled={!primeros.length || props.enviando}
          onClick={() =>
            props.alAsignar(
              primeros.map((v) => ({
                transportador_id: v.tractorista,
                cargar: v.paradas.reduce((a, p) => a + p.vacios, 0),
                paradas: v.paradas.map((p) => ({ bloque_id: p.bloque_id, dejar: p.vacios, recoger: 0 })),
              })),
            )
          }
        >
          {!activos.length
            ? 'Primero registre los cortes del día'
            : !primeros.length
              ? 'No hay tractoristas libres'
              : `Asignar el primer viaje a ${plural(primeros.length, 'tractorista', 'tractoristas')}`}
        </button>
      }
    >
      <p className="suave">
        Cada bloque con corte recibe los vacíos que llenará en la primera hora, según el producto y los
        cortadores. Hay {plural(disponibles, 'vacío', 'vacíos')} en poscosecha.
      </p>
      {!activos.length && (
        <div className="aviso">
          Registre los cortes del día (bloque, producto y cortadores) para calcular el reparto.
        </div>
      )}
      {reparto.length > 0 && (
        <>
          <h3>Reparto · {plural(total, 'vacío', 'vacíos')}</h3>
          <ul className="lista-simple">
            {reparto.map((r) => (
              <li key={r.bloque_id}>
                <strong>{nombrePunto(props.maestros, r.bloque_id)}</strong>
                <span className="cifra">{r.vacios}</span>
                <span className="suave pequeno">vacíos</span>
              </li>
            ))}
          </ul>
          <h3>Viajes</h3>
          <ol className="paradas">
            {armados.map((v, i) => (
              <li key={i}>
                <b>
                  Viaje {i + 1} · {persona(v.tractorista)}
                </b>
                <span>
                  {v.paradas
                    .map((p) => `${nombrePunto(props.maestros, p.bloque_id)} (${p.vacios})`)
                    .join(' → ')}
                </span>
              </li>
            ))}
          </ol>
          <p className="suave pequeno">
            Se asigna el primer viaje de cada tractorista; los siguientes aparecen como sugerencia al volver a
            poscosecha.
          </p>
        </>
      )}
    </Hoja>
  );
}

function EditarProductos(props: {
  productos: Producto[];
  enviando: boolean;
  alCerrar: () => void;
  alGuardar: (p: Producto) => void;
}) {
  const [edit, setEdit] = useState<Producto>({ codigo: '', nombre: '', rendimiento: 0, tallos_trailer: 0 });
  const elegir = (p: Producto) => setEdit({ ...p });
  const valido = edit.codigo.trim() && edit.nombre.trim() && edit.rendimiento > 0 && edit.tallos_trailer > 0;
  return (
    <Hoja
      titulo="Productos"
      alCerrar={props.alCerrar}
      pie={
        <button
          className="boton primario gigante"
          disabled={!valido || props.enviando}
          onClick={() => props.alGuardar(edit)}
        >
          {valido ? `Guardar ${edit.nombre}` : 'Complete los datos del producto'}
        </button>
      }
    >
      <p className="suave">Toque un producto para editarlo, o escriba un código nuevo para agregarlo.</p>
      <div className="cuadricula">
        {props.productos.map((p) => (
          <button
            key={p.codigo}
            type="button"
            className="opcion"
            aria-pressed={edit.codigo === p.codigo}
            onClick={() => elegir(p)}
          >
            {p.nombre}
          </button>
        ))}
      </div>
      <div className="dos-columnas">
        <label>
          Código
          <input
            value={edit.codigo}
            maxLength={6}
            onChange={(e) => setEdit({ ...edit, codigo: e.target.value.toUpperCase() })}
          />
        </label>
        <label>
          Nombre
          <input
            value={edit.nombre}
            maxLength={40}
            onChange={(e) => setEdit({ ...edit, nombre: e.target.value })}
          />
        </label>
        <label>
          Rendimiento (tallos/h por cortador)
          <input
            inputMode="numeric"
            value={edit.rendimiento || ''}
            onChange={(e) => setEdit({ ...edit, rendimiento: Number(e.target.value.replace(/\D/g, '')) })}
          />
        </label>
        <label>
          Tallos por trailer
          <input
            inputMode="numeric"
            value={edit.tallos_trailer || ''}
            onChange={(e) => setEdit({ ...edit, tallos_trailer: Number(e.target.value.replace(/\D/g, '')) })}
          />
        </label>
      </div>
    </Hoja>
  );
}
