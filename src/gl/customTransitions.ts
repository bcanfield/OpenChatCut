// Runtime registry for submit_shader-generated custom TRANSITION shaders
// (submit_shader type=transition). PURE — no shader source imports — so it loads under tsx.
//
// It is only a BRIDGE: submit_shader registers the generated two-input GLSL + props here and
// returns an id; edit_item adds:[{type:'transition',assetId:'custom:tr-*'}] looks it up and
// COPIES the frag onto the TransitionItem (which the project persists). Rendering reads the
// frag from the ITEM, never from this registry — so a custom transition survives reload
// without any re-registration. (Contrast custom fx, whose registry IS the render source.)

/** One adjustable numeric uniform of a custom transition (becomes u_<key> float). */
export interface CustomTransitionProp {
  key: string;
  label: string;
  default: number;
  min: number;
  max: number;
  step?: number; // matches buildProps' FxNumberProperty (optional); only stored, not render-critical
}

export interface CustomTransitionDef {
  /** custom:tr-<slug>-<short> */
  id: string;
  label: string;
  /** two-input transition fragment shader (u_outgoing / u_incoming / u_progress) */
  frag: string;
  props: CustomTransitionProp[];
}

const registry = new Map<string, CustomTransitionDef>();

export const MAX_GLSL_LEN = 20000;                          // Reasonable upper bound for a fragment shader.
export const FORBIDDEN_GLSL_DIRECTIVES = ['#include', '#import', '#pragma import']; // Fragment shaders never permit imports.

/** Static verification transition shader (double input contract). By returning null, otherwise return the Chinese reason.*/
export function validateTransitionShaderSource(glsl: string): string | null {
  const src = glsl.trim();
  if (!src) return '生成的着色器为空';
  if (src.length > MAX_GLSL_LEN) return `着色器过长（${src.length} > ${MAX_GLSL_LEN}）`;
  for (const tok of FORBIDDEN_GLSL_DIRECTIVES) if (src.includes(tok)) return `禁止的指令：${tok}`;
  if (!src.includes('u_outgoing')) return '转场着色器必须采样前一段 u_outgoing';
  if (!src.includes('u_incoming')) return '转场着色器必须采样后一段 u_incoming';
  if (!src.includes('u_progress')) return '转场着色器必须用进度 u_progress（0→1）驱动混合';
  if (!/\bmain\b/.test(src)) return '着色器缺少 main() 入口';
  if (!/fragColor|gl_FragColor/.test(src)) return '着色器必须写出颜色（fragColor / gl_FragColor）';
  // Only two samplers u_outgoing / u_incoming are bound at runtime; other sampler2D will sample unbound units → reject
  const samplers = [...src.matchAll(/\buniform\s+sampler2D\s+(\w+)/g)].map((m) => m[1]);
  const unknown = samplers.filter((n) => n !== 'u_outgoing' && n !== 'u_incoming');
  if (unknown.length) return `未知的采样器（运行时只提供 u_outgoing / u_incoming）：${unknown.join(', ')}`;
  return null;
}


/** Register a generated custom transition (submit_shader). Overwrites same id. */
export function registerCustomTransition(def: CustomTransitionDef): CustomTransitionDef {
  registry.set(def.id, def);
  return def;
}

/** Uninstall custom/plugin transitions. */
export function unregisterCustomTransition(id: string): boolean {
  return registry.delete(id);
}

/** Look one up by id (edit_item transition add resolves the assetId here). */
export function getCustomTransition(id: string): CustomTransitionDef | undefined {
  return registry.get(id);
}

/** Enumerate all registered custom/plugin transitions (browse_library directory + export as plugin). */
export function listCustomTransitions(): CustomTransitionDef[] {
  return [...registry.values()];
}

/** Default uniform map {u_<key>: default} — copied onto the TransitionItem at add time. */
export function customTransitionUniforms(def: CustomTransitionDef): Record<string, number> {
  const u: Record<string, number> = {};
  for (const p of def.props) u[`u_${p.key}`] = p.default;
  return u;
}

/** Test seam. */
export function __resetCustomTransitions(): void {
  registry.clear();
}
