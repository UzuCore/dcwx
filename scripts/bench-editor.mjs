import {performance} from 'node:perf_hooks';
import {sanitizeRich,renderBody} from '../src/editor.ts';
const normal='<p><strong>CloudBoard</strong> Rich post example with a <a href="https://example.invalid/">link</a>.</p>'.repeat(20);
const large='<p><strong>CloudBoard formatted post</strong> with a longer text segment and <em>emphasis</em>.</p>'.repeat(200);
function measure(fn){for(let i=0;i<30;i++)fn();const times=[];for(let i=0;i<100;i++){const t=performance.now();fn();times.push(performance.now()-t);}times.sort((a,b)=>a-b);return {median_ms:+times[50].toFixed(4),p95_ms:+times[95].toFixed(4)};}
const n=sanitizeRich(normal),l=sanitizeRich(large);
if(!n||!l)throw Error('Benchmark fixtures exceed configured limit');
console.log(JSON.stringify({iterations:100,normal:{input_chars:normal.length,write:measure(()=>sanitizeRich(normal)),read:measure(()=>renderBody({body:n.text,body_html:n.html}))},large:{input_chars:large.length,write:measure(()=>sanitizeRich(large)),read:measure(()=>renderBody({body:l.text,body_html:l.html}))},legacy:{chars:n.text.length,read:measure(()=>renderBody({body:n.text}))}},null,2));
