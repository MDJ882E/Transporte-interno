// Iconos de trazo (24 × 24) dibujados aquí para no depender de la red: la app funciona sin señal.
import type { ReactNode } from 'react';

const trazos: Record<string, ReactNode> = {
  despacho: (
    <>
      <path d="M3 6h18" />
      <path d="M12 6v5" />
      <rect x="8" y="11" width="8" height="8" rx="1.5" />
      <path d="M10.5 15h3" />
    </>
  ),
  turno: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  tablero: (
    <>
      <path d="M4 20V10" />
      <path d="M10 20V4" />
      <path d="M16 20v-7" />
      <path d="M21 20H3" />
    </>
  ),
  lecturas: (
    <>
      <path d="M4 6v12M7 6v12M10 6v12M14 6v12M16 6v12M20 6v12" />
    </>
  ),
  correcciones: (
    <>
      <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      <path d="M13.5 6.5l4 4" />
    </>
  ),
  administracion: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5" />
      <path d="M17 11h4M19 9v4" />
    </>
  ),
  trailers: (
    <>
      <rect x="2.5" y="8" width="8" height="7" rx="1" />
      <rect x="13.5" y="8" width="8" height="7" rx="1" />
      <path d="M10.5 12h3" />
      <circle cx="6.5" cy="17.5" r="1.5" />
      <circle cx="17.5" cy="17.5" r="1.5" />
    </>
  ),
  corte: (
    <>
      <path d="M12 21v-9" />
      <path d="M12 12c0-4 3-7 7-7 0 4-3 7-7 7z" />
      <path d="M12 15c0-3-2.5-5.5-6-5.5 0 3 2.5 5.5 6 5.5z" />
    </>
  ),
  rutas: (
    <>
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5" />
    </>
  ),
  salir: (
    <>
      <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
      <path d="M10 16l-4-4 4-4" />
      <path d="M6 12h10" />
    </>
  ),
  subir: (
    <>
      <path d="M12 16V4" />
      <path d="M7 9l5-5 5 5" />
      <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
    </>
  ),
  alerta: (
    <>
      <path d="M12 3l9.5 17h-19L12 3z" />
      <path d="M12 10v4.5M12 17.5v.01" />
    </>
  ),
};

export function Icono(props: { nombre: keyof typeof trazos | string; titulo?: string }) {
  return (
    <svg
      className="icono"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={props.titulo ? undefined : true}
      role={props.titulo ? 'img' : undefined}
    >
      {props.titulo && <title>{props.titulo}</title>}
      {trazos[props.nombre]}
    </svg>
  );
}
