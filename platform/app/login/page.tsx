"use client";
import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, LoaderCircle, ShieldCheck } from "lucide-react";
import { API_BASE, saveSession } from "../../lib/api";
import "./login.css";
export default function LoginPage() {
  const router=useRouter();
  const [mode,setMode]=useState<"login"|"register">("login");
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [name,setName]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function submit(e:FormEvent) {
    e.preventDefault(); setError(""); setBusy(true);
    try {
      const response=await fetch(API_BASE+(mode==="login"?"/api/auth/login":"/api/auth/register"),{
        method:"POST",headers:{"Content-Type":"application/json"},credentials:"include",
        body:JSON.stringify(mode==="login"?{email,password}:{email,password,display_name:name})
      });
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"تعذر إتمام الطلب.");
      saveSession(data.user);
      const next = new URLSearchParams(window.location.search).get("next");
      router.replace(next === "/whatsapp" ? "/whatsapp" : "/");
    } catch(e) { setError(e instanceof Error?e.message:"حدث خطأ في الاتصال."); }
    finally { setBusy(false); }
  }
  return <main className="loginPage"><Link href="/" className="loginBack"><ArrowRight size={16}/> العودة للمنصة</Link><section className="loginCard"><div className="loginMark">PL</div><small>THE PROFESSOR LIDO</small><h1>{mode==="login"?"مرحبًا بعودتك":"إنشاء حساب جديد"}</h1><p>سجّل الدخول للوصول إلى محادثاتك ومشروعاتك المحفوظة.</p><div className="loginTabs"><button className={mode==="login"?"chosen":""} onClick={()=>setMode("login")}>تسجيل الدخول</button><button className={mode==="register"?"chosen":""} onClick={()=>setMode("register")}>حساب جديد</button></div><form onSubmit={submit}>{mode==="register"&&<label>الاسم الظاهر<input required minLength={2} maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="اسمك"/></label>}<label>البريد الإلكتروني<input required type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@example.com"/></label><label>كلمة المرور<input required type="password" minLength={mode==="register"?12:1} maxLength={128} autoComplete={mode==="login"?"current-password":"new-password"} value={password} onChange={e=>setPassword(e.target.value)} placeholder={mode==="register"?"12 حرفًا على الأقل":"كلمة المرور"}/></label>{error&&<div className="loginError">{error}</div>}<button className="loginSubmit" disabled={busy}>{busy?<><LoaderCircle className="loginSpin" size={16}/> جارٍ التحقق...</>:mode==="login"?"دخول آمن":"إنشاء الحساب"}</button></form><div className="loginNote"><ShieldCheck size={15}/> جلسة الدخول محفوظة في ملف ارتباط HttpOnly لا تستطيع JavaScript قراءته. لا تشارك كلمة مرورك.</div><small className="loginFoot">التسجيل لا يتضمن تحقق البريد أو استعادة كلمة المرور بعد؛ لا تستخدم كلمة مرور مهمة أو مشتركة هنا.</small></section></main>;
}