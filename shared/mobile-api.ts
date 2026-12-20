// The HTTP contract between the server and the phone UI in mobile/. Types only.
// Change a shape here and both sides fail to typecheck until they agree.
// Reads are GET routes; the edit route runs agent MCP edit tools (MobileToolCall),
// and the export route starts the desktop's server render (MobileExportState).
import type { ProjectDoc, TransitionDirection } from '../src/editor/types.ts';
import type { AgentRunStatus } from '../src/persist/agentRuntimeTypes.ts';
import type { ReviewComment } from '../src/review/reviewModel.ts';
import type { ReviewStatus } from './review-status.ts';

export type { ReviewComment, ReviewStatus };

/** GET /api/mobile/v1/projects → { projects: MobileProject[] }, newest edit first, deleted ones left out. */
export interface MobileProjectList {
  projects: MobileProject[];
}

export interface MobileProject {
  id: string;
  name: string;
  description?: string;
  /** Epoch ms of the last save. */
  updatedAt: number;
  /** Active sequence's length; null when the document can't be read. */
  durationSec: number | null;
  fps: number | null;
  width: number | null;
  height: number | null;
  /** GET this for the poster frame (image bytes), or null when the desktop has never rendered one. */
  thumbUrl: string | null;
  /** The owner's verdict (set over MCP: manage_review_comments set_status); null means no verdict yet. */
  reviewStatus: ReviewStatus | null;
}

/** GET /api/mobile/v1/projects/:id → the project's document, migrated to the current
 *  version, ready for TimelineComposition (the same engine the desktop
 *  preview and the export render). */
export interface MobileProjectDetail {
  project: MobileProject;
  doc: ProjectDoc;
  /** The sequence to play: the document's active one. */
  timelineId: string;
  /** Thumbnail strips for that sequence's video clips, keyed by the clip's `src`. */
  filmstrips: Record<string, MobileFilmstrip>;
  /** For that sequence's audio clips, keyed by the clip's `src`: the URL of the
   *  source's peaks (MobilePeaks), the desktop timeline's cached waveform. */
  waveforms: Record<string, string>;
  /** The review comments, as the desktop's Comments panel stores them (every sequence's; `anchor.timelineId` says whose).
   *  The verdict is `project.reviewStatus`. */
  comments: ReviewComment[];
}

/** GET /api/mobile/v1/projects/:id/agent → the editor's built-in agent on this
 *  project, read-only. Its prompts start in the desktop editor and its
 *  proposals are built and applied in the open desktop tab (mobile/CLAUDE.md,
 *  Agent), so the phone only shows what it did and what waits there. */
export interface MobileAgentStatus {
  /** The built-in agent's latest runs, newest first (at most 5). MCP clients' edit sessions (occ_sync, the phone) aren't listed. */
  runs: MobileAgentRun[];
  /** An MCP client's edit (the built-in agent's Claude Code backend is one) waiting to be applied or rejected in the
   *  desktop editor, or null. A proposal of the other backends shows as its run's `waiting_approval`. */
  pending: MobileAgentPending | null;
}

export interface MobileAgentRun {
  runId: string;
  status: AgentRunStatus;
  /** Still going (running, or waiting for approval or an answer) and its owner's lease hasn't lapsed: the sheet keeps refreshing. */
  active: boolean;
  /** The start of the prompt. */
  prompt: string;
  /** The agent's closing message, when it finished with one. */
  summary: string | null;
  /** Epoch ms. */
  updatedAt: number;
}

export interface MobileAgentPending {
  /** Who proposed it: the client name its edit session began with (begin_edit_session's `clientName`). */
  client: string;
  title: string | null;
  /** Tool calls in the proposal. */
  changes: number;
  /** Epoch ms. */
  createdAt: number;
}

/** The phone's export presets: H.264 MP4 at the shorter side's 1080 or 720 px, at the sequence's own frame rate. */
export type MobileExportPresetId = 'reel' | 'draft';

/** GET /api/mobile/v1/projects/:id/export → what the export sheet shows.
 *  POST it `{ preset, updatedAt }` (MobileExportRequest) to export the saved
 *  project through the desktop's server render (POST /export/job's
 *  `startExportJob`): 409 with the fresh `detail` when the project was saved
 *  since the phone loaded it, 409 while the last export is still going, 422
 *  when the renderer refuses the request. DELETE it to stop that export.
 *  This is a preview export: the reel's master comes from clonkwork's
 *  `occ_sync.py render`, which adds a loudness and colour pass. */
export interface MobileExportState {
  presets: MobileExportPreset[];
  /** The project's latest export from the phone, while the server still has it (about an hour), or null. */
  job: MobileExportJob | null;
}
export interface MobileExportPreset {
  id: MobileExportPresetId;
  /** The output size the server's renderer makes from this sequence's canvas. */
  width: number;
  height: number;
  /** False when the renderer can't scale this canvas to the preset exactly (the export would be refused). */
  available: boolean;
}
export interface MobileExportJob {
  preset: MobileExportPresetId;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  /** 0..100. */
  progress: number;
  /** The renderer's step while running: preparing, rendering or finalizing. */
  phase: string | null;
  /** Epoch ms. */
  startedAt: number;
  /** The project's `updatedAt` when it was exported, so the sheet can say it has changed since. */
  projectUpdatedAt: number;
  /** The finished file, served from the editor's media uploads until the server cleans it up (about an hour):
   *  `url` plays it, `downloadUrl` (GET /projects/:id/export/file) saves it as `name` (an attachment, which iOS saves rather than plays). */
  file: { url: string; downloadUrl: string; name: string; width: number | null; height: number | null; sizeBytes: number | null } | null;
  /** Why it failed or stopped. */
  error: string | null;
}
export interface MobileExportRequest {
  preset: MobileExportPresetId;
  updatedAt: number;
}

/** GET a `waveforms` URL → the whole source's loudness peaks (the desktop's
 *  /api/waveform response, built and cached on first request). */
export interface MobilePeaks {
  /** 0..1, `peaksPerSecond` of them per second of source. */
  peaks: number[];
  peaksPerSecond: number;
}

/** One image of frames sampled evenly across a whole source file (the desktop
 *  timeline's strip, generated and cached on first request). */
export interface MobileFilmstrip {
  url: string;
  /** The source's length in sequence frames, which the strip spans end to end. */
  sourceFrames: number;
}

/** One call of an agent MCP edit tool, with the arguments that tool's schema
 *  takes (assets/agent/openchatcut-tool-schemas.json), minus the edit session,
 *  which the server adds. Only the tools listed here may be called from the
 *  phone; a screen that needs another adds it here. */
export type MobileToolCall =
  | { tool: 'set_item_timing'; args: {
    itemId: string; durationInFrames?: number; trimStartFrames?: number; ripple?: boolean; fadeInSeconds?: number; fadeOutSeconds?: number;
  } }
  /** Clip volume, 0..2 linear (1 = 0 dB); a clip with a volume curve has the whole curve scaled. */
  | { tool: 'edit_item'; args: { updates: Array<{ type: 'audio' | 'video'; itemId: string; volume: number }> } }
  /** A text or motion-graphic clip's height on the canvas: transform.y, in % of the canvas height (0 = centred). */
  | { tool: 'edit_item'; args: { updates: Array<{ type: 'text' | 'motion-graphic'; itemId: string; transform: { y: number } }> } }
  /** A new text clip on a video track (a stable id or a Vn alias), named for the timeline. */
  | { tool: 'edit_item'; args: { adds: Array<{ type: 'text'; text: string; name: string; track: string; fromFrame: number; durationInFrames: number }> } }
  /** Transitions at cuts: a built-in type added at an incoming clip, a transition's
   *  type, length, direction or on/off changed, or a transition removed. */
  | { tool: 'edit_item'; args: {
    adds?: MobileTransitionAdd[]; updates?: MobileTransitionUpdate[]; deletes?: Array<{ type: 'transition'; id: string }>;
  } }
  /** A text clip's words and style fields (merged into its props). */
  | { tool: 'update_item_props'; args: { itemId: string; props: Record<string, string | number | boolean> } }
  /** A track's mute and ducking role: `json` is the JSON of { muted?, role?, audioRouting? } (TrackUpdate). */
  | { tool: 'edit_track'; args: { action: 'update'; trackId: string; json: string } }
  /** A new video track for text, on top: `json` is the JSON of { trackType: 'video', name? }. */
  | { tool: 'edit_track'; args: { action: 'create'; json: string } }
  /** A caption cue's words: `json` is the JSON of { overrides: [{ wordRef | wordIndex, text?, hidden?, forcePageBreak? }] },
   *  display overrides that leave the transcript alone. */
  | { tool: 'edit_captions'; args: { action: 'display_text'; captionTrackId: string; json: string } }
  /** Review (screen 7): a comment at a frame of a sequence, a reply, resolve or reopen, or the verdict (`none` clears it).
   *  A control tool: it runs with no edit session, so it goes alone in its request. */
  | { tool: 'manage_review_comments'; args:
    | { action: 'add'; timelineId: string; frame: number; text: string }
    | { action: 'reply'; commentId: string; text: string }
    | { action: 'resolve'; commentId: string; resolved: boolean }
    | { action: 'set_status'; status: ReviewStatus | 'none' } }
  | { tool: 'split_item'; args: { itemId: string; atFrame: number } }
  | { tool: 'remove_item'; args: { itemId: string; ripple?: boolean } };

/** A built-in transition (`builtin:tr-<type>`) into `incomingItemId` from the clip before it. */
export interface MobileTransitionAdd {
  type: 'transition';
  assetId: string;
  incomingItemId: string;
  durationInFrames: number;
  direction?: TransitionDirection;
  enabled?: boolean;
}

/** A transition's fields to change; `assetId` changes its type to another built-in one. */
export interface MobileTransitionUpdate {
  type: 'transition';
  id: string;
  assetId?: string;
  durationInFrames?: number;
  direction?: TransitionDirection;
  enabled?: boolean;
}

/** POST /api/mobile/v1/projects/:id/edit: the calls run in order in one MCP
 *  edit session, so they all apply or none do (a manage_review_comments call
 *  goes alone, without one). `label` names the step in the
 *  editor's history. `updatedAt` is the project's `updatedAt` as the phone last
 *  saw it: if the project has been saved since, the edit is refused (409, with
 *  the fresh `detail`), so a stale screen can't undo an edit it never saw. */
export interface MobileEditRequest {
  calls: MobileToolCall[];
  updatedAt: number;
  label?: string;
}

/** The edit's response: the project as it is after the edit (the detail route's shape). */
export interface MobileEditResult {
  detail: MobileProjectDetail;
}

/** Every error response body. A refused edit also carries the project as it now is. */
export interface MobileApiError {
  error: string;
  detail?: MobileProjectDetail;
}
