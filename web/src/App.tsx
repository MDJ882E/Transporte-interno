import { useEffect, useState } from 'react';
import { ROL_NOMBRE, type Maestros, type Rol, type Sesion } from '@shared/dominio';
import { borrar, contarPendientes, guardar, leerMaestros, leerSesion } from './lib/almacen';
import { api, ErrorApi } from './lib/api';
import { iniciarSincronizacion, sincronizar } from './lib/sync';
import { AvisoSync, EstadoEnvio, Toast } from './ui';
import { Icono } from './iconos';
import { Ingreso } from './pantallas/Ingreso';
import { Despacho } from './pantallas/Despacho';
import { Transportador } from './pantallas/Transportador';
import { Tablero } from './pantallas/Tablero';
import { ImportarLecturas } from './pantallas/ImportarLecturas';
import { Administracion } from './pantallas/Administracion';
import { Correcciones } from './pantallas/Correcciones';
import { Corte } from './pantallas/trailers/Corte';
import { Trailers } from './pantallas/trailers/Trailers';
import { TRAILERS_DISPONIBLES } from './lib/trailers';

type Vista =
  'despacho' | 'turno' | 'tablero' | 'trailers' | 'corte' | 'lecturas' | 'correcciones' | 'administracion';

const VISTAS: Record<Rol, Vista[]> = {
  transportador: ['turno'],
  lider_corte: ['despacho', 'tablero'],
  recibidor: ['lecturas'],
  jefe_sede: ['tablero', 'despacho', 'lecturas', 'correcciones', 'administracion'],
  gerencia: ['tablero'],
  admin: ['tablero', 'lecturas', 'correcciones', 'administracion'],
};

/** Nombre corto para la barra inferior (cabe en un celular de 360 px). */
const NOMBRE_CORTO: Record<Vista, string> = {
  trailers: 'Trailers',
  corte: 'Corte',
  despacho: 'Despacho',
  turno: 'Mi turno',
  tablero: 'Tablero',
  lecturas: 'Lecturas',
  correcciones: 'Corregir',
  administracion: 'Equipo',
};

const NOMBRE_VISTA: Record<Vista, string> = {
  trailers: 'Trailers y flor en campo',
  corte: 'Corte de hoy',
  despacho: 'Despacho',
  turno: 'Mi turno',
  tablero: 'Tablero',
  lecturas: 'Lecturas poscosecha',
  correcciones: 'Correcciones',
  administracion: 'Usuarios y equipos',
};

/**
 * Vistas del usuario. En una sede con tractores (piloto en seco) el jefe ve los trailers y el líder de
 * corte reporta su corte en lugar del despacho por llamados del cable vía.
 */
function vistasDe(s: Sesion, m: Maestros | null): Vista[] {
  const base = VISTAS[s.usuario.rol];
  const medio = m?.sedes.find((x) => x.id === s.usuario.sede_id)?.medio;
  if (!TRAILERS_DISPONIBLES) return base;
  if (s.usuario.rol === 'lider_corte' && medio === 'tractor')
    return ['corte', ...base.filter((v) => v !== 'despacho')];
  if (s.usuario.rol === 'admin' || (s.usuario.rol === 'jefe_sede' && medio === 'tractor'))
    return [base[0]!, 'trailers', ...base.slice(1)];
  return base;
}

export function App() {
  const [cargando, setCargando] = useState(true);
  const [sesion, setSesion] = useState<Sesion | null>(null);
  const [maestros, setMaestros] = useState<Maestros | null>(null);
  const [vista, setVista] = useState<Vista | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refrescarMaestros() {
    try {
      const m = await api<Maestros>('/api/maestros');
      await guardar('maestros', m);
      setMaestros(m);
    } catch (e) {
      if (e instanceof ErrorApi && e.estado === 401) return setSesion(null);
      const guardados = await leerMaestros();
      if (guardados) setMaestros(guardados);
      else setError('No hay datos guardados en este teléfono y no hay conexión. Conéctese para continuar.');
    }
  }

  useEffect(() => {
    void (async () => {
      const s = await leerSesion();
      setSesion(s ?? null);
      if (s) {
        setMaestros((await leerMaestros()) ?? null);
        await refrescarMaestros();
        iniciarSincronizacion();
      }
      setCargando(false);
    })();
  }, []);

  useEffect(() => {
    if (sesion)
      setVista((v) => (v && vistasDe(sesion, maestros).includes(v) ? v : vistasDe(sesion, maestros)[0]!));
  }, [sesion, maestros]);

  async function alIngresar(s: Sesion) {
    await guardar('sesion', s);
    setSesion(s);
    await refrescarMaestros();
    iniciarSincronizacion();
    void sincronizar();
  }

  async function salir() {
    if (!sesion) return;
    await sincronizar();
    const n = await contarPendientes(sesion.usuario.id);
    if (
      n &&
      !confirm(
        `Hay ${n} registros sin enviar. Se enviarán cuando vuelva a ingresar con su usuario. ¿Salir de todos modos?`,
      )
    ) {
      return;
    }
    await borrar('sesion');
    setSesion(null);
    setVista(null);
  }

  if (cargando) return null;
  if (!sesion) return <Ingreso alIngresar={alIngresar} />;

  const vistas = vistasDe(sesion, maestros);
  const sedeNombre = sesion.usuario.sede_id
    ? (maestros?.sedes.find((x) => x.id === sesion.usuario.sede_id)?.nombre ?? sesion.usuario.sede_id)
    : 'Todas las sedes';
  return (
    <>
      <header className="barra">
        <div className="barra-interior">
          <div className="quien">
            <strong>{sesion.usuario.nombre}</strong>
            <span>
              {ROL_NOMBRE[sesion.usuario.rol]} · {sedeNombre}
            </span>
          </div>
          <div className="acciones">
            <EstadoEnvio />
            <button className="salir" onClick={salir} aria-label="Salir">
              <Icono nombre="salir" />
              <span>Salir</span>
            </button>
          </div>
        </div>
      </header>
      {vistas.length > 1 && (
        <nav className="nav-inferior" aria-label="Secciones">
          <ul>
            {vistas.map((v) => (
              <li key={v}>
                <button
                  aria-current={vista === v ? 'page' : undefined}
                  title={NOMBRE_VISTA[v]}
                  onClick={() => setVista(v)}
                >
                  <span className="pastilla">
                    <Icono nombre={v} />
                  </span>
                  {NOMBRE_CORTO[v]}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <Toast />
      <div className="contenedor ancho" style={{ paddingBottom: 0, paddingTop: 0 }}>
        <AvisoSync />
        {error && <div className="aviso error">{error}</div>}
      </div>
      {maestros && vista === 'despacho' && <Despacho sesion={sesion} maestros={maestros} />}
      {maestros && vista === 'turno' && <Transportador sesion={sesion} maestros={maestros} />}
      {maestros && vista === 'trailers' && <Trailers sesion={sesion} maestros={maestros} />}
      {maestros && vista === 'corte' && <Corte sesion={sesion} maestros={maestros} />}
      {maestros && vista === 'tablero' && <Tablero sesion={sesion} maestros={maestros} />}
      {maestros && vista === 'lecturas' && <ImportarLecturas sesion={sesion} maestros={maestros} />}
      {maestros && vista === 'correcciones' && <Correcciones sesion={sesion} maestros={maestros} />}
      {maestros && vista === 'administracion' && <Administracion sesion={sesion} maestros={maestros} />}
    </>
  );
}
