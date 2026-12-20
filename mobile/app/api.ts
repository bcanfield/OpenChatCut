// The phone app's only way to the server: typed fetches against the routes in
// shared/mobile-api.ts. Same origin as the editor, so no token or CORS.
import type {
  MobileEditRequest, MobileEditResult, MobileFilmstrip, MobileProject, MobileProjectDetail, MobileProjectList, MobileToolCall,
} from '../../shared/mobile-api.ts';

export type { MobileFilmstrip, MobileProject, MobileProjectDetail, MobileToolCall };

export const API = '/api/mobile/v1';

/** A response the server refused; `status` is its HTTP status. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function getJson<T>(path: string, signal?: AbortSignal, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, { signal, ...init, headers: { accept: 'application/json', ...init?.headers } });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(res.status, body?.error ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export async function fetchProjects(signal?: AbortSignal): Promise<MobileProject[]> {
  return (await getJson<MobileProjectList>('/projects', signal)).projects;
}

export async function fetchProject(id: string, signal?: AbortSignal): Promise<MobileProjectDetail> {
  return getJson<MobileProjectDetail>(`/projects/${encodeURIComponent(id)}`, signal);
}


/** Runs agent MCP edit tools on the project (one edit session: all apply or none)
 *  and returns the project as it is afterwards. The server holds the MCP token. */
export async function editProject(id: string, edit: MobileEditRequest): Promise<MobileProjectDetail> {
  const result = await getJson<MobileEditResult>(`/projects/${encodeURIComponent(id)}/edit`, undefined, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(edit),
  });
  return result.detail;
}
