import { Pause, Play } from "lucide-react";

interface Props {
  /** Word before the step label, e.g. "Radar" or "Forecast". */
  prefix: string;
  labels: string[];
  index: number;
  onIndexChange: (index: number) => void;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
  /** Index of "now"; steps after it are drawn as a lighter (nowcast/forecast) track. */
  nowIndex?: number;
  disabled?: boolean;
}

export function TimeSlider({ prefix, labels, index, onIndexChange, playing, onPlayingChange, nowIndex, disabled }: Props) {
  const last = Math.max(1, labels.length - 1);
  const pct = (i: number) => `${(i / last) * 100}%`;
  return (
    <div className="time-slider">
      <button
        type="button"
        className="play-button"
        onClick={() => onPlayingChange(!playing)}
        aria-label={playing ? "Pause" : "Play"}
        disabled={disabled || labels.length < 2}
      >
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>
      <span className="time-slider__label">
        {prefix} <strong>{labels[index] ?? "—"}</strong>
      </span>
      <div className="time-slider__track">
        <input
          type="range"
          className="time-slider__range"
          min={0}
          max={last}
          step={1}
          value={Math.min(index, last)}
          disabled={disabled || labels.length < 2}
          onChange={(e) => {
            onPlayingChange(false);
            onIndexChange(Number(e.target.value));
          }}
          style={{
            ["--pct" as string]: pct(index),
            ["--now" as string]: nowIndex === undefined ? "100%" : pct(nowIndex),
          }}
          aria-label={`${prefix} time`}
          aria-valuetext={labels[index]}
        />
        {nowIndex !== undefined && nowIndex < labels.length - 1 && (
          <span className="time-slider__now" style={{ left: pct(nowIndex) }} title="Now: later frames are the nowcast" />
        )}
      </div>
    </div>
  );
}
