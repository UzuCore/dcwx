import {escapeHtml as e} from './security.ts';
import {input} from './views.ts';
export type ExtraLabels={extra_label_1:string;extra_label_2:string};
export type PostExtras=ExtraLabels & {extra_value_1:string;extra_value_2:string};
export function extraLabel(raw:string){
 const value=raw.trim();
 return value.length<=40&&!/[\u0000-\u001f\u007f]/.test(value)?value:null;
}
export function extraValues(labels:ExtraLabels,fields:Record<string,string>,previous?:PostExtras):PostExtras|null{
 const a=fields.extra_value_1?.trim()??previous?.extra_value_1??'',b=fields.extra_value_2?.trim()??previous?.extra_value_2??'';
 if(a.length>500||b.length>500||/[\u0000-\u001f\u007f]/.test(a+b)||(!labels.extra_label_1&&a)||(!labels.extra_label_2&&b))return null;
 return {extra_label_1:labels.extra_label_1,extra_label_2:labels.extra_label_2,extra_value_1:a,extra_value_2:b};
}
export function extraForm(labels:ExtraLabels,previous?:PostExtras){
 const hidden=previous?'':(labels.extra_label_1||labels.extra_label_2?'<input type="hidden" name="extra_schema_1" value="'+e(labels.extra_label_1)+'"><input type="hidden" name="extra_schema_2" value="'+e(labels.extra_label_2)+'">':'');
 return hidden+(labels.extra_label_1?input(labels.extra_label_1,'extra_value_1',previous?.extra_value_1??'','text','maxlength="500"'):'')+
 (labels.extra_label_2?input(labels.extra_label_2,'extra_value_2',previous?.extra_value_2??'','text','maxlength="500"'):'');
}
export function extraMarkup(p:PostExtras){
 const items=[[p.extra_label_1,p.extra_value_1],[p.extra_label_2,p.extra_value_2]].filter(([k,v])=>k&&v);
 return items.length?'<dl class="post-extra">'+items.map(([k,v])=>'<div><dt>'+e(k)+'</dt><dd>'+e(v)+'</dd></div>').join('')+'</dl>':'';
}
