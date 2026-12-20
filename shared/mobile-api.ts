// The HTTP contract between the server and the phone UI in mobile/.
// Types only: mobile/ may `import type` this file and nothing else outside
// mobile/ (scripts/mobile-boundary.verify.mjs enforces it). Change a shape here
// and both sides fail to typecheck until they agree.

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
}

/** Every error response body. */
export interface MobileApiError {
  error: string;
}
