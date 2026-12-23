import type { SVGProps } from 'react';

const base: SVGProps<SVGSVGElement> = {
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
};
const make = (d: string) => (p: SVGProps<SVGSVGElement>) => (
  <svg {...base} {...p}>
    <path d={d} />
  </svg>
);

export const PlusIcon = make('M12 5v14M5 12h14');
export const CollapseIcon = make('M7 4l5 5 5-5M7 20l5-5 5 5');
export const EditIcon = make('M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z');
export const TrashIcon = make('M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14');
export const SlidersIcon = make('M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4');
export const RefreshIcon = make('M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7');
export const SunIcon = make('M12 3v2M12 19v2M5 12H3M21 12h-2M6.3 6.3 4.9 4.9M19.1 19.1l-1.4-1.4M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z');
export const MoonIcon = make('M21 12.8A8.5 8.5 0 1 1 11.2 3a6.5 6.5 0 0 0 9.8 9.8Z');
export const TableIcon = make('M3 5h18v14H3zM3 10h18M9 5v14');
export const ViewIcon = make('M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z');
export const SchemaIcon = make('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z');
export const TerminalIcon = make('M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM7 10l3 2-3 2M12 15h5');
export const PlugIcon = make('M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0ZM12 17v5');
export const UnplugIcon = make('M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0ZM12 17v5M3 3l18 18');
export const MoreIcon = make('M5 12h.01M12 12h.01M19 12h.01');
export const SparkIcon = make('M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8ZM19 16v4M17 18h4');
export const LockIcon = make('M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3');
export const SearchIcon = make('M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4-4');
export const SidebarIcon = make('M3 5h18v14H3zM9 5v14');
export const LogoutIcon = make('M9 4H5v16h4M16 8l4 4-4 4M20 12H10');
export const FunctionIcon = make('M15 4h-1a3 3 0 0 0-3 3v10a3 3 0 0 1-3 3H7M7 11h9');
export const CloseIcon = make('M6 6l12 12M18 6 6 18');
export const PlayIcon = make('M7 5v14l11-7Z');
export const StopIcon = make('M6 6h12v12H6Z');
export const DatabaseIcon = make('M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3ZM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6');
export const HistoryIcon = make('M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2');
export const BookmarkIcon = make('M6 4h12v17l-6-4-6 4Z');
export const GearIcon = make('M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM10.5 3h3l.5 2.4 1.9 1.1 2.3-.8 1.5 2.6-1.8 1.6v2.2l1.8 1.6-1.5 2.6-2.3-.8-1.9 1.1-.5 2.4h-3l-.5-2.4-1.9-1.1-2.3.8-1.5-2.6 1.8-1.6V9.9L4.3 8.3l1.5-2.6 2.3.8L10 5.4Z');
