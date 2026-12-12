import {groupGate} from './group-access.ts';

// The board ID has already been resolved by the route. Recheck group access
// at the time the list is read, but do so once per statement rather than
// correlating the same group membership lookup with every matching post.
export function boardListScope(board:number,admin:boolean,uid:number){
 const where=['p.board_id=?','p.deleted=0','EXISTS(SELECT 1 FROM boards b WHERE b.id=? AND '+groupGate('b.group_id','?','?=1')+')'];
 const args:(number|string)[]=[board,board,admin?1:0,uid];
 if(!admin){where.push('(p.secret=0 OR p.author_id=?)');args.push(uid)}
 return {where,args};
}
