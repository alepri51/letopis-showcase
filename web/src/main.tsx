import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster } from '@/components/ui/sonner';
import App from './App.tsx';
import './index.css';

// Sentry фронта — только если при сборке задан VITE_SENTRY_DSN
if (import.meta.env.VITE_SENTRY_DSN) {
  import('@sentry/react').then((Sentry) => Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN, environment: import.meta.env.VITE_SENTRY_ENVIRONMENT ?? 'production',
    release: import.meta.env.VITE_SHOWCASE_RELEASE ?? 'dev',
  }));
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Toaster richColors position="top-center" />
  </StrictMode>,
);
