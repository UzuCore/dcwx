export const NICKNAME_DEFAULT_DAYS=30;
export const NICKNAME_MAX_DAYS=3650;
export function nicknameDays(raw:unknown){
 const value=String(raw??'');
 return /^\d{1,4}$/.test(value)&&Number(value)<=NICKNAME_MAX_DAYS?Number(value):NICKNAME_DEFAULT_DAYS;
}
export function nicknameAvailableAt(created:number,changed:number,days:number){
 return days===0?0:Math.max(created,changed)+days*86400;
}
// Compare against the policy and current row in the same atomic statement.
// A concurrent change cannot reset the cooldown by using an old page.
const daysSql="COALESCE((SELECT CASE WHEN length(value) BETWEEN 1 AND 4 AND value NOT GLOB '*[^0-9]*' AND CAST(value AS INTEGER)<=3650 THEN CAST(value AS INTEGER) ELSE 30 END FROM settings WHERE key='nickname_change_days'),30)";
export const profileUpdateSql="UPDATE users SET display_name=?,bio=?,profile_public=? WHERE id=? AND active=1 AND (role='admin' OR display_name=? OR "+daysSql+"=0 OR max(created_at,nickname_changed_at)+"+daysSql+"*86400<=unixepoch()) RETURNING id";
