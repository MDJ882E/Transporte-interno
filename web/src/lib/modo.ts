/**
 * La app corre "simulada" (el navegador atiende /api/* con el servidor de la demo) en la demo de Claude
 * (`vite build --mode demo`) y en el piloto en seco publicado con Lovable (VITE_PILOTO=1), que guarda
 * los datos compartidos en Supabase. Con la API real (Azure) no se define ninguna de las dos.
 */
export const SIMULADO = import.meta.env.MODE === 'demo' || import.meta.env.VITE_PILOTO === '1';
