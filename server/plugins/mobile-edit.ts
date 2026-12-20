// The phone's write path. POST /api/mobile/v1/projects/:id/edit carries agent
// MCP tool calls (shared/mobile-api.ts MobileToolCall), and this module runs
// them as an MCP client of this same server's /api/external-mcp/mcp, the way
// occ_sync.py and every agent do: target_project, begin_edit_session (auto
// approval), the calls, review_edit_session. So a phone edit gets the agents'
// binding (the open desktop tab when there is one, else the offline runtime),
// their ownership and stale-revision checks, sync-lock handling and history,
// with no write logic of its own. The MCP token stays on the server.
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { MobileEditRequest, MobileToolCall } from '../../shared/mobile-api.ts';

/** The tools the phone may call, kept equal to MobileToolCall's by the type below. */
const EDIT_TOOLS: Record<MobileToolCall['tool'], true> = {
  set_item_timing: true,
  split_item: true,
  remove_item: true,
  edit_item: true,
  edit_track: true,
  update_item_props: true,
  edit_captions: true,
};

const CLIENT_NAME = 'openchatcut-mobile';
const MAX_CALLS = 20;

/** Where and how to reach the MCP endpoint. */
export interface McpEndpoint {
  url: URL;
  token: string;
}

/** An edit the server refused or that changed nothing; `message` is for the owner. */
export class MobileEditError extends Error {}

/** The request body as calls to run, or a MobileEditError saying what is wrong with it. */
export function parseEditRequest(body: unknown): MobileEditRequest {
  const request = body as Partial<MobileEditRequest> | null;
  if (!request || typeof request !== 'object' || !Array.isArray(request.calls)
    || request.calls.length === 0 || request.calls.length > MAX_CALLS) {
    throw new MobileEditError(`calls must be a list of 1 to ${MAX_CALLS} tool calls`);
  }
  for (const call of request.calls as unknown[]) {
    const { tool, args } = (call ?? {}) as { tool?: unknown; args?: unknown };
    if (typeof tool !== 'string' || !Object.hasOwn(EDIT_TOOLS, tool)) {
      throw new MobileEditError(`tool ${String(tool)} is not open to the phone`);
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new MobileEditError(`${tool} needs an args object`);
    if ('editSessionId' in args || 'editorProjectId' in args) throw new MobileEditError('the server sets the edit session');
    const refusal = ARG_CHECKS[tool as keyof typeof ARG_CHECKS]?.(args as Record<string, unknown>);
    if (refusal) throw new MobileEditError(refusal);
  }
  if (typeof request.updatedAt !== 'number') throw new MobileEditError('updatedAt is required');
  const label = typeof request.label === 'string' ? request.label.slice(0, 120) : undefined;
  return { calls: request.calls, updatedAt: request.updatedAt, ...(label ? { label } : {}) };
}

type Args = Record<string, unknown>;
const isObject = (value: unknown): value is Args => !!value && typeof value === 'object' && !Array.isArray(value);
/** `value` is an object holding no keys but `allowed`. */
const only = (value: unknown, ...allowed: string[]): value is Args =>
  isObject(value) && Object.keys(value).every((key) => allowed.includes(key));
/** A non-empty list whose every entry passes `check`. */
const listOf = (value: unknown, check: (entry: unknown) => boolean): boolean =>
  Array.isArray(value) && value.length > 0 && value.every(check);
const jsonOf = (value: unknown): unknown => {
  try { return typeof value === 'string' ? JSON.parse(value) : undefined; } catch { return undefined; }
};

/** Each multi-purpose tool, narrowed to what the phone's screens send (MobileToolCall); a refusal says why. */
const ARG_CHECKS: Partial<Record<MobileToolCall['tool'], (args: Args) => string | null>> = {
  // A clip's volume or height, or a new text clip: no deletes, swaps or other fields.
  edit_item: (args) => {
    const updates = only(args, 'updates') && listOf(args.updates, (update) =>
      (only(update, 'type', 'itemId', 'volume') && typeof update.volume === 'number')
      || (only(update, 'type', 'itemId', 'transform') && only(update.transform, 'y') && typeof update.transform.y === 'number'));
    const adds = only(args, 'adds') && listOf(args.adds, (add) =>
      only(add, 'type', 'text', 'name', 'track', 'fromFrame', 'durationInFrames') && add.type === 'text' && typeof add.text === 'string'
      && typeof add.track === 'string' && typeof add.fromFrame === 'number' && typeof add.durationInFrames === 'number');
    return updates || adds ? null : 'edit_item is open to the phone for clip volume, text height and new text only';
  },
  update_item_props: (args) => only(args, 'itemId', 'props') && isObject(args.props)
    && Object.values(args.props).every((value) => ['string', 'number', 'boolean'].includes(typeof value))
    ? null : 'update_item_props takes an itemId and props of plain values',
  // Tracks are updated (mute, ducking) or a text track added, never deleted or reordered.
  edit_track: (args) => args.action === 'update'
    || (args.action === 'create' && only(jsonOf(args.json), 'trackType', 'name') && (jsonOf(args.json) as Args).trackType === 'video')
    ? null : 'edit_track is open to the phone to update a track or add a video track',
  // Caption words only: display overrides, never the style, sources or language.
  edit_captions: (args) => args.action === 'display_text' ? null : 'edit_captions is open to the phone for display_text only',
};

/** The loopback URL of a listening server's MCP endpoint. */
export function mcpUrlFor(address: AddressInfo | string | null | undefined): URL | null {
  if (!address || typeof address === 'string') return null;
  const wildcard = address.address === '0.0.0.0' || address.address === '::';
  const host = wildcard ? '127.0.0.1' : address.family === 'IPv6' ? `[${address.address}]` : address.address;
  return new URL(`http://${host}:${address.port}/api/external-mcp/mcp`);
}

interface ToolResult {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content?: unknown;
}

/** A tool's result, or a MobileEditError with its message when the tool failed. */
function resultOf(name: string, result: ToolResult): Record<string, unknown> {
  const body = result.structuredContent ?? {};
  // Some tools answer ok: false with a list of errors (edit_captions display_text, for a stale word).
  if (result.isError || body.ok === false || (typeof body.error === 'string' && body.ok !== true)) {
    const message = body.message ?? body.error ?? (Array.isArray(body.errors) ? body.errors.join('; ') : 'failed');
    throw new MobileEditError(`${name}: ${String(message)}`);
  }
  return body;
}

/** Runs the calls on the project in one edit session; all apply, or none. */
export async function runMobileEdit(endpoint: McpEndpoint, projectId: string, request: MobileEditRequest): Promise<void> {
  const client = new Client({ name: CLIENT_NAME, version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(endpoint.url, {
    requestInit: { headers: { Authorization: `Bearer ${endpoint.token}` } },
  });
  const call = async (name: string, args: Record<string, unknown>) =>
    resultOf(name, await client.callTool({ name, arguments: args }) as ToolResult);
  let editSessionId: string | null = null;
  try {
    await client.connect(transport);
    await call('target_project', { projectId });
    const begin = () => call('begin_edit_session', { approvalMode: 'auto', clientName: CLIENT_NAME });
    let session = await begin();
    // An unfinished draft is resumed, not started fresh. A phone edit that died
    // midway left it: drop it, so its calls can't apply with these. Anyone
    // else's is theirs to recover, so wait for it.
    if (session.resumed === true) {
      if (session.clientName !== CLIENT_NAME) {
        throw new MobileEditError(`${String(session.clientName)} has an unfinished edit on this project; try again once it is done.`);
      }
      await call('discard_edit_session', { editSessionId: session.editSessionId });
      session = await begin();
    }
    editSessionId = String(session.editSessionId);
    // A refused edit (a locked track, conflicting sync-lock shifts, a split
    // outside the clip) stages nothing while the tool still answers ok, so
    // each call must stage at least one operation.
    let staged = 0;
    for (const { tool, args } of request.calls) {
      await call(tool, { ...args, editSessionId });
      const count = Number((await call('get_edit_session', { editSessionId })).operationCount);
      if (!(count > staged)) throw new MobileEditError(`Nothing changed: the editor refused ${tool}.`);
      staged = count;
    }
    const review = await call('review_edit_session', { editSessionId, ...(request.label ? { summary: request.label } : {}) });
    if (review.status !== 'applied') throw new MobileEditError(`The edit ended ${String(review.status)}.`);
    editSessionId = null;
  } finally {
    if (editSessionId) await call('discard_edit_session', { editSessionId }).catch(() => undefined);
    await transport.terminateSession().catch(() => undefined);
    await client.close().catch(() => undefined);
  }
}
