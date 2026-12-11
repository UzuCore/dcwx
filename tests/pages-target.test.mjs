import {test} from 'node:test';
import assert from 'node:assert/strict';
import {projectForHost} from '../scripts/pages-target.mjs';
test('deployment resolves the existing project by exact canonical hostname, not a mutable project name',()=>{
 const p={'Project Name':'dcwx','Project Domains':'dcwxx.pages.dev'};
 assert.equal(projectForHost([p]),'dcwx');
 assert.equal(projectForHost([{'Project Name':'dcwxx','Project Domains':'dcwxx.pages.dev'}]),'dcwxx');
 assert.throws(()=>projectForHost([{'Project Name':'dcwxx','Project Domains':'different.pages.dev'}]),/Exactly one/);
 assert.throws(()=>projectForHost([p,{...p,'Project Name':'other'}]),/Exactly one/);
 assert.throws(()=>projectForHost([{'Project Name':'../bad','Project Domains':'dcwxx.pages.dev'}]),/Exactly one/);
});
