import worker from './index';
import {stalePageAsset} from './page-assets';
// Pages owns the HTTP entry; only the dedicated cron Worker runs maintenance.
export default {
 fetch(request:Request,env:Parameters<typeof worker.fetch>[1]&{PAGES_CANONICAL_HOST?:string;EDITOR_PRIVATE?:string;EDITOR_GPL?:string},ctx:ExecutionContext){
  const url=new URL(request.url),target=env.PAGES_CANONICAL_HOST||'dcwxx.pages.dev';
  const local=url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname);
  if(!local&&url.hostname!==target){
   return new Response('Not found',{status:404,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'}});
  }
  const alias=(request.method==='GET'||request.method==='HEAD')?stalePageAsset(url.pathname):null;
  if(alias)return new Response(null,{status:302,headers:{Location:alias,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'}});
  return worker.fetch(request,{...env,DEVELOPMENT_PREVIEW:'1'},ctx);
 }
};
