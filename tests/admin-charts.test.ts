import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chartScale,trendChart,activitySeries,storageGauge,operationMeter} from '../src/admin-charts.ts';

test('chart scale is integer, positive and includes all bounded actual counts',()=>{
 for(const values of [[],[0,0],[1],[3,7],[1000,2001],[NaN,-1]]){
  const n=chartScale(values);
  assert.ok(Number.isSafeInteger(n)&&n>=4&&n%4===0);
  assert.ok(values.filter(Number.isFinite).every(v=>v<=n));
 }
});
test('chart orders dates, renders true series totals and escapes labels',()=>{
 const html=trendChart('<img onerror=x>',[{day:20798,posts:7,comments:0,users:1},{day:20797,posts:3,comments:2,users:0}],activitySeries,'<script>x</script>');
 assert.ok(html.includes('&lt;img onerror=x&gt;')&&html.includes('&lt;script&gt;'));
 assert.ok(html.includes('게시글 <b>10</b>')&&html.includes('댓글 <b>2</b>'));
 assert.ok(html.indexOf('게시글 3건')<html.indexOf('게시글 7건'));
 assert.equal((html.match(/class="chart-point"/g)||[]).length,6);
 assert.equal((html.match(/class="chart-hover"/g)||[]).length,2);
 assert.ok(!html.includes('NaN')&&!html.includes('<script>')&&!html.includes('style='));
 assert.ok(trendChart('empty',[{day:20798,posts:0}],activitySeries,'').includes('모두 0'));
 assert.ok(trendChart('empty',[],activitySeries,'').includes('집계된 기록이 없습니다.'));
});
test('quota graph handles zero, exceeded quota, missing data and actual byte values',()=>{
 assert.ok(storageGauge(null).includes('확인 불가'));
 assert.ok(storageGauge({used_bytes:0,max_bytes:9000,warning_bytes:8000}).includes('stroke-dasharray="0 100"'));
 const full=storageGauge({used_bytes:12000,max_bytes:10000,warning_bytes:8000});
 assert.ok(full.includes('120%')&&full.includes('12,000')&&full.includes('stroke-dasharray="100 0"')&&full.includes('저장 차단'));
 assert.ok(storageGauge({used_bytes:1,max_bytes:10000,warning_bytes:8000}).includes('&lt; 0.1%'));
 assert.ok(operationMeter(12,10).includes('value="10"')&&operationMeter(12,10).includes('12 / 10'));
});
