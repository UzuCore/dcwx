// Seek the adjacent post within the current pin group first, then cross the
// group boundary. Keep the two existing indexes and avoid OFFSET/full sorts.
// Only fixed SQL expressions are passed by the read routes, never user input.
export function neighborIdSql(previous:boolean,chronological:boolean,eligible:string){
 const direction=previous?'ASC':'DESC',op=previous?'>':'<';
 const index=chronological?'posts_board_chrono_idx':'posts_board_idx';
 const seek=chronological?'(n.created_at,n.id)'+op+'(p.created_at,p.id)':'n.id'+op+'p.id';
 const order=(chronological?'n.created_at '+direction+',':'')+'n.id '+direction;
 const candidate='SELECT n.id FROM posts n INDEXED BY '+index+' WHERE n.board_id=p.board_id AND n.deleted=0 AND ';
 const tail=' AND ('+eligible+') AND EXISTS(SELECT 1 FROM users nu WHERE nu.id=n.author_id) ORDER BY '+order+' LIMIT 1';
 const same='('+candidate+'n.pinned=p.pinned AND '+seek+tail+')';
 const other=previous?1:0;
 return 'COALESCE('+same+',CASE WHEN p.pinned<>'+other+' THEN ('+candidate+'n.pinned='+other+tail+') END)';
}
