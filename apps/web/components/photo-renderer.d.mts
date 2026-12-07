export class PhotoRenderer {
 constructor(onLost?:()=>void);
 canvas: HTMLCanvasElement;
 gl:WebGL2RenderingContext|null;
 drawPhotos(images:HTMLImageElement[],target:HTMLCanvasElement,position:number,options?:{dark?:boolean;tilt?:number;moving?:boolean;orbit?:number}):boolean;
 photoPick(target:HTMLCanvasElement,x:number,y:number):number|null;
 dispose():void;
}
