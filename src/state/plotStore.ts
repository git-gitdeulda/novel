export const STORAGE_KEY = 'narrative_workbench_v1';
export const THEME_KEY = 'narrative_workbench_theme';
export const TIMELINE_KEY = 'narrative_workbench_timeline_open';

export type PlotState = Record<string, unknown>;

export function readPlotState(): PlotState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as PlotState) : null;
  } catch {
    return null;
  }
}

export function writePlotState(state: PlotState): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function readTheme(): string {
  try {
    return localStorage.getItem(THEME_KEY) || 'light';
  } catch {
    return 'light';
  }
}

export function writeTheme(theme: string): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore storage errors
  }
}

export function readTimelineOpen(): boolean {
  try {
    return localStorage.getItem(TIMELINE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeTimelineOpen(isOpen: boolean): void {
  try {
    localStorage.setItem(TIMELINE_KEY, isOpen ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}
