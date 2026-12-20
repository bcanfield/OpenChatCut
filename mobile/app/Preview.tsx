// The phone preview: @remotion/player mounting the engine's TimelineComposition
// with the same props the export renderer gets (remotion/Root.tsx), so a frame
// here is the frame the export renders. Master media only: no preview proxies yet.
// No player controls: the editor's transport and timeline drive it through `ref`.
import { Player, type PlayerRef } from '@remotion/player';
import { memo, useMemo, type Ref } from 'react';
import { TimelineComposition } from '../../src/editor/TimelineComposition.tsx';
import type { ProjectDoc } from '../../src/editor/types.ts';
import type { Sequence } from './timeline.ts';

/** As the desktop preview (src/components/previewAudioPool.ts): a fixed pool,
 *  since the Player can't change it while mounted. Remotion's default of 5
 *  crashes a reel with more overlapping sounds (the stonemason cut has 6+). */
const SHARED_AUDIO_TAGS = 32;

export const Preview = memo(function Preview({ doc, sequence, ref }: {
  doc: ProjectDoc;
  sequence: Sequence;
  ref?: Ref<PlayerRef>;
}) {
  const { timeline: state, durationInFrames } = sequence;
  const inputProps = useMemo(() => ({ state, project: doc, timelineId: state.id }), [state, doc]);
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
      clickToPlay
      acknowledgeRemotionLicense
    />
  );
});
