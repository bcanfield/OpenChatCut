// The phone's write path. POST /api/mobile/v1/projects/:id/edit carries agent
// MCP tool calls (shared/mobile-api.ts MobileToolCall), and this module runs
// them as an MCP client of this same server's /api/external-mcp/mcp, the way
// occ_sync.py and every agent do: target_project, begin_edit_session (auto
// approval), the calls, review_edit_session. So a phone edit gets the agents'
// binding (the open desktop tab when there is one, else the offline runtime),
// their ownership and stale-revision checks, sync-lock handling and history,
// with no write logic of its own. The MCP token stays on the server. Review
// comments and the verdict (manage_review_comments) aren't part of the project
// document, so that tool runs alone, without an edit session.
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { MobileEditRequest, MobileToolCall } from '../../shared/mobile-api.ts';
import { REVIEW_STATUSES } from '../../shared/review-status.ts';
import { AUDIO_TRANSITION_ORDER, TRANSITION_ORDER } from '../../src/editor/transitionTypes.ts';

/** The tools the phone may call, kept equal to MobileToolCall's by the type below. */
const EDIT_TOOLS: Record<MobileToolCall['tool'], true> = {
  set_item_timing: true,
  split_item: true,
  remove_item: true,
  edit_item: true,
  edit_track: true,
  update_item_props: true,
  edit_captions: true,
  manage_review_comments: true,
};
/** The review tool: a control tool, run without an edit session (runMobileEdit). */
const REVIEW_TOOL = 'manage_review_comments';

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
  if (request.calls.length > 1 && request.calls.some((call) => call?.tool === REVIEW_TOOL)) {
    throw new MobileEditError(`${REVIEW_TOOL} goes alone in its request`);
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

const text = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;
/** A comment's or reply's words: the desktop model's limit (src/review/reviewModel.ts MAX_TEXT_LENGTH), checked here so it's refused in English. */
const words = (value: unknown): boolean => text(value) && (value as string).trim().length <= 4000;
const num = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value);
/** A text clip's style fields the phone's presets set (captions.ts TEXT_STYLES). */
const STYLE_PROPS: Record<string, 'number' | 'boolean'> = { fontSize: 'number', fontWeight: 'number', bgEnabled: 'boolean' };
/** The props that hold a clip's words: the keys the desktop's on-canvas editor looks for
 *  (src/components/preview/previewTextEdit.ts TEXT_KEYS, which isn't exported). */
const WORD_PROPS = new Set(['text', 'title', 'caption', 'quoteText', 'nameText', 'titleText', 'line1Text', 'keyword', 'subText', 'subtitle', 'content', 'label']);
/** A display_text override: one word, named by ref or index, and what to show. */
const wordOverride = (entry: unknown): boolean => only(entry, 'wordRef', 'wordIndex', 'text', 'hidden', 'forcePageBreak')
  && (text(entry.wordRef) || (Number.isInteger(entry.wordIndex) && (entry.wordIndex as number) >= 0))
  && (entry.text === undefined || typeof entry.text === 'string')
  && (entry.hidden === undefined || typeof entry.hidden === 'boolean')
  && (entry.forcePageBreak === undefined || typeof entry.forcePageBreak === 'boolean');

const REVIEW_VERDICTS = new Set<string>([...REVIEW_STATUSES, 'none']);
const DIRECTIONS = new Set(['left', 'right', 'up', 'down']);
/** The built-in types' library ids. Not a custom shader: it needs its GLSL (customFrag), which the phone never writes. */
const BUILTIN_TRANSITIONS = new Set([...TRANSITION_ORDER, ...AUDIO_TRANSITION_ORDER].map((type) => `builtin:tr-${type}`));
/** A transition's optional fields, as the phone sends them. */
const transitionFields = (entry: Args): boolean =>
  (entry.assetId === undefined || BUILTIN_TRANSITIONS.has(entry.assetId as string))
  && (entry.durationInFrames === undefined || (Number.isInteger(entry.durationInFrames) && (entry.durationInFrames as number) >= 2))
  && (entry.direction === undefined || DIRECTIONS.has(entry.direction as string))
  && (entry.enabled === undefined || typeof entry.enabled === 'boolean');
const transitionAdd = (add: unknown): boolean => only(add, 'type', 'assetId', 'incomingItemId', 'durationInFrames', 'direction', 'enabled')
  && add.type === 'transition' && text(add.assetId) && text(add.incomingItemId) && add.durationInFrames !== undefined && transitionFields(add);
const transitionUpdate = (update: unknown): boolean => only(update, 'type', 'id', 'assetId', 'durationInFrames', 'direction', 'enabled')
  && update.type === 'transition' && text(update.id) && Object.keys(update).length > 2 /* a field besides type and id */ && transitionFields(update);
const transitionDelete = (entry: unknown): boolean => only(entry, 'type', 'id') && entry.type === 'transition' && text(entry.id);
/** edit_item's transition lists: at least one, every entry a transition. */
const transitionEdit = (args: Args): boolean => only(args, 'adds', 'updates', 'deletes')
  && Object.keys(args).length > 0
  && (args.adds === undefined || listOf(args.adds, transitionAdd))
  && (args.updates === undefined || listOf(args.updates, transitionUpdate))
  && (args.deletes === undefined || listOf(args.deletes, transitionDelete));

/** Each multi-purpose tool, narrowed to what the phone's screens send (MobileToolCall); a refusal says why. */
const ARG_CHECKS: Partial<Record<MobileToolCall['tool'], (args: Args) => string | null>> = {
  // A clip's volume or height, a new text clip, or transitions: no clip deletes, swaps or other fields.
  edit_item: (args) => {
    const updates = only(args, 'updates') && listOf(args.updates, (update) => isObject(update) && text(update.itemId) && (
      (only(update, 'type', 'itemId', 'volume') && (update.type === 'audio' || update.type === 'video') && num(update.volume))
      || (only(update, 'type', 'itemId', 'transform') && (update.type === 'text' || update.type === 'motion-graphic')
        && only(update.transform, 'y') && num(update.transform.y))));
    const adds = only(args, 'adds') && listOf(args.adds, (add) =>
      only(add, 'type', 'text', 'name', 'track', 'fromFrame', 'durationInFrames') && add.type === 'text' && text(add.text)
      && (add.name === undefined || typeof add.name === 'string') && text(add.track) && num(add.fromFrame) && num(add.durationInFrames));
    return updates || adds || transitionEdit(args) ? null : 'edit_item is open to the phone for clip volume, text height, new text and transitions only';
  },
  // A clip's words and its style preset's fields, nothing else of its props.
  update_item_props: (args) => only(args, 'itemId', 'props') && text(args.itemId) && isObject(args.props)
    && Object.keys(args.props).length > 0
    && Object.entries(args.props).every(([key, value]) => (WORD_PROPS.has(key) && typeof value === 'string') || typeof value === STYLE_PROPS[key])
    ? null : 'update_item_props is open to the phone for a clip\'s words and text style only',
  // Tracks get mute and ducking, or a text track is added; never deleted, reordered, renamed or locked.
  edit_track: (args) => {
    const json = jsonOf(args.json);
    const update = only(args, 'action', 'trackId', 'json') && args.action === 'update' && text(args.trackId)
      && only(json, 'muted', 'role', 'audioRouting') && Object.keys(json).length > 0;
    const create = only(args, 'action', 'json') && args.action === 'create' && only(json, 'trackType', 'name') && json.trackType === 'video';
    return update || create ? null : 'edit_track is open to the phone for mute and ducking, or to add a video track';
  },
  // Caption words only: display overrides of named words, never clearing them all, the style, sources or language.
  edit_captions: (args) => {
    const json = jsonOf(args.json);
    return only(args, 'action', 'captionTrackId', 'json') && args.action === 'display_text' && text(args.captionTrackId)
      && only(json, 'overrides') && listOf(json.overrides, wordOverride)
      ? null : 'edit_captions is open to the phone for display_text word overrides only';
  },
  // Review: add a comment at a frame, reply, resolve or reopen, set or clear the verdict.
  manage_review_comments: (args) => (
    (only(args, 'action', 'timelineId', 'frame', 'text') && args.action === 'add' && text(args.timelineId)
      && Number.isInteger(args.frame) && (args.frame as number) >= 0 && words(args.text))
    || (only(args, 'action', 'commentId', 'text') && args.action === 'reply' && text(args.commentId) && words(args.text))
    || (only(args, 'action', 'commentId', 'resolved') && args.action === 'resolve' && text(args.commentId) && typeof args.resolved === 'boolean')
    || (only(args, 'action', 'status') && args.action === 'set_status' && REVIEW_VERDICTS.has(args.status as string))
  ) ? null : 'manage_review_comments is open to the phone to add, reply to and resolve comments and set the verdict only',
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
    // Review comments and the verdict live beside the project, not in it: no edit session.
    if (request.calls[0]?.tool === REVIEW_TOOL) {
      await call(REVIEW_TOOL, request.calls[0].args);
      return;
    }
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
