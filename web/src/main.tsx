import React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './i18n'
import { MotionProvider } from './ui/parts/motion/MotionProvider'
import { ToastProvider } from './ui/parts/Toast'
import './index.css'

const el = document.getElementById('root')
if (!el) throw new Error('root element missing')

createRoot(el).render(
  <React.StrictMode>
    <MotionProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </MotionProvider>
  </React.StrictMode>,
)
