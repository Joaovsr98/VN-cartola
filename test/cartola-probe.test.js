import test from 'node:test';
import assert from 'node:assert/strict';
import {probe} from '../scripts/cartola-probe.js';
const env={CARTOLA_READ_AUTHORIZED:'true'};
test('disabled without exact authorization; no request',async()=>{
 for(const value of [undefined,'false','TRUE']){
  let calls=0;
  const r=await probe({env:{CARTOLA_READ_AUTHORIZED:value},readMarket:async()=>{calls++;}});
  assert.deepEqual(r,{ok:false,state:'disabled'});assert.equal(calls,0);
 }
});
test('one read, only sanitized market metadata',async()=>{
 let calls=0;
 const {elapsedMs,...r}=await probe({env,readMarket:async()=>{calls++;return {round:38,status:1,season:2026,gameOver:true,private:'not exported'};}});
 assert.deepEqual(r,{ok:true,state:'reachable',round:38,status:1,season:2026,gameOver:true});assert.equal(calls,1);assert.ok(elapsedMs>=0);
});
test('520 and explicit access denial are reported without retry or raw error',async()=>{
 for(const [status,code] of [[520,'http'],[401,'access-limited'],[403,'access-limited'],[429,'access-limited']]){
  let calls=0;
  const {elapsedMs,...r}=await probe({env,readMarket:async()=>{calls++;throw Object.assign(Error('private'),{code,upstreamStatus:status});}});
  assert.deepEqual(r,{ok:false,state:'failed',code,httpStatus:status});assert.equal(calls,1);assert.ok(elapsedMs>=0);
 }
});
