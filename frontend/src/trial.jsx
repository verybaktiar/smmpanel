import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Urutan penting: tema dulu (memuat Tailwind + Hummingbird + variabel Dashdark),
// baru halaman. Halaman tidak mengimpor CSS lain supaya hasilnya murni tema.
import './theme-dashdark.css';
import TrialPosting from './trial/TrialPosting.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <TrialPosting />
  </StrictMode>,
);
