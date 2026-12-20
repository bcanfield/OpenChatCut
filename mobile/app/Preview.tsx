// The phone preview: @remotion/player mounting composition/'s TimelineComposition
// with the same props the export renderer gets (remotion/Root.tsx), so a frame
// here is the frame the export renders. Master media only: no preview proxies yet.
import { Player } from '@remotion/player';
import { useMemo } from 'react';
import { TimelineComposition } from '../../composition/editor/TimelineComposition.tsx';
import { resolveTimelineRenderPlan } from '../../composition/editor/sequenceGraph.ts';
import type { MobileProjectDetail } from './api.ts';

export function Preview({ detail }: { detail: MobileProjectDetail }) {
  const { doc, timelineId } = detail;
  const state = doc.timelines.find((timeline) => timeline.id === timelineId)!;
  const duration = useMemo(() => Math.max(1, resolveTimelineRenderPlan(doc, timelineId).durationInFrames), [doc, timelineId]);
  const inputProps = useMemo(() => ({ state, project: doc, timelineId }), [state, doc, timelineId]);
  return (
    <Player
      component={TimelineComposition}
      inputProps={inputProps}
      durationInFrames={duration}
      fps={state.fps}
      compositionWidth={state.width}
      compositionHeight={state.height}
      style={{ width: '100%', height: '100%' }}
      controls
      acknowledgeRemotionLicense
    />
  );
}
