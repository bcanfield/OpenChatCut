// The on-screen keyboard. iOS Safari and Chrome for Android shrink only the
// visual viewport when it opens (and may scroll the page under it), so a sheet
// at the bottom would sit behind the keyboard. While it is open the editor
// sizes itself to the visual viewport and follows its scroll, and the preview
// shrinks to a strip (EditorScreen.css .editor-kb), so the line being typed and
// the frame it's on both stay in sight.
import { useEffect, useState } from 'react';

export interface KeyboardViewport {
  /** The visible height above the keyboard, and how far the page scrolled under it, in CSS px. */
  height: number;
  top: number;
}

/** Less than this between the window and the visual viewport is browser chrome or a zoom, not a keyboard. */
const KEYBOARD_MIN_PX = 120;

/** The keyboard's viewport from the window's and the visual viewport's sizes, or null when it isn't open. */
export function keyboardViewport(innerHeight: number, visual: { height: number; offsetTop: number } | null | undefined): KeyboardViewport | null {
  if (!visual || innerHeight - visual.height < KEYBOARD_MIN_PX) return null;
  return { height: Math.round(visual.height), top: Math.round(visual.offsetTop) };
}

export function useKeyboardViewport(): KeyboardViewport | null {
  const [viewport, setViewport] = useState<KeyboardViewport | null>(null);
  useEffect(() => {
    const visual = window.visualViewport;
    if (!visual) return;
    const update = () => setViewport((current) => {
      const next = keyboardViewport(window.innerHeight, visual);
      return current?.height === next?.height && current?.top === next?.top ? current : next;
    });
    visual.addEventListener('resize', update);
    visual.addEventListener('scroll', update);
    return () => {
      visual.removeEventListener('resize', update);
      visual.removeEventListener('scroll', update);
    };
  }, []);
  return viewport;
}
