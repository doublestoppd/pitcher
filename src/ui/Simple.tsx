import type { ReactNode } from 'react';
import { PLASTOCHRONS_PER_DAY } from '../engine/types';

/**
 * The everyday controls: what someone sees when they first open the lab.
 * A handful of large buttons over the plant; everything else lives behind
 * "Advanced".
 */

type IconName = 'play' | 'pause' | 'sprout' | 'replay' | 'camera' | 'sound' | 'mute' | 'sliders' | 'target' | 'close' | 'zoom' | 'back' | 'stop' | 'sparkle' | 'drop' | 'mist' | 'fly';

const PATHS: Record<IconName, ReactNode> = {
  play: <path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none" />,
  pause: <path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z" fill="currentColor" stroke="none" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" stroke="none" />,
  sprout: <path d="M12 21v-9M12 12c0-4-2.5-6.5-7-6.5 0 4.2 2.6 6.5 7 6.5zM12 14.5c0-3.4 2.2-5.6 6.5-5.6 0 3.6-2.3 5.6-6.5 5.6z" />,
  replay: <path d="M4 12a8 8 0 1 0 2.6-5.9M4 4.5v4.2h4.2M12 8.2V12l2.8 1.8" />,
  camera: <path d="M4 8.5h3.2L8.8 6h6.4l1.6 2.5H20V19H4zM12 16.2a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" />,
  sound: <path d="M4 9.8v4.4h3.2L12 18V6L7.2 9.8zM15.5 9.2a4 4 0 0 1 0 5.6M17.8 6.8a7.4 7.4 0 0 1 0 10.4" />,
  mute: <path d="M4 9.8v4.4h3.2L12 18V6L7.2 9.8zM15.5 9.5l5 5M20.5 9.5l-5 5" />,
  sliders: <path d="M5 7h7M16 7h3M5 12h2M11 12h8M5 17h9M18 17h1M14 5v4M9 10v4M16 15v4" />,
  target: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  zoom: <path d="M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.2 15.2L20 20M10.5 8v5M8 10.5h5" />,
  sparkle: <path d="M10 4.5l1.6 4.4 4.4 1.6-4.4 1.6L10 16.5l-1.6-4.4L4 10.5l4.4-1.6zM17.5 14l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9zM17.5 3.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" />,
  drop: <path d="M12 3.5c3.4 4 5.5 7 5.5 10a5.5 5.5 0 0 1-11 0c0-3 2.1-6 5.5-10z" />,
  mist: <path d="M5 8.5h9M9 12h10M5 15.5h8M16.5 8.5h.01M6 12h.01M16 15.5h2.5M8 19h7M9 5h6" />,
  fly: <path d="M12 9.5a3 3.6 0 1 0 0 7.2 3 3.6 0 0 0 0-7.2zM12 9.5V7.2M10.6 6.2a1.4 1.2 0 1 0 2.8 0 1.4 1.2 0 0 0-2.8 0zM9.3 11.5C6.5 9 4 9.2 3.5 10.8c-.4 1.6 2 2.8 5.6 2.4M14.7 11.5c2.8-2.5 5.3-2.3 5.8-.7.4 1.6-2 2.8-5.6 2.4M10 16.5l-1.5 2.3M14 16.5l1.5 2.3" />,
  back: <path d="M14.5 5.5L8 12l6.5 6.5" />,
};

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

/** 1× passes one game day in this many seconds. */
export const SECONDS_PER_DAY = 15;
const DAY_RATE = PLASTOCHRONS_PER_DAY / SECONDS_PER_DAY;

/** The speeds the everyday speed button steps through, in plastochrons per second. */
export const SPEEDS: Array<{ value: number; label: string }> = [
  { value: DAY_RATE, label: '1×' },
  { value: DAY_RATE * 4, label: '4×' },
  { value: DAY_RATE * 16, label: '16×' },
];

export const speedLabel = (speed: number): string => SPEEDS.find((s) => Math.abs(s.value - speed) < 0.01)?.label ?? `${(speed / SPEEDS[0].value).toFixed(1)}×`;

interface DockProps {
  growing: boolean;
  replaying: boolean;
  speed: number;
  sound: boolean;
  dazzle: boolean;
  onGrow: () => void;
  onSpeed: () => void;
  onNew: () => void;
  onReplay: () => void;
  onPhoto: () => void;
  onSound: () => void;
  onDazzle: () => void;
  /** The care buttons, shown between the main row and the small ones. */
  care?: ReactNode;
}

export function Dock({ growing, replaying, speed, sound, dazzle, onGrow, onSpeed, onNew, onReplay, onPhoto, onSound, onDazzle, care }: DockProps) {
  return (
    <div className="dock" role="toolbar" aria-label="Plant controls">
      <div className="dock-main">
        <button className="dock-side" onClick={onNew}>
          <Icon name="sprout" />
          <span>New plant</span>
        </button>
        <button className={`dock-grow${growing ? ' on' : ''}`} onClick={onGrow} aria-pressed={growing}>
          <Icon name={growing ? 'pause' : 'play'} size={26} />
          <span>{growing ? 'Pause' : 'Grow'}</span>
        </button>
        <button className="dock-side" onClick={onSpeed} aria-label={`Growth speed ${speedLabel(speed)}. Tap to change.`}>
          <b className="dock-speed">{speedLabel(speed)}</b>
          <span>Speed</span>
        </button>
      </div>
      {care}
      <div className="dock-more">
        <button className={replaying ? 'on' : ''} onClick={onReplay}>
          <Icon name={replaying ? 'stop' : 'replay'} size={18} />
          {replaying ? 'Stop' : 'Replay'}
        </button>
        <button onClick={onPhoto}>
          <Icon name="camera" size={18} />
          Photo
        </button>
        <button className={sound ? 'on' : ''} onClick={onSound} aria-pressed={sound}>
          <Icon name={sound ? 'sound' : 'mute'} size={18} />
          Sound
        </button>
        <button className={`dock-dazzle${dazzle ? ' on' : ''}`} onClick={onDazzle} aria-pressed={dazzle}>
          <Icon name="sparkle" size={18} />
          Dazzle
        </button>
      </div>
    </div>
  );
}

export function Intro({ onStart, onLook, cardRef }: { onStart: () => void; onLook: () => void; cardRef?: (el: HTMLElement | null) => void }) {
  return (
    <div className="intro" role="dialog" aria-label="Welcome">
      <div className="intro-card" ref={cardRef}>
        <h2>Grow a pitcher plant</h2>
        <p>
          This is a young <i>Nepenthes</i>, a tropical carnivorous vine. Every seed grows into a different plant, with its own pitchers.
        </p>
        <button className="intro-go" onClick={onStart}>
          <Icon name="play" />
          Watch it grow
        </button>
        <ul>
          <li>Pinch or scroll to zoom, drag to look around</li>
          <li>Tap a pitcher to see it up close</li>
        </ul>
        <button className="intro-skip" onClick={onLook}>
          Just look around first
        </button>
      </div>
    </div>
  );
}
