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
  /** Author and text of each message. Null hides the messages. */
  talk?: [author: string, text: string][] | null;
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
  Board: FunctionComponent<{
    plan: (0 | 1)[]; onPlan?: (plan: (0 | 1)[]) => void; prices?: string[]; intro?: boolean; interactive?: boolean;
    soft?: number[]; label?: string; names?: string[]; rows?: string[][]; solo?: boolean; marks?: string[];
    cheer?: number[]; elev?: number; frame?: string;
  }>;
  Dots: FunctionComponent<{ count?: number; label?: string }>;
  Pick: FunctionComponent<{
    value: string; options: { value: string; label: string; who?: string }[]; onChange?: (value: string) => void;
    label?: string; align?: 'left' | 'mid' | 'right'; big?: boolean;
  }>;
  Roll: FunctionComponent<{ value: string | number; className?: string }>;
  Track: FunctionComponent<{
    at: number; titles: string[]; far?: number; onStep?: (step: number) => void; who?: string; label?: string; ended?: boolean;
  }>;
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
