import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import 'uplot/dist/uPlot.min.css';
import './index.css';
import App from './App';
import { queryClient } from './lib/queryClient';
import { ToastProvider } from './components/Toast';
import { AuthGate } from './components/AuthGate';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthGate>
          <App />
        </AuthGate>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
