const RIFF=0x46464952;
const WAVE=0x45564157;
const FMT=0x20746d66;
const DATA=0x61746164;
const pcmSubtype=[1,0,0,0,0,0,0x10,0,0x80,0,0,0xaa,0,0x38,0x9b,0x71];

type PcmFormat={sampleRateHz:number;channels:number;bytesPerFrame:number};

function parsePcmFormat(view:DataView,offset:number,size:number):PcmFormat|null{
 if(size<16)return null;
 const tag=view.getUint16(offset,true);
 const channels=view.getUint16(offset+2,true);
 const sampleRateHz=view.getUint32(offset+4,true);
 const byteRate=view.getUint32(offset+8,true);
 const bytesPerFrame=view.getUint16(offset+12,true);
 const bitsPerSample=view.getUint16(offset+14,true);
 if(tag===0xfffe){
  if(size<40)return null;
  const extensionBytes=view.getUint16(offset+16,true);
  const validBits=view.getUint16(offset+18,true);
  if(extensionBytes<22||extensionBytes>size-18||!validBits||validBits>bitsPerSample||
   !pcmSubtype.every((byte,index)=>view.getUint8(offset+24+index)===byte))return null;
 }else if(tag!==1)return null;
 if(!channels||!sampleRateHz||![8,16,24,32].includes(bitsPerSample)||
  bytesPerFrame!==channels*bitsPerSample/8||byteRate!==sampleRateHz*bytesPerFrame)return null;
 return {sampleRateHz,channels,bytesPerFrame};
}

export function inspectValidationWav(bytes:Uint8Array){
 // The existing validation catalog carries integer PCM WAV, capped before this parser.
 if(bytes.byteLength<44)return null;
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(view.getUint32(0,true)!==RIFF||view.getUint32(8,true)!==WAVE||view.getUint32(4,true)!==view.byteLength-8)return null;
 let format:PcmFormat|null=null,dataBytes:number|null=null;
 let offset=12;
 while(offset+8<=view.byteLength){
  const type=view.getUint32(offset,true),size=view.getUint32(offset+4,true);
  const chunk=offset+8;
  const next=chunk+size+(size%2);
  if(next>view.byteLength)return null;
  if(type===FMT){
   if(format)return null;
   format=parsePcmFormat(view,chunk,size);
   if(!format)return null;
  }else if(type===DATA){
   if(dataBytes!==null)return null;
   dataBytes=size;
  }
  offset=next;
 }
 if(offset!==view.byteLength||!format||!dataBytes||dataBytes%format.bytesPerFrame!==0)return null;
 const frameCount=dataBytes/format.bytesPerFrame;
 return {sampleRateHz:format.sampleRateHz,channels:format.channels,frameCount,
  durationMs:Math.round(frameCount*1000/format.sampleRateHz)};
}
