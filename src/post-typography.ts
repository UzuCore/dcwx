// Normalize imported body typography without changing source records,
// document structure, semantic emphasis, image alignment or table formatting.
const textClass=/^legacy-(?:size-(?:8|11|14|16|18)|color-(?:yellow|white|blue|red)|bg-black|font-sans)$/;
const layoutClass=/^legacy-(?:underline|align-(?:left|center|right|justify))$/;
export function legacyPresentationClass(value:string,inTable:boolean){
 return layoutClass.test(value)||(inTable&&textClass.test(value));
}
export const isLegacyTypographyClass=(value:string)=>textClass.test(value);
