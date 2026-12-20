// The editor's playhead: the player's current frame and play state, and the
// transport's commands. The player is the clock; the timeline follows it.
import type { PlayerRef } from '@remotion/player';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { clampFrame } from './timeline.ts';

export interface Playback {
  frame: number;
  playing: boolean;
  /** Pauses and moves the playhead (clamped to the sequence). */
  seek: (frame: number) => void;
  /** Steps whole frames from where the player is now. */
  step: (frames: number) => void;
  toggle: (event?: SyntheticEvent) => void;
}

/** `player` is null until the Player mounts; it mounts paused at frame 0, the state's start. */
export function usePlayback(player: PlayerRef | null, durationInFrames: number): Playback {
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!player) return;
    const onFrame = ({ detail }: { detail: { frame: number } }) => setFrame(detail.frame);
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    player.addEventListener('frameupdate', onFrame);
    player.addEventListener('seeked', onFrame);
    player.addEventListener('play', onPlay);
    player.addEventListener('pause', onPause);
    player.addEventListener('ended', onPause);
    return () => {
      player.removeEventListener('frameupdate', onFrame);
      player.removeEventListener('seeked', onFrame);
      player.removeEventListener('play', onPlay);
      player.removeEventListener('pause', onPause);
      player.removeEventListener('ended', onPause);
    };
  }, [player]);

  const seek = useCallback((target: number) => {
    if (!player) return;
    if (player.isPlaying()) player.pause();
    player.seekTo(clampFrame(target, durationInFrames));
  }, [player, durationInFrames]);

  const step = useCallback((frames: number) => {
    if (player) seek(player.getCurrentFrame() + frames);
  }, [player, seek]);

  const toggle = useCallback((event?: SyntheticEvent) => player?.toggle(event), [player]);

  // Clamped: a reload can shorten the cut under a paused playhead.
  return { frame: clampFrame(frame, durationInFrames), playing, seek, step, toggle };
}
