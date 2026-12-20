import type {
  ClipEffectValue,
  ReframeKeyframe,
  TimelineItem,
  ZoomEffect,
  ZoomShape,
} from '../../../composition/editor/types';
import { ALL_FX } from '../../../composition/gl/fx/effects';
import { parseZoomLibraryId } from './library-catalog';

export type Args = Record<string, unknown>;
export type OpResult = Record<string, unknown>;

export function findItem(items: TimelineItem[], id: unknown): TimelineItem | null {
  const query = String(id ?? '');
  if (!query) return null;
  return items.find((item) => item.id === query || item.id.startsWith(query)) ?? null;
}

export function cleanOverrides(raw: unknown): Record<string, ClipEffectValue> {
  const clean: Record<string, ClipEffectValue> = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const number = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(number)) clean[key] = number;
    else if (isNumericTuple(value)) clean[key] = value;
  }
  return clean;
}

function isNumericTuple(value: unknown): value is number[] {
  return Array.isArray(value)
    && value.length >= 2
    && value.length <= 4
    && value.every((entry) => typeof entry === 'number' && Number.isFinite(entry));
}

export function zoomFromOverrides(
  shape: ZoomShape,
  overrides: Record<string, ClipEffectValue>,
): ZoomEffect {
  const magnification = typeof overrides.magnification === 'number' ? overrides.magnification : 1.5;
  const focalPointX = typeof overrides.focalPointX === 'number' ? overrides.focalPointX : undefined;
  const focalPointY = typeof overrides.focalPointY === 'number' ? overrides.focalPointY : undefined;
  return {
    shape,
    magnification,
    ...(focalPointX !== undefined ? { focalPointX } : {}),
    ...(focalPointY !== undefined ? { focalPointY } : {}),
  };
}

const ZOOM_ENVELOPE_MAX_POINTS = 120;

export function envelopeFrom(raw: unknown): number[] | undefined {
  const envelope = raw && typeof raw === 'object'
    ? (raw as Record<string, unknown>).envelope
    : undefined;
  if (!Array.isArray(envelope) || envelope.length < 2 || envelope.length > ZOOM_ENVELOPE_MAX_POINTS) return undefined;
  if (!envelope.every((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1.5)) return undefined;
  return envelope as number[];
}

const ZOOM_EXTRA_KEYS = ['easeInFrames', 'easeOutFrames', 'label', 'reframeCurve'] as const;
const REFRAME_MAX_KEYFRAMES = 500;

export function hasZoomExtras(raw: unknown): boolean {
  return !!raw && typeof raw === 'object'
    && ZOOM_EXTRA_KEYS.some((key) => (raw as Record<string, unknown>)[key] !== undefined);
}

function reframeKeyframe(raw: unknown): ReframeKeyframe | null {
  if (!raw || typeof raw !== 'object') return null;
  const { frame, focalPointX, focalPointY, magnification } = raw as Record<string, unknown>;
  const finite = (value: unknown, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
  if (!finite(frame, 0, Number.MAX_SAFE_INTEGER) || !finite(focalPointX, 0, 1) || !finite(focalPointY, 0, 1)
    || !finite(magnification, 0.05, 16)) return null;
  return {
    frame: Math.round(frame as number),
    focalPointX: focalPointX as number,
    focalPointY: focalPointY as number,
    magnification: magnification as number,
  };
}

/** Zoom fields the inspector edits beyond shape/magnification/focal point: ease frames,
 * the reframe keyframe curve and the curve label. null clears label or reframeCurve. */
export function zoomExtrasFrom(raw: unknown): { extras: Partial<ZoomEffect> } | { error: string } {
  const extras: Partial<ZoomEffect> = {};
  if (!raw || typeof raw !== 'object') return { extras };
  const source = raw as Record<string, unknown>;
  for (const key of ['easeInFrames', 'easeOutFrames'] as const) {
    if (source[key] === undefined) continue;
    const value = source[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return { error: `zoom ${key} must be a number ≥ 0` };
    extras[key] = Math.round(value);
  }
  if (source.label !== undefined) {
    if (source.label !== null && typeof source.label !== 'string') return { error: 'zoom label must be a string or null' };
    extras.label = typeof source.label === 'string' && source.label.trim() ? source.label.trim() : undefined;
  }
  if (source.reframeCurve !== undefined) {
    if (source.reframeCurve === null) {
      extras.reframeCurve = undefined;
    } else {
      const list = (source.reframeCurve as { keyframes?: unknown } | undefined)?.keyframes;
      if (!Array.isArray(list) || list.length > REFRAME_MAX_KEYFRAMES) {
        return { error: `zoom reframeCurve needs keyframes: [{frame,focalPointX,focalPointY,magnification}] (≤${REFRAME_MAX_KEYFRAMES})` };
      }
      const keyframes = list.map(reframeKeyframe);
      if (keyframes.some((keyframe) => !keyframe)) {
        return { error: 'zoom reframeCurve keyframe needs frame ≥ 0, focalPointX/Y 0..1 and magnification 0.05..16' };
      }
      extras.reframeCurve = {
        version: 1,
        timebase: 'effect-frame',
        coordinateSpace: 'composition-normalized',
        keyframes: (keyframes as ReframeKeyframe[]).toSorted((a, b) => a.frame - b.frame),
      };
    }
  }
  return { extras };
}

export function shapeFrom(raw: unknown): ZoomShape | undefined {
  const shape = raw && typeof raw === 'object'
    ? (raw as Record<string, unknown>).shape
    : undefined;
  return typeof shape === 'string' && parseZoomLibraryId(`library:zoom:${shape}`)
    ? shape as ZoomShape
    : undefined;
}

export function describeClip(item: TimelineItem): OpResult {
  const effects = (item.effects ?? [])
    .filter((effect) => effect.assetId in ALL_FX)
    .map((effect) => ({
      effectId: effect.id,
      assetId: effect.assetId,
      name: ALL_FX[effect.assetId]?.name,
      overrides: effect.overrides ?? {},
    }));
  return {
    itemId: item.id,
    itemKind: item.kind,
    name: item.name,
    zoom: item.zoom ?? null,
    effects,
  };
}

export function findAdjacentOutgoing(
  items: TimelineItem[],
  incoming: TimelineItem,
  audio = false,
): TimelineItem | null {
  const prior = items.filter((item) =>
    item.id !== incoming.id
    && item.track === incoming.track
    && (item.kind === 'audio') === audio
    && item.startFrame + item.durationInFrames <= incoming.startFrame + 2);
  if (!prior.length) return null;
  const outgoing = prior.reduce((best, item) =>
    item.startFrame + item.durationInFrames > best.startFrame + best.durationInFrames ? item : best);
  return incoming.startFrame - (outgoing.startFrame + outgoing.durationInFrames) > 2
    ? null
    : outgoing;
}
