// Sample rendered pixels, not CSS declarations. Yellow cores and dark ink
// are counted separately from the bright, strictly neutral brain surface.
export function brainPalette(canvas){
 const c=document.createElement('canvas');c.width=canvas.width;c.height=canvas.height;
 const ctx=c.getContext('2d');ctx.drawImage(canvas,0,0);
 const pixels=ctx.getImageData(0,0,c.width,c.height).data;
 let opaque=0,neutral=0,white=0,yellow=0,ink=0;
 for(let i=0;i<pixels.length;i+=4){
  if(pixels[i+3]<250)continue;
  const r=pixels[i],g=pixels[i+1],b=pixels[i+2],lo=Math.min(r,g,b),hi=Math.max(r,g,b);opaque++;
  if(lo>=230&&hi-lo<=1)neutral++;
  if(lo>=254)white++;
  if(r>=230&&g>=180&&r-b>=35)yellow++;
  if(hi<60)ink++;
 }
 return {opaque,neutral,white,yellow,ink};
}
export function whiteBrainPalette(p){
 return p.opaque>10000&&p.neutral/p.opaque>.45&&p.white>100&&p.yellow>1000&&p.ink>1000;
}
