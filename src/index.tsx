import { I18nProvider } from '@pradnyakuswara/ui';
import '@pradnyakuswara/ui/styles.css';
import '@fontsource/host-grotesk/latin-400.css';
import '@fontsource/host-grotesk/latin-500.css';
import '@fontsource/host-grotesk/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { APP_NAME } from './app/brand';
import './styles/app.css';
import { applyTheme, initialTheme } from './app/theme';

document.title = APP_NAME;
applyTheme(initialTheme()); // before first paint, so there is no flash of the wrong theme

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider locale="en">
      <App />
    </I18nProvider>
  </StrictMode>,
);
