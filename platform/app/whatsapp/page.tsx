"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { API_BASE } from "../../lib/api";

export default function WhatsAppPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch(API_BASE + "/api/auth/me", {
      credentials: "include",
      cache: "no-store"
    }).then(async response => {
      if (response.status === 401) {
        router.replace("/login?next=%2Fwhatsapp");
        return;
      }
      if (!response.ok) throw new Error("تعذّر التحقق من جلسة الحساب.");
      if (active) setReady(true);
    }).catch(() => {
      if (active) setError("تعذّر الاتصال بخدمة الحسابات. حاول تحديث الصفحة.");
    });
    return () => { active = false; };
  }, [router]);

  return (
    <main style={{ minHeight: "100vh", padding: "18px", background: "#08090d", color: "#f4f4f5" }}>
      <Link href="/" style={{ display: "inline-flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
        <ArrowRight size={16} /> العودة للمنصة
      </Link>
      <h1 style={{ margin: "8px 0 6px", fontSize: 24 }}>استوديو واتساب</h1>
      <p style={{ color: "#a1a1aa", margin: "0 0 16px" }}>جلسة واتساب وملفات وقواعد رد خاصة بحساب NEXUS المسجّل.</p>
      {error ? <p role="alert">{error}</p> : !ready ? (
        <p style={{ display: "flex", alignItems: "center", gap: 8 }}><LoaderCircle size={16} /> جارٍ التحقق من حسابك…</p>
      ) : (
        <iframe
          title="NEXUS WhatsApp Studio"
          src="https://nexus-lido-professor.waleedas044.workers.dev/whatsapp-studio.html"
          style={{ display: "block", width: "100%", height: "calc(100vh - 130px)", minHeight: 720, border: "1px solid #282832", borderRadius: 16, background: "#08090d" }}
          allow="clipboard-read; clipboard-write"
        />
      )}
    </main>
  );
}
