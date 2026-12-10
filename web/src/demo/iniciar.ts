// Arranque de la demo: el navegador atiende /api/* con el servidor simulado y se muestra un aviso
// con los usuarios de prueba. Solo entra en la compilación `vite build --mode demo`.
import { reiniciarDemo, responder } from './servidor';

const USUARIOS = [
  ['110', 'Jefe de sede Olas'],
  ['111', 'Anotador del bloque Olas'],
  ['112', 'Recibidor Olas'],
  ['113', 'Transportador Olas'],
  ['120', 'Jefe de sede Caribe'],
  ['121', 'Anotador del bloque Caribe'],
  ['123', 'Tractorista Caribe'],
  ['101', 'Gerencia (todas las sedes)'],
  ['100', 'Administrador'],
];

export async function iniciarDemo() {
  // Algunos visores bloquean IndexedDB: en ese caso se usa una versión en memoria.
  try {
    await new Promise<void>((ok, falla) => {
      const r = indexedDB.open('prueba-demo');
      r.onsuccess = () => {
        r.result.close();
        ok();
      };
      r.onerror = () => falla(r.error);
    });
  } catch {
    const f = await import('fake-indexeddb');
    Object.assign(globalThis, { indexedDB: f.indexedDB, IDBKeyRange: f.IDBKeyRange });
  }

  // El visor de la demo bloquea los cuadros del navegador; la confirmación de salida se da por aceptada.
  window.confirm = () => true;

  const original = window.fetch.bind(window);
  window.fetch = (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
    return url.startsWith('/api/') ? responder(url, init) : original(entrada, init);
  };

  const aviso = document.createElement('details');
  aviso.className = 'aviso-demo';
  aviso.innerHTML = `<summary>Demo con datos ficticios · usuarios de prueba</summary>
    <p>Todo se guarda solo en este navegador. PIN de todos: <b>1234</b>.</p>
    <table>${USUARIOS.map(([d, r]) => `<tr><td><b>${d}</b></td><td>${r}</td></tr>`).join('')}</table>
    <p>Para cambiar de usuario, use “Salir” en la app.</p>
    <button type="button">Reiniciar datos de la demo</button>`;
  aviso.querySelector('button')!.addEventListener('click', async () => {
    reiniciarDemo();
    try {
      indexedDB.deleteDatabase('transporte-interno');
    } catch {
      /* nada que borrar */
    }
    location.reload();
  });
  document.body.prepend(aviso);
}
