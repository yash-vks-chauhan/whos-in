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
declare const WhosIn: {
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
