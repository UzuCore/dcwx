// Pages builds publish content-addressed copies of these public files.
// The original URLs remain available for direct Worker development and old pages.
export const pageAssetFallbacks={style:'/style.css?v=console-42',admin:'/admin.css?v=4',appearance:'/appearance.js?v=9',brand:'/dcwx-brand.svg?v=1',poster:'/dcwx-brand-poster.svg?v=1',crowd:'/crowd.js?v=15'} as const;
export type PageAssets={readonly [K in keyof typeof pageAssetFallbacks]:string};
const patterns={style:/^\/cb-static\/style-[a-f0-9]{24}\.css$/,admin:/^\/cb-static\/admin-[a-f0-9]{24}\.css$/,appearance:/^\/cb-static\/appearance-[a-f0-9]{24}\.js$/,brand:/^\/cb-static\/dcwx-brand-[a-f0-9]{24}\.svg$/,poster:/^\/cb-static\/dcwx-brand-poster-[a-f0-9]{24}\.svg$/,crowd:/^\/cb-static\/crowd-[a-f0-9]{24}\.js$/};
// Current hashed files bypass the Worker. If an old, already opened HTML
// page requests an expired hash after deployment, redirect without caching
// the wrong bytes at the immutable URL. Never redirect arbitrary paths.
export function stalePageAsset(path:string){
 for(const key of Object.keys(patterns) as (keyof PageAssets)[])if(patterns[key].test(path))return pageAssetFallbacks[key];
 return /^\/cb-static\/crowd-3d-[a-f0-9]{24}\.js$/.test(path)?'/crowd-3d.js?v=9':null;
}
export function pageAssets(raw?:string):PageAssets{
 if(!raw||raw.length>1024)return pageAssetFallbacks;
 try{
  const m=JSON.parse(raw);
  if(!m||!Object.keys(patterns).every(k=>typeof m[k]==='string'&&patterns[k as keyof PageAssets].test(m[k])))return pageAssetFallbacks;
  return {style:m.style,admin:m.admin,appearance:m.appearance,brand:m.brand,poster:m.poster,crowd:m.crowd};
 }catch{return pageAssetFallbacks}
}
