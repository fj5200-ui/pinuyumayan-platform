export const RIGHTS_VERSION="1.0.0";
const cc=(id:string,marker:string,nc=false,sa=false,nd=false)=>({version:"4.0",uri:"https://creativecommons.org/licenses/"+id+"/4.0/deed.zh-hant",marker,nc,sa,nd});
export const LICENSES={
 "OGDL-1.0":{version:"1.0",uri:"https://data.gov.tw/license",marker:null,nc:false,sa:false,nd:false},
 "ODbL-1.0":{version:"1.0",uri:"https://opendatacommons.org/licenses/odbl/1-0/",marker:null,nc:false,sa:true,nd:false},
 "CC-BY-4.0":cc("by","by"),
 "CC-BY-SA-4.0":cc("by-sa","by-sa",false,true),
 "CC-BY-NC-4.0":cc("by-nc","by-nc",true),
 "CC-BY-ND-4.0":cc("by-nd","by-nd",false,false,true),
 "CC-BY-NC-SA-4.0":cc("by-nc-sa","by-nc-sa",true,true),
 "CC-BY-NC-ND-4.0":cc("by-nc-nd","by-nc-nd",true,false,true),
 "CC0-1.0":{version:"1.0",uri:"https://creativecommons.org/publicdomain/zero/1.0/deed.zh-hant",marker:"cc-zero",nc:false,sa:false,nd:false},
 "CC-BY-NC-SA-3.0-TW":{version:"3.0",uri:"https://creativecommons.org/licenses/by-nc-sa/3.0/tw/deed.zh-hant",marker:null,nc:true,sa:true,nd:false}
} as const;
export type LicenseCode=keyof typeof LICENSES|"UNKNOWN";
export type LabelState="unknown"|"reported"|"verified";
export type RightsState="pending"|"approved"|"denied";
export type RightsNotice={code:LicenseCode;rawLabel:string;version:string|null;officialUri:string|null;labelState:LabelState;sourceTitle:string;sourceUri:string;provider:string;creator:string|null;rightsHolder:string|null;attribution:string|null;sourceVersion:string|null;adaptation:"none"|"modified"|"unknown";modificationNote:string|null;rightsState:RightsState;cultureState:RightsState;sourceChecked:boolean;conditionsChecked:boolean;markerVerified:boolean};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,keys:string[])=>Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export const plain=(x:unknown,max=500,min=0):x is string=>typeof x==="string"&&x.length>=min&&x.length<=max&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(x);
const opt=(x:unknown,max=500)=>x===null||plain(x,max,1);
export function https(x:unknown):x is string{
 if(!plain(x,1500,1))return false;
 try{const u=new URL(x);return u.protocol==="https:"&&!u.username&&!u.password&&(!u.port||u.port==="443")&&!u.hostname.endsWith(".invalid")&&u.hostname.includes(".");}catch{return false;}
}
export const isLicenseCode=(x:unknown):x is LicenseCode=>x==="UNKNOWN"||typeof x==="string"&&Object.hasOwn(LICENSES,x);
const isState=(x:unknown)=>x==="pending"||x==="approved"||x==="denied";
export function isRightsNotice(x:unknown):x is RightsNotice{
 if(!rec(x)||!exact(x,["code","rawLabel","version","officialUri","labelState","sourceTitle","sourceUri","provider","creator","rightsHolder","attribution","sourceVersion","adaptation","modificationNote","rightsState","cultureState","sourceChecked","conditionsChecked","markerVerified"]))return false;
 if(!isLicenseCode(x.code)||!plain(x.rawLabel,300)||!["unknown","reported","verified"].includes(String(x.labelState))||!plain(x.sourceTitle,300,1)||!https(x.sourceUri)||!plain(x.provider,300,1)||!opt(x.creator)||!opt(x.rightsHolder)||!opt(x.attribution,1600)||!opt(x.sourceVersion,300)||!["none","modified","unknown"].includes(String(x.adaptation))||!opt(x.modificationNote,1000)||!isState(x.rightsState)||!isState(x.cultureState)||typeof x.sourceChecked!=="boolean"||typeof x.conditionsChecked!=="boolean"||typeof x.markerVerified!=="boolean")return false;
 if(x.code==="UNKNOWN")return x.officialUri===null&&x.version===null&&x.labelState!=="verified"&&x.markerVerified===false&&x.rightsState!=="approved";
 const policy=LICENSES[x.code];
 return x.version===policy.version&&x.officialUri===policy.uri&&x.labelState!=="unknown"&&(!x.markerVerified||policy.marker!==null&&x.labelState==="verified"&&x.sourceChecked);
}
export function mayPublish(x:RightsNotice):boolean{
 if(!isRightsNotice(x)||x.code==="UNKNOWN"||x.labelState!=="verified"||x.rightsState!=="approved"||x.cultureState!=="approved"||!x.sourceChecked||!x.conditionsChecked||!x.attribution||!x.sourceVersion||x.adaptation==="unknown")return false;
 const p=LICENSES[x.code];
 if(p.nd&&x.adaptation!=="none")return false;
 return x.adaptation!=="modified"||!!x.modificationNote;
}
export function markerPath(x:RightsNotice,available:readonly string[]=[]):string|null{
 if(!mayPublish(x)||x.code==="UNKNOWN"||!x.markerVerified)return null;
 const p=LICENSES[x.code];return p.marker&&available.includes(p.marker)?"/licenses/cc/"+p.marker+".png":null;
}
export function labelText(x:RightsNotice){
 if(x.code==="UNKNOWN")return x.rawLabel?x.rawLabel+"（版次或適用權利待核）":"授權待確認";
 return x.rawLabel+(x.labelState!=="verified"?"（來源標示，待原始權利核對）":"");
}
