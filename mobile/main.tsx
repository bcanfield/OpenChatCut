import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadProjectFonts } from '../src/fonts/googleFonts.ts';
import { App } from './app/App.tsx';
// Stylesheets load here, not in the screens, so screens render under the
// node verifies (which cannot import .css). One file per screen or shared component.
import './app/theme.css';
import './app/screens/ProjectsScreen.css';
import './app/Timeline.css';
import './app/screens/EditorScreen.css';
import './app/ClipToolbar.css';
import './app/Sheet.css';
import './app/VolumeSheet.css';
import './app/CaptionsSheet.css';
import './app/TransitionSheet.css';
import './app/ReviewSheet.css';
import './app/AgentSheet.css';
import './app/ExportSheet.css';

// Register local font faces, as the desktop does; the composition loads used Google faces on demand.
loadProjectFonts();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
