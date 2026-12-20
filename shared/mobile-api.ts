// The HTTP contract between the server and the phone UI in mobile/. Types only.
// Change a shape here and both sides fail to typecheck until they agree.
import type { ProjectDoc } from '../src/editor/types.ts';
import type { ReviewStatus } from './review-status.ts';

export type { ReviewStatus };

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
}

/** One image of frames sampled evenly across a whole source file (the desktop
 *  timeline's strip, generated and cached on first request). */
export interface MobileFilmstrip {
  url: string;
  /** The source's length in sequence frames, which the strip spans end to end. */
  sourceFrames: number;
}

/** Every error response body. */
export interface MobileApiError {
  error: string;
}
