import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const window={};
vm.runInNewContext(read('web/review.js'),{window});
const db=new Map();let at=1800000000000;
const storage={read:k=>db.get(k),write:(k,v)=>db.set(k,v),now:()=>at};
const journal=window.NobitexReview.journal(storage);
const op={coin:{nobitexSymbol:'UNIUSDT'},state:'ready',executionEligible:true,technicalTriggerReady:true,triggerReady:true,candidateCount:2,triggerCandleAt:at-300000,entryReference:5,target:6,stopLoss:4};
for(const bad of [{state:'wait'},{executionEligible:false},{triggerReady:false},{candidateCount:1}])journal.add({...op,...bad},true);
journal.add(op,false);assert.equal(journal.report().count,0);
journal.add(op,true); const original=journal.report(); assert.equal(original.count,1);
at+=1000;const id=original.rows[0].id;journal.delivery(id,'pending');
const reload=()=>window.NobitexReview.journal(storage);
assert.equal(reload().suppressRepeat(id),true);assert.equal(reload().report().rows[0].deliveryAt,undefined);
at+=9000;journal.add(op,true);journal.delivery(id,'posted');
assert.equal(reload().report().rows[0].requestedIso,new Date(at-9000).toISOString());
assert.equal(reload().report().rows[0].deliveryIso,new Date(at).toISOString());
assert.equal(reload().suppressRepeat(id),true);
assert.equal(original.rows[0].delivery,'notSent');
const saved=window.NobitexReview.journal(storage).report();
assert.equal(saved.count,1);assert.equal(saved.rows[0].delivery,'posted');assert.equal(saved.rows[0].deliveryAt,at);assert.equal(saved.rows[0].iso,new Date(at-10000).toISOString());
journal.add({...op,triggerCandleAt:at},true);assert.equal(journal.report().count,2);assert.equal(journal.report().unique,1);
const other=journal.report().rows[0].id;journal.delivery(other,'permission');assert.equal(reload().suppressRepeat(other),false);
journal.delivery(other,'unknown');assert.equal(reload().suppressRepeat(other),true);
const old=window.NobitexReview.journal({...storage,read:()=>null,prior:saved.rows}).report();assert.equal(old.rows[0].delivery,'legacy');
let written=false;const corrupt=window.NobitexReview.journal({...storage,read:()=>'{',write:()=>{written=true}});corrupt.add(op,true);assert.ok(corrupt.report().warning);assert.equal(written,false);
const calls=[];let parts=[],size=0,mode='ok';
const Native={
 async beginReport(opts){parts=[];size=opts.size;calls.push('begin');return {ticket:'test'}},
 async appendReport({ticket,index,chunk}){assert.equal(ticket,'test');assert.equal(parts.length,index);assert.ok(chunk.length<=65536&&chunk.isWellFormed());if(mode==='fail'&&index===1)throw Error('transfer');parts.push(chunk)},
 async saveReport(opts){assert.deepEqual(Object.keys(opts).sort(),['filename','ticket']);calls.push('save');return mode==='cancel'?{saved:false}:{saved:true,bytes:mode==='short'?0:size}},
 async abortReport(){calls.push('abort')}
};
vm.runInNewContext(read('src/native-bridge.js').replace(/^import .*$/gm,''),{window,Blob,Capacitor:{getPlatform:()=> 'android'},App:{addListener:async()=>{}},LocalNotifications:{},registerPlugin:()=>Native});
const bridge=window.NobitexNativeBridge;
const report='x'.repeat(65535)+'🔍'+(' گزارش ورود تأییدشده، تهران 🕒\n'.repeat(110000));
const send=()=>bridge.saveReport('test.json',report);
assert.equal((await send()).bytes,Buffer.byteLength(report));assert.equal(parts.join(''),report);assert.ok(parts.length>40);assert.equal(calls.join(','),'begin,save');
mode='cancel';assert.equal((await send()).saved,false);
mode='fail';await assert.rejects(send,/transfer/);assert.equal(calls.at(-1),'abort');
mode='short';await assert.rejects(send,/اندازه/);assert.equal(calls.at(-1),'abort');
const before=calls.length;await assert.rejects(bridge.saveReport('test.csv',''));await assert.rejects(bridge.saveReport('test.json','x'.repeat(33554433)));assert.equal(calls.length,before);
console.log('7.9.30 journal + simulated Android bridge passed: admission, persistence, delivery, duplicate handling, corrupt storage, '+size+' UTF-8 bytes, '+parts.length+' chunks, cancel/failure/truncation/size limits.');
