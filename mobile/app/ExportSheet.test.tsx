import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MobileExportJob, MobileExportState, MobileProject } from './api.ts';
import { ExportSheet, type ExportSheetProps } from './ExportSheet.tsx';

const project: MobileProject = {
  id: 'p', name: 'stonemason', updatedAt: 50, durationSec: 17.5, fps: 24, width: 1080, height: 1920, thumbUrl: null, reviewStatus: null,
};
const presets: MobileExportState['presets'] = [
  { id: 'reel', width: 1080, height: 1920, available: true },
  { id: 'draft', width: 720, height: 1280, available: true },
];
const job = (extra: Partial<MobileExportJob> = {}): MobileExportJob => ({
  preset: 'reel', status: 'running', progress: 45, phase: 'rendering', startedAt: 1, projectUpdatedAt: 50, file: null, error: null, ...extra,
});
const noop = () => {};
const render = (data: MobileExportState | null, extra: Partial<ExportSheetProps['control']> = {}, shown = project) => renderToStaticMarkup(
  <ExportSheet project={shown} onClose={noop} control={{
    state: data ? { status: 'ready', data, loadedAt: 0 } : { status: 'loading' }, busy: false, error: null, start: noop, stop: noop, ...extra,
  }} />,
);
const enabled = (html: string) => (html.match(/<button[^>]*>/g) ?? []).filter((tag) => !tag.includes('disabled'));

// No export yet: the preview label, the presets (the first picked), the summary and Export.
const fresh = render({ presets, job: null });
assert.match(fresh, /<section class="sheet" aria-label="Export" aria-busy="false"><button type="button" class="sheet-grab" aria-label="Close">/);
assert.match(fresh, /<b class="sheet-title">Export<\/b>/);
assert.match(fresh, /A preview export of the saved project.*It isn&#x27;t the reel&#x27;s master: clonkwork&#x27;s render \(occ_sync.py render\) adds the loudness and colour pass/);
assert.match(fresh, /role="radio" class="exp-preset" aria-checked="true"><i class="exp-radio"><\/i><span><b>Reel<\/b><span>1080×1920 · H.264 MP4<\/span>/);
assert.match(fresh, /aria-checked="false"><i class="exp-radio"><\/i><span><b>Draft<\/b><span>720×1280 · H.264 MP4 · smaller, quicker<\/span>/);
assert.match(fresh, /<p class="exp-summary">17.5 s · 1080×1920 · 24 fps<\/p><button type="button" class="exp-go">Export<\/button>/);
assert.doesNotMatch(fresh, /exp-job|<video/);

// A preset the renderer can't make from this canvas can't be picked.
const odd = render({ presets: [{ ...presets[0], available: false }, presets[1]], job: null });
assert.match(odd, /<button type="button" role="radio" class="exp-preset" aria-checked="false" disabled=""><i class="exp-radio"><\/i><span><b>Reel<\/b><span>The renderer can&#x27;t make Reel from this canvas/);
assert.match(odd, /aria-checked="true"><i class="exp-radio"><\/i><span><b>Draft/);
assert.match(odd, /<p class="exp-summary">17.5 s · 720×1280 · 24 fps<\/p>/);

// Running: progress, Stop, and nothing else to press but closing.
const running = render({ presets, job: job() });
assert.match(running, /<div class="exp-job exp-running" role="status"><span class="exp-job-head"><b>Rendering · 45%<\/b><button type="button" class="exp-stop">Stop<\/button><\/span><span class="exp-bar"><i style="width:45%"><\/i><\/span>/);
assert.match(running, /It keeps going on the Mac if you close this or leave/);
assert.match(running, /<button type="button" class="exp-go" disabled="">Exporting…<\/button>/);
assert.deepEqual(enabled(running).map((tag) => /class="([^"]+)"/.exec(tag)?.[1]), ['sheet-grab', 'exp-close', 'exp-stop']);

// Done: the file plays and downloads, with its size; Export again.
const file = { url: '/media/uploads/openchatcut-export-job-a.mp4', downloadUrl: '/api/mobile/v1/projects/p/export/file', name: 'stonemason preview.mp4', width: 1080, height: 1920, sizeBytes: 21_400_000 };
const done = render({ presets, job: job({ status: 'succeeded', progress: 100, file }) });
assert.match(done, /<div class="exp-job exp-succeeded" role="status"><span class="exp-job-head"><b>Ready<\/b><\/span><video class="exp-video" src="\/media\/uploads\/openchatcut-export-job-a.mp4" controls="" playsInline="" preload="metadata"><\/video>/);
assert.match(done, /<span>Reel · 1080×1920 · 21.4 MB<\/span><a class="exp-download" href="\/api\/mobile\/v1\/projects\/p\/export\/file" download="stonemason preview.mp4">Download<\/a>/);
assert.match(done, /<span class="exp-hint">The Mac keeps the file for about an hour.<\/span>/);
assert.match(done, /class="exp-go">Export again<\/button>/);
// Saved since: the file is an older cut.
assert.match(render({ presets, job: job({ status: 'succeeded', file }) }, {}, { ...project, updatedAt: 51 }),
  /The project has changed since this export. The Mac keeps the file/);
// The last export's preset is picked again.
assert.match(render({ presets, job: job({ status: 'succeeded', preset: 'draft', file }) }), /aria-checked="true"><i class="exp-radio"><\/i><span><b>Draft/);

// Failed or stopped: why, and the presets to try again.
const failed = render({ presets, job: job({ status: 'failed', error: 'Not enough free disk space on the Mac for this export.' }) });
assert.match(failed, /<div class="exp-job exp-failed" role="status"><span class="exp-job-head"><b>Not enough free disk space on the Mac for this export.<\/b><\/span><\/div>/);
assert.match(failed, /class="exp-go">Export<\/button>/);

// Loading, a refused start, and a start in flight.
assert.match(render(null), /<p class="exp-empty">Loading…<\/p>/);
assert.doesNotMatch(render(null), /exp-preset/);
assert.match(render({ presets, job: null }, { error: 'The project changed since this screen loaded it.' }),
  /<p class="exp-error" role="alert">The project changed since this screen loaded it.<\/p>/);
assert.deepEqual(enabled(render({ presets, job: null }, { busy: true })).map((tag) => /class="([^"]+)"/.exec(tag)?.[1]), ['sheet-grab', 'exp-close']);

console.log('ExportSheet.test: presets, running, done, failed, loading and busy states passed');
