// A clip source's waveform peaks (api.ts fetchPeaks), fetched once per URL and
// shared by every clip that plays the source. A failed fetch is forgotten, so
// the next mount tries again (the server may still have been building it).
import { useEffect, useState } from 'react';
import { fetchPeaks, type MobilePeaks } from './api.ts';

const loads = new Map<string, Promise<MobilePeaks | null>>();

function load(url: string): Promise<MobilePeaks | null> {
  let pending = loads.get(url);
  if (!pending) {
    pending = fetchPeaks(url).catch(() => {
      loads.delete(url);
      return null;
    });
    loads.set(url, pending);
  }
  return pending;
}

/** The peaks at `url`, or null until they arrive (and without a URL). */
export function usePeaks(url: string | undefined): MobilePeaks | null {
  const [loaded, setLoaded] = useState<{ url: string; peaks: MobilePeaks | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    void load(url).then((peaks) => { if (live) setLoaded({ url, peaks }); });
    return () => { live = false; };
  }, [url]);
  return loaded && loaded.url === url ? loaded.peaks : null;
}
