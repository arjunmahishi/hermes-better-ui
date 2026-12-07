import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Router } from 'wouter'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Router base={new URL(document.baseURI).pathname.slice(0, -1)}>
      <App />
    </Router>
  </StrictMode>,
)

// Warm the lazily loaded markdown renderer right away.
void import('streamdown')
