// The export sheet (screen 9). It takes the timeline zone like the other
// sheets, so the preview stays above it. It says this is a preview export (the
// reel's master comes from clonkwork's render), shows the latest export (its
// progress and Stop while it runs; the file to play and download once it's
// done; or why it failed), then the presets with a summary line and Export.
// The render runs on the Mac, so the sheet can close while it goes; the top
// bar's Export button shows its progress (useExport.ts keeps following it).
import { useState } from 'react';
import type { MobileExportPresetId, MobileProject } from './api.ts';
import {
  defaultPreset, fileLine, isOlderCut, isRunning, jobLine, presetLine, PRESET_NAMES, summaryLine,
} from './export.ts';
import { CloseIcon } from './icons.tsx';
import type { ExportControl } from './useExport.ts';

export interface ExportSheetProps {
  project: MobileProject;
  control: Pick<ExportControl, 'state' | 'busy' | 'error' | 'start' | 'stop'>;
  onClose: () => void;
}

export function ExportSheet({ project, control, onClose }: ExportSheetProps) {
  const { state, busy, error, start, stop } = control;
  const data = state.status === 'ready' ? state.data : null;
  const job = data?.job ?? null;
  const running = isRunning(job);
  const [picked, setPicked] = useState<MobileExportPresetId | null>(null);
  const chosen = picked ?? (data ? defaultPreset(data.presets, job) : null);
  const preset = data?.presets.find((each) => each.id === chosen);
  return (
    <section className="sheet" aria-label="Export" aria-busy={busy}>
      <button type="button" className="sheet-grab" aria-label="Close" onClick={onClose}><i /></button>
      <header className="exp-head">
        <button type="button" className="exp-close" aria-label="Close" onClick={onClose}><CloseIcon /></button>
        <b className="sheet-title">Export</b>
        <span className="exp-close" />
      </header>
      <div className="sheet-body">
        <p className="sheet-note exp-note">
          A preview export of the saved project, rendered on the Mac. It isn't the reel's master: clonkwork's render (occ_sync.py render) adds the loudness and colour pass.
        </p>
        {state.status === 'loading' && <p className="exp-empty">Loading…</p>}
        {state.status === 'error' && <p className="exp-empty">Couldn't load the export: {state.message}</p>}
        {job && (
          <div className={`exp-job exp-${job.status}`} role="status">
            <span className="exp-job-head">
              <b>{jobLine(job)}</b>
              {running && <button type="button" className="exp-stop" disabled={busy} onClick={stop}>Stop</button>}
            </span>
            {running && (
              <>
                <span className="exp-bar"><i style={{ width: `${job.progress}%` }} /></span>
                <span className="exp-hint">It keeps going on the Mac if you close this or leave.</span>
              </>
            )}
            {job.status === 'succeeded' && job.file && (
              <>
                <video className="exp-video" src={job.file.url} controls playsInline preload="metadata" />
                <span className="exp-file">
                  <span>{fileLine(job)}</span>
                  <a className="exp-download" href={job.file.downloadUrl} download={job.file.name}>Download</a>
                </span>
                <span className="exp-hint">
                  {isOlderCut(job, project) && 'The project has changed since this export. '}The Mac keeps the file for about an hour.
                </span>
              </>
            )}
          </div>
        )}
        {data && (
          <>
            <div className="exp-presets" role="radiogroup" aria-label="Preset">
              {data.presets.map((each) => (
                <button key={each.id} type="button" role="radio" className="exp-preset" aria-checked={each.id === chosen}
                  disabled={!each.available || busy || running} onClick={() => setPicked(each.id)}>
                  <i className="exp-radio" />
                  <span><b>{PRESET_NAMES[each.id].name}</b><span>{presetLine(each)}</span></span>
                </button>
              ))}
            </div>
            <p className="exp-summary">{summaryLine(project, preset)}</p>
            <button type="button" className="exp-go" disabled={!chosen || busy || running} onClick={() => chosen && start(chosen)}>
              {running ? 'Exporting…' : job?.status === 'succeeded' ? 'Export again' : 'Export'}
            </button>
          </>
        )}
        {error && <p className="exp-error" role="alert">{error}</p>}
      </div>
    </section>
  );
}
