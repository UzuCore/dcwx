import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {staffNoticeFilters,staffNoticePageSql,staffNoticePageArgs,staffNoticePage,staffNoticeUrl,type StaffNoticeRow} from '../src/community-services.ts';
import {staffMemberPath,staffMemberReturn,staffMemberSql,staffMemberGrantsSql,staffOverviewSql,staffTargetsSql,staffMemberGroupsSql,staffMemberMarkup,type StaffMember,type StaffMemberGrant,type StaffTarget,type StaffGroup} from '../src/staff-overview.ts';
function fixture(){
 const sql=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','admin@invalid.test','Admin','fixture','admin',10),(2,'owner','owner@invalid.test','Owner','fixture','member',2),(3,'staff','staff@invalid.test','Staff','fixture','member',3),(4,'other','other@invalid.test','Other','fixture','member',1); INSERT INTO board_groups(id,name) VALUES(2,'Other group'); INSERT INTO boards(id,slug,group_id,name) VALUES(3,'other-board',2,'Other board'); INSERT INTO posts(id,board_id,author_id,title,body,secret) VALUES(1,2,2,'Public','public body',0),(2,2,2,'Private','private body',1),(3,3,2,'Other','other body',0);");
 return sql;
}
test('delegated notice paging reaches old notices, safely traverses sparse title results and excludes other boards and secrets',()=>{
 const sql=fixture();
 sql.exec("INSERT INTO staff_grants VALUES(3,'board',2); UPDATE posts SET pinned=1 WHERE id=1; UPDATE posts SET title='Needle 100%_ literal' WHERE id=1; BEGIN");
 const insert=sql.prepare("INSERT INTO posts(id,board_id,author_id,title,body,secret,pinned) VALUES(?,2,1,?,'fixture',?,?)");
 for(let id=4;id<=1105;id++)insert.run(id,id===4?'Needle 100%X literal':'Recent '+id,id>600?1:0,id===5?1:0);
 sql.exec('COMMIT');
 const query=(mode:string,q:string,before?:string,board=2,actor=3)=>{
  const f=staffNoticeFilters(mode,q,before)!;
  return staffNoticePage(sql.prepare(staffNoticePageSql(f.mode,!!f.q)).all(...staffNoticePageArgs(board,actor,f)) as unknown as StaffNoticeRow[]);
 };
 let f=query('all','');
 assert.equal(f.posts.length,0);assert.equal(f.next,606);
 f=query('all','',String(f.next));assert.equal(f.posts.length,50);assert.equal(f.posts[0].id,600);assert.equal(f.next,551);
 let found:number[]=[];let cursor:string|undefined;
 for(let i=0;i<4;i++){const page=query('all','100%_',cursor);found.push(...page.posts.map(x=>x.id));if(!page.next)break;cursor=String(page.next);}
 assert.deepEqual(found,[1]);
 assert.deepEqual(query('pinned','').posts.map(x=>x.id),[5,1]);
 assert.deepEqual(query('all','',undefined,3,3),{posts:[],next:0});
 assert.deepEqual(query('all','',undefined,2,4),{posts:[],next:0});
 assert.equal(staffNoticeUrl(2,staffNoticeFilters('pinned','100%_', '10')!),'/staff/boards/2?mode=pinned&q=100%25_&before=10');
 for(const raw of ['0','-1','1.5','1e3','9007199254740992','01'])assert.equal(staffNoticeFilters('all','',raw),null);
 assert.equal(staffNoticeFilters('wrong','',undefined),null);assert.equal(staffNoticeFilters('all','x'.repeat(81),undefined),null);
 sql.exec("UPDATE boards SET read_cost=1 WHERE id=2; UPDATE settings SET value='1' WHERE key='points_enabled'");
 assert.deepEqual(query('pinned',''),{posts:[],next:0});
 sql.exec("UPDATE settings SET value='0' WHERE key='points_enabled'; DELETE FROM staff_grants");
 assert.deepEqual(query('pinned',''),{posts:[],next:0});
 sql.close();
});
test('member permission overview uses only existing exact grants and group memberships, with safe target and return markup',()=>{
 const sql=fixture();
 sql.exec("INSERT INTO staff_grants VALUES(3,'inquiry',0),(3,'board',2),(4,'board',3); INSERT INTO staff_menu_grants VALUES(3,'storage'); INSERT INTO staff_board_presentation_grants VALUES(3,2,'read'); INSERT INTO group_members VALUES(1,3); UPDATE users SET display_name='<script>literal</script>' WHERE id=3");
 const now=Math.floor(Date.now()/1000);
 sql.prepare("INSERT INTO polls(title,options,min_level,closes_at,created_by) VALUES(?,?,?,?,1)").run('QA poll','["A","B"]',1,now+86400);
 sql.exec("INSERT INTO staff_item_grants VALUES(3,'poll',1,'write')");
 const member=sql.prepare(staffMemberSql).get(3) as unknown as StaffMember;
 const grants=sql.prepare(staffMemberGrantsSql).all(3,3,3,3) as unknown as StaffMemberGrant[];
 const groups=sql.prepare(staffMemberGroupsSql).all(3) as unknown as StaffGroup[];
 const targets=staffTargetsSql.map(s=>sql.prepare(s).all() as unknown as StaffTarget[]);
 assert.deepEqual(grants.map(g=>g.family),['display','item','menu','service','service']);
 assert.equal(groups.length,1);assert.equal(groups[0].id,1);
 assert.deepEqual(sql.prepare(staffOverviewSql).all(0).map(r=>[r.id,r.n]),[[3,5],[4,1]]);
 assert.deepEqual(sql.prepare(staffOverviewSql).all(3).map(r=>r.id),[4]);
 assert.equal(sql.prepare(staffMemberSql).get(1),undefined);
 const html=staffMemberMarkup(member,grants,targets,groups,'a'.repeat(64));
 assert.ok(html.includes('&lt;script&gt;literal&lt;/script&gt;')&&!html.includes('<script>literal</script>'));
 for(const path of ['/admin/staff/revoke','/admin/staff-menus/revoke','/admin/staff-items/revoke','/admin/staff-board-display/revoke','/admin/group-access/1/revoke'])assert.ok(html.includes('action="'+path+'"'));
 assert.ok(html.includes('name="return_to_member" value="1"')&&!html.includes('@invalid.test'));
 assert.equal(staffMemberReturn({return_to_member:'1',user_id:'3'},3,'/admin/staff'),staffMemberPath(3));
 for(const fields of [{return_to_member:'https://evil.invalid',user_id:'3'},{return_to_member:'1',user_id:'4'},{return_to_member:'1',user_id:'03'}])assert.equal(staffMemberReturn(fields,3,'/admin/staff'),'/admin/staff');
 sql.exec('UPDATE users SET active=0 WHERE id=3');
 const blocked=sql.prepare(staffMemberSql).get(3) as unknown as StaffMember;
 assert.deepEqual(sql.prepare(staffMemberGrantsSql).all(3,3,3,3),[]);
 assert.deepEqual(sql.prepare(staffMemberGroupsSql).all(3),[]);
 assert.ok(!staffMemberMarkup(blocked,[],[],[],'csrf').includes('권한 부여'));
 sql.close();
});
