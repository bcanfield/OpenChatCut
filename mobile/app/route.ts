// Hash routes, like the desktop app: #/ is the project list, #/p/<id> a project.
// A new screen that needs its own URL adds a case here.
import { useEffect, useState } from 'react';

export type Route = { name: 'projects' } | { name: 'project'; id: string };

export function parseRoute(hash: string): Route {
  const match = /^#\/p\/([^/?]+)/.exec(hash);
  return match ? { name: 'project', id: decodeURIComponent(match[1]) } : { name: 'projects' };
}

export const projectHref = (id: string): string => `#/p/${encodeURIComponent(id)}`;

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return route;
}
