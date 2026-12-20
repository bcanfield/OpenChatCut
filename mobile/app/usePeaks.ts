// A clip source's waveform peaks (api.ts fetchPeaks), fetched once per URL and
// shared by every clip that plays the source. The server answers 503 while it
// builds the peaks, so a failed fetch is forgotten and retried a few times.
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

const RETRIES = 3;
const RETRY_MS = 4000;

/** The peaks at `url`, or null until they arrive (and without a URL). */
export function usePeaks(url: string | undefined): MobilePeaks | null {
  const [loaded, setLoaded] = useState<{ url: string; peaks: MobilePeaks } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (left: number) => {
      void load(url).then((peaks) => {
        if (!live) return;
        if (peaks) setLoaded({ url, peaks });
        else if (left > 0) timer = setTimeout(() => attempt(left - 1), RETRY_MS);
      });
    };
    attempt(RETRIES);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [url]);
  return loaded && loaded.url === url ? loaded.peaks : null;
}
