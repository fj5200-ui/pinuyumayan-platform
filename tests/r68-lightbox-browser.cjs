const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const ts = require("typescript");
const {chromium} = require("playwright");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(process.env.PINU_LIGHTBOX_SOURCE || path.join(root,"apps/web/components/media-lightbox.tsx"),"utf8");
const react = path.dirname(require.resolve("react/package.json"));
const dom = path.dirname(require.resolve("react-dom/package.json"));
const scheduler = path.dirname(require.resolve("scheduler/package.json"));
const css = fs.readFileSync(path.join(root,"apps/web/app/media-shared.css"),"utf8");
const mod = {
 "react": fs.readFileSync(path.join(react,"cjs/react.production.js"),"utf8"),
 "react/jsx-runtime": fs.readFileSync(path.join(react,"cjs/react-jsx-runtime.production.js"),"utf8"),
 "react-dom": fs.readFileSync(path.join(dom,"cjs/react-dom.production.js"),"utf8"),
 "react-dom/client": fs.readFileSync(path.join(dom,"cjs/react-dom-client.production.js"),"utf8"),
 "scheduler": fs.readFileSync(path.join(scheduler,"cjs/scheduler.production.js"),"utf8"),
 "lightbox": ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,
};
const bundle = '(function(){const process={env:{NODE_ENV:"production"}};const modules={' +
 Object.entries(mod).map(([name,code])=>JSON.stringify(name)+':function(require,module,exports){\n'+code+'\n}').join(',') +
 '};const cache={};function require(name){if(cache[name])return cache[name].exports; if(!modules[name])throw Error("Unexpected module "+name); const m={exports:{}};cache[name]=m;modules[name](require,m,m.exports);return m.exports;}'+
 `const React=require("react");const {createRoot}=require("react-dom/client");const {MediaLightbox}=require("lightbox");const h=React.createElement;
 const pic="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100'%3E%3Crect width='100' height='100' fill='black'/%3E%3C/svg%3E";
 window.closeCount=0;
 function Harness(){const [index,setIndex]=React.useState(null);window.renderIndex=setIndex;
 return h("main",null,h("button",{id:"trigger",onClick:()=>setIndex(0)},"open"),h("button",{id:"invalid",onClick:()=>setIndex(0.5)},"invalid"),h(MediaLightbox,{images:[{url:pic,alt:"one",caption:"one"},{url:pic,alt:"two",caption:"two"}],index,onClose:()=>{window.closeCount++;setIndex(null)},onNavigate:setIndex}));}
 createRoot(document.getElementById("root")).render(h(Harness));})()`;
(async()=>{
 const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
 const results=[];
 const cases=[
  ["invalid fractional index stays closed",async p=>{await p.locator("#invalid").click();await p.waitForFunction(()=>document.querySelector("main")!==null && !document.querySelector("dialog[open]")); assert.equal(await p.locator("#trigger").count(),1)}],
  ["modal focus, arrows wrap, Escape closes once and restores trigger",async p=>{await p.locator("#trigger").click();await p.locator("dialog[open]").waitFor();await p.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="關閉圖像瀏覽");await p.keyboard.press("ArrowLeft");await p.getByRole("dialog",{name:"圖像瀏覽：two"}).waitFor();await p.keyboard.press("ArrowRight");await p.getByRole("dialog",{name:"圖像瀏覽：one"}).waitFor();await p.keyboard.press("Escape");await p.locator("dialog[open]").waitFor({state:"detached"});await p.waitForFunction(()=>document.activeElement?.id==="trigger");assert.equal(await p.evaluate(()=>window.closeCount),1)}],
  ["close button reopens same native dialog",async p=>{await p.locator("#trigger").click();await p.locator("dialog[open]").waitFor();await p.getByRole("button",{name:"關閉圖像瀏覽"}).click();await p.locator("dialog[open]").waitFor({state:"detached"});await p.locator("#trigger").click();await p.locator("dialog[open]").waitFor();await p.getByRole("button",{name:"下一張"}).click();await p.getByRole("dialog",{name:"圖像瀏覽：two"}).waitFor();await p.keyboard.press("Escape");await p.locator("dialog[open]").waitFor({state:"detached"});assert.equal(await p.evaluate(()=>window.closeCount),2)}],
 ];
 try{for(const [name,run] of cases){const page=await browser.newPage({viewport:{width:800,height:600}});page.setDefaultTimeout(3000);const errors=[];page.on("pageerror",e=>errors.push(e.message));try{await page.setContent('<div id="root"></div>');await page.addStyleTag({content:css});await page.addScriptTag({content:bundle});await page.locator("#trigger").waitFor();await run(page);await page.waitForTimeout(100);assert.deepEqual(errors,[]);results.push({name,status:"PASS"})}catch(e){results.push({name,status:"FAIL",message:String(e.message).slice(0,500),errors})}finally{await page.close()}}}
 finally{await browser.close();console.log(JSON.stringify(results,null,2));if(results.some(r=>r.status!=="PASS"))process.exitCode=1;}
})().catch(e=>{console.error(e);process.exit(1)});
