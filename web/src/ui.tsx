import { useEffect, useState, type ReactNode } from 'react';
import { suscribir, type EstadoSync } from './lib/sync';

export function useEstadoSync(): EstadoSync | null {
  const [e, setE] = useState<EstadoSync | null>(null);
  useEffect(() => suscribir(setE), []);
  return e;
}

/** Re-renderiza cada `ms` para mostrar tiempos transcurridos. */
export function useReloj(ms = 30_000): number {
  const [t, setT] = useState(Date.now());
  useEffect(() => {
    const i = setInterval(() => setT(Date.now()), ms);
    return () => clearInterval(i);
  }, [ms]);
  return t;
}

export function hora(iso: string | Date | undefined | null): string {
  if (!iso) return '—';
  // "4:08 pm": corto y como se dice en la operación.
  return new Date(iso)
    .toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', hour12: true })
    .replace(/\s*a\.?\s*m\.?/i, ' am')
    .replace(/\s*p\.?\s*m\.?/i, ' pm')
    .replace(/\u00a0/g, ' ');
}

export function haceMin(iso: string, ahora = Date.now()): string {
  const m = Math.max(0, Math.round((ahora - Date.parse(iso)) / 60_000));
  return m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h ${m % 60} min`;
}

export function EstadoEnvio() {
  const e = useEstadoSync();
  if (!e) return null;
  const texto = !e.enLinea
    ? `Sin señal · ${e.pendientes} por enviar`
    : e.pendientes
      ? e.enviando
        ? `Enviando ${e.pendientes}…`
        : `${e.pendientes} por enviar`
      : 'Todo enviado';
  return (
    <span
      className={`estado-sync ${!e.enLinea ? 'sin-senal' : e.pendientes ? 'alerta' : ''}`}
      role="status"
      aria-live="polite"
    >
      {texto}
    </span>
  );
}

export function AvisoSync() {
  const e = useEstadoSync();
  return e?.aviso ? <div className="aviso error">{e.aviso}</div> : null;
}

// ------------------------------------------------------------------ Confirmaciones breves (toast)

const oyentesToast = new Set<(t: string | null) => void>();
let temporizador: ReturnType<typeof setTimeout> | undefined;

/** Muestra una confirmación breve en la parte baja de la pantalla. */
export function avisar(texto: string) {
  oyentesToast.forEach((f) => f(texto));
  clearTimeout(temporizador);
  temporizador = setTimeout(() => oyentesToast.forEach((f) => f(null)), 3200);
}

export function Toast() {
  const [t, setT] = useState<string | null>(null);
  useEffect(() => {
    oyentesToast.add(setT);
    return () => void oyentesToast.delete(setT);
  }, []);
  return (
    <div aria-live="polite" role="status">
      {t && <div className="toast">{t}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ Hoja inferior

export function Hoja(props: {
  titulo: string;
  children: ReactNode;
  alCerrar: () => void;
  /** Acción principal fija al pie, siempre visible aunque la lista sea larga. */
  pie?: ReactNode;
}) {
  const { alCerrar } = props;
  useEffect(() => {
    const f = (ev: KeyboardEvent) => ev.key === 'Escape' && alCerrar();
    window.addEventListener('keydown', f);
    const previo = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', f);
      document.body.style.overflow = previo;
    };
  }, [alCerrar]);
  return (
    <div className="velo" onClick={alCerrar}>
      <div
        className="hoja"
        role="dialog"
        aria-modal="true"
        aria-label={props.titulo}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hoja-cabeza">
          <h2>{props.titulo}</h2>
          <button className="enlace" onClick={alCerrar}>
            Cancelar
          </button>
        </div>
        <div className="hoja-cuerpo">{props.children}</div>
        {props.pie && <div className="hoja-pie">{props.pie}</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Contador de baldes

export function Contador(props: {
  valor: number;
  alCambiar: (n: number) => void;
  min?: number;
  etiqueta: string;
  /** Saltos rápidos (p. ej. [5, 10]) para cargas grandes. */
  atajos?: number[];
}) {
  const min = props.min ?? 0;
  const [texto, setTexto] = useState<string | null>(null);
  const fijar = (n: number) => props.alCambiar(Math.max(min, Math.min(9999, Math.round(n))));
  return (
    <div className="pila" style={{ gap: 8 }}>
      <div className="contador" role="group" aria-label={props.etiqueta}>
        <button
          type="button"
          aria-label={`Quitar un balde: ${props.etiqueta}`}
          disabled={props.valor <= min}
          onClick={() => fijar(props.valor - 1)}
        >
          −
        </button>
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          aria-label="Cantidad"
          className={props.valor > 0 ? 'con-valor' : ''}
          value={texto ?? String(props.valor)}
          onFocus={(e) => {
            setTexto(props.valor ? String(props.valor) : '');
            e.target.select();
          }}
          onChange={(e) => {
            const limpio = e.target.value.replace(/\D/g, '').slice(0, 4);
            setTexto(limpio);
            fijar(limpio ? Number(limpio) : 0);
          }}
          onBlur={() => setTexto(null)}
        />
        <button
          type="button"
          aria-label={`Sumar un balde: ${props.etiqueta}`}
          onClick={() => fijar(props.valor + 1)}
        >
          +
        </button>
      </div>
      {props.atajos && (
        <div className="atajos">
          {props.atajos.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => fijar(props.valor + n)}
              aria-label={`Sumar ${n}: ${props.etiqueta}`}
            >
              +{n}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Selección

export function Opciones<T extends string | number>(props: {
  opciones: { valor: T; texto: string }[];
  elegida: T | null;
  alElegir: (v: T) => void;
}) {
  return (
    <div className="cuadricula">
      {props.opciones.map((o) => (
        <button
          key={o.valor}
          type="button"
          className="opcion"
          aria-pressed={props.elegida === o.valor}
          onClick={() => props.alElegir(o.valor)}
        >
          {o.texto}
        </button>
      ))}
    </div>
  );
}

/** Opciones en filas completas, con una nota a la derecha (p. ej. "en Bloque 3"). */
export function OpcionesFila<T extends string | number>(props: {
  opciones: { valor: T; texto: string; nota?: string; ocupado?: boolean }[];
  elegida: T | null;
  alElegir: (v: T) => void;
  etiqueta: string;
}) {
  return (
    <div className="lista-opciones" role="group" aria-label={props.etiqueta}>
      {props.opciones.map((o) => (
        <button
          key={o.valor}
          type="button"
          className="opcion-fila"
          aria-pressed={props.elegida === o.valor}
          onClick={() => props.alElegir(o.valor)}
        >
          <span className="marca" aria-hidden="true" />
          <span>{o.texto}</span>
          {o.nota && <span className={`nota ${o.ocupado ? 'ocupado' : ''}`}>{o.nota}</span>}
        </button>
      ))}
    </div>
  );
}
