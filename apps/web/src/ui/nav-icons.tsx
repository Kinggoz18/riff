export function MenuIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" />
    </svg>
  );
}

type IconProps = { size?: number };
const svg = (size: number) => ({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true });

export function CreateIcon({ size = 22 }: IconProps) {
  return (
    <svg {...svg(size)}>
      <path d="M4 10h16v9.5a.5.5 0 0 1-.5.5h-15a.5.5 0 0 1-.5-.5V10Z" />
      <path d="m4 10 .9-3.3a1 1 0 0 1 1.2-.7l12.6 3.4" />
      <path d="m8.3 6.9 2.4 3M13 8.2l2.4 3" />
    </svg>
  );
}

export function RecastLoopIcon({ size = 22 }: IconProps) {
  return (
    <svg {...svg(size)}>
      <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
      <path d="M4 3.5V8h4.5" />
      <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
      <path d="M20 20.5V16h-4.5" />
    </svg>
  );
}

export function PlannerIcon({ size = 22 }: IconProps) {
  return (
    <svg {...svg(size)}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="1" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  );
}

export function EditorIcon({ size = 22 }: IconProps) {
  return (
    <svg {...svg(size)}>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </svg>
  );
}

export function ExploreIcon({ size = 22 }: IconProps) {
  return (
    <svg {...svg(size)}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" />
    </svg>
  );
}

export function HomeIcon({ size = 22 }: IconProps) {
  return (
    <svg {...svg(size)}>
      <path d="M3.5 10.5 12 3.5l8.5 7" />
      <path d="M5.5 9v11.5h13V9" />
      <path d="M10 20.5v-5h4v5" />
    </svg>
  );
}

export function AssetsIcon({ size = 22 }: IconProps) {
  return (
    <svg {...svg(size)}>
      <path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" />
      <path d="m3 12 9 4.5 9-4.5" />
      <path d="m3 16.5 9 4.5 9-4.5" />
    </svg>
  );
}

export function HistoryIcon({ size = 22 }: IconProps) {
  return (
    <svg {...svg(size)}>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5" />
      <path d="M3.5 4v4.5H8" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

export function SearchIcon({ size = 18 }: IconProps) {
  return (
    <svg {...svg(size)}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.4-4.4" />
    </svg>
  );
}

export function HelpIcon({ size = 20 }: IconProps) {
  return (
    <svg {...svg(size)}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.7" />
      <path d="M12 17h.01" />
    </svg>
  );
}

export function SettingsIcon({ size = 20 }: IconProps) {
  return (
    <svg {...svg(size)}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 13.5a7.6 7.6 0 0 0 .1-3l2-1.2-2-3.4-2.3.6a7.7 7.7 0 0 0-2.6-1.5L14.2 3h-4.4l-.4 2.5a7.7 7.7 0 0 0-2.6 1.5l-2.3-.6-2 3.4 2 1.2a7.6 7.6 0 0 0 .1 3l-2 1.2 2 3.4 2.3-.6a7.7 7.7 0 0 0 2.6 1.5l.4 2.5h4.4l.4-2.5a7.7 7.7 0 0 0 2.6-1.5l2.3.6 2-3.4-2-1.2Z" />
    </svg>
  );
}

/** The down chevron on every control that opens a list or a panel. */
export function ChevronIcon({ size = 14, className }: IconProps & { className?: string }) {
  return <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>;
}

/** The close mark on dialogs, toasts and removable items. */
export function CloseIcon({ size = 16 }: IconProps) {
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" /></svg>;
}
