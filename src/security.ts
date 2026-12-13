export const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const hexBytes=Array.from({length:256},(_,x)=>x.toString(16).padStart(2,'0'));
export const hex = (b: Uint8Array) => {
 let out='';for(let i=0;i<b.length;i++)out+=hexBytes[b[i]];return out;
};
export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export async function digest(s: string) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))); }
export function equal(a:string,b:string) { if(a.length!==b.length) return false; let diff=0; for(let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i); return diff===0; }
const ITERATIONS=100000;
export async function hashPassword(password:string, salt=hex(crypto.getRandomValues(new Uint8Array(16)))) {
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:new TextEncoder().encode(salt),iterations:ITERATIONS},key,256);
 return 'pbkdf2-sha256$'+ITERATIONS+'$'+salt+'$'+hex(new Uint8Array(bits));
}
export async function verifyPassword(password:string, stored:string) {
 const p=stored.split('$'); if(p.length!==4||p[0]!=='pbkdf2-sha256'||p[1]!==String(ITERATIONS)||! /^[a-f0-9]{32}$/.test(p[2])||! /^[a-f0-9]{64}$/.test(p[3]))return false;
 return equal(await hashPassword(password,p[2]),stored);
}
export function validPassword(s:string) {return s.length>=8&&s.length<=128;}
export function validUsername(s:string) {return /^[a-zA-Z0-9_]{3,24}$/.test(s);}
export function validSlug(s:string) {return /^[a-z][a-z0-9-]{1,39}$/.test(s);}
export function validEmail(s:string) {if(s.toLowerCase()==='guest-writer@invalid.invalid')return false;return s.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);}
export function canAccess(level:number, required:number, active=true) {return active&&level>=required;}
export function sameOrigin(origin:string|undefined,url:string) {return origin===new URL(url).origin;}
export function escapeLike(s:string) {return s.replace(/[\\%_]/g,c=>'\\'+c);}
export function intRange(s:unknown,min:number,max:number,fallback:number){const n=Number(s);return Number.isInteger(n)&&n>=min&&n<=max?n:fallback;}
