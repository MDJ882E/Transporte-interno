import { describe, expect, it } from 'vitest';
import { normalizarCodigo } from '../src/rutas/lecturas';

describe('código del transportador en las lecturas', () => {
  it('ignora ceros a la izquierda, espacios y mayúsculas', () => {
    expect(normalizarCodigo('00001234')).toBe('1234');
    expect(normalizarCodigo(' 1234 ')).toBe('1234');
    expect(normalizarCodigo('t113')).toBe('T113');
    expect(normalizarCodigo('0000')).toBe('0');
  });
});
