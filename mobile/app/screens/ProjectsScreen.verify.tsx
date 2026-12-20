import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MobileProject } from '../api.ts';
import { ProjectsView, type ProjectsViewProps } from './ProjectsScreen.tsx';

const now = new Date(2026, 11, 19, 15, 0).getTime();
const project = (over: Partial<MobileProject>): MobileProject => ({
  id: 'a', name: 'stonemason-ohio-1890', updatedAt: now - 12 * 60_000,
  durationSec: 17.5, fps: 24, width: 1080, height: 1920, thumbUrl: '/api/mobile/v1/projects/a/thumb?v=1', ...over,
});
const render = (props: Partial<ProjectsViewProps>) => renderToStaticMarkup(
  <ProjectsView state={{ status: 'loading' }} query={null} onQuery={() => {}} onRetry={() => {}} {...props} />,
);

const projects = [
  project({}),
  project({ id: 'b', name: 'moonbase-plan', description: 'Elon series', updatedAt: new Date(2026, 11, 18, 9).getTime(), thumbUrl: null, durationSec: 64 }),
];

// A card per project: link to the project route, poster, duration, last edit.
const list = render({ state: { status: 'ready', projects, loadedAt: now } });
assert.match(list, /<h1 class="projects-title">Reels<\/h1>/);
assert.equal((list.match(/class="projects-card"/g) ?? []).length, 2);
assert.match(list, /href="#\/p\/a"/);
assert.match(list, /<img src="\/api\/mobile\/v1\/projects\/a\/thumb\?v=1"/);
assert.match(list, /17\.5 s/);
assert.match(list, /1:04/);
assert.match(list, /Edited 12 min ago/);
assert.match(list, /Edited yesterday/);
assert.equal((list.match(/<img/g) ?? []).length, 1, 'no <img> without a poster');

// Search filters on name and description; an open search replaces the title.
const searched = render({ state: { status: 'ready', projects, loadedAt: now }, query: 'elon' });
assert.doesNotMatch(searched, /projects-title/);
assert.match(searched, /type="search"/);
assert.equal((searched.match(/class="projects-card"/g) ?? []).length, 1);
assert.match(searched, /moonbase-plan/);
assert.match(render({ state: { status: 'ready', projects, loadedAt: now }, query: 'zzz' }), /No matches\./);

// Loading, empty and error states.
assert.match(render({}), /Loading…/);
assert.match(render({ state: { status: 'ready', projects: [], loadedAt: now } }), /No projects yet\./);
const failed = render({ state: { status: 'error', message: 'HTTP 403' } });
assert.match(failed, /HTTP 403/);
assert.match(failed, /Try again/);

console.log('ProjectsScreen.verify: cards, search, loading, empty and error states passed');
