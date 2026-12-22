import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import './index.css';

// The backend gives this page a session cookie when it loads. If the backend
// restarts, that cookie stops working: reload once to get a new one.
const nativeFetch = window.fetch.bind(window);
window.fetch = async (...args: Parameters<typeof fetch>) => {
  const res = await nativeFetch(...args);
  if (res.status === 401 && res.headers.get('X-IFile-Auth') === 'required') {
    const last = Number(sessionStorage.getItem('ifile-auth-reload') || 0);
    if (Date.now() - last > 10_000) {
      sessionStorage.setItem('ifile-auth-reload', String(Date.now()));
      window.location.reload();
    }
  }
  return res;
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary fallbackTitle="Application Error">
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
