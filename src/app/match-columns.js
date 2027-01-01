import {useEffect,useState} from 'react';
import {avgLabel,tierRR} from '@/engine/core.mjs';
import {useElementWidth} from '@/app/hooks.js';

/* The server and lobby columns of the match cards (1 Jan 2027, on request:
   server names were cut beside an empty stretch kept for an exact lobby). Both
   are as wide as the longest text among the matches, so every card has the same
   columns, and what is left over goes evenly to the gaps before performance,
   server and lobby. Where the full server names don't fit, all cards show the
   place alone: "Illinois" for "US Central (Illinois)". */

// What a closed desktop card needs besides the two columns and three gaps
// (.mc-row in index.css): borders and padding, then lead, result, performance,
// RR and arrow.
const FIXED=35+172+76+218+72+16;
const GAP_MIN=16,LABEL_MIN=44;
const CARD_WIDTH=910;

// "US Central (Illinois)" → ["US Central (", "Illinois", ")"]; other names whole.
export function serverNameParts(name){
  const match=/^(.+\()([^()]+)(\))$/.exec(name);
  return match?match.slice(1):['',name,''];
}

const lobbyText=m=>m.exact?.lobby?`${avgLabel(m.exact.lobby.tier)} (${m.exact.lobby.rr} RR)`:m.avgRank!=null?avgLabel(tierRR(m.avgRank).tier):'—';

export function matchColumns(matches,cardWidth,measure){
  const widest=texts=>Math.max(LABEL_MIN,...[...new Set(texts)].map(text=>Math.ceil(measure(text))+1));
  const names=matches.map(m=>m.serverName||'—');
  const lobby=widest(matches.map(lobbyText)),room=cardWidth-FIXED-lobby;
  const full=widest(names),short=room-full<3*GAP_MIN;
  const server=Math.min(short?widest(names.map(name=>serverNameParts(name)[1])):full,Math.max(LABEL_MIN,room-3*GAP_MIN));
  return {server,lobby,gap:Math.max(GAP_MIN,Math.floor((room-server)/3)),short};
}

// The widths of text as the two cells set it: 14px, semibold.
let context=null;
const widths=new Map();
function textWidth(text){
  if(!widths.has(text)){
    context??=document.createElement('canvas').getContext('2d');
    context.font='600 14px Geist, ui-sans-serif, system-ui, sans-serif';
    widths.set(text,context.measureText(text).width);
  }
  return widths.get(text);
}

// Props for the element around the cards; without a browser the stylesheet's
// own widths stay.
export function useMatchColumns(matches){
  const [ref,width]=useElementWidth(),[,setFonts]=useState(0);
  useEffect(()=>{
    const fonts=document.fonts;
    if(!fonts)return;
    const again=()=>{widths.clear();setFonts(n=>n+1);};
    fonts.addEventListener('loadingdone',again);
    return()=>fonts.removeEventListener('loadingdone',again);
  },[]);
  if(typeof document==='undefined'||!matches.length)return {ref};
  const {server,lobby,gap,short}=matchColumns(matches,width||CARD_WIDTH,textWidth);
  return {ref,style:{'--mc-server':server+'px','--mc-lobby':lobby+'px','--mc-gap':gap+'px'},'data-servers':short?'short':undefined};
}
