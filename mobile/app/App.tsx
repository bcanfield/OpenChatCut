import { EditorScreen } from './screens/EditorScreen.tsx';
import { ProjectsScreen } from './screens/ProjectsScreen.tsx';
import { useRoute } from './route.ts';

export function App() {
  const route = useRoute();
  switch (route.name) {
    case 'project':
      // Keyed, so another project starts with fresh playback and selection.
      return <EditorScreen key={route.id} id={route.id} />;
    case 'projects':
      return <ProjectsScreen />;
  }
}
