import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {memberExtraFilters,pointFilters,pointPageTotals,operationBudgets,maintenanceHealth} from '../src/admin-insights.ts';
import {ENGINE_VERSION} from '../src/version.ts';

test('member role and verification, ledger filter enum validation',()=>{
 assert.deepEqual(memberExtraFilters('member','yes'),{where:['role=?','email_verified_at IS NOT NULL'],args:['member']});
 assert.equal(memberExtraFilters('admin','x'),null);assert.equal(memberExtraFilters('admin OR 1=1',''),null);
 assert.deepEqual(pointFilters('adjustment','debit'),{sql:' AND l.kind=? AND l.delta<0',args:['adjustment']});
 assert.equal(pointFilters('adjustment','-1'),null);assert.equal(pointFilters('x','credit'),null);
 assert.deepEqual(pointPageTotals([{delta:10},{delta:-4},{delta:3}]),{credit:13,debit:4,net:9});
});
test('operation budgets reset only the expired UTC counter, do not report negative remaining',()=>{
 const date=new Date('2026-12-11T01:00:00Z');
 const [a,b]=operationBudgets([{kind:'A',day_key:'2026-12-10',month_key:'2026-12',day_count:5000,month_count:10},{kind:'B',day_key:'2026-12-11',month_key:'2026-12',day_count:21000,month_count:90}],date);
 assert.equal(a.daily,0);assert.equal(a.monthLeft,799990);assert.equal(b.dayLeft,0);
 assert.equal(operationBudgets([],date)[1].monthLeft,8000000);
 assert.equal(maintenanceHealth(0,10000).state,'unknown');assert.equal(maintenanceHealth(100,10000).state,'warning');assert.equal(maintenanceHealth(9900,10000).state,'normal');assert.equal(maintenanceHealth(10001,10000).state,'unknown');
});
test('runtime version matches package metadata',()=>{
 assert.equal(ENGINE_VERSION,JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version);
});
