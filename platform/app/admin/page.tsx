"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { apiFetch, hasSession } from "../../lib/api";
import "../modules.css";

type AdminUser = {
  id: string;
  email: string;
  display_name: string;
  role: string;
  is_active: number;
  created_at: string;
};

export default function Admin() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);

  async function loadUsers() {
    setLoading(true);
    setError("");
    setForbidden(false);
    try {
      const response = await apiFetch("/api/admin/users");
      const data = await response.json();
      if (response.status === 403) {
        setForbidden(true);
        throw new Error("حسابك لا يمتلك صلاحية المسؤول.");
      }
      if (!response.ok) throw new Error(data.error || "تعذر تحميل المستخدمين.");
      setUsers(Array.isArray(data) ? data : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "حدث خطأ في الاتصال.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!hasSession()) {
      window.location.replace("/login");
      return;
    }
    void loadUsers();
  }, []);

  return (
    <main className="modulePage">
      <Link href="/" className="moduleBack"><ArrowRight size={16} /> الرئيسية</Link>
      <small>CONTROL / ADMIN</small>
      <h1>لوحة الإدارة</h1>
      <p>عرض حسابات المنصة. صلاحية المسؤول يتم التحقق منها داخل الخادم، وليس من الواجهة.</p>

      <section className="modulePanel">
        <h2><ShieldCheck size={18} /> صلاحيات الوصول</h2>
        <p>هذه النسخة توفر عرض المستخدمين للمسؤول فقط. تعديل الأدوار أو إيقاف الحسابات غير متاح قبل إضافة سجل تدقيق ومسار موافقة آمن.</p>
      </section>

      {forbidden && (
        <section className="modulePanel">
          <h2>الوصول مرفوض</h2>
          <p>هذا الحساب ليس مسؤولًا. لن تظهر بيانات المستخدمين إلا للحسابات التي تحمل دور admin في قاعدة البيانات.</p>
        </section>
      )}

      {!forbidden && (
        <section className="modulePanel">
          <div className="moduleHead">
            <h2><Users size={18} /> المستخدمون</h2>
            <button onClick={() => void loadUsers()} disabled={loading}>
              <RefreshCw size={15} /> تحديث
            </button>
          </div>
          {loading ? <p>جارٍ تحميل البيانات...</p> : error ? (
            <p className="moduleError" role="alert">{error}</p>
          ) : users.length === 0 ? (
            <div className="moduleEmpty">لا توجد حسابات لعرضها.</div>
          ) : (
            <div className="projectGrid">
              {users.map(user => (
                <article className="projectCard" key={user.id}>
                  <h3>{user.display_name}</h3>
                  <p>{user.email}</p>
                  <small>الدور: {user.role === "admin" ? "مسؤول" : "مستخدم"}</small>
                  <small>الحالة: {user.is_active ? "نشط" : "موقوف"}</small>
                  <small>{new Date(user.created_at).toLocaleString("ar-EG")}</small>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {error && !forbidden && <p className="moduleError" role="alert">{error}</p>}
    </main>
  );
}
