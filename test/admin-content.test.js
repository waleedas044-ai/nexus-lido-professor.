import test from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../public/admin-api.mjs";

class MemoryKV {
  constructor(){this.data=new Map();}
  async get(key,type){const row=this.data.get(key);if(!row)return null;return type==="json"?JSON.parse(row.value):row.value;}
  async put(key,value,options={}){this.data.set(key,{value:typeof value==="string"?value:String(value),metadata:options.metadata||null});}
  async delete(key){this.data.delete(key);}
  async getWithMetadata(key){const row=this.data.get(key);return{value:row?.value??null,metadata:row?.metadata??null};}
  async list({prefix=""}={}){return{keys:[...this.data.entries()].filter(([k])=>k.startsWith(prefix)).map(([name,row])=>({name,metadata:row.metadata})),list_complete:true,cursor:null};}
}
async function adminCookie(env){
  const r=await handleApi(new Request("https://nexus.test/api/admin/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:"owner-secret"})}),env);
  assert.equal(r.status,200);
  return r.headers.get("Set-Cookie").split(";")[0];
}
function adminRequest(path,cookie,method,body){
  return new Request("https://nexus.test"+path,{method,headers:{"Content-Type":"application/json","Cookie":cookie},body:body===undefined?undefined:JSON.stringify(body)});
}

test("universal content blocks require an administrator session",async()=>{
  const env={ADMIN_TOKEN:"owner-secret",ADMIN_KV:new MemoryKV()};
  const r=await handleApi(adminRequest("/api/admin/content/new","", "PUT",{page:"*",selector:"main",type:"text",text:"hello"}),env);
  assert.equal(r.status,401);
});

test("administrator can publish a safe content block and public pages can read it",async()=>{
  const env={ADMIN_TOKEN:"owner-secret",ADMIN_KV:new MemoryKV()},cookie=await adminCookie(env);
  const saved=await handleApi(adminRequest("/api/admin/content/new",cookie,"PUT",{page:"/kamui-life.html",selector:".hero",placement:"append",type:"text",title:"Welcome",text:"Live from the CMS",published:true}),env);
  assert.equal(saved.status,200);
  const payload=await saved.json();
  assert.ok(payload.item.id);
  const publicResponse=await handleApi(new Request("https://nexus.test/api/public/content?path=%2Fkamui-life.html"),env);
  assert.equal(publicResponse.status,200);
  const data=await publicResponse.json();
  assert.equal(data.items.length,1);
  assert.equal(data.items[0].text,"Live from the CMS");
  assert.ok(data.revision>0);
});

test("content editor rejects unsafe selectors and script URLs",async()=>{
  const env={ADMIN_TOKEN:"owner-secret",ADMIN_KV:new MemoryKV()},cookie=await adminCookie(env);
  const badSelector=await handleApi(adminRequest("/api/admin/content/new",cookie,"PUT",{page:"*",selector:"main<script>",type:"text",text:"x"}),env);
  assert.equal(badSelector.status,400);
  const badUrl=await handleApi(adminRequest("/api/admin/content/new",cookie,"PUT",{page:"*",selector:"main",type:"link",url:"javascript:alert(1)"}),env);
  assert.equal(badUrl.status,400);
});
