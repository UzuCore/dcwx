// Generate the private cron-only Worker configuration from existing bindings.
import {readFileSync,writeFileSync} from 'node:fs';
const live=process.argv.includes('--live'),source=JSON.parse(readFileSync(live?'wrangler.preview.jsonc':'wrangler.jsonc','utf8'));
if(source.name!=='dcwx'||source.d1_databases?.length!==1||source.d1_databases[0].binding!=='DB'||source.d1_databases[0].database_name!=='cloudboard-db'||source.r2_buckets?.length!==1||source.r2_buckets[0].binding!=='FILES'||source.r2_buckets[0].bucket_name!=='cloudboard-files')throw Error('Unexpected maintenance bindings');
const target={name:source.name,main:'src/cron.ts',compatibility_date:source.compatibility_date,workers_dev:false,preview_urls:false,placement:{region:'aws:ap-east-1'},d1_databases:source.d1_databases,r2_buckets:source.r2_buckets,triggers:{crons:['*/30 * * * *']},observability:{enabled:true}};
writeFileSync(live?'wrangler.cron.preview.jsonc':'wrangler.cron.local.jsonc',JSON.stringify(target,null,2)+'\n');
console.log('Cron-only configuration ready (no HTTP routes; every 30 minutes).');
