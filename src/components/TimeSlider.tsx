import { useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";

/**
 * Phase 1: the control works (steps, play/pause) but no layer listens to it yet.
 * Phase 2 feeds it radar frame times; Phase 4 feeds it forecast hours.
 */
const STEPS = [0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72];

export function TimeSlider() {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % STEPS.length), 700);
    return () => clearInterval(t);
  }, [playing]);

  const hours = STEPS[index];
  return (
    <div className="time-slider">
      <button
        type="button"
        className="play-button"
        onClick={() => setPlaying((p) => !p)}
        aria-label={playing ? "Pause" : "Play"}
      >
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>
      <span className="time-slider__label">
        Forecast <strong>{hours === 0 ? "Now" : `+${hours}h`}</strong>
      </span>
      <input
        type="range"
        className="time-slider__range"
        min={0}
        max={STEPS.length - 1}
        step={1}
        value={index}
        onChange={(e) => {
          setPlaying(false);
          setIndex(Number(e.target.value));
        }}
        style={{ ["--pct" as string]: `${(index / (STEPS.length - 1)) * 100}%` }}
        aria-label="Forecast time"
      />
    </div>
  );
}
