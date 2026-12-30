// Palabras de la operación según el medio de transporte de la sede: en cable vía se habla de garruchas
// y transportadores; en tractor, de tractores y tractoristas. Así cada sede lee su propio lenguaje.
import type { Maestros } from '@shared/dominio';

export interface Vocabulario {
  medio: 'cable_via' | 'tractor';
  equipo: string;
  persona: string;
  personas: string;
  llamar: string;
  llamarAyuda: string;
}

export function vocabulario(maestros: Maestros, sede: string | null): Vocabulario {
  const medio = maestros.sedes.find((s) => s.id === sede)?.medio ?? 'cable_via';
  return medio === 'tractor'
    ? {
        medio,
        equipo: 'tractor',
        persona: 'tractorista',
        personas: 'tractoristas',
        llamar: 'Pedir tractor',
        llamarAyuda: 'La flor del bloque va en 90 %',
      }
    : {
        medio,
        equipo: 'garrucha',
        persona: 'transportador',
        personas: 'transportadores',
        llamar: 'Garrucha al 90 %',
        llamarAyuda: 'Avisa al transportador que venga',
      };
}

/** Confirma un registro con una vibración corta, donde el teléfono lo permita. */
export function vibrar(ms = 40) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* sin vibración */
  }
}
