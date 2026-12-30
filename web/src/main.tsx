import { StrictMode } from 'react';
import { SIMULADO } from './lib/modo';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './estilos.css';

async function arrancar() {
  if (SIMULADO) {
    // Demo sin servidor: /api/* se atiende en el navegador con datos ficticios.
    await (await import('./demo/iniciar')).iniciarDemo();
  }
  // La demo se compila sin el plugin PWA: la comparación con MODE, que Vite resuelve al compilar, quita
  // esta importación de esa compilación.
  if (import.meta.env.MODE !== 'demo' && !SIMULADO) {
    const { registerSW } = await import('virtual:pwa-register');
    registerSW({ immediate: true });
  }
  createRoot(document.getElementById('raiz')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void arrancar();
