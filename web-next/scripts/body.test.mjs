import test from 'node:test';
import assert from 'node:assert/strict';
import {readBoundedText,BodyLimitError} from '../app/request-body.ts';
test('chunked requests obey the byte limit even without Content-Length',async()=>{
 let cancelled=false;
 const body=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(32769));},cancel(){cancelled=true;}});
 const request=new Request('http://localhost/',{method:'POST',body,duplex:'half'});
 await assert.rejects(readBoundedText(request,32768),BodyLimitError);assert(cancelled);
});
test('UTF-8 limits count bytes and valid small forms are preserved',async()=>{
 assert.equal(await readBoundedText(new Request('http://localhost/',{method:'POST',body:'ticket=abc'}),1024),'ticket=abc');
 await assert.rejects(readBoundedText(new Request('http://localhost/',{method:'POST',body:'éé'}),3),BodyLimitError);
});
