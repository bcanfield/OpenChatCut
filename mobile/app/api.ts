// The phone app's only way to the server: typed fetches against the routes in
// shared/mobile-api.ts. Same origin as the editor, so no token or CORS.
import type {
  MobileAgentRun, MobileAgentStatus, MobileApiError, MobileEditRequest, MobileEditResult, MobileExportJob, MobileExportPreset, MobileExportPresetId,
  MobileExportRequest, MobileExportState, MobileFilmstrip, MobilePeaks, MobileProject, MobileProjectDetail, MobileProjectList,
  MobileToolCall, MobileTransitionAdd, MobileTransitionUpdate, ReviewComment, ReviewStatus,
} from '../../shared/mobile-api.ts';

export type {
  MobileAgentRun, MobileAgentStatus, MobileExportJob, MobileExportPreset, MobileExportPresetId, MobileExportState, MobileFilmstrip, MobilePeaks, MobileProject,
  MobileProjectDetail, MobileToolCall, MobileTransitionAdd, MobileTransitionUpdate, ReviewComment, ReviewStatus,
};

export const API = '/api/mobile/v1';

/** A response the server refused; `status` is its HTTP status. A refused
 *  edit carries the project as it now is in `detail`. */
export class ApiError extends Error {
  readonly status: number;
  readonly detail: MobileProjectDetail | undefined;
  constructor(status: number, message: string, detail?: MobileProjectDetail) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

async function requestJson<T>(url: string, signal?: AbortSignal, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { signal, ...init, headers: { accept: 'application/json', ...init?.headers } });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as Partial<MobileApiError> | null;
    throw new ApiError(res.status, body?.error ?? `HTTP ${res.status}`, body?.detail);
  }
  return (await res.json()) as T;
}

export async function fetchProjects(signal?: AbortSignal): Promise<MobileProject[]> {
  return (await requestJson<MobileProjectList>(`${API}/projects`, signal)).projects;
}

export async function fetchProject(id: string, signal?: AbortSignal): Promise<MobileProjectDetail> {
  return requestJson<MobileProjectDetail>(`${API}/projects/${encodeURIComponent(id)}`, signal);
}

/** The editor's built-in agent on the project: its latest runs and a proposal waiting in the desktop editor (read-only). */
export async function fetchAgent(id: string, signal?: AbortSignal): Promise<MobileAgentStatus> {
  return requestJson<MobileAgentStatus>(`${API}/projects/${encodeURIComponent(id)}/agent`, signal);
}

/** Runs agent MCP edit tools on the project (one edit session: all apply or none)
 *  and returns the project as it is afterwards. The server holds the MCP token.
 *  `edit.updatedAt` is the project's as this screen loaded it: a 409 ApiError
 *  with the fresh `detail` says it has changed since, or the editor refused the edit. */
export async function editProject(id: string, edit: MobileEditRequest): Promise<MobileProjectDetail> {
  const result = await requestJson<MobileEditResult>(`${API}/projects/${encodeURIComponent(id)}/edit`, undefined, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(edit),
  });
  return result.detail;
}

const exportUrl = (id: string) => `${API}/projects/${encodeURIComponent(id)}/export`;

/** The export presets and the project's latest export from the phone. */
export async function fetchExport(id: string, signal?: AbortSignal): Promise<MobileExportState> {
  return requestJson<MobileExportState>(exportUrl(id), signal);
}

/** Starts a preview export of the saved project (the desktop's server render).
 *  `request.updatedAt` is the project's as this screen loaded it: a 409 ApiError
 *  with the fresh `detail` says it has changed since. */
export async function startExport(id: string, request: MobileExportRequest): Promise<MobileExportState> {
  return requestJson<MobileExportState>(exportUrl(id), undefined, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
}

/** Stops the project's export if it's going, and forgets it. */
export async function stopExport(id: string): Promise<MobileExportState> {
  return requestJson<MobileExportState>(exportUrl(id), undefined, { method: 'DELETE' });
}

/** A clip source's peaks, from a detail's `waveforms` URL (the desktop's own route). */
export async function fetchPeaks(url: string): Promise<MobilePeaks> {
  return requestJson<MobilePeaks>(url);
}
