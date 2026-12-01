import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import LandingRouter from './Landing.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LandingRouter />
  </StrictMode>,
)
