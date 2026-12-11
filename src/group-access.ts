// All expressions passed here are fixed SQL aliases or parameter placeholders.
export const publicGroup=(group='b.group_id')=>"(EXISTS(SELECT 1 FROM board_groups gg WHERE gg.id="+group+" AND gg.members_only=0))";
export const groupGate=(group='b.group_id',uid='actor.uid',admin='actor.admin=1')=>"("+admin+" OR "+publicGroup(group)+" OR EXISTS(SELECT 1 FROM group_members gm JOIN users gu ON gu.id=gm.user_id WHERE gm.group_id="+group+" AND gm.user_id="+uid+" AND gu.active=1 AND gu.role='member'))";
export const sameGroupPolicy=(src='src.group_id',dst='dst.group_id')=>"("+src+"="+dst+" OR ("+publicGroup(src)+" AND "+publicGroup(dst)+"))";
export const GROUP_MEMBER_LIMIT=500;
export const groupMemberInput=(raw:string)=>/^[1-9]\d{0,15}$/.test(raw)&&Number.isSafeInteger(Number(raw))?Number(raw):0;
