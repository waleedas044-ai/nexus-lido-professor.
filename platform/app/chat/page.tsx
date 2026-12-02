"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight, Paperclip, Send, Sparkles, Plus, MessageSquare,
  LoaderCircle, LogOut
} from "lucide-react";
import { apiFetch, clearSession, hasSession } from "../../lib/api";
import "./chat.css";

type Msg = { role: "user" | "assistant"; content: string };
type Conv = { id: string; title: string };

export default function Chat() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [cid, setCid] = useState<string | null>(null);
  const [items, setItems] = useState<Conv[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);

  async function loadList() {
    try {
      const response = await apiFetch("/api/conversations");
      if (!response.ok) throw new Error("تعذر تحميل سجل المحادثات.");
      const data = await response.json();
      setItems(Array.isArray(data) ? data : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر الاتصال بخادم المنصة.");
    }
  }

  useEffect(() => {
    if (!hasSession()) {
      window.location.replace("/login");
      return;
    }
    setReady(true);
    void loadList();
    const initial = sessionStorage.getItem("lido.initialPrompt");
    if (initial) {
      sessionStorage.removeItem("lido.initialPrompt");
      setText(initial.slice(0, 12000));
    }
  }, []);

  async function openConversation(id: string) {
    if (busy) return;
    setError("");
    try {
      const response = await apiFetch("/api/conversations/" + encodeURIComponent(id));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "تعذر تحميل المحادثة.");
      if (!Array.isArray(data.messages)) throw new Error("بيانات المحادثة غير صالحة.");
      setCid(id);
      setMessages(data.messages
        .filter((message: any) =>
          (message.role === "user" || message.role === "assistant") &&
          typeof message.content === "string"
        )
        .map((message: any) => ({ role: message.role, content: message.content })));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "حدث خطأ أثناء فتح المحادثة.");
    }
  }

  async function send() {
    const value = text.trim();
    if (!value || busy) return;
    setText("");
    setError("");
    setMessages(current => [...current, { role: "user", content: value }]);
    setBusy(true);
    try {
      const response = await apiFetch("/api/chat", {
        method: "POST",
        body: JSON.stringify({ message: value, conversation_id: cid })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "فشل الاتصال بالمساعد.");
      if (typeof data.reply !== "string" || typeof data.conversation_id !== "string") {
        throw new Error("استجابة الخادم غير مكتملة.");
      }
      setCid(data.conversation_id);
      setMessages(current => [...current, { role: "assistant", content: data.reply }]);
      await loadList();
    } catch (cause) {
      setMessages(current => current.slice(0, -1));
      setText(current => current || value);
      setError(cause instanceof Error ? cause.message : "تعذر إكمال الرد.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (busy) return;
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } finally {
      clearSession();
      window.location.replace("/login");
    }
  }

  if (!ready) return <main className="chatShell" />;

  return (
    <main className="chatShell">
      <aside className="chatSide">
        <Link href="/" className="back"><ArrowRight size={17} /> العودة للمنصة</Link>
        <button className="newChat" disabled={busy} onClick={() => {
          setCid(null);
          setMessages([]);
          setError("");
        }}>
          <Plus size={16} /> محادثة جديدة
        </button>
        <small>سجل المحادثات</small>
        {items.map(conversation => (
          <button
            className={cid === conversation.id ? "conv selected" : "conv"}
            key={conversation.id}
            disabled={busy}
            onClick={() => void openConversation(conversation.id)}
          >
            <MessageSquare size={15} />{conversation.title}
          </button>
        ))}
        <button className="conv" disabled={busy} onClick={() => void signOut()}>
          <LogOut size={15} /> تسجيل الخروج
        </button>
      </aside>

      <section className="chatMain">
        <header>
          <div><small>NEXUS LIDO · AI CHAT</small><h1>المحادثة الذكية</h1></div>
          <Sparkles color="#ff6573" />
        </header>

        <div className="thread">
          {messages.length === 0 ? (
            <div className="chatWelcome">
              <div className="chatLogo">NL</div>
              <h2>أهلاً بك في مساحة الحوار.</h2>
              <p>اتكلم براحتك. اسأل، ناقش، خطط، اكتب أو حلّل فكرة — وسنبدأ من هنا.</p>
              <div className="suggestions">
                {[
                  "ساعدني أحول فكرتي إلى مشروع",
                  "اشرح لي موضوعًا بطريقة بسيطة",
                  "راجع هذا الكود واقترح تحسينات"
                ].map(suggestion => (
                  <button key={suggestion} disabled={busy} onClick={() => setText(suggestion)}>
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : messages.map((message, index) => (
            <article className={"message " + message.role} key={index}>
              <div className="msgAvatar">{message.role === "assistant" ? "NL" : "أنت"}</div>
              <div>
                <small>{message.role === "assistant" ? "NEXUS LIDO" : "أنت"}</small>
                <p>{message.content}</p>
              </div>
            </article>
          ))}
          {busy && <div className="thinking"><LoaderCircle className="spin" size={17} /> بيفكر في طلبك...</div>}
          {error && <div className="chatError" role="alert">{error}</div>}
        </div>

        <div className="chatComposer">
          <textarea
            value={text}
            maxLength={12000}
            disabled={busy}
            onChange={event => setText(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder="اكتب رسالتك هنا... (Enter للإرسال، Shift+Enter لسطر جديد)"
          />
          <div>
            <button title="إرفاق الملفات لم يتم تفعيله بعد" disabled><Paperclip size={18} /></button>
            <button className="send" onClick={() => void send()} disabled={busy || !text.trim()}>
              <Send size={16} /> إرسال
            </button>
          </div>
          <small>لا تدخل كلمات مرور أو بيانات حساسة. الحد الأقصى للرسالة 12000 حرف.</small>
        </div>
      </section>
    </main>
  );
}
