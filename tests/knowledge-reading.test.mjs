import test from "node:test";
import assert from "node:assert/strict";
import {articleSections} from "../apps/web/lib/knowledge-reading.ts";

test("persisted knowledge anchors survive title changes and synchronized block movement",()=>{
 const before=articleSections([{type:"heading",text:"舊名稱"},{type:"paragraph",text:"正文"}], ["section-a","section-b"]);
 const after=articleSections([{type:"paragraph",text:"正文"},{type:"heading",text:"新名稱"}], ["section-b","section-a"]);
 assert.equal(before[0].id,after[0].id);assert.equal(after[0].index,1);
});

test("knowledge sections retain multilingual titles and stable anchors when reordered",()=>{
 const headings=[{type:"heading",text:"如何登入？"},{type:"heading",text:"Puyuma á"}];
 const a=articleSections(headings),b=articleSections([...headings].reverse());
 assert.equal(a[0].id,b[1].id);assert.equal(a[1].id,b[0].id);
 assert.equal(a[1].id,"section-puyuma-á");
 assert.equal(a[0].title,"如何登入？");
});
test("knowledge section anchors are unique for repeated and colliding title slugs",()=>{
 const sections=articleSections(["操作","操作","操作-2","操作","!!!"].map(text=>({type:"heading",text})));
 assert.equal(new Set(sections.map(x=>x.id)).size,5);
 assert.ok(sections.every(x=>/^[\p{L}\p{M}\p{N}-]+$/u.test(x.id)));
});
test("knowledge paragraph-only articles have no empty table of contents",()=>{
 assert.deepEqual(articleSections([{type:"paragraph",text:"使用說明"}]),[]);
 assert.deepEqual(articleSections([]),[]);
});
test("knowledge anchors omit URL syntax and identify original block indexes",()=>{
 const sections=articleSections([{type:"paragraph",text:"前言"},{type:"heading",text:'<script> / # ? " 安全'}]);
 assert.equal(sections[0].index,1);assert.equal(sections[0].id,"section-script-安全");
});
