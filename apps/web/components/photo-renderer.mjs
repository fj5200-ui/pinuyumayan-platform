// Adapted from user-provided W1 V2.9 package, webgl-engine-v27.js: photo renderer only.
// Original curved geometry, texture, shadow and depth-picking routines retained.
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const identity=()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
function multiply(a,b){let c=new Float32Array(16);for(let j=0;j<4;j++)for(let i=0;i<4;i++)for(let k=0;k<4;k++)c[j*4+i]+=a[k*4+i]*b[j*4+k];return c}
function translate(x,y,z){let a=identity();a[12]=x;a[13]=y;a[14]=z;return a}
function rx(t){let a=identity(),c=Math.cos(t),s=Math.sin(t);a[5]=c;a[9]=-s;a[6]=s;a[10]=c;return a}
function ry(t){let a=identity(),c=Math.cos(t),s=Math.sin(t);a[0]=c;a[8]=s;a[2]=-s;a[10]=c;return a}
function perspective(fov,aspect,n,f){let a=new Float32Array(16),q=1/Math.tan(fov/2);a[0]=q/aspect;a[5]=q;a[10]=(f+n)/(n-f);a[11]=-1;a[14]=2*f*n/(n-f);return a}
export class PhotoRenderer{
 constructor(onLost=()=>{}){
  this.canvas=document.createElement('canvas');this.canvas.width=1;this.canvas.height=1;this.gl=null;this.photo=null;this.frames=new WeakMap();this.photoDraws=0;this.lost=false;this.onLost=onLost;
  this.loss=e=>{e.preventDefault();this.lost=true;this.photo=null;this.onLost();};
  this.canvas.addEventListener('webglcontextlost',this.loss);
 }
 ensure(){
  if(this.lost)return false;
  if(!this.gl){this.gl=this.canvas.getContext('webgl2',{alpha:true,depth:true,antialias:true,premultipliedAlpha:false,preserveDrawingBuffer:false});if(!this.gl)return false;this.gl.clearColor(0,0,0,0);}
  return !this.gl.isContextLost();
 }
 preparePhotos(images){
  if(!this.ensure())return false;
  const gl=this.gl;if(this.photo&&this.photo.images===images)return true;
  this.releasePhotos();
  const vs=`#version 300 es
  precision highp float;
  layout(location=0) in vec3 aPosition;
  layout(location=1) in vec2 aUV;
  uniform mat4 uMVP;
  out vec2 uv;
  void main(){uv=aUV;gl_Position=uMVP*vec4(aPosition,1.);}`;
  const fs=`#version 300 es
  precision highp float;
  in vec2 uv;uniform sampler2D uImage;uniform int uTextured;uniform vec3 uColor;uniform float uShade;uniform float uShadow;out vec4 outColor;
  void main(){if(uShadow>0.){vec2 q=(uv-.5)*2.;float a=pow(max(0.,1.-dot(q,q)),2.3)*uShadow;outColor=vec4(uColor,a);return;}vec3 c=uTextured==1?texture(uImage,uv).rgb:uColor;outColor=vec4(c*uShade,1.);}`;
  const compile=(type,src)=>{const sh=gl.createShader(type);gl.shaderSource(sh,src);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS)){const msg=gl.getShaderInfoLog(sh);gl.deleteShader(sh);throw Error(msg)}return sh};
  const v=compile(gl.VERTEX_SHADER,vs),f=compile(gl.FRAGMENT_SHADER,fs),program=gl.createProgram();gl.attachShader(program,v);gl.attachShader(program,f);gl.linkProgram(program);gl.deleteShader(v);gl.deleteShader(f);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Photo shader link failure');
  const vao=gl.createVertexArray(),buf=gl.createBuffer();
  gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,20,0);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,2,gl.FLOAT,false,20,12);gl.bindVertexArray(null);
  const textures=images.map(im=>{
   // Preserve original aspect ratio and full composition; downsample only the rendering texture.
   const ratio=Math.min(1,1600/Math.max(im.naturalWidth,im.naturalHeight)),c=document.createElement('canvas');
   c.width=Math.max(1,Math.round(im.naturalWidth*ratio));c.height=Math.max(1,Math.round(im.naturalHeight*ratio));c.getContext('2d').drawImage(im,0,0,c.width,c.height);
   const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);return t
  });
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.bindTexture(gl.TEXTURE_2D,null);
  this.photo={images,program,vao,buf,textures,uniforms:Object.fromEntries(['uMVP','uImage','uTextured','uColor','uShade','uShadow'].map(k=>[k,gl.getUniformLocation(program,k)]))};return true
 }
 drawPhotos(images,target,position,{dark=false,tilt=0,moving=false,orbit=0}={}){
  if(!target?.isConnected||!this.preparePhotos(images))return false;
  const r=target.getBoundingClientRect();if(r.width<2||r.height<2)return false;
  const gl=this.gl,p=this.photo,scale=Math.min(devicePixelRatio||1,1.6,(moving?800:1440)/Math.max(r.width,r.height)),w=Math.max(1,Math.round(r.width*scale)),h=Math.max(1,Math.round(r.height*scale));
  if(this.canvas.width!==w||this.canvas.height!==h){this.canvas.width=w;this.canvas.height=h}
  if(target.width!==w||target.height!==h){target.width=w;target.height=h}
  gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.useProgram(p.program);gl.bindVertexArray(p.vao);gl.bindBuffer(gl.ARRAY_BUFFER,p.buf);gl.activeTexture(gl.TEXTURE0);gl.uniform1i(p.uniforms.uImage,0);
  // True 3D cover-flow: a curved arc, individual image planes and a low camera pitch.
  const aspect=w/h,dist=6.8,fov=45*Math.PI/180,worldH=2*dist*Math.tan(fov/2),worldW=worldH*aspect,wide=aspect>1.65;
  const vp=multiply(perspective(fov,aspect,.05,60),translate(0,0,-dist-Math.abs(orbit)*.45)),N=images.length;
  const panels=[],geometries=[];
  const draw=(verts,mvp,texture,color,shade,shadow=0)=>{
   gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(verts),gl.STREAM_DRAW);gl.uniformMatrix4fv(p.uniforms.uMVP,false,mvp);gl.uniform1i(p.uniforms.uTextured,texture?1:0);gl.uniform3fv(p.uniforms.uColor,color);gl.uniform1f(p.uniforms.uShade,shade);gl.uniform1f(p.uniforms.uShadow,shadow);gl.bindTexture(gl.TEXTURE_2D,texture||null);gl.drawArrays(gl.TRIANGLES,0,verts.length/5)
  };
  const quad=(a,b,c,d)=>[...a,0,0,...b,1,0,...c,1,1,...a,0,0,...c,1,1,...d,0,1];
  for(let i=0;i<N;i++){
   let d=((i-position+N/2)%N+N)%N-N/2;if(Math.abs(d)>1.65)continue;
   const im=images[i],a=im.naturalWidth/im.naturalHeight,depth=Math.abs(d),phi=d*1.04;
   const maxW=worldW*(wide?.60:.72),maxH=worldH*.73,fw=Math.min(maxW,maxH*a),fh=fw/a;
   const x=Math.sin(phi)*worldW*(wide?.57:.59),z=-4.1*(1-Math.cos(phi)),y=.19-.16*depth;
   // A slight fixed yaw and pitch make the front frame edge visible even at rest.
   const angle=-phi+.22+tilt*.65+orbit*.18, pitch=-.16+tilt*.16;
   const m=multiply(multiply(translate(x,y,z),ry(angle)),rx(pitch)),mvp=multiply(vp,m),X=fw/2,Y=fh/2,B=.032,T=.13;
   const front=[[-X,-Y,0],[X,-Y,0],[X,Y,0],[-X,Y,0]],back=[[-X-B,-Y-B,-T],[X+B,-Y-B,-T],[X+B,Y+B,-T],[-X-B,Y+B,-T]],rim=[[-X-B,-Y-B,-.012],[X+B,-Y-B,-.012],[X+B,Y+B,-.012],[-X-B,Y+B,-.012]];
   const panel={i,d,mvp:Array.from(mvp),width:fw,height:fh,z,yaw:angle,pitch,x,y};
   panels.push(panel);geometries.push({panel,mvp,front,back,rim});
  }
  // Soft projected shadows are actual quads on the scene's floor, not painted into original photos.
  gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
  for(const {panel:q} of geometries){const X=q.width*.68,Z=.70,yy=-worldH*.39;
   const mvp=multiply(vp,multiply(translate(q.x,yy,q.z),ry(q.yaw)));
   draw(quad([-X,0,Z],[X,0,Z],[X,0,-Z],[-X,0,-Z]),mvp,null,[.035,.05,.06],1,dark?.48:.38)
  }
  gl.depthMask(true);gl.disable(gl.BLEND);
  for(const {panel:q,mvp,front,back,rim} of geometries){
   const frame=dark?[.83,.81,.75]:[.94,.93,.89],side=dark?[.39,.39,.35]:[.54,.52,.47];
   const shell=quad(...back);for(let j=0;j<4;j++){let k=(j+1)%4;shell.push(...quad(back[j],back[k],rim[k],rim[j]))}
   draw(shell,mvp,null,side,.85);draw(quad(...rim),mvp,null,frame,1);
   draw(quad(...front),mvp,p.textures[q.i],[1,1,1],1-Math.min(.29,Math.abs(q.d)*.22));
  }
  gl.bindVertexArray(null);gl.bindTexture(gl.TEXTURE_2D,null);
  if(gl.isContextLost())return false;
  const ctx=target.getContext('2d',{alpha:true});ctx.clearRect(0,0,w,h);ctx.drawImage(this.canvas,0,0);
  this.frames.set(target,{photo:true,panels,w,h,position,geometry:'curved-depth-gallery-v27'});this.photoDraws++;return true
 }
 photoPick(target,x,y){
  const f=this.frames.get(target);if(!f?.photo)return null;
  let best=Infinity,hit=null;
  for(const p of f.panels){const a=p.mvp,X=p.width/2,Y=p.height/2;
   const proj=([x,y,z])=>{let W=a[3]*x+a[7]*y+a[11]*z+a[15];return [(a[0]*x+a[4]*y+a[8]*z+a[12])/W/2+.5,.5-(a[1]*x+a[5]*y+a[9]*z+a[13])/W/2,(a[2]*x+a[6]*y+a[10]*z+a[14])/W]};
   const v=[[-X,-Y,0],[X,-Y,0],[X,Y,0],[-X,Y,0]].map(proj);
   for(const [i,j,k] of [[0,1,2],[0,2,3]]){const A=v[i],B=v[j],C=v[k],den=(B[1]-C[1])*(A[0]-C[0])+(C[0]-B[0])*(A[1]-C[1]);if(Math.abs(den)<1e-10)continue;const u=((B[1]-C[1])*(x-C[0])+(C[0]-B[0])*(y-C[1]))/den,vv=((C[1]-A[1])*(x-C[0])+(A[0]-C[0])*(y-C[1]))/den,w=1-u-vv;if(Math.min(u,vv,w)<0)continue;const z=u*A[2]+vv*B[2]+w*C[2];if(z<best){best=z;hit=p.i}}
  }return hit
 }
 releasePhotos(){if(!this.photo)return;const p=this.photo;this.photo=null;const gl=this.gl;if(!gl||gl.isContextLost())return;for(const t of p.textures)gl.deleteTexture(t);gl.deleteBuffer(p.buf);gl.deleteVertexArray(p.vao);gl.deleteProgram(p.program)}
 dispose(){this.canvas.removeEventListener('webglcontextlost',this.loss);this.releasePhotos();if(this.gl&&!this.gl.isContextLost())this.gl.getExtension('WEBGL_lose_context')?.loseContext();this.gl=null;this.canvas.width=1;this.canvas.height=1;this.frames=new WeakMap();}
}
