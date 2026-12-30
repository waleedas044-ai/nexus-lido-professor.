(() => {
const API="https://professor-lido-api.waleedas044.workers.dev";
const $=id=>document.getElementById(id);
let mode="login";
const next=new URLSearchParams(location.search).get("next");
function setMode(value){mode=value;$("heading").textContent=mode==="login"?"مرحبًا بعودتك":"إنشاء حساب NEXUS";$("nameField").classList.toggle("hidden",mode!=="register");$("loginTab").classList.toggle("primary",mode==="login");$("registerTab").classList.toggle("primary",mode==="register");$("submit").textContent=mode==="login"?"دخول آمن":"إنشاء الحساب";$("password").minLength=mode==="register"?12:1;$("password").autocomplete=mode==="login"?"current-password":"new-password";$("message").classList.add("hidden");}
$("loginTab").addEventListener("click",()=>setMode("login"));$("registerTab").addEventListener("click",()=>setMode("register"));
$("accountForm").addEventListener("submit",async e=>{e.preventDefault();const btn=$("submit");btn.disabled=true;btn.textContent="جارٍ التحقق…";const message=$("message");message.classList.add("hidden");
try{const body=mode==="login"?{email:$("email").value.trim(),password:$("password").value}:{email:$("email").value.trim(),password:$("password").value,display_name:$("displayName").value.trim()};const r=await fetch(API+(mode==="login"?"/api/auth/login":"/api/auth/register"),{method:"POST",headers:{"Content-Type":"application/json"},credentials:"include",cache:"no-store",body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw new Error(data.error||"تعذر إتمام العملية.");localStorage.setItem("lido.user",JSON.stringify(data.user));const target=next&&next.startsWith("/")&&!next.startsWith("//")?next:"/smm.html";location.assign(target);
}catch(err){message.textContent=err.message||"تعذر الاتصال بالخادم.";message.classList.remove("hidden");message.classList.add("error");}finally{btn.disabled=false;btn.textContent=mode==="login"?"دخول آمن":"إنشاء الحساب";}});
setMode("login");
})();