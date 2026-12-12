import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readStoredFile} from '../src/file-read.ts';

test('HEAD uses metadata only and retains size and MIME validation',async()=>{
 let heads=0,gets=0;
 const bucket={async head(key:string){heads++;return key==='missing'?null:{size:20000000,httpMetadata:{contentType:'image/png'}}},async get(){gets++;throw Error('HEAD must not open a stream')}} as unknown as R2Bucket;
 assert.deepEqual(await readStoredFile(bucket,'fixture',20000000,true,'image/png'),{body:null});
 assert.equal(await readStoredFile(bucket,'fixture',1,true),null);
 assert.equal(await readStoredFile(bucket,'fixture',20000000,true,'image/jpeg'),null);
 assert.equal(await readStoredFile(bucket,'missing',1,true),null);
 assert.equal(heads,4);assert.equal(gets,0);
});
test('GET returns the original stream and cancels invalid objects',async()=>{
 let canceled=0,gets=0;
 const stream=()=>new ReadableStream<Uint8Array>({start(c){c.enqueue(new Uint8Array([1,2,3]))},cancel(){canceled++}});
 const original=stream();
 const bucket={async get(key:string){gets++;return key==='missing'?null:{size:3,httpMetadata:{contentType:'image/png'},body:key==='ok'?original:stream()}},async head(){throw Error('GET must not add a metadata round trip')}} as unknown as R2Bucket;
 assert.equal((await readStoredFile(bucket,'ok',3,false,'image/png'))?.body,original);
 assert.equal(await readStoredFile(bucket,'wrong',4,false),null);
 assert.equal(await readStoredFile(bucket,'wrong',3,false,'image/jpeg'),null);
 assert.equal(await readStoredFile(bucket,'missing',3,false),null);
 assert.equal(canceled,2);assert.equal(gets,4);
 await original.cancel();
});
test('invalid object remains unavailable even if storage stream cancellation rejects',async()=>{
 const bucket={async get(){return {size:3,body:new ReadableStream({cancel(){throw Error('cancel rejected')}})}}} as unknown as R2Bucket;
 assert.equal(await readStoredFile(bucket,'invalid',4,false),null);
});
