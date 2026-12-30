import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {rrDayMove,rrDodgeEntry,rrMove,rrMoved} from '../src/engine/core.mjs';
import {closeRenderer,load} from './helpers/react-render.mjs';

after(closeRenderer);
const at=(tier,rr)=>tier>=24?2100+rr:(tier-3)*100+rr;
// A match from one rank to another, as Riot reports it.
const m=(paid,[t0,r0],[t1,r1],extra={})=>({myRR:paid,myPreRR:at(t0,r0),myPostRR:at(t1,r1),myPreTierId:t0,myPostTierId:t1,
  myRRDetails:{beforeTier:t0,beforeRR:r0},myRefundedRR:0,myDerankProtected:false,...extra});
const parts=move=>Object.fromEntries(Object.entries(move).filter(([key,value])=>value&&key!=='change'&&key!=='paid'));

test('Net RR follows the rank: shields, 0 RR, rank-ups, drops and refunds',()=>{
  const cases=[
    [m(20,[19,30],[19,50]),20,{}],
    [m(17,[22,84],[23,10]),26,{rankUp:9}],
    [m(-17,[23,9],[23,0]),-9,{floor:8}],
    [m(-17,[23,0],[22,83]),-17,{}],
    [m(-35,[13,0],[12,70]),-30,{floor:5}],
    [m(-18,[21,0],[21,0],{myDerankProtected:true}),0,{shield:18}],
    [m(-18,[20,44],[20,40],{myRefundedRR:14}),-4,{refund:14}],
    // Immortal goes on counting past 100.
    [m(20,[24,90],[25,110]),20,{}],
    [m(-20,[24,0],[23,80]),-20,{}],
  ];
  for(const [match,change,more] of cases){
    const move=rrMove(match);
    assert.equal(move.change,change);
    assert.deepEqual(parts(move),more);
  }
});

test('without reported positions the payout, the shield and the refund count',()=>{
  // The position before may come from an older game then, so it isn't used.
  const old={myRRDetails:{beforeTier:null,beforeRR:null}};
  assert.equal(rrMoved(m(-18,[21,60],[21,0],old)),-18);
  assert.equal(rrMoved(m(-18,[21,0],[21,0],{...old,myDerankProtected:true})),0);
  assert.equal(rrMoved({myRR:20,myRefundedRR:5}),25);
  assert.equal(rrMoved({myRR:null}),null);
  // The placement that reveals the rank starts without one.
  assert.equal(rrMoved(m(12,[0,0],[21,50],{myPreRR:null})),12);
});

test('a day adds its matches and dodges and says what it is made of',async()=>{
  const dodge=rrDodgeEntry({match_id:'d',match_length:0,last_change:-6,date:'2026-12-01T10:00:00Z',tier:{id:21},rr:0,tier_before_update:{id:21},rr_before_update:4});
  assert.deepEqual([dodge.change,dodge.moved],[-6,-4]);
  assert.equal(rrDodgeEntry({match_id:'d',match_length:0,last_change:-6,date:'2026-12-01T10:00:00Z'}).moved,-6);
  const day=rrDayMove([m(20,[20,84],[21,10]),m(-18,[21,0],[21,0],{myDerankProtected:true}),{myRR:null}],[dodge]);
  assert.deepEqual([day.total,day.count,day.paid,day.shield,day.rankUp,day.dodged,day.dodges],[22,2,2,18,6,-4,1]);
  const {dayRRText,rrChangeText}=await load('/src/app/pages/Matches.jsx');
  assert.equal(dayRRText(day),'Net RR, how far your rank moved this day: +2 paid by the matches, +18 kept by a Rank Shield, +6 for starting a new rank at 10 RR, −4 for a dodge');
  assert.equal(dayRRText(rrDayMove([m(20,[19,30],[19,50])])),'Net RR: how far your rank moved this day');
  assert.match(rrChangeText(m(17,[22,84],[23,10]),false),/A new rank starts at 10 RR or more, so your rank moved \+26$/);
  assert.match(rrChangeText(m(-17,[23,9],[23,0]),false),/only moved −9: a loss stops at 0 RR$/);
});
