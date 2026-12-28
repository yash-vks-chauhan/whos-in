import type { FunctionComponent } from 'react';

export type Look = 'light' | 'dark' | 'sea';
export type Tab = 'Plan' | 'Costs' | 'Decisions' | 'Ask' | 'Change' | 'Import' | 'Tests';
/** Where the one sample change stands. */
export type Stage = 'review' | 'asked' | 'waiting' | 'agreed' | 'declined' | 'dismissed';
/** The trip in the bar. Without it the bar shows the Goa sample. */
export type BarTrip = {
  title: string;
  dates: string;
  /** `tone` names one of the four glass colours: Aman, Neha, Priya or Rahul. */
  people: { name: string; tone: string }[];
  /** The line under the title on a phone. */
  note?: string;
  /** Author and text of each message. Null hides the messages. */
  talk?: [author: string, text: string][] | null;
};
export type Option = { value: string; label: string; who?: string };
export type Wire = {
  key?: string; name: string; tone?: string;
  bal: number; word: string; sum: string;
  /** What opens under the name on a phone. */
  lines?: { l: string; v: string }[];
};
declare const WhosIn: {
  /** One glass marble for each person and plan. One board draws up to 16 marbles. */
  Board: FunctionComponent<{
    plan: number[]; onPlan?: (plan: number[]) => void; names: string[]; tones: string[];
    /** Title and time of each plan. */
    rows: [string, string][]; prices: string[]; totals?: number[]; solo?: boolean; marks?: string[]; cheer?: number[];
    interactive?: boolean; label: string;
  }>;
  Pick: FunctionComponent<{ value: string; options: Option[]; onChange: (value: string) => void; label: string; align?: 'left' | 'right'; big?: boolean }>;
  Roll: FunctionComponent<{ value: string; className?: string }>;
  SayDrop: FunctionComponent<{ stage?: Stage; talk?: [author: string, text: string][] }>;
  Track: FunctionComponent<{ at: number; titles: string[]; ended?: boolean; who?: string; label: string }>;
  Tray: FunctionComponent<{ people: string[]; tones: string[]; inn: number[]; mark?: Record<string, string>; size?: number; onFlip?: (index: number) => void; label?: string }>;
  Wires: FunctionComponent<{ people: Wire[]; lo: number; hi: number; openAt?: number }>;
  AppBar: FunctionComponent<{ page: Tab; stage?: Stage; trip?: BarTrip }>;
  Arrive: FunctionComponent;
  Film: FunctionComponent<{ at?: number | '' }>;
  Mark: FunctionComponent<{ size?: number }>;
  PhoneLanding: FunctionComponent<{ act?: string; plan?: number }>;
  SignGlass: FunctionComponent<{ step: string; email: string; code: string; mark: string }>;
  SiteBar: FunctionComponent;
  Tabs: FunctionComponent<{ page: Tab; name?: string }>;
  Theme: FunctionComponent;
  /** True when the visitor asked for less motion. */
  calm(): boolean;
  memory: { get(key: string): unknown; set(key: string, value: unknown): void };
};
export default WhosIn;
