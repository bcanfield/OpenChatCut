// Owner-editable transition fields beyond type and duration (direction, on/off and an
// inline custom shader), parsed from edit_item transition rows so read_timeline's
// transitions[] can be written back as they were read.
import type { TransitionItem, TransitionType } from '../../../composition/editor/types';
import { validateTransitionShaderSource } from '../../gl/customTransitions';

type Entry = Record<string, unknown>;
export type InlineCustomTransition = { frag: string; uniforms: Record<string, number>; label: string };
export type TransitionExtras = Partial<Pick<TransitionItem, 'direction' | 'enabled'>>;

const DIRECTIONS: Readonly<Record<string, true>> = { left: true, right: true, up: true, down: true };
const UNIFORM_KEY = /^u_[A-Za-z0-9_]{1,64}$/;
const DEFAULT_CUSTOM_LABEL = 'Custom shader';

export function transitionExtrasFrom(entry: Entry): { extras: TransitionExtras } | { error: string } {
  const extras: TransitionExtras = {};
  if (entry.direction !== undefined) {
    if (typeof entry.direction !== 'string' || !DIRECTIONS[entry.direction]) {
      return { error: 'transition direction must be left, right, up or down' };
    }
    extras.direction = entry.direction as TransitionItem['direction'];
  }
  if (entry.enabled !== undefined) {
    if (typeof entry.enabled !== 'boolean') return { error: 'transition enabled must be true or false' };
    extras.enabled = entry.enabled;
  }
  return { extras };
}

function uniformsFrom(raw: unknown): Record<string, number> | { error: string } {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'customUniforms must map u_<key> to a number' };
  const uniforms: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!UNIFORM_KEY.test(key) || typeof value !== 'number' || !Number.isFinite(value)) {
      return { error: `customUniforms.${key} must be a finite number keyed u_<name>` };
    }
    uniforms[key] = value;
  }
  return uniforms;
}

function labelFrom(raw: unknown): string | { error: string } | undefined {
  if (raw === undefined || raw === null) return undefined;
  return typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 120) : { error: 'customLabel must be a non-empty string' };
}

/** customFrag (+ customUniforms, customLabel) on an add: the shader travels with the row. */
export function inlineCustomTransitionFrom(entry: Entry): { custom?: InlineCustomTransition } | { error: string } {
  if (entry.customFrag === undefined) {
    return entry.customUniforms !== undefined || entry.customLabel !== undefined
      ? { error: 'customUniforms/customLabel need customFrag (a custom-shader transition)' }
      : {};
  }
  if (typeof entry.customFrag !== 'string') return { error: 'customFrag must be a GLSL string' };
  const invalid = validateTransitionShaderSource(entry.customFrag);
  if (invalid) return { error: `customFrag: ${invalid}` };
  const uniforms = uniformsFrom(entry.customUniforms);
  if ('error' in uniforms) return uniforms as { error: string };
  const label = labelFrom(entry.customLabel);
  if (typeof label === 'object') return label;
  return { custom: { frag: entry.customFrag, uniforms, label: label ?? DEFAULT_CUSTOM_LABEL } };
}

/** Custom-shader fields on an update. Uniforms or label alone patch an existing custom shader. */
export function customTransitionPatchFrom(
  entry: Entry,
  current: TransitionItem,
  nextType: TransitionType,
): { patch: Partial<TransitionItem> } | { error: string } {
  const inline = entry.customFrag === undefined ? {} : inlineCustomTransitionFrom(entry);
  if ('error' in inline) return inline;
  if (inline.custom) {
    return {
      patch: {
        type: 'custom-shader',
        customFrag: inline.custom.frag,
        customUniforms: inline.custom.uniforms,
        customLabel: inline.custom.label,
      },
    };
  }
  if (nextType === 'custom-shader' && current.type !== 'custom-shader') {
    return { error: 'switching a transition to custom-shader needs customFrag' };
  }
  const patch: Partial<TransitionItem> = {};
  if (entry.customUniforms !== undefined || entry.customLabel !== undefined) {
    if (nextType !== 'custom-shader') return { error: 'customUniforms/customLabel only apply to a custom-shader transition' };
    const uniforms = uniformsFrom(entry.customUniforms);
    if ('error' in uniforms) return uniforms as { error: string };
    const label = labelFrom(entry.customLabel);
    if (typeof label === 'object') return label;
    if (entry.customUniforms !== undefined) patch.customUniforms = uniforms;
    if (label !== undefined) patch.customLabel = label;
  }
  return { patch };
}
