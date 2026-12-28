import type { FunctionComponent } from 'react';

export type Way = 'hollows' | 'swing' | 'rock' | 'arrow' | 'read';
/** A line where words stand, in pixels of the window: its left edge, its width and its middle. */
export type Line = { x: number; w: number; c: number };
export const times: { hush: number; leave: number; turn: number; brake: number; tint: number; open: number; slow: number; long: number };
export const clamp: (value: number, low?: number, high?: number) => number;
export const mix: (from: number, to: number, part: number) => number;
export const out: (part: number) => number;
export const inOut: (part: number) => number;
/** Writes an element from left to right. */
export const write: (el: HTMLElement, part: number) => void;
export const boxIn: (el: Element, base: HTMLElement) => { x: number; y: number; w: number; h: number };
/** A clear marble that turns exactly as far as it travels. `tone` gives it a colour. */
export class Roller {
  constructor(parent: Element, size: number, who?: string);
  e: HTMLElement;
  set(x: number, y: number, how?: { roll?: number; tone?: number; z?: number; o?: number }): void;
  dye(who: string): void;
}
/** The page while it waits: a line for each block of words, and the marbles on them. */
export class Waiter {
  constructor(root: HTMLElement, base: HTMLElement, how: { known?: string; way?: Way; from?: Line[]; was?: Waiter; view?: number });
  readonly lines: Line[];
  t0: number;
  /** Draws one moment. `arrived` counts from when the page is there, and is negative before. True means it is over. */
  draw(at: number, arrived?: number): boolean;
  done(keepLine?: boolean): void;
}
/** The words of a page close into their lines. */
export class Leaver {
  constructor(root: HTMLElement, base: HTMLElement);
  readonly lines: Line[];
  draw(at: number): boolean;
  done(): void;
}
/** One line of words above the bottom of the page. */
export class Cap {
  constructor(base: HTMLElement);
  e: HTMLElement;
  b: HTMLButtonElement;
  draw(text: string, button: string, shown: number, roll?: number, tone?: number): void;
}
/** The marble comes to rest, and the page says what happened. */
export class Failed {
  constructor(waiter: Waiter, what: string, text: string);
  e: HTMLElement;
  draw(at: number): void;
  end(): void;
}
/** One marble leaves a friend in each place and stays as the open ring. Then the mark goes home. */
export class Opening {
  constructor(base: HTMLElement);
  e: HTMLElement;
  app: HTMLElement;
  draw(at: number): void;
  end(): void;
}
/** The way into the website. `once` names the visit in which it plays only one time. */
export const SiteSplash: FunctionComponent<{ at?: number; ready?: boolean; again?: boolean; once?: string; onOpen?: () => void; onDone?: () => void }>;
