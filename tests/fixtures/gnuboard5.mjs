// Synthetic Gnuboard5-shaped data, no actual account or personal data.
const tick=String.fromCharCode(96),ident=s=>tick+s+tick;
export const timestamp='2024-01-02 09:00:00';
export function post(id,fields={}){
 return {wr_id:id,wr_num:-id,wr_reply:'',wr_parent:id,wr_is_comment:0,wr_comment:0,wr_comment_reply:'',wr_option:'',wr_subject:'Original title',wr_content:'Original text',mb_id:'old_writer',wr_datetime:timestamp,wr_file:0,wr_link1:'',wr_link2:'',...Object.fromEntries(Array.from({length:10},(_,i)=>['wr_'+(i+1),''])),wr_password:'SYNTHETIC_UNUSED_HASH',wr_email:'unused@invalid.test',wr_ip:'192.0.2.10',wr_last:'2024-01-02 09:30:00',...fields};
}
export function comment(id,parent,fields={}){
 return post(id,{wr_num:-parent,wr_parent:parent,wr_is_comment:1,wr_comment:1,wr_subject:'',mb_id:'old_commenter',wr_datetime:'2024-01-02 09:00:01',...fields});
}
const tableSql=(name,columns,rows,explicit)=>{
 const q=v=>typeof v==='number'?String(v):v===null?'NULL':"'"+String(v).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/\n/g,'\\n').replace(/\r/g,'\\r').replace(/\t/g,'\\t').replace(/\0/g,'\\0')+"'";
 return 'DROP TABLE IF EXISTS '+ident(name)+';\nCREATE TABLE '+ident(name)+' (\n'+columns.map(c=>ident(c)+' text NOT NULL').join(',\n')+',\n KEY '+ident('fixture_index')+' ('+ident(columns[0])+')\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;\n'+
 (rows.length?'LOCK TABLES '+ident(name)+' WRITE;\n/*!40000 ALTER TABLE '+ident(name)+' DISABLE KEYS */;\nINSERT INTO '+ident(name)+(explicit?' ('+columns.map(ident).join(',')+')':'')+' VALUES\n'+rows.map(r=>'('+columns.map(c=>q(r[c])).join(',')+')').join(',\n')+';\n/*!40000 ALTER TABLE '+ident(name)+' ENABLE KEYS */;\nUNLOCK TABLES;\n':'');
};
export function fixtureDump({prefix='g5_',explicit=false,boards=[{table:'free',rows:[post(1,{wr_comment:2,wr_subject:"한글 제목 '따옴표'",wr_content:"한글 😀\nA; B\\C 'quoted' /* text */"}),comment(2,1),comment(3,1,{wr_comment_reply:'A',wr_datetime:'2024-01-02 09:00:02',mb_id:'old_writer'})]}],groups=[{gr_id:'public',gr_device:'both',gr_use_access:0}],files=[],modernFiles=true}={}){
 const meta=boards.map(b=>({bo_table:b.table,gr_id:'public',bo_subject:'자유게시판',bo_device:'both',bo_list_level:1,bo_read_level:1,bo_read_point:0,bo_download_level:1,bo_download_point:0,bo_use_secret:1,bo_use_cert:'',bo_notice:'',bo_count_write:b.rows.filter(r=>r.wr_is_comment===0).length,bo_count_comment:b.rows.filter(r=>r.wr_is_comment===1).length,...b.meta}));
 let dump="-- MySQL dump synthetic fixture\n/*!40101 SET NAMES utf8mb4 */;\n/*!40101 SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;\n";
 dump+=tableSql(prefix+'board',Object.keys(meta[0]),meta,explicit);
 dump+=tableSql(prefix+'group',['gr_id','gr_device','gr_use_access'],groups,explicit);
 dump+=tableSql(prefix+'board_file',['bo_table','wr_id','bf_no','bf_source','bf_file','bf_filesize',...(modernFiles?['bf_fileurl','bf_thumburl','bf_storage']:[])],files.map(f=>({bf_no:0,bf_source:'original.bin',bf_file:'unused.bin',bf_filesize:4,bf_fileurl:'',bf_thumburl:'',bf_storage:'',...f})),explicit);
 // A complete dump can have unrelated credential-bearing tables; no output uses them.
 dump+=tableSql(prefix+'member',['mb_id','mb_password','mb_email'],[{mb_id:'old_writer',mb_password:'SYNTHETIC_MEMBER_HASH',mb_email:'unused@invalid.test'}],explicit);
 for(const b of boards)dump+=tableSql(prefix+'write_'+b.table,Object.keys(post(1)),b.rows,explicit);
 return dump;
}
export const fixtureConfig=(boards=['free'],prefix='g5_')=>({format:'cloudboard-gnuboard5-v1',source:'g5-fixture',prefix,timezone_offset_minutes:540,boards:boards.map((table,i)=>({table,slug:'archive-'+(i+1)}))});
