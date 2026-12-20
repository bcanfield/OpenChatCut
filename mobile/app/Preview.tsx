// The phone preview: @remotion/player mounting the engine's TimelineComposition
// with the same props the export renderer gets (remotion/Root.tsx), so a frame
// here is the frame the export renders. Master media only: no preview proxies yet.
// No player controls: the editor's transport and timeline drive it through `ref`.
// `selectedItemId` is the composition's own: the transition into that clip plays
// its real shader rather than the cheap CSS stand-in. `loop` keeps playback in
// a range of frames (the transition sheet's cut).
import { Player, type PlayerRef } from '@remotion/player';
import { memo, useMemo, type Ref } from 'react';
import { TimelineComposition } from '../../src/editor/TimelineComposition.tsx';
import type { ProjectDoc } from '../../src/editor/types.ts';
import type { Sequence } from './timeline.ts';

/** As the desktop preview (src/components/previewAudioPool.ts): a fixed pool,
 *  since the Player can't change it while mounted. Remotion's default of 5
 *  crashes a reel with more overlapping sounds (the stonemason cut has 6+). */
const SHARED_AUDIO_TAGS = 32;

export const Preview = memo(function Preview({ doc, sequence, selectedItemId = null, loop = null, ref }: {
  doc: ProjectDoc;
  sequence: Sequence;
  selectedItemId?: string | null;
  loop?: [from: number, to: number] | null;
  ref?: Ref<PlayerRef>;
}) {
  const { timeline: state, durationInFrames } = sequence;
  const inputProps = useMemo(() => ({ state, project: doc, timelineId: state.id, selectedItemId }), [state, doc, selectedItemId]);
  return (
    <Player
      ref={ref}
      component={TimelineComposition}
      inputProps={inputProps}
      durationInFrames={durationInFrames}
      fps={state.fps}
      compositionWidth={state.width}
      compositionHeight={state.height}
      style={{ width: '100%', height: '100%' }}
      numberOfSharedAudioTags={SHARED_AUDIO_TAGS}
      inFrame={loop?.[0] ?? null}
      outFrame={loop?.[1] ?? null}
      loop={!!loop}
      clickToPlay
      acknowledgeRemotionLicense
    />
  );
});
