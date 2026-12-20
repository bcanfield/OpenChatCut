// The bottom sheets' shared component: the tool sheets' slider. The sheets'
// shared styles (frame, header, controls) are Sheet.css.

/** A labelled slider that shows its value (the volume and transition sheets). */
export function Slider({ label, text, min, max, step, value, ends, tick, busy, onChange }: {
  label: string;
  /** The value as shown. */
  text: string;
  min: number;
  max: number;
  step: number;
  value: number;
  ends: [string, string];
  /** A mark on the track at this value (0 dB). */
  tick?: number;
  busy: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="sheet-slider">
      <span className="sheet-slider-head"><span>{label}</span><b>{text}</b></span>
      <span className="sheet-track">
        {tick !== undefined && <i className="sheet-tick" style={{ left: `${((tick - min) / (max - min)) * 100}%` }} />}
        <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={text} disabled={busy}
          onChange={(event) => onChange(Number(event.currentTarget.value))} />
      </span>
      <span className="sheet-slider-ends"><span>{ends[0]}</span><span>{ends[1]}</span></span>
    </label>
  );
}
