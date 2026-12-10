// Arranque de la demo: el navegador atiende /api/* con el servidor simulado y se muestra un aviso
// con los usuarios de prueba. Solo entra en la compilación `vite build --mode demo`.
import { reiniciarDemo, responder } from './servidor';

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

  const aviso = document.createElement('div');
  aviso.className = 'aviso-demo';
  aviso.setAttribute('role', 'note');
  aviso.innerHTML = '<span>Demo · datos ficticios</span><button type="button">Reiniciar</button>';
  aviso.querySelector('button')!.addEventListener('click', () => {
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
