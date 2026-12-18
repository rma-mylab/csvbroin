import assert from 'node:assert/strict';
import test from 'node:test';
import {createReceiptGate} from '../prototype/combined-check/web-receipt.mjs';

const empty = {rowKey:'', receiptId:''};
const reply = (rowKey, receiptId) => ({rowKey,receiptId,confirmed:true});
function sent(baseline=empty,key='001') {
  const g=createReceiptGate(); assert.equal(g.arm(key,baseline),'ARMED');
  assert.equal(g.dispatch(),'DISPATCH_ONCE'); return g;
}
test('fresh final receipt for exact raw key; different rows can be processed in order',()=>{
  const g=sent(reply('000','R0'));
  assert.equal(g.observe(reply('001','R1')),'RECEIPT_CONFIRMED');
  assert.equal(g.arm('002',reply('001','R1')),'ARMED');
  assert.equal(g.dispatch(),'DISPATCH_ONCE');
  assert.equal(g.observe(reply('002','R2')),'RECEIPT_CONFIRMED');
  assert.equal(g.arm('001',reply('002','R2')),'NOT_DISPATCHED');
});
test('missing, ambiguous, pending, stale, reused or wrong-row evidence cannot trigger replay or the next row',()=>{
  for(const observation of [null, [], {}, {rowKey:'001',receiptId:'R1'}, {...reply('001','R1'),confirmed:false},
      reply('000','R0'), reply('001','R0'), reply('1','R1'), reply('001 ','R1'), reply('001',''), reply('001','   ')]) {
    const g=sent(reply('000','R0')); assert.equal(g.observe(observation),'RESULT_UNKNOWN');
    assert.equal(g.dispatch(),'RESULT_UNKNOWN');
    assert.equal(g.arm('002',empty),'RESULT_UNKNOWN');
  }
  const g=sent(); g.observe(reply('001','R1')); g.arm('002',empty); g.dispatch();
  assert.equal(g.observe(reply('002','R1')),'RESULT_UNKNOWN');
});
test('same row already present, absent/partial mappings: no dispatch; timeout after dispatch: no new attempt',()=>{
  for(const baseline of [reply('001','R1'),null,{}, {rowKey:'',receiptId:'R1'}, {rowKey:' ',receiptId:'R1'}]){
    const g=createReceiptGate(); assert.equal(g.arm('001',baseline),'NOT_DISPATCHED'); assert.equal(g.dispatch(),'NOT_DISPATCHED');
  }
  const g=sent(); assert.equal(g.stop(),'RESULT_UNKNOWN'); assert.equal(g.dispatch(),'RESULT_UNKNOWN');
  const d=sent(); assert.equal(d.dispatch(),'RESULT_UNKNOWN');
  const s=createReceiptGate(); s.arm('001',empty); assert.equal(s.stop(),'NOT_DISPATCHED'); assert.equal(s.dispatch(),'NOT_DISPATCHED');
});
test('20 row batch cap excludes prior receipt baseline; next row must be prepared separately',()=>{
  const g=createReceiptGate();
  for(let n=1;n<=20;n++){
    assert.equal(g.arm('K'+n,reply('K'+(n-1),'N'+(n-1))),'ARMED');
    assert.equal(g.dispatch(),'DISPATCH_ONCE');
    assert.equal(g.observe(reply('K'+n,'N'+n)),'RECEIPT_CONFIRMED');
  }
  assert.equal(g.arm('K21',empty),'NOT_DISPATCHED');
});
