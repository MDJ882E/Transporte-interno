import { useState, type FormEvent } from 'react';
import type { Sesion } from '@shared/dominio';
import { ErrorApi, post } from '../lib/api';

export function Ingreso(props: { alIngresar: (s: Sesion) => void }) {
  const [documento, setDocumento] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [verPin, setVerPin] = useState(false);

  async function ingresar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      props.alIngresar(await post<Sesion>('/api/sesion', { documento: documento.trim(), pin }));
    } catch (err) {
      setError(err instanceof ErrorApi ? err.message : 'No se pudo ingresar.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="ingreso">
      <div className="contenedor pila" style={{ padding: 0, width: '100%', maxWidth: 440 }}>
        <div className="marca-app">
          <img src={`${import.meta.env.BASE_URL}icono.svg`} alt="" width={76} height={76} />
          <h1>Transporte interno</h1>
          <p className="suave">Ingrese con su documento y su PIN.</p>
        </div>
        <form className="pila tarjeta" onSubmit={ingresar}>
          <label>
            Documento
            <input
              inputMode="numeric"
              autoComplete="username"
              enterKeyHint="next"
              value={documento}
              onChange={(e) => setDocumento(e.target.value.trim())}
              required
            />
          </label>
          <label htmlFor="pin">PIN</label>
          <div className="campo-clave" style={{ marginTop: -6 }}>
            <input
              id="pin"
              type={verPin ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="current-password"
              enterKeyHint="go"
              pattern="\d{4,6}"
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              required
            />
            <button type="button" onClick={() => setVerPin((v) => !v)} aria-pressed={verPin}>
              {verPin ? 'Ocultar' : 'Ver'}
            </button>
          </div>
          {error && (
            <div className="aviso error" role="alert">
              {error}
            </div>
          )}
          <button className="boton primario bloque" disabled={enviando || !documento || pin.length < 4}>
            {enviando ? 'Ingresando…' : 'Ingresar'}
          </button>
        </form>
        {/* En el piloto (Lovable) no se muestran los usuarios de prueba: cada quien entra con su PIN. */}
        {import.meta.env.MODE === 'demo' && (
          <UsuariosDemo alElegir={(d) => (setDocumento(d), setPin('1234'))} />
        )}
        <p className="suave pequeno" style={{ textAlign: 'center' }}>
          Para ingresar se necesita conexión. Después la app funciona sin señal.
        </p>
      </div>
    </main>
  );
}

/** Solo en la demo: usuarios de prueba para entrar con un toque. */
const USUARIOS_DEMO = [
  ['111', 'Anotador', 'Olas · cable vía'],
  ['113', 'Transportador', 'Olas'],
  ['112', 'Recibidor', 'Olas'],
  ['110', 'Jefe de sede', 'Olas'],
  ['121', 'Anotador', 'Caribe · tractor'],
  ['123', 'Tractorista', 'Caribe'],
  ['120', 'Jefe de sede', 'Caribe'],
  ['101', 'Gerencia', 'Todas las sedes'],
] as const;

function UsuariosDemo(props: { alElegir: (documento: string) => void }) {
  return (
    <section className="pila" aria-label="Usuarios de prueba">
      <h2 style={{ textAlign: 'center', fontSize: '1rem' }}>Usuarios de prueba · PIN 1234</h2>
      <div className="usuarios-demo">
        {USUARIOS_DEMO.map(([doc, rol, sede]) => (
          <button key={doc} type="button" onClick={() => props.alElegir(doc)}>
            <b>{rol}</b>
            <span>
              {sede} · {doc}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
