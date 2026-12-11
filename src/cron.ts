import {maintain} from './maintenance';
type CronBindings={DB:D1Database;FILES:R2Bucket};
export default {
 fetch(){return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});},
 scheduled(controller:ScheduledController,env:CronBindings,ctx:ExecutionContext){
  ctx.waitUntil(maintain(env.DB,env.FILES,Math.floor(controller.scheduledTime/1000)).then(result=>console.log('CloudBoard maintenance',result)).catch(()=>console.error('CloudBoard maintenance failed; will retry')));
 }
};
