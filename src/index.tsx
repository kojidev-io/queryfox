import { I18nProvider, ToastProvider } from '@kojidev-io/nirma-ui';
import '@kojidev-io/nirma-ui/styles.css';
import '@fontsource/host-grotesk/latin-400.css';
import '@fontsource/host-grotesk/latin-500.css';
import '@fontsource/host-grotesk/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { ErrorBoundary } from './app/ErrorBoundary';
import { APP_NAME } from './app/brand';
import './styles/app.css';
import { applyTheme, initialTheme } from './app/theme';
import { initZoom } from './app/zoom';

document.title = APP_NAME;
applyTheme(initialTheme()); // before first paint, so there is no flash of the wrong theme
initZoom();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider locale="en">
      <ToastProvider position="bottom-right">
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </ToastProvider>
    </I18nProvider>
  </StrictMode>,
);
