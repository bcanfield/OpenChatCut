import assert from 'node:assert/strict';
import type { MobileExportJob, MobileExportPreset, MobileProject } from './api.ts';
import { defaultPreset, exportButtonLabel, fileLine, isOlderCut, isRunning, jobLine, presetLine, summaryLine } from './export.ts';

const reel: MobileExportPreset = { id: 'reel', width: 1080, height: 1920, available: true };
const draft: MobileExportPreset = { id: 'draft', width: 720, height: 1280, available: true };
const project: MobileProject = {
  id: 'p', name: 'stonemason', updatedAt: 50, durationSec: 17.5, fps: 24, width: 1080, height: 1920, thumbUrl: null, reviewStatus: null,
};
const job = (extra: Partial<MobileExportJob> = {}): MobileExportJob => ({
  preset: 'reel', status: 'running', progress: 45, phase: 'rendering', startedAt: 1, projectUpdatedAt: 50, file: null, error: null, ...extra,
});

// Presets and the summary line, sized by the server's renderer.
assert.equal(presetLine(reel), '1080×1920 · H.264 MP4');
assert.equal(presetLine(draft), '720×1280 · H.264 MP4 · smaller, quicker');
assert.equal(presetLine({ ...draft, available: false }), "The renderer can't make Draft from this canvas");
assert.equal(summaryLine(project, reel), '17.5 s · 1080×1920 · 24 fps');
assert.equal(summaryLine({ ...project, durationSec: null, fps: null }, undefined), '', 'nothing known, nothing said');

// The preset picked on open: the last export's, else the first that can be made.
assert.equal(defaultPreset([reel, draft], null), 'reel');
assert.equal(defaultPreset([reel, draft], job({ preset: 'draft' })), 'draft');
assert.equal(defaultPreset([{ ...reel, available: false }, draft], null), 'draft');
assert.equal(defaultPreset([{ ...reel, available: false }, draft], job({ preset: 'reel' })), 'draft', 'not a preset that can\'t be made');
assert.equal(defaultPreset([{ ...reel, available: false }], null), null);

// The job's line, by status and phase.
assert.equal(jobLine(job({ status: 'queued', progress: 0, phase: null })), 'Waiting for the renderer');
assert.equal(jobLine(job()), 'Rendering · 45%');
assert.equal(jobLine(job({ phase: 'preparing', progress: 4 })), 'Preparing · 4%');
assert.equal(jobLine(job({ phase: 'finalizing', progress: 93 })), 'Finishing · 93%');
assert.equal(jobLine(job({ phase: 'something-new' })), 'Rendering · 45%');
assert.equal(jobLine(job({ status: 'succeeded' })), 'Ready');
assert.equal(jobLine(job({ status: 'failed', error: 'Stopped.' })), 'Stopped.');
assert.equal(jobLine(job({ status: 'failed' })), 'The export failed.');

// Running: queued or rendering; the top bar's button shows the progress.
assert.deepEqual([null, job({ status: 'queued' }), job(), job({ status: 'succeeded' }), job({ status: 'failed' })].map(isRunning),
  [false, true, true, false, false]);
assert.equal(exportButtonLabel(job()), '45%');
assert.equal(exportButtonLabel(job({ status: 'succeeded', progress: 100 })), 'Export');
assert.equal(exportButtonLabel(null), 'Export');

// The finished file.
const file = { url: '/media/uploads/x.mp4', downloadUrl: '/api/mobile/v1/projects/p/export/file', name: 'stonemason preview.mp4', width: 1080, height: 1920, sizeBytes: 21_400_000 };
assert.equal(fileLine(job({ status: 'succeeded', file })), 'Reel · 1080×1920 · 21.4 MB');
assert.equal(fileLine(job({ status: 'succeeded', preset: 'draft', file: { ...file, width: null, sizeBytes: null } })), 'Draft');

// Saved since the export started: the file is an older cut.
assert.equal(isOlderCut(job(), project), false);
assert.equal(isOlderCut(job(), { ...project, updatedAt: 51 }), true);

console.log('export.test: presets, summary, default preset, job lines, the Export button and the file line passed');
