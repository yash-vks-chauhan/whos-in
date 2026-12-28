import type { ChangeEventHandler, FormEvent, FunctionComponent, Ref } from 'react';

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
  /** What the change is about, for the bar of a phone. */
  topic?: string;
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
/** What the glass on the Ask page shows. */
export type AskKind = 'start' | 'whatif' | 'owes' | 'checkin' | 'coming' | 'unclear';
export type AskTag = { name: string; big?: string; small?: string } | null;
declare const WhosIn: {
  /** One marble for each person, in the order of `names`. The amounts are in minor units. */
  AskGlass: FunctionComponent<{
    kind: AskKind; busy?: boolean; out?: string[]; share?: number[]; bal?: number[]; doer?: number; tags?: AskTag[];
    playable?: boolean; onPull?: (name: string) => void; onFlip?: (name: string) => void;
    names?: string[]; tones?: string[];
    /** Every share before the change, and how it is written. */
    base?: number[]; was?: string[];
    /** The words of a marble: "is in on Friday", and " skips Friday" once it is pulled out. */
    here?: string; gone?: string;
  }>;
  AskBar: FunctionComponent<{
    value: string; onType: ChangeEventHandler<HTMLInputElement>; onSend: (e: FormEvent) => void; hint: string;
    field?: Ref<HTMLInputElement>; start?: boolean; tries?: { key: string; text: string; go: () => void }[];
    name?: string; limit?: number;
  }>;
  Ball: FunctionComponent<{ who?: string; state?: string; size?: number }>;
  /** One glass marble for each person and plan, 1 for in and 0 for out. One board draws up to 16 marbles. */
  Board: FunctionComponent<{
    plan: number[]; onPlan?: (plan: number[]) => void; names: string[]; tones: string[];
    /** Title and time of each plan. */
    rows: [string, string][]; prices: string[]; totals?: number[];
    /** One plan alone, with the word of each person in `marks` and a small jump for those in `cheer`. */
    solo?: boolean; marks?: string[]; cheer?: number[];
    interactive?: boolean; label: string;
  }>;
  Dots: FunctionComponent<{ count?: number; label?: string }>;
  Pick: FunctionComponent<{
    value: string; options: Option[]; onChange: (value: string) => void; label: string;
    align?: 'left' | 'mid' | 'right'; big?: boolean;
  }>;
  Roll: FunctionComponent<{ value: string | number; className?: string }>;
  SayDrop: FunctionComponent<{ stage?: Stage; talk?: [author: string, text: string][] }>;
  /** The steps of something. With `onStep` the ones up to `far` can be pressed. */
  Track: FunctionComponent<{
    at: number; titles: string[]; far?: number; onStep?: (step: number) => void; ended?: boolean; who?: string; label: string;
  }>;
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
