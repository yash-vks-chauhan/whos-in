import { createContext,useContext,useEffect,useId,type ReactNode } from 'react';

export type ShowOptions={wide?:boolean;drawer?:boolean;
  /** Keep the current window below. It comes back unchanged when the new one closes.
   * Otherwise the new window takes its place. */
  stack?:boolean};
export type Show=(content:ReactNode,options?:ShowOptions)=>void;
/** The window around a component. After it closes, these calls do nothing. */
export type LayerValue={
  titleId:string;
  show:Show;
  /** Closes this window and every window below it. */
  close:()=>void;
  /** Closes this window only. */
  back:()=>void;
  /** Closes every window for something else on the page. Asks first when one of them would lose something. */
  leave:(then:()=>void)=>void;
  open:()=>boolean;
  hold:(id:string,question?:string)=>void;
};
export const Layer=createContext<LayerValue|null>(null);
export const useLayer=()=>useContext(Layer);
/**
 * Asks this question before the window closes by Escape, the X, a click outside or Back.
 * Typing in a form does this on its own. Use it for results and running work.
 * An empty question says that nothing can be lost any more, whatever an earlier step asked.
 */
export function useUnsaved(question?:string|false){
  const layer=useContext(Layer);
  const id=useId();
  useEffect(()=>{
    layer?.hold(id,question===false?undefined:question);
    return ()=>layer?.hold(id);
  },[layer,id,question]);
}
