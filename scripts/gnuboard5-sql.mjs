// Read a bounded ordinary UTF-8 mysqldump. Never execute the source SQL.
const fail=code=>{throw Error(code)};
const check=(ok,code)=>{if(!ok)fail(code)};
const tick=String.fromCharCode(96);
const escapes={'0':'\0','b':'\b','n':'\n','r':'\r','t':'\t','Z':'\x1a',"'":"'",'"':'"','\\':'\\','%':'\\%','_':'\\_'};
const namePattern=/^[A-Za-z0-9_]{1,64}$/;
function directive(s){
 check(!s.includes(';'),'unsupported_directive');
 check(!/\b(?:NO_BACKSLASH_ESCAPES|ANSI_QUOTES)\b/i.test(s),'unsupported_sql_mode');
 const m=s.match(/\bSET\s+NAMES\s+['"]?([A-Za-z0-9_]+)/i);
 if(m)check(/^utf8(?:mb3|mb4)?$/i.test(m[1]),'unsupported_encoding');
}
class Reader{
 constructor(text){this.text=text;this.i=0;this.buffer=null}
 skip(){
  const t=this.text;
  while(this.i<t.length){
   if(/\s/u.test(t[this.i])){this.i++;continue}
   if(t[this.i]==='#'||t.startsWith('--',this.i)&&(/\s/u.test(t[this.i+2]||' ')||this.i+2===t.length)){
    const end=t.indexOf('\n',this.i);this.i=end<0?t.length:end+1;continue;
   }
   if(t.startsWith('/*',this.i)){
    const end=t.indexOf('*/',this.i+2);check(end>=0,'unterminated_comment');
    const raw=t.slice(this.i+2,end);
    if(raw.startsWith('!')||raw.startsWith('M!')){
     const s=raw.replace(/^(?:M)?!\d{0,6}\s*/,'').trim();
     const simple=s.split(tick).join('');
     check(/^SET\s/i.test(s)||/^ALTER TABLE [A-Za-z0-9_]+ (?:DISABLE|ENABLE) KEYS$/i.test(simple)||/^\\-\s+enable the sandbox mode$/i.test(s),'unsupported_executable_comment');
     directive(s);
    }
    this.i=end+2;continue;
   }
   break;
  }
 }
 next(){
  if(this.buffer){const x=this.buffer;this.buffer=null;return x}
  this.skip();const t=this.text;
  if(this.i===t.length)return {type:'eof',v:''};
  const c=t[this.i++];
  if(c==="'"||c==='"'||c===tick){
   const type=c===tick?'ident':'string',parts=[];let start=this.i;
   while(this.i<t.length){
    const ch=t[this.i++];
    if(ch===c){
     parts.push(t.slice(start,this.i-1));
     if(t[this.i]===c){parts.push(c);this.i++;start=this.i;continue}
     return {type,v:parts.join('')};
    }
    if(ch==='\\'&&type==='string'){
     parts.push(t.slice(start,this.i-1));check(this.i<t.length,'unterminated_string');
     const esc=t[this.i++];parts.push(Object.hasOwn(escapes,esc)?escapes[esc]:esc);start=this.i;
    }
   }
   fail('unterminated_string');
  }
  if(/[A-Za-z0-9_$]/.test(c)){
   const start=this.i-1;while(this.i<t.length&&/[A-Za-z0-9_$]/.test(t[this.i]))this.i++;
   return {type:'word',v:t.slice(start,this.i)};
  }
  return {type:'symbol',v:c};
 }
 peek(){if(!this.buffer)this.buffer=this.next();return this.buffer}
 word(w){const x=this.peek();return x.type==='word'&&x.v.toUpperCase()===w}
 takeWord(w){if(!this.word(w))return false;this.next();return true}
 expectWord(w){check(this.takeWord(w),'unsupported_sql')}
 symbol(s){const x=this.peek();return x.type==='symbol'&&x.v===s}
 take(s){if(!this.symbol(s))return false;this.next();return true}
 expect(s){check(this.take(s),'unsupported_sql')}
 name(){const x=this.next();check(['ident','word'].includes(x.type)&&namePattern.test(x.v),'invalid_identifier');return x.v}
 value(){
  const x=this.next();
  if(x.type==='string')return x.v;
  if(x.type==='word'&&x.v.toUpperCase()==='NULL')return null;
  if(x.type==='word'&&/^0x[0-9a-f]+$/i.test(x.v))return {binary:true};
  if(x.type==='word'&&/^\d+$/.test(x.v))return x.v;
  if(x.type==='symbol'&&['-','+'].includes(x.v)){
   const n=this.next();check(n.type==='word'&&/^\d+$/.test(n.v),'unsupported_value');return x.v+n.v;
  }
  fail('unsupported_value');
 }
 rest(){while(!this.take(';'))check(this.next().type!=='eof','unterminated_statement')}
}
function validateColumns(names){check(names.length>0&&names.length<=256&&new Set(names).size===names.length,'invalid_columns');return names}
function columns(r){
 r.expect('(');const names=[r.name()];while(r.take(','))names.push(r.name());r.expect(')');return validateColumns(names);
}
function create(r){
 r.expectWord('TABLE');if(r.takeWord('IF')){r.expectWord('NOT');r.expectWord('EXISTS')}
 const table=r.name();r.expect('(');let depth=1,start=true;const names=[];
 while(depth){
  const x=r.next();check(x.type!=='eof'&&!(x.type==='symbol'&&x.v===';'),'invalid_create_table');
  if(depth===1&&start){
   if(x.type==='ident'||x.type==='word'&&!/^(PRIMARY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN|CHECK|FULLTEXT|SPATIAL)$/i.test(x.v)){
    check(namePattern.test(x.v),'invalid_columns');names.push(x.v);
   }
   start=false;
  }
  if(x.type==='symbol'){if(x.v==='(')depth++;else if(x.v===')')depth--;else if(x.v===','&&depth===1)start=true}
 }
 r.rest();return {table,names:validateColumns(names)};
}
export function readMysqlDump(text,selection,maxRows=100000){
 check(typeof text==='string'&&!text.includes('\0'),'invalid_dump');
 const r=new Reader(text),schemas=new Map(),tables=new Map([...selection.keys()].map(name=>[name,[]])),seen=new Set();
 let retained=0,statements=0;
 while(r.peek().type!=='eof'){
  if(r.take(';'))continue;
  check(++statements<=2000000,'statement_limit');
  if(r.takeWord('CREATE')){
   const {table,names}=create(r);
   if(selection.has(table)){
    check(!seen.has(table),'duplicate_table');
    const spec=selection.get(table),required=Array.isArray(spec)?spec:spec.required;
    check(required.every(k=>names.includes(k)),'missing_required_columns');schemas.set(table,names);seen.add(table);
   }
   continue;
  }
  if(r.takeWord('INSERT')){
   r.expectWord('INTO');const table=r.name(),names=r.symbol('(')?columns(r):schemas.get(table);
   r.expectWord('VALUES');
   if(!selection.has(table)){r.rest();continue}
   check(!!names,'missing_insert_columns');
   const spec=selection.get(table),required=Array.isArray(spec)?spec:spec.required,optional=Array.isArray(spec)?[]:spec.optional;
   check(required.every(k=>names.includes(k)),'missing_required_columns');
   if(schemas.has(table))check(names.every(k=>schemas.get(table).includes(k)),'unknown_insert_columns');
   if(schemas.has(table))check(optional.every(k=>!schemas.get(table).includes(k)||names.includes(k)),'missing_optional_source_column');
   const keep=names.map(k=>required.includes(k)||optional.includes(k));
   do{
    r.expect('(');const row=Object.create(null);
    for(let i=0;i<names.length;i++){if(i)r.expect(',');const value=r.value();if(keep[i]){check(value===null||typeof value==='string','unsupported_binary_column');row[names[i]]=value}}
    r.expect(')');check(++retained<=maxRows,'row_limit');tables.get(table).push(row);
   }while(r.take(','));
   r.expect(';');seen.add(table);continue;
  }
  if(r.takeWord('DROP')){
   r.expectWord('TABLE');if(r.takeWord('IF'))r.expectWord('EXISTS');
   check(!seen.has(r.name()),'table_redefinition');r.expect(';');continue;
  }
  if(r.takeWord('LOCK')){r.expectWord('TABLES');r.rest();continue}
  if(r.takeWord('UNLOCK')){r.expectWord('TABLES');r.expect(';');continue}
  if(r.takeWord('ALTER')){r.expectWord('TABLE');r.name();check(r.takeWord('DISABLE')||r.takeWord('ENABLE'),'unsupported_sql');r.expectWord('KEYS');r.expect(';');continue}
  if(r.takeWord('SET')){
   const parts=[];while(!r.take(';')){const x=r.next();check(x.type!=='eof'&&parts.length<1024,'unsupported_sql');parts.push(x.v)}
   directive('SET '+parts.join(' '));continue;
  }
  fail('unsupported_sql');
 }
 for(const name of selection.keys())check(seen.has(name),'missing_required_table');
 return {tables,retained,statements,schemas};
}
