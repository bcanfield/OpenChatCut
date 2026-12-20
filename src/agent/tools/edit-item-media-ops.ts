import type { MediaAsset, TimelineItem, TimelineState } from '../../../composition/editor/types';
import { rejectUnknownFields } from './edit-item-fields';

type OpResult = Record<string, unknown>;

const finiteNum = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

const MEDIA_OP_UPDATE_KEYS: Record<string, true> = {
  type: true,
  itemId: true,
  id: true,
  operation: true,
  src: true,
  name: true,
  durationInFrames: true,
  width: true,
  height: true,
  sourceFilename: true,
};

function findItem(items: TimelineItem[], id: unknown): TimelineItem | null {
  const q = String(id ?? '');
  if (!q) return null;
  return items.find((it) => it.id === q || it.id.startsWith(q)) ?? null;
}

/** Clip-level replace_media (bake shell) or relink_media (file-backed only). */
export function validateMediaSourceUpdate(state: TimelineState, entry: Record<string, unknown>): OpResult {
  const op = String(entry.operation ?? '');
  if (op !== 'replace_media' && op !== 'relink_media') {
    return {
      ok: false,
      error: `update operation not supported: ${op}`,
      code: 'unknown-operation',
      supported: ['slip', 'replace_media', 'relink_media'],
    };
  }
  const unknown = rejectUnknownFields(entry, MEDIA_OP_UPDATE_KEYS);
  if (unknown) return { error: unknown, code: 'unknown-field' };
  const itemRef = entry.itemId ?? entry.id;
  const item = findItem(state.items, itemRef);
  if (!item) {
    return { ok: false, error: `item not found: ${String(itemRef ?? '')}`, code: 'unknown-item' };
  }
  const src = String(entry.src ?? '').trim();
  if (!src) return { error: `${op} requires src (replacement media path or URL)` };
  if (src.startsWith('blob:') || src.startsWith('file:')) {
    return { error: 'src must be a project media path or https URL, not a blob:/file: URL' };
  }
  if (op === 'replace_media') {
    return {
      ok: true,
      plan: 'replaceMedia',
      kind: item.kind,
      itemId: item.id,
      src,
      note: 'Replaces the clip with a video shell at the same track/start/duration (MG/text bake path); effects/transform are dropped.',
    };
  }
  if (item.kind === 'motion-graphic' || item.kind === 'text' || item.kind === 'solid') {
    return { error: 'relink_media is for file-backed clips (video/audio/image/gif/svg); use replace_media to bake MG/text into video' };
  }
  const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : undefined;
  const sourceFilename = typeof entry.sourceFilename === 'string' && entry.sourceFilename.trim()
    ? entry.sourceFilename.trim()
    : undefined;
  const durationInFrames = finiteNum(entry.durationInFrames);
  const width = finiteNum(entry.width);
  const height = finiteNum(entry.height);
  return {
    ok: true,
    plan: 'relinkMedia',
    kind: item.kind,
    itemId: item.id,
    src,
    ...(name ? { name } : {}),
    ...(sourceFilename ? { sourceFilename } : {}),
    ...(durationInFrames !== undefined && durationInFrames > 0 ? { durationInFrames: Math.round(durationInFrames) } : {}),
    ...(width !== undefined && width > 0 ? { width: Math.round(width) } : {}),
    ...(height !== undefined && height > 0 ? { height: Math.round(height) } : {}),
    note: 'Clip-only relink: detaches former pool master (sourceAssetId cleared). Prefer manage_media_pool relink_asset to update pool + all linked clips.',
  };
}

/** voiceIsolation update: re-attach an isolated-voice audio asset the clip already had
 * (read_project items[].voiceIsolation), or null to clear it. Running isolation itself
 * stays with isolate_voice; this only restores the result. */
export function validateVoiceIsolationUpdate(
  item: TimelineItem,
  raw: unknown,
  assets: readonly MediaAsset[],
): { voiceIsolation: { src: string; strength: number } | null } | { error: string } {
  if (item.kind !== 'audio' && item.kind !== 'video') {
    return { error: `voiceIsolation only applies to audio/video clips (got ${item.kind})` };
  }
  if (raw === null) return { voiceIsolation: null };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'voiceIsolation must be {denoisedAssetId, strength?} or null' };
  }
  const { denoisedAssetId, strength } = raw as Record<string, unknown>;
  const asset = typeof denoisedAssetId === 'string'
    ? assets.find((candidate) => candidate.id === denoisedAssetId)
    : undefined;
  if (!asset || asset.kind !== 'audio' || !asset.src) {
    return { error: `voiceIsolation.denoisedAssetId must be an audio pool asset id (got ${String(denoisedAssetId)})` };
  }
  const level = strength === undefined || strength === null ? 100 : finiteNum(strength);
  if (level === undefined || level < 0 || level > 100) return { error: 'voiceIsolation.strength must be 0..100' };
  return { voiceIsolation: { src: asset.src, strength: Math.round(level) } };
}
