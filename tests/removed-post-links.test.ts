import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {draftPayload} from '../src/drafts.ts';

test('obsolete related link form values do not enter new drafts',()=>{
 const fields=draftPayload({title:'draft',body:'<p><a href="https://example.invalid/body">body link</a></p>',body_format:'html',link_1:'javascript:alert(1)',link_2:'https://example.invalid/obsolete'});
 assert.ok(fields);assert.equal(fields.link_1,undefined);assert.equal(fields.link_2,undefined);
 assert.ok(fields.body.includes('https://example.invalid/body'));
});
test('historic related link data stays intact and new posts default to no links',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@example.invalid','Owner','fixture','member',2);INSERT INTO posts(id,board_id,author_id,title,body,link_1,link_2,link_1_hits,link_2_hits) VALUES(1,2,1,'Historic','Body','https://example.invalid/a','https://example.invalid/b',4,2);INSERT INTO posts(id,board_id,author_id,title,body) VALUES(2,2,1,'Ordinary','Body');UPDATE posts SET title='Edited' WHERE id=1");
  assert.deepEqual({...db.prepare('SELECT link_1,link_2,link_1_hits,link_2_hits FROM posts WHERE id=1').get()},{link_1:'https://example.invalid/a',link_2:'https://example.invalid/b',link_1_hits:4,link_2_hits:2});
  assert.deepEqual({...db.prepare('SELECT link_1,link_2,link_1_hits,link_2_hits FROM posts WHERE id=2').get()},{link_1:'',link_2:'',link_1_hits:0,link_2_hits:0});
 }finally{db.close()}
});
