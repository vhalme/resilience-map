/**
 * Policy events marked on the timeline. Each is sourced in docs/DATA-SOURCES.md ("Facts").
 */
export interface PolicyEvent {
  month: string; // YYYY-MM the measure took effect
  label: string;
  source: string;
}

export const GALLIUM_EVENTS: readonly PolicyEvent[] = [
  {
    month: '2023-08',
    label: 'China: export licences required',
    source: 'MOFCOM / GAC Announcement [2023] No. 23, in force 1 Aug 2023',
  },
  {
    month: '2024-12',
    label: 'China: exports to the US banned',
    source: 'MOFCOM Announcement 2024 No. 46, 3 Dec 2024',
  },
  {
    month: '2025-11',
    label: 'US ban suspended',
    source: 'MOFCOM, 9 Nov 2025 (USGS MCS 2026); licensing remains',
  },
];
