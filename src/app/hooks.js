import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {METADATA_RETRY_MS,getSearchText,getSnapshot,subscribe,subscribeSearch} from '@/engine/core.mjs';
import {exactDay,exactRanks,subscribeExactRanks,wantExactRanks} from '@/engine/exact-ranks.mjs';

// The engine's current state; re-renders on every engine change. The server
// snapshot is the same state, so components also render in tests.
export function useEngine(){
  return useSyncExternalStore(subscribe,getSnapshot,getSnapshot);
}

// Exact ranks from Vesper for one match, or null (exact-ranks.mjs). Asked for
// when the card first shows; re-renders only that card when they arrive.
export function useExactRanks(m){
  useEffect(()=>wantExactRanks(m.matchId,m.startedAtMs),[m.matchId,m.startedAtMs]);
  const get=()=>exactRanks(m.matchId);
  return useSyncExternalStore(subscribeExactRanks,get,get);
}

// The exact average lobby of a day's matches, or null. The snapshot is text, so
// a day re-renders only when its own average changes.
export function useExactDay(matches){
  useEffect(()=>matches.forEach(m=>wantExactRanks(m.matchId,m.startedAtMs)),[matches]);
  const get=()=>{const day=exactDay(matches);return day?day.tier+' '+day.rr:'';};
  const text=useSyncExternalStore(subscribeExactRanks,get,get);
  if(!text)return null;
  const [tier,rr]=text.split(' ').map(Number);
  return{tier,rr};
}

// The search field's text. Not in the snapshot, so typing re-renders only the
// components that read it.
export function useSearchText(){
  return useSyncExternalStore(subscribeSearch,getSearchText,getSearchText);
}

// Optional artwork from a core.mjs metadata loader: null while loading, an
// empty map after a failure. While the page stays open a failure is asked for
// again; the loader itself decides when a new request is due.
export function useMetadata(load){
  const [data,setData]=useState(null);
  useEffect(()=>{
    let timer=null,live=true;
    const run=()=>load().then(result=>{
      if(!live)return;
      setData(result);
      if(!result.size)timer=setTimeout(run,METADATA_RETRY_MS);
    });
    run();
    return()=>{live=false;clearTimeout(timer);};
  },[load]);
  return data;
}

// Runs `effect` whenever a counter signal increases (not on mount).
export function useSignal(signal,effect){
  const seen=useRef(signal);
  useEffect(()=>{
    if(signal===seen.current)return;
    seen.current=signal;
    effect();
  },[signal]); // eslint-disable-line react-hooks/exhaustive-deps
}

// Element width, tracked with ResizeObserver (0 until measured).
export function useElementWidth(){
  const ref=useRef(null);
  const [width,setWidth]=useState(0);
  useEffect(()=>{
    const el=ref.current;
    if(!el||typeof ResizeObserver==='undefined')return;
    const update=()=>setWidth(Math.round(el.clientWidth));
    update();
    const observer=new ResizeObserver(update);
    observer.observe(el);
    return()=>observer.disconnect();
  },[]);
  return [ref,width];
}

// Current time, ticking every `ms` while `active`.
export function useNow(active,ms=1000){
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    if(!active)return;
    const timer=setInterval(()=>setNow(Date.now()),ms);
    return()=>clearInterval(timer);
  },[active,ms]);
  return now;
}

// Phones get their own layout (top bar, bottom tab bar, card lists instead of
// wide tables). Tailwind's `sm` breakpoint is 640px, so this matches max-sm.
export const MOBILE_QUERY='(max-width: 639px)';
export function useIsMobile(){
  return useMediaQuery(MOBILE_QUERY);
}

export function useMediaQuery(query){
  return useSyncExternalStore(
    callback=>{const list=matchMedia(query);list.addEventListener('change',callback);return()=>list.removeEventListener('change',callback);},
    ()=>matchMedia(query).matches,
    ()=>false,
  );
}
