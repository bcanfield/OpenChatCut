import { ProjectScreen } from './screens/ProjectScreen.tsx';
import { ProjectsScreen } from './screens/ProjectsScreen.tsx';
import { useRoute } from './route.ts';

export function App() {
  const route = useRoute();
  switch (route.name) {
    case 'project':
      return <ProjectScreen id={route.id} />;
    case 'projects':
      return <ProjectsScreen />;
  }
}
