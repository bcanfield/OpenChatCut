import { timelineItemAssetId } from '../../../composition/editor/mediaAssetUsage';
import { timelineFramesToSourceFrames } from '../../../composition/editor/sourceLimit';
import type { MediaAsset, TimelineItem, TimelineState, TrackId, TransitionItem } from '../../../composition/editor/types';
import { captionsOnTrack, timelineTrackIds, trackAlias, trackKind } from '../../../composition/editor/types';

function mediaLink(item: TimelineItem, assets: readonly MediaAsset[]) {
  const resolvedSourceAssetId = timelineItemAssetId(item, assets) ?? null;
  const sourceCandidates = item.src ? assets.filter((asset) => asset.src === item.src) : [];
  const linkStatus = resolvedSourceAssetId
    ? 'linked'
    : sourceCandidates.length > 1
      ? 'ambiguous'
      : item.src || item.sourceAssetId || item.templateId
        ? 'missing'
        : 'not_applicable';
  return {
    sourceAssetId: item.sourceAssetId ?? null,
    resolvedSourceAssetId,
    linkStatus,
  };
}

/** Minimal shared item state for read_project and read_timeline. */
export function projectTimelineItem(
  item: TimelineItem,
  state: TimelineState,
  assets: readonly MediaAsset[],
) {
  const hasSourceWindow = item.kind === 'video' || item.kind === 'audio';
  const sourceStartFrame = hasSourceWindow ? item.srcInFrame ?? 0 : null;
  const sourceDurationInFrames = hasSourceWindow
    ? Math.round(timelineFramesToSourceFrames(item, item.durationInFrames))
    : null;
  return {
    id: item.id,
    trackId: item.track,
    track: trackAlias(state, item.track),
    name: item.name,
    kind: item.kind,
    startFrame: item.startFrame,
    durationInFrames: item.durationInFrames,
    srcInFrame: item.srcInFrame ?? null,
    sourceStartFrame,
    sourceDurationInFrames,
    sourceEndFrameExclusive: sourceStartFrame === null || sourceDurationInFrames === null
      ? null
      : sourceStartFrame + sourceDurationInFrames,
    src: item.src ?? null,
    ...mediaLink(item, assets),
    keyframes: item.keyframes ?? null,
    transform: item.transform ?? null,
    filters: item.filters ?? null,
    volume: item.volume ?? null,
    fadeInFrames: item.fadeInFrames ?? null,
    fadeOutFrames: item.fadeOutFrames ?? null,
    playbackRate: item.playbackRate ?? 1,
    linkGroups: (state.linkGroups ?? [])
      .filter((group) => group.itemIds.includes(item.id))
      .map((group) => ({ id: group.id, mode: group.mode, anchorItemId: group.anchorItemId })),
  };
}

/** Track flags for read_project and read_timeline. `order` is the value edit_track update takes. */
export function projectTimelineTrack(state: TimelineState, id: TrackId) {
  const kind = trackKind(state, id);
  const alias = trackAlias(state, id);
  const config = state.tracks?.[id] ?? {};
  return {
    id,
    alias,
    trackType: kind,
    order: Math.max(0, Number(alias.slice(1)) - 1),
    name: config.name,
    locked: config.locked ?? false,
    hidden: kind === 'caption' ? !captionsOnTrack(state, id)?.enabled : config.hidden ?? false,
    muted: config.muted ?? false,
    collapsed: config.collapsed ?? false,
  };
}

export function projectTimelineTracks(state: TimelineState) {
  return timelineTrackIds(state).map((id) => projectTimelineTrack(state, id));
}

/** Every owner-editable transition field, so a reader can rebuild it with edit_item. */
export function projectTransition(transition: TransitionItem) {
  return {
    id: transition.id,
    type: transition.type,
    assetId: `builtin:tr-${transition.type}`,
    durationInFrames: transition.durationInFrames,
    outgoingItemId: transition.outgoingItemId,
    incomingItemId: transition.incomingItemId,
    trackId: transition.trackId,
    enabled: transition.enabled !== false,
    direction: transition.direction ?? null,
    customLabel: transition.customLabel ?? null,
    customFrag: transition.customFrag ?? null,
    customUniforms: transition.customUniforms ?? null,
  };
}

export function projectLinkGroups(state: TimelineState) {
  return (state.linkGroups ?? []).map((group) => ({
    id: group.id,
    mode: group.mode,
    anchorItemId: group.anchorItemId,
    itemIds: group.itemIds,
  }));
}
