// Usuarios y cuentas. El jefe de sede gestiona el personal operativo de su sede; el administrador, todo.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ROL_NOMBRE, ROLES, type Maestros, type Rol, type Sesion } from '@shared/dominio';
import { api, ErrorApi, post } from '../lib/api';

interface Usuario {
  id: number;
  documento: string;
  nombre: string;
  rol: Rol;
  sede_id: string | null;
  activo: boolean;
  codigo_barras: string | null;
}

interface Recurso {
  id: number;
  sede_id: string;
  codigo: string;
  tipo: string;
  capacidad: number | null;
  activo: boolean;
}

/** Equipos que admite cada medio de transporte. */
const TIPOS_EQUIPO = { cable_via: ['garrucha'], tractor: ['tractor', 'remolque'] } as const;

interface Cuenta {
  codigo: string;
  nombre: string;
  activo: boolean;
}

export function Administracion(props: { sesion: Sesion; maestros: Maestros }) {
  const esAdmin = props.sesion.usuario.rol === 'admin';
  const roles: Rol[] = esAdmin ? [...ROLES] : ['transportador', 'lider_corte', 'recibidor'];
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [cuentas, setCuentas] = useState<Cuenta[]>([]);
  const [recursos, setRecursos] = useState<Recurso[]>([]);
  const [equipo, setEquipo] = useState({
    sede_id: props.sesion.usuario.sede_id ?? props.maestros.sedes[0]?.id ?? '',
    codigo: '',
    tipo: '',
  });
  const medioEquipo = props.maestros.sedes.find((s) => s.id === equipo.sede_id)?.medio ?? 'cable_via';
  const tiposEquipo = TIPOS_EQUIPO[medioEquipo];
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);
  const [nuevo, setNuevo] = useState({
    documento: '',
    nombre: '',
    rol: 'transportador' as Rol,
    sede_id: props.sesion.usuario.sede_id ?? props.maestros.sedes[0]?.id ?? '',
    pin: '',
    codigo_barras: '',
  });
  const [cuenta, setCuenta] = useState({ codigo: '', nombre: '' });

  const cargar = useCallback(async () => {
    const [u, c, r] = await Promise.all([
      api<Usuario[]>('/api/usuarios'),
      api<Cuenta[]>('/api/cuentas'),
      api<Recurso[]>('/api/recursos'),
    ]);
    setUsuarios(u);
    setCuentas(c);
    setRecursos(r);
  }, []);
  useEffect(() => void cargar().catch(() => setMensaje({ ok: false, texto: 'Sin conexión.' })), [cargar]);

  async function ejecutar(accion: () => Promise<unknown>, ok: string) {
    try {
      await accion();
      setMensaje({ ok: true, texto: ok });
      await cargar();
      return true;
    } catch (e) {
      setMensaje({ ok: false, texto: e instanceof ErrorApi ? e.message : 'No se pudo guardar.' });
      return false;
    }
  }

  async function crearUsuario(e: FormEvent) {
    e.preventDefault();
    const global = nuevo.rol === 'gerencia' || nuevo.rol === 'admin';
    const hecho = await ejecutar(
      () =>
        post('/api/usuarios', {
          ...nuevo,
          sede_id: global ? null : nuevo.sede_id,
          codigo_barras: nuevo.codigo_barras.trim() || null,
        }),
      `Usuario ${nuevo.nombre} creado.`,
    );
    if (hecho) setNuevo({ ...nuevo, documento: '', nombre: '', pin: '', codigo_barras: '' });
  }

  const patch = (ruta: string, cuerpo: unknown) =>
    api(ruta, { method: 'PATCH', body: JSON.stringify(cuerpo) });

  return (
    <main className="contenedor ancho pila">
      <h1>Usuarios, cuentas y equipos</h1>
      {mensaje && <div className={`aviso ${mensaje.ok ? 'ok' : 'error'}`}>{mensaje.texto}</div>}

      <form className="tarjeta pila" onSubmit={crearUsuario}>
        <h2>Nuevo usuario</h2>
        <div className="kpis">
          <label>
            Documento
            <input
              inputMode="numeric"
              value={nuevo.documento}
              onChange={(e) => setNuevo({ ...nuevo, documento: e.target.value })}
              required
            />
          </label>
          <label>
            Nombre
            <input
              value={nuevo.nombre}
              onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })}
              required
            />
          </label>
          <label>
            Rol
            <select value={nuevo.rol} onChange={(e) => setNuevo({ ...nuevo, rol: e.target.value as Rol })}>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROL_NOMBRE[r]}
                </option>
              ))}
            </select>
          </label>
          {esAdmin && nuevo.rol !== 'gerencia' && nuevo.rol !== 'admin' && (
            <label>
              Sede
              <select value={nuevo.sede_id} onChange={(e) => setNuevo({ ...nuevo, sede_id: e.target.value })}>
                {props.maestros.sedes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            PIN inicial (4 a 6 dígitos)
            <input
              inputMode="numeric"
              pattern="\d{4,6}"
              maxLength={6}
              value={nuevo.pin}
              onChange={(e) => setNuevo({ ...nuevo, pin: e.target.value.replace(/\D/g, '') })}
              required
            />
          </label>
          {nuevo.rol === 'transportador' && (
            <label>
              Código en poscosecha
              <input
                value={nuevo.codigo_barras}
                onChange={(e) => setNuevo({ ...nuevo, codigo_barras: e.target.value })}
              />
            </label>
          )}
        </div>
        <button className="boton primario">Crear usuario</button>
      </form>

      <section className="pila">
        <h2>Usuarios ({usuarios.length})</h2>
        <div className="tabla-envoltura">
          <table>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Documento</th>
                <th>Rol</th>
                <th>Sede</th>
                <th>Código poscosecha</th>
                <th>Estado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {usuarios.map((u) => (
                <tr key={u.id} style={{ opacity: u.activo ? 1 : 0.55 }}>
                  <td>{u.nombre}</td>
                  <td>{u.documento}</td>
                  <td>{ROL_NOMBRE[u.rol]}</td>
                  <td>{u.sede_id ?? 'Todas'}</td>
                  <td>
                    {u.rol === 'transportador' && (
                      <button
                        className="enlace"
                        onClick={() => {
                          const codigo = prompt(
                            `Código de ${u.nombre} en el sistema de poscosecha`,
                            u.codigo_barras ?? '',
                          );
                          if (codigo?.trim())
                            void ejecutar(
                              () => patch(`/api/usuarios/${u.id}`, { codigo_barras: codigo.trim() }),
                              'Código guardado.',
                            );
                        }}
                      >
                        {u.codigo_barras ?? 'Asignar'}
                      </button>
                    )}
                  </td>
                  <td>{u.activo ? 'Activo' : 'Inactivo'}</td>
                  <td className="fila">
                    <button
                      className="enlace"
                      onClick={() => {
                        const pin = prompt(`Nuevo PIN para ${u.nombre} (4 a 6 dígitos)`);
                        if (pin && /^\d{4,6}$/.test(pin))
                          void ejecutar(() => patch(`/api/usuarios/${u.id}`, { pin }), 'PIN cambiado.');
                      }}
                    >
                      Cambiar PIN
                    </button>
                    <button
                      className="enlace"
                      onClick={() =>
                        void ejecutar(
                          () => patch(`/api/usuarios/${u.id}`, { activo: !u.activo }),
                          'Estado actualizado.',
                        )
                      }
                    >
                      {u.activo ? 'Desactivar' : 'Activar'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="tarjeta pila">
        <h2>Cuentas o clientes de los baldes</h2>
        <form
          className="fila"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await ejecutar(() => post('/api/cuentas', cuenta), `Cuenta ${cuenta.nombre} guardada.`))
              setCuenta({ codigo: '', nombre: '' });
          }}
        >
          <input
            placeholder="Código"
            value={cuenta.codigo}
            onChange={(e) => setCuenta({ ...cuenta, codigo: e.target.value })}
            required
            aria-label="Código de la cuenta"
          />
          <input
            placeholder="Nombre"
            value={cuenta.nombre}
            onChange={(e) => setCuenta({ ...cuenta, nombre: e.target.value })}
            required
            aria-label="Nombre de la cuenta"
            style={{ flex: 1 }}
          />
          <button className="boton">Agregar</button>
        </form>
        <div className="fila">
          {cuentas.map((c) => (
            <button
              key={c.codigo}
              className="opcion"
              aria-pressed={c.activo}
              title={c.activo ? 'Tocar para desactivar' : 'Tocar para activar'}
              onClick={() =>
                void ejecutar(
                  () => patch(`/api/cuentas/${encodeURIComponent(c.codigo)}`, { activo: !c.activo }),
                  'Cuenta actualizada.',
                )
              }
            >
              {c.nombre} ({c.codigo})
            </button>
          ))}
        </div>
      </section>

      <section className="tarjeta pila">
        <h2>Garruchas y equipos</h2>
        <p className="suave pequeno">
          El transportador elige su equipo al iniciar turno. Un equipo desactivado deja de aparecer en los
          teléfonos al actualizar, pero conserva su historial.
        </p>
        <form
          className="fila"
          onSubmit={async (e) => {
            e.preventDefault();
            const tipo = equipo.tipo || tiposEquipo[0];
            if (
              await ejecutar(
                () => post('/api/recursos', { ...equipo, codigo: equipo.codigo.trim(), tipo }),
                `Equipo ${equipo.codigo.trim()} creado.`,
              )
            )
              setEquipo({ ...equipo, codigo: '' });
          }}
        >
          {esAdmin && (
            <select
              value={equipo.sede_id}
              onChange={(e) => setEquipo({ ...equipo, sede_id: e.target.value, tipo: '' })}
              aria-label="Sede del equipo"
            >
              {props.maestros.sedes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          )}
          {tiposEquipo.length > 1 && (
            <select
              value={equipo.tipo || tiposEquipo[0]}
              onChange={(e) => setEquipo({ ...equipo, tipo: e.target.value })}
              aria-label="Tipo de equipo"
            >
              {tiposEquipo.map((t) => (
                <option key={t} value={t}>
                  {t[0]!.toUpperCase() + t.slice(1)}
                </option>
              ))}
            </select>
          )}
          <input
            placeholder={medioEquipo === 'cable_via' ? 'Código, ej. G12' : 'Código, ej. TR2'}
            value={equipo.codigo}
            maxLength={20}
            onChange={(e) => setEquipo({ ...equipo, codigo: e.target.value.toUpperCase() })}
            required
            aria-label="Código del equipo"
            style={{ flex: 1 }}
          />
          <button className="boton">Agregar</button>
        </form>
        <div className="tabla-envoltura">
          <table>
            <thead>
              <tr>
                <th>Código</th>
                <th>Tipo</th>
                {esAdmin && <th>Sede</th>}
                <th>Estado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {recursos.map((r) => (
                <tr key={r.id} style={{ opacity: r.activo ? 1 : 0.55 }}>
                  <td>
                    <strong>{r.codigo}</strong>
                  </td>
                  <td>{r.tipo}</td>
                  {esAdmin && <td>{r.sede_id}</td>}
                  <td>{r.activo ? 'Activo' : 'Inactivo'}</td>
                  <td className="fila">
                    <button
                      className="enlace"
                      onClick={() => {
                        const codigo = prompt(`Nuevo código para ${r.codigo}`, r.codigo)
                          ?.trim()
                          .toUpperCase();
                        if (codigo && codigo !== r.codigo)
                          void ejecutar(() => patch(`/api/recursos/${r.id}`, { codigo }), 'Código cambiado.');
                      }}
                    >
                      Renombrar
                    </button>
                    <button
                      className="enlace"
                      onClick={() =>
                        void ejecutar(
                          () => patch(`/api/recursos/${r.id}`, { activo: !r.activo }),
                          r.activo ? `Equipo ${r.codigo} desactivado.` : `Equipo ${r.codigo} activado.`,
                        )
                      }
                    >
                      {r.activo ? 'Desactivar' : 'Activar'}
                    </button>
                  </td>
                </tr>
              ))}
              {!recursos.length && (
                <tr>
                  <td colSpan={5} className="suave">
                    Sin equipos registrados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
