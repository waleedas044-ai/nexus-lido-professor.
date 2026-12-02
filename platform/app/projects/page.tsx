"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight, FolderKanban, Plus, RefreshCw, Pencil, Trash2, Check, X
} from "lucide-react";
import { apiFetch, hasSession } from "../../lib/api";
import "../modules.css";

type Project = {
  id: string;
  name: string;
  description: string;
  created_at: string;
};

export default function Projects() {
  const [items, setItems] = useState<Project[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

  async function load() {
    setError("");
    try {
      const response = await apiFetch("/api/projects");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "تعذر تحميل المشروعات");
      setItems(Array.isArray(data) ? data : []);
    } catch (cause) {
      setError((cause instanceof Error ? cause.message : "حدث خطأ") + ". تأكد من اتصال الخدمة.");
    }
  }

  useEffect(() => {
    if (!hasSession()) {
      window.location.replace("/login");
      return;
    }
    setReady(true);
    void load();
  }, []);

  async function create() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch("/api/projects", {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), description: description.trim() })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "فشل إنشاء المشروع");
      setName("");
      setDescription("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "حدث خطأ.");
    } finally {
      setBusy(false);
    }
  }

  async function removeProject(id: string) {
    if (!window.confirm("هل تريد حذف هذا المشروع؟")) return;
    setError("");
    try {
      const response = await apiFetch("/api/projects/" + id, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "تعذر حذف المشروع");
      setItems((current) => current.filter((project) => project.id !== id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "حدث خطأ أثناء الحذف.");
    }
  }

  async function saveProject(id: string) {
    if (!editName.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch("/api/projects/" + id, {
        method: "PATCH",
        body: JSON.stringify({ name: editName.trim(), description: editDescription.trim() })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "تعذر تعديل المشروع");
      setItems((current) => current.map((project) =>
        project.id === id
          ? { ...project, name: data.name, description: data.description }
          : project
      ));
      setEditing(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "حدث خطأ أثناء التعديل.");
    } finally {
      setBusy(false);
    }
  }

  if (!ready) return <main className="modulePage" />;

  return (
    <main className="modulePage">
      <Link href="/" className="moduleBack"><ArrowRight size={16} /> الرئيسية</Link>
      <small>WORKSPACE / PROJECTS</small>
      <h1>مشروعاتك</h1>
      <p>أنشئ مشروعاتك واحفظ وصفها في قاعدة البيانات المرتبطة بحسابك.</p>

      <section className="modulePanel">
        <h2><Plus size={18} /> مشروع جديد</h2>
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="اسم المشروع" maxLength={160} />
        <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="وصف مختصر للمشروع" maxLength={4000} />
        <button onClick={create} disabled={busy || !name.trim()}>
          {busy ? "جارٍ الحفظ..." : "حفظ المشروع"}
        </button>
      </section>

      {error && <p className="moduleError" role="alert">{error}</p>}

      <div className="moduleHead">
        <h2>المشروعات المحفوظة</h2>
        <button onClick={() => void load()}><RefreshCw size={15} /> تحديث</button>
      </div>

      <div className="projectGrid">
        {items.map((project) => (
          <article className="projectCard" key={project.id}>
            <FolderKanban />
            {editing === project.id ? (
              <>
                <input value={editName} onChange={(event) => setEditName(event.target.value)} aria-label="اسم المشروع" maxLength={160} />
                <textarea value={editDescription} onChange={(event) => setEditDescription(event.target.value)} aria-label="وصف المشروع" maxLength={4000} />
                <button onClick={() => void saveProject(project.id)} disabled={busy || !editName.trim()}>
                  <Check size={15} /> حفظ
                </button>
                <button onClick={() => setEditing(null)} disabled={busy}>
                  <X size={15} /> إلغاء
                </button>
              </>
            ) : (
              <>
                <h3>{project.name}</h3>
                <p>{project.description || "لا يوجد وصف بعد."}</p>
                <small>{new Date(project.created_at).toLocaleString("ar-EG")}</small>
                <div className="projectActions">
                  <button onClick={() => {
                    setEditing(project.id);
                    setEditName(project.name);
                    setEditDescription(project.description || "");
                  }}>
                    <Pencil size={15} /> تعديل
                  </button>
                  <button onClick={() => void removeProject(project.id)}>
                    <Trash2 size={15} /> حذف
                  </button>
                </div>
              </>
            )}
          </article>
        ))}
      </div>

      {!items.length && !error && (
        <div className="moduleEmpty">لا توجد مشروعات بعد. أنشئ أول مشروع من النموذج بالأعلى.</div>
      )}
    </main>
  );
}
