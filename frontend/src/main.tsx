import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import { ProfileProvider } from './contexts/ProfileContext'
import { SoundProvider } from './contexts/SoundContext'
import { ToastProvider } from './contexts/ToastContext'
import { BadgeProvider } from './contexts/BadgeContext'
import App from './App'
import './index.css'
import './styles/chaos.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ProfileProvider>
          <SoundProvider>
            <ToastProvider>
              <BadgeProvider>
                <App />
              </BadgeProvider>
            </ToastProvider>
          </SoundProvider>
        </ProfileProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
)
