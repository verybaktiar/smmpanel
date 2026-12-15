import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Tema dimuat sebelum CSS app: Hummingbird menaruh aturannya di @layer, sedangkan
// index.css/ui.css unlayered, jadi nilai lama menang sampai halaman dimigrasikan.
import './theme-dashdark.css'
import './index.css'
import './kinetics.css'
import { initKinetics } from './kinetics.js'
import App from './App.jsx'

initKinetics();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
