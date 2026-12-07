// Pure V2.9 palette and navigation contrast adapter; no atlas globals or data.
export const motion = Object.freeze({press:110,hover:180,tab:220,page:420,cmsPage:320,step:360,progress:420,popup:320,drawer:440,viewer:360,hero:920,ease:"cubic-bezier(.16,1,.3,1)"});
export const spacing = Object.freeze({compact:Object.freeze({section:30,card:16,control:8}),wide:Object.freeze({section:36,card:20,control:10})});
const rgb = a => Array.isArray(a) && a.length === 3 && a.every(v => Number.isInteger(v) && v >= 0 && v <= 255);
function valid(a){if(!rgb(a))throw new TypeError("Expected three integer RGB channels");return a;}
const clamp = x => Math.max(0,Math.min(1,x));
const channel = n => {const v=n/255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4};
export function luminance(a){valid(a);return .2126*channel(a[0])+.7152*channel(a[1])+.0722*channel(a[2]);}
export function contrast(a,b){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
export function foreground(bg){const ink=[18,26,32],white=[255,255,255],black=[0,0,0];let fg=contrast(bg,ink)>=contrast(bg,white)?ink:white;if(contrast(bg,fg)<4.5)fg=contrast(bg,black)>contrast(bg,white)?black:white;return fg;}
export function mix(a,b,t){valid(a);valid(b);if(!Number.isFinite(t))throw new TypeError("Invalid blend");return a.map((v,i)=>Math.round(v+(b[i]-v)*clamp(t)));}
export function layoutSpacing(width){if(!Number.isFinite(width)||width<0)throw new RangeError("Invalid container width");return width<=700?spacing.compact:spacing.wide;}
export function navigationColors({palettes,position,offset,extent,barHeight,pageBackground}) {
 if(!Array.isArray(palettes)||!palettes.length||!palettes.every(rgb))throw new TypeError("Image palette required");
 if(![position,offset,extent,barHeight].every(Number.isFinite)||offset<0||extent<=0||barHeight<=0)throw new RangeError("Invalid navigation geometry");
 valid(pageBackground);const n=palettes.length,mod=(i)=>(i%n+n)%n,f=Math.floor(position);
 const base=mix(palettes[mod(f)],palettes[mod(f+1)],position-f),top=mix(base,[12,22,27],.60),mid=mix(base,[20,32,39],.48);
 const start=Math.max(0,extent-barHeight*2.4),end=Math.max(start+1,extent-barHeight*.4);
 const p=clamp((offset-start)/(end-start)),blend=p*p*(3-2*p),background=mix(top,pageBackground,blend),fg=foreground(background);
 return {background,foreground:fg,top,mid,blend,contrast:contrast(background,fg)};
}
