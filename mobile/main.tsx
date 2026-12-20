import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.tsx';
// Stylesheets load here, not in the screens, so screens render under the
// node verifies (which cannot import .css). One file per screen.
import './app/theme.css';
import './app/screens/ProjectsScreen.css';
import './app/screens/ProjectScreen.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
