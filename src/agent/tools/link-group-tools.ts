// manage_link_group: link / sync-lock / unlink timeline items. Pure state edits with
// no media, audio or GL dependency, so the offline (tab-less) MCP executor runs it
// against the session draft like any other draft edit; multicam-tools.ts delegates here.
import type { AgentContext } from '../context';
import { setLinkGroup, unlinkItems } from '../../../composition/editor/linkGroups';
import type { TimelineState } from '../../../composition/editor/types';

type Args = Record<string, unknown>;

let fallbackId = 0;
const makeId = (): string => globalThis.crypto?.randomUUID?.()
  ?? `timeline_group_${Date.now().toString(36)}_${fallbackId++}`;

function resolveItemIds(state: TimelineState, rawIds: readonly string[]): { ids: string[] } | { error: string } {
  const ids: string[] = [];
  for (const id of rawIds) {
    const hit = state.items.find((item) => item.id === id || item.id.startsWith(id));
    if (!hit) return { error: `item not found: ${id}` };
    if (!ids.includes(hit.id)) ids.push(hit.id);
  }
  return { ids };
}

export function execManageLinkGroup(args: Args, ctx: Pick<AgentContext, 'getState' | 'commands'>): unknown {
  const state = ctx.getState();
  const rawIds = Array.isArray(args.itemIds) ? args.itemIds.map(String) : [];
  const resolved = resolveItemIds(state, rawIds);
  if ('error' in resolved) return resolved;
  const action = String(args.action ?? '');
  if (action === 'unlink') {
    if (!resolved.ids.length) return { error: 'unlink needs at least 1 item' };
    const next = unlinkItems(state, resolved.ids);
    if (next !== state) ctx.commands.applyState(next);
    return { ok: true, changed: next !== state, itemIds: resolved.ids };
  }
  const mode = action === 'link' ? 'linked' : action === 'sync_lock' ? 'sync-lock' : null;
  if (!mode) return { error: 'action must be link|sync_lock|unlink' };
  if (resolved.ids.length < 2) return { error: `${action} needs at least 2 items` };
  const anchorRef = String(args.anchorItemId ?? '');
  const anchor = anchorRef
    ? resolved.ids.find((id) => id === anchorRef || id.startsWith(anchorRef))
    : resolved.ids[0];
  if (!anchor) return { error: 'anchorItemId must be included in itemIds' };
  const groupId = makeId();
  const next = setLinkGroup(state, { id: groupId, itemIds: resolved.ids, anchorItemId: anchor, mode });
  if (next !== state) ctx.commands.applyState(next);
  return { ok: true, changed: next !== state, groupId, mode, anchorItemId: anchor, itemIds: resolved.ids };
}
