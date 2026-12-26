// Pantalla del líder de corte (director, jefe o supervisor): dice dónde está cortando su grupo, con qué
// producto y cuántos cortadores, y marca los trailers que se llenan. Con eso la app sabe cuándo hay flor
// esperando y cuándo se acaban los vacíos en el bloque.
import { useState } from 'react';
import type { Maestros, Sesion } from '@shared/dominio';
import { ErrorApi } from '../../lib/api';
import { porNumero } from '../../lib/rutas';
import { resumenBloques, ritmoFrente, type EstadoTrailers, type Frente } from '../../lib/trailers';
import { vibrar } from '../../lib/vocabulario';
import { Contador, Hoja, Opciones, avisar, hora, useReloj } from '../../ui';
import { hace, nombrePunto, plural, textoMinutos, useTrailers } from './comun';

export function Corte(props: { sesion: Sesion; maestros: Maestros }) {
  const sede =
    props.sesion.usuario.sede_id ?? props.maestros.sedes.find((s) => s.medio === 'tractor')?.id ?? '';
  const { estado, error, enviar, setError } = useTrailers(sede);
  const [hoja, setHoja] = useState<'empezar' | 'cambiar' | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ahora = useReloj(30_000);

  const mio = estado?.frentes.find((f) => f.lider_id === props.sesion.usuario.id && !f.hasta) ?? null;
  const resumen =
    estado && mio ? resumenBloques(estado, ahora).find((r) => r.bloque_id === mio.bloque_id) : null;
  const producto = estado?.productos.find((p) => p.codigo === mio?.producto);

  async function accion(ruta: string, cuerpo: unknown, aviso: string) {
    setEnviando(true);
    try {
      await enviar(ruta, cuerpo);
      vibrar();
      avisar(aviso);
      setHoja(null);
    } catch (e) {
      setError(e instanceof ErrorApi ? e.message : 'No se pudo registrar. Revise la señal.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="contenedor pila">
      <h1>Corte de hoy</h1>
      {error && <div className="aviso error">{error}</div>}
      {!estado ? (
        <p className="suave">Cargando…</p>
      ) : mio ? (
        <article className="tarjeta pila activa">
          <div className="tarjeta-cabeza">
            <h2>{nombrePunto(props.maestros, mio.bloque_id)}</h2>
            <span className="chip activo">Cortando desde {hora(mio.desde)}</span>
          </div>
          <p className="suave pequeno">
            {producto?.nombre ?? mio.producto} · {plural(mio.cortadores, 'cortador', 'cortadores')} · se llena
            un trailer cada {textoMinutos(60 / Math.max(0.01, ritmoFrente(mio, estado.productos)))}
          </p>
          {resumen && (
            <div className="dos-columnas">
              <div className={`cifra-caja ${resumen.vacios <= 1 ? 'alerta' : ''}`}>
                <strong>{resumen.vacios}</strong>
                <span>
                  vacíos en el bloque
                  {Number.isFinite(resumen.autonomia)
                    ? ` · alcanzan ~${textoMinutos(resumen.autonomia)}`
                    : ''}
                </span>
              </div>
              <div className={`cifra-caja ${resumen.espera_max >= 20 ? 'alerta' : ''}`}>
                <strong>{resumen.llenos}</strong>
                <span>
                  llenos esperando
                  {resumen.llenos ? ` · el primero ${hace(resumen.espera_max)}` : ''}
                </span>
              </div>
            </div>
          )}
          {resumen && resumen.vacios === 0 && (
            <div className="aviso error">No quedan trailers vacíos. El tractor ya tiene la alerta.</div>
          )}
          <button
            className="boton primario gigante"
            disabled={enviando || !resumen?.vacios}
            onClick={() =>
              void accion(
                '/api/trailers/llenos',
                { bloque_id: mio.bloque_id, cantidad: 1 },
                'Trailer lleno registrado',
              )
            }
          >
            <span className="texto">
              {enviando ? 'Registrando…' : 'Se llenó un trailer'}
              <small>Toque cada vez que un trailer quede lleno</small>
            </span>
          </button>
          <div className="dos-columnas">
            <button className="boton secundario" disabled={enviando} onClick={() => setHoja('cambiar')}>
              Nos pasamos de bloque
            </button>
            <button
              className="boton secundario"
              disabled={enviando}
              onClick={() => void accion('/api/frentes/fin', {}, 'Corte terminado')}
            >
              Terminamos el corte
            </button>
          </div>
        </article>
      ) : (
        <>
          <p className="suave">
            Cuando su grupo empiece a cortar, diga en qué bloque, con qué producto y cuántos cortadores. Así
            el tractor llega con vacíos a tiempo y recoge la flor apenas se llena.
          </p>
          <button className="boton primario gigante" onClick={() => setHoja('empezar')}>
            <span className="texto">
              Empezamos a cortar
              <small>Bloque, producto y cortadores</small>
            </span>
          </button>
        </>
      )}

      {estado && <OtrosFrentes estado={estado} maestros={props.maestros} yo={props.sesion.usuario.id} />}

      {hoja && estado && (
        <HojaFrente
          titulo={hoja === 'empezar' ? 'Empezamos a cortar' : 'Nos pasamos de bloque'}
          maestros={props.maestros}
          sede={sede}
          estado={estado}
          actual={mio}
          enviando={enviando}
          alCerrar={() => setHoja(null)}
          alGuardar={(f) =>
            void accion('/api/frentes', f, `Corte en ${nombrePunto(props.maestros, f.bloque_id)} registrado`)
          }
        />
      )}
    </main>
  );
}

function OtrosFrentes(props: { estado: EstadoTrailers; maestros: Maestros; yo: number }) {
  const otros = props.estado.frentes.filter((f) => !f.hasta && f.lider_id !== props.yo);
  if (!otros.length) return null;
  return (
    <section className="pila" aria-label="Otros grupos cortando">
      <h2>Otros grupos cortando</h2>
      <ul className="lista-simple">
        {otros.map((f) => (
          <li key={f.id}>
            <strong>{nombrePunto(props.maestros, f.bloque_id)}</strong>
            <span className="cifra">{f.cortadores}</span>
            <span className="suave pequeno">
              {f.lider} · {props.estado.productos.find((p) => p.codigo === f.producto)?.nombre ?? f.producto}{' '}
              · cortadores
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Hoja para empezar o cambiar de bloque: bloque, producto y cortadores. */
export function HojaFrente(props: {
  titulo: string;
  maestros: Maestros;
  sede: string;
  estado: EstadoTrailers;
  actual: Frente | null;
  enviando: boolean;
  alCerrar: () => void;
  alGuardar: (f: { bloque_id: number; producto: string; cortadores: number }) => void;
}) {
  const bloques = props.maestros.puntos
    .filter((p) => p.sede_id === props.sede && p.tipo === 'bloque')
    .sort(porNumero);
  const [bloque, setBloque] = useState<number | null>(null);
  const [producto, setProducto] = useState<string | null>(
    props.actual?.producto ?? props.estado.productos[0]?.codigo ?? null,
  );
  const [cortadores, setCortadores] = useState(props.actual?.cortadores ?? 10);
  const [buscar, setBuscar] = useState('');
  const visibles = buscar.trim()
    ? bloques.filter((b) => b.nombre.toLowerCase().includes(buscar.trim().toLowerCase()))
    : bloques;
  const falta =
    bloque === null
      ? 'Elija el bloque'
      : !producto
        ? 'Elija el producto'
        : cortadores < 1
          ? 'Indique los cortadores'
          : null;
  return (
    <Hoja
      titulo={props.titulo}
      alCerrar={props.alCerrar}
      pie={
        <button
          className="boton primario gigante"
          disabled={!!falta || props.enviando}
          onClick={() => props.alGuardar({ bloque_id: bloque!, producto: producto!, cortadores })}
        >
          {falta ?? (props.enviando ? 'Guardando…' : `Cortando en ${nombrePunto(props.maestros, bloque!)}`)}
        </button>
      }
    >
      <h3>Bloque</h3>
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
            aria-pressed={bloque === b.id}
            disabled={props.actual?.bloque_id === b.id}
            onClick={() => setBloque(b.id)}
          >
            {b.nombre}
          </button>
        ))}
      </div>
      <h3>Producto</h3>
      <Opciones
        opciones={props.estado.productos.map((p) => ({ valor: p.codigo, texto: p.nombre }))}
        elegida={producto}
        alElegir={setProducto}
      />
      <h3>Cortadores</h3>
      <Contador
        etiqueta="Cortadores en el bloque"
        valor={cortadores}
        atajos={[5, 10]}
        min={1}
        alCambiar={setCortadores}
      />
    </Hoja>
  );
}
