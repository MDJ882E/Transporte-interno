// Correcciones del jefe de sede: anular, restaurar o corregir un viaje, y gestionar los equipos.
// Cada cambio queda en la tabla cambio con el antes, el después, quién lo hizo y por qué.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { EVENTOS_VIAJE, type TipoEvento } from '@shared/dominio';
import type { UsuarioToken } from '../app';
import { enTransaccion, type Cliente } from '../db';
import { VENTANA_EMPAREJAR_MIN } from '../emparejar';
import { emparejarPendientes } from './lecturas';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fecha = z.iso.datetime({ offset: true });

export const CorreccionViaje = z.object({
  motivo: z.string().trim().min(3, 'Escriba el motivo del cambio.').max(300),
  anulado: z.boolean().optional(),
  transportador_id: z.number().int().optional(),
  origen_id: z.number().int().optional(),
  destino_id: z.number().int().optional(),
  /** Hora corregida por evento; null borra el evento. Los eventos que no aparecen no cambian. */
  eventos: z.partialRecord(z.enum(EVENTOS_VIAJE), fecha.nullable()).optional(),
});

const TIPOS_RECURSO = { cable_via: ['garrucha'], tractor: ['tractor', 'remolque'] } as const;

const NuevoRecurso = z.object({
  sede_id: z.string().length(2).optional(),
  codigo: z.string().trim().min(1).max(20),
  tipo: z.enum(['garrucha', 'tractor', 'remolque']),
  capacidad: z.number().positive().max(100_000).nullable().default(null),
});

const CambioRecurso = z.object({
  codigo: z.string().trim().min(1).max(20).optional(),
  capacidad: z.number().positive().max(100_000).nullable().optional(),
  activo: z.boolean().optional(),
});

class Rechazo extends Error {
  constructor(
    public estado: number,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

/** El jefe de sede solo actúa sobre su sede; el administrador, sobre cualquiera. */
function puedeEnSede(u: UsuarioToken, sede: string) {
  return u.rol === 'admin' || u.sede_id === sede;
}

async function registrarCambio(
  c: Cliente,
  d: {
    sede: string;
    tabla: 'viaje' | 'recurso';
    id: string | number;
    accion: 'anular' | 'restaurar' | 'corregir' | 'crear' | 'editar';
    antes: unknown;
    despues: unknown;
    motivo: string | null;
    usuario: number;
  },
) {
  await c.query(
    `INSERT INTO cambio (sede_id, tabla, registro_id, accion, antes, despues, motivo, usuario_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      d.sede,
      d.tabla,
      String(d.id),
      d.accion,
      d.antes === null ? null : JSON.stringify(d.antes),
      d.despues === null ? null : JSON.stringify(d.despues),
      d.motivo,
      d.usuario,
    ],
  );
}

interface ViajeActual {
  id: string;
  sede_id: string;
  transportador_id: number;
  origen_id: number;
  destino_id: number;
  anulado: boolean;
  creado_en: Date;
}

async function corregirViaje(
  c: Cliente,
  id: string,
  u: UsuarioToken,
  cambio: z.infer<typeof CorreccionViaje>,
  ahora: number,
) {
  const v = (
    await c.query<ViajeActual>(
      `SELECT id, sede_id, transportador_id, origen_id, destino_id, anulado, creado_en
       FROM viaje WITH (UPDLOCK, ROWLOCK) WHERE id = $1`,
      [id],
    )
  ).rows[0];
  if (!v || !puedeEnSede(u, v.sede_id)) throw new Rechazo(404, 'Viaje no encontrado en su sede.');

  const filas = (
    await c.query<{ tipo: TipoEvento; ocurrido_en: Date }>(
      'SELECT tipo, ocurrido_en FROM evento_viaje WHERE viaje_id = $1',
      [id],
    )
  ).rows;
  const eventos = Object.fromEntries(filas.map((e) => [e.tipo, e.ocurrido_en.toISOString()])) as Partial<
    Record<TipoEvento, string>
  >;
  const antes = {
    anulado: v.anulado,
    transportador_id: v.transportador_id,
    origen_id: v.origen_id,
    destino_id: v.destino_id,
    eventos,
  };

  // Valores nuevos (solo lo que cambia).
  const nuevo = { ...antes, eventos: { ...eventos } };
  if (cambio.anulado !== undefined) nuevo.anulado = cambio.anulado;
  if (cambio.transportador_id !== undefined) nuevo.transportador_id = cambio.transportador_id;
  if (cambio.origen_id !== undefined) nuevo.origen_id = cambio.origen_id;
  if (cambio.destino_id !== undefined) nuevo.destino_id = cambio.destino_id;
  for (const [tipo, hora] of Object.entries(cambio.eventos ?? {}) as [TipoEvento, string | null][]) {
    if (hora === null) delete nuevo.eventos[tipo];
    else nuevo.eventos[tipo] = new Date(hora).toISOString();
  }

  const camposCambiados = (['anulado', 'transportador_id', 'origen_id', 'destino_id'] as const).filter(
    (k) => nuevo[k] !== antes[k],
  );
  const eventosCambiados = EVENTOS_VIAJE.filter((t) => nuevo.eventos[t] !== eventos[t]);
  if (!camposCambiados.length && !eventosCambiados.length)
    throw new Rechazo(400, 'No hay cambios que guardar.');

  // Validaciones de lo nuevo.
  if (nuevo.transportador_id !== antes.transportador_id) {
    const t = await c.query(
      `SELECT 1 FROM usuario WHERE id = $1 AND sede_id = $2 AND rol = 'transportador'`,
      [nuevo.transportador_id, v.sede_id],
    );
    if (!t.rowCount) throw new Rechazo(400, 'El transportador no existe o no es de la sede.');
  }
  for (const k of ['origen_id', 'destino_id'] as const) {
    if (nuevo[k] === antes[k]) continue;
    const p = await c.query('SELECT 1 FROM punto WHERE id = $1 AND sede_id = $2 AND activo = 1', [
      nuevo[k],
      v.sede_id,
    ]);
    if (!p.rowCount) throw new Rechazo(400, 'El bloque o la poscosecha no es de la sede.');
  }
  if (nuevo.origen_id === nuevo.destino_id) throw new Rechazo(400, 'El origen y el destino son el mismo.');
  let previo: { tipo: TipoEvento; t: number } | null = null;
  for (const tipo of EVENTOS_VIAJE) {
    const hora = nuevo.eventos[tipo];
    if (!hora) continue;
    const t = Date.parse(hora);
    if (t > ahora + 10 * 60_000) throw new Rechazo(400, 'Una hora corregida está en el futuro.');
    if (previo && t < previo.t)
      throw new Rechazo(400, 'Las horas deben seguir el orden del viaje (llegada, salida, poscosecha…).');
    previo = { tipo, t };
  }

  // Aplicar.
  if (camposCambiados.some((k) => k !== 'anulado')) {
    await c.query('UPDATE viaje SET transportador_id = $2, origen_id = $3, destino_id = $4 WHERE id = $1', [
      id,
      nuevo.transportador_id,
      nuevo.origen_id,
      nuevo.destino_id,
    ]);
  }
  for (const tipo of eventosCambiados) {
    const hora = nuevo.eventos[tipo];
    if (!hora) await c.query('DELETE FROM evento_viaje WHERE viaje_id = $1 AND tipo = $2', [id, tipo]);
    else if (eventos[tipo])
      await c.query(
        'UPDATE evento_viaje SET ocurrido_en = $3, registrado_por = $4 WHERE viaje_id = $1 AND tipo = $2',
        [id, tipo, hora, u.id],
      );
    else
      await c.query(
        `INSERT INTO evento_viaje (id, viaje_id, tipo, ocurrido_en, registrado_por) VALUES (NEWID(), $1, $2, $3, $4)`,
        [id, tipo, hora, u.id],
      );
  }

  // Lectura de poscosecha: si el viaje se anula o cambia de transportador, la lectura unida a él se libera
  // y se vuelve a emparejar con otro viaje.
  const lectura = (
    await c.query<{ id: number; ocurrido_en: Date }>(
      'SELECT id, ocurrido_en FROM lectura_poscosecha WHERE viaje_id = $1',
      [id],
    )
  ).rows[0];
  const liberar = lectura && (nuevo.anulado || nuevo.transportador_id !== antes.transportador_id);
  if (lectura && liberar) {
    await c.query('UPDATE lectura_poscosecha SET viaje_id = NULL WHERE id = $1', [lectura.id]);
    await c.query('DELETE FROM recibo WHERE viaje_id = $1 AND ocurrido_en = $2', [id, lectura.ocurrido_en]);
    await c.query(
      `DELETE FROM evento_viaje WHERE viaje_id = $1 AND tipo = 'llegada_destino' AND origen = 'lectura_poscosecha'`,
      [id],
    );
  }
  if (camposCambiados.includes('anulado')) {
    await c.query('UPDATE viaje SET anulado = $2 WHERE id = $1', [id, nuevo.anulado]);
  }

  // Volver a emparejar en la ventana del viaje: la lectura liberada busca otro viaje,
  // y un viaje restaurado o corregido puede tomar una lectura pendiente.
  const base = Date.parse(nuevo.eventos.salida_bloque ?? v.creado_en.toISOString());
  const desde = new Date(
    (lectura && liberar ? Math.min(base, lectura.ocurrido_en.getTime()) : base) - 60_000,
  );
  const hasta = new Date(
    Math.max(base, lectura?.ocurrido_en.getTime() ?? 0) + (VENTANA_EMPAREJAR_MIN + 1) * 60_000,
  );
  await emparejarPendientes(c, v.sede_id, desde, hasta, u.id);

  const accion =
    nuevo.anulado && !antes.anulado ? 'anular' : !nuevo.anulado && antes.anulado ? 'restaurar' : 'corregir';
  await registrarCambio(c, {
    sede: v.sede_id,
    tabla: 'viaje',
    id,
    accion,
    antes,
    despues: { ...nuevo, lectura_liberada: liberar ? lectura!.id : undefined },
    motivo: cambio.motivo,
    usuario: u.id,
  });
  return { accion };
}

export async function rutasCorrecciones(app: FastifyInstance) {
  const gestores = app.requiere('jefe_sede', 'admin');

  app.patch('/api/viajes/:id', { preHandler: gestores }, async (req, rep) => {
    const id = (req.params as { id: string }).id;
    const d = CorreccionViaje.safeParse(req.body);
    if (!UUID.test(id)) return rep.code(400).send({ error: 'Viaje inválido.' });
    if (!d.success) return rep.code(400).send({ error: d.error.issues[0]?.message ?? 'Datos inválidos.' });
    try {
      return await enTransaccion(app.db, (c) =>
        corregirViaje(c, id.toLowerCase(), req.user, d.data, Date.now()),
      );
    } catch (e) {
      if (e instanceof Rechazo) return rep.code(e.estado).send({ error: e.message });
      throw e;
    }
  });

  // Historial de cambios de un viaje o de un recurso.
  app.get('/api/historial/:tabla/:id', { preHandler: gestores }, async (req, rep) => {
    const { tabla, id } = req.params as { tabla: string; id: string };
    if (tabla !== 'viaje' && tabla !== 'recurso') return rep.code(400).send({ error: 'Tabla inválida.' });
    const r = await app.db.query<{ antes: string | null; despues: string | null }>(
      `SELECT c.id, c.accion, c.antes, c.despues, c.motivo, c.en, u.nombre AS usuario
       FROM cambio c JOIN usuario u ON u.id = c.usuario_id
       WHERE c.tabla = $1 AND c.registro_id = $2 AND ($3 IS NULL OR c.sede_id = $3)
       ORDER BY c.en DESC`,
      [tabla, id.toLowerCase(), req.user.rol === 'admin' ? null : req.user.sede_id],
    );
    return r.rows.map((f) => ({
      ...f,
      antes: f.antes ? JSON.parse(f.antes) : null,
      despues: f.despues ? JSON.parse(f.despues) : null,
    }));
  });

  // ---------------------------------------------------------------- Equipos (garruchas, tractores, remolques)

  app.get('/api/recursos', { preHandler: gestores }, async (req) => {
    const sede = req.user.sede_id ?? (req.query as { sede?: string }).sede ?? null;
    const r = await app.db.query(
      `SELECT id, sede_id, codigo, tipo, capacidad, activo FROM recurso
       WHERE $1 IS NULL OR sede_id = $1 ORDER BY sede_id, activo DESC, LEN(codigo), codigo`,
      [sede],
    );
    return r.rows;
  });

  app.post('/api/recursos', { preHandler: gestores }, async (req, rep) => {
    const d = NuevoRecurso.safeParse(req.body);
    if (!d.success) return rep.code(400).send({ error: 'Indique código y tipo del equipo.' });
    const sede = req.user.sede_id ?? d.data.sede_id;
    if (!sede || !puedeEnSede(req.user, sede)) return rep.code(400).send({ error: 'Indique la sede.' });
    const s = (
      await app.db.query<{ medio: keyof typeof TIPOS_RECURSO }>('SELECT medio FROM sede WHERE id = $1', [
        sede,
      ])
    ).rows[0];
    if (!s) return rep.code(400).send({ error: 'Sede no encontrada.' });
    if (!(TIPOS_RECURSO[s.medio] as readonly string[]).includes(d.data.tipo))
      return rep
        .code(400)
        .send({ error: `En esta sede los equipos son: ${TIPOS_RECURSO[s.medio].join(', ')}.` });
    return enTransaccion(app.db, async (c) => {
      const r = await c.query<{ id: number }>(
        `IF NOT EXISTS (SELECT 1 FROM recurso WHERE sede_id = $1 AND codigo = $2)
           INSERT INTO recurso (sede_id, codigo, tipo, capacidad, unidad)
           OUTPUT INSERTED.id
           VALUES ($1, $2, $3, $4, $5)`,
        [sede, d.data.codigo, d.data.tipo, d.data.capacidad, d.data.tipo === 'garrucha' ? 'garrucha' : null],
      );
      const nuevo = r.rows[0];
      if (!nuevo) return rep.code(409).send({ error: `Ya existe el equipo ${d.data.codigo} en la sede.` });
      await registrarCambio(c, {
        sede,
        tabla: 'recurso',
        id: nuevo.id,
        accion: 'crear',
        antes: null,
        despues: { ...d.data, sede_id: sede },
        motivo: null,
        usuario: req.user.id,
      });
      return rep.code(201).send({ id: nuevo.id });
    });
  });

  app.patch('/api/recursos/:id', { preHandler: gestores }, async (req, rep) => {
    const id = Number((req.params as { id: string }).id);
    const d = CambioRecurso.safeParse(req.body);
    if (!Number.isInteger(id) || !d.success) return rep.code(400).send({ error: 'Datos inválidos.' });
    return enTransaccion(app.db, async (c) => {
      const actual = (
        await c.query<{ sede_id: string; codigo: string; capacidad: number | null; activo: boolean }>(
          'SELECT sede_id, codigo, capacidad, activo FROM recurso WITH (UPDLOCK) WHERE id = $1',
          [id],
        )
      ).rows[0];
      if (!actual || !puedeEnSede(req.user, actual.sede_id))
        return rep.code(404).send({ error: 'Equipo no encontrado en su sede.' });
      const nuevo = { codigo: actual.codigo, capacidad: actual.capacidad, activo: actual.activo, ...d.data };
      if (nuevo.codigo !== actual.codigo) {
        const dup = await c.query('SELECT 1 FROM recurso WHERE sede_id = $1 AND codigo = $2 AND id <> $3', [
          actual.sede_id,
          nuevo.codigo,
          id,
        ]);
        if (dup.rowCount)
          return rep.code(409).send({ error: `Ya existe el equipo ${nuevo.codigo} en la sede.` });
      }
      await c.query('UPDATE recurso SET codigo = $2, capacidad = $3, activo = $4 WHERE id = $1', [
        id,
        nuevo.codigo,
        nuevo.capacidad,
        nuevo.activo,
      ]);
      await registrarCambio(c, {
        sede: actual.sede_id,
        tabla: 'recurso',
        id,
        accion: 'editar',
        antes: { codigo: actual.codigo, capacidad: actual.capacidad, activo: actual.activo },
        despues: nuevo,
        motivo: null,
        usuario: req.user.id,
      });
      return { ok: true };
    });
  });
}
