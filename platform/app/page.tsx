"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpLeft, Bot, Boxes, BrainCircuit, Code2, FileText,
  FolderKanban, Gauge, Image as ImageIcon, LayoutDashboard, Menu,
  Plus, Search, Settings2, ShieldCheck, Sparkles, Users, Workflow, X,
  type LucideIcon
} from "lucide-react";

type NavItem = { label: string; href: string; icon: LucideIcon };
type ToolItem = {
  title: string;
  description: string;
  tag: string;
  href: string;
  status: string;
  statusTone: "preview" | "building";
  icon: LucideIcon;
};


function ConstellationCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    const colors = ["#8052ff", "#ffb829", "#15846e", "#b38cff", "#47b8ff", "#e58cff"];
    let particles: { x: number; y: number; size: number; phase: number; color: string; speed: number }[] = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let raf = 0;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, bounds.width);
      height = Math.max(1, bounds.height);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);

      const count = Math.round(Math.min(1050, Math.max(430, width * height / 245)));
      particles = Array.from({ length: count }, () => {
        const angle = Math.random() * Math.PI * 2;
        const radius = Math.sqrt(Math.random());
        const edge = 1 + 0.11 * Math.sin(angle * 5) + 0.055 * Math.sin(angle * 9);
        const x = Math.cos(angle) * radius * edge;
        const y = Math.sin(angle) * radius * edge * 0.72;
        return {
          x: 0.5 + x * 0.43,
          y: 0.5 + y * 0.43,
          size: 0.7 + Math.random() * 1.25,
          phase: Math.random() * Math.PI * 2,
          color: colors[Math.floor(Math.random() * colors.length)],
          speed: 0.35 + Math.random() * 0.8
        };
      });
    };

    const draw = () => {
      context.clearRect(0, 0, width, height);
      const drift = reducedMotion ? 0 : frame * 0.006;
      const points = particles.map((particle) => ({
        x: particle.x * width + Math.sin(drift * particle.speed + particle.phase) * 3.2,
        y: particle.y * height + Math.cos(drift * particle.speed + particle.phase) * 3.2,
        size: particle.size,
        color: particle.color
      }));

      for (let i = 0; i < points.length; i += 1) {
        const point = points[i];
        if (i % 5 === 0) {
          for (let j = i + 1; j < Math.min(i + 8, points.length); j += 1) {
            const next = points[j];
            const dx = point.x - next.x;
            const dy = point.y - next.y;
            const distance = Math.hypot(dx, dy);
            if (distance < 25) {
              context.globalAlpha = (1 - distance / 25) * 0.12;
              context.strokeStyle = point.color;
              context.lineWidth = 0.55;
              context.beginPath();
              context.moveTo(point.x, point.y);
              context.lineTo(next.x, next.y);
              context.stroke();
            }
          }
        }
        context.globalAlpha = 0.48 + 0.38 * (0.5 + 0.5 * Math.sin(drift + particles[i].phase));
        context.fillStyle = point.color;
        context.beginPath();
        context.moveTo(point.x, point.y - point.size);
        context.lineTo(point.x + point.size, point.y + point.size);
        context.lineTo(point.x - point.size, point.y + point.size);
        context.closePath();
        context.fill();
      }
      context.globalAlpha = 1;
      frame += 1;
      if (!reducedMotion) raf = window.requestAnimationFrame(draw);
    };

    resize();
    draw();
    window.addEventListener("resize", resize);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={canvasRef} className="v3ConstellationCanvas" aria-hidden="true" />;
}

const groups: { label: string; items: NavItem[] }[] = [
  { label: "مساحة العمل", items: [
    { label: "الرئيسية", href: "/", icon: LayoutDashboard },
    { label: "المحادثة الذكية", href: "/chat", icon: Bot },
    { label: "المشروعات", href: "/projects", icon: FolderKanban }
  ]},
  { label: "الإبداع والإنتاج", items: [
    { label: "الملفات والمعرفة", href: "/files", icon: FileText },
    { label: "استوديو الصور", href: "/studio", icon: ImageIcon },
    { label: "استوديو واتساب", href: "/whatsapp", icon: Sparkles },
    { label: "محرر البرمجة", href: "/code", icon: Code2 }
  ]},
  { label: "الذكاء الاصطناعي", items: [
    { label: "الوكلاء الذكيون", href: "/agents", icon: BrainCircuit },
    { label: "سير العمل", href: "/workflows", icon: Workflow },
    { label: "قاعدة المعرفة", href: "/knowledge", icon: Boxes }
  ]},
  { label: "الإدارة", items: [
    { label: "لوحة الإدارة", href: "/admin", icon: ShieldCheck },
    { label: "المستخدمون والصلاحيات", href: "/admin/users", icon: Users },
    { label: "التحليلات والمراقبة", href: "/admin/metrics", icon: Gauge }
  ]},
  { label: "النظام", items: [
    { label: "الإعدادات", href: "/settings", icon: Settings2 }
  ]}
];

const tools: ToolItem[] = [
  {
    title: "المحادثة الذكية",
    description: "مساحة حوار مستقلة مع سجل محادثات وسياق مستمر.",
    tag: "AI CHAT",
    href: "/chat",
    status: "تجربة أولية",
    statusTone: "preview",
    icon: Bot
  },
  {
    title: "إدارة المشروعات",
    description: "نظّم أفكارك في مشروعات، وأضف وصفًا لكل مشروع.",
    tag: "PROJECTS",
    href: "/projects",
    status: "تجربة أولية",
    statusTone: "preview",
    icon: FolderKanban
  },
  {
    title: "استوديو الصور",
    description: "مساحة مخصصة لتجهيز أدوات إنشاء الصور وتعديلها.",
    tag: "IMAGE STUDIO",
    href: "/studio",
    status: "قيد التطوير",
    statusTone: "building",
    icon: ImageIcon
  },
  {
    title: "الملفات والمعرفة",
    description: "واجهة مستقبلية لإدارة المستندات وتجهيزها للتحليل.",
    tag: "DOCUMENTS",
    href: "/files",
    status: "قيد التطوير",
    statusTone: "building",
    icon: FileText
  },
  {
    title: "محرر البرمجة",
    description: "مساحة عمل للكود والمراجعة — دون تشغيل أكواد غير معزولة.",
    tag: "CODE STUDIO",
    href: "/code",
    status: "قيد التطوير",
    statusTone: "building",
    icon: Code2
  },
  {
    title: "الوكلاء الذكيون",
    description: "تصميم أدوار متخصصة للمساعدة في التخطيط والمراجعة.",
    tag: "AI AGENTS",
    href: "/agents",
    status: "قيد التطوير",
    statusTone: "building",
    icon: BrainCircuit
  }
];

export default function Home() {
  const [mobile, setMobile] = useState(false);
  const [search, setSearch] = useState("");

  const filteredTools = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("ar");
    if (!query) return tools;
    return tools.filter((tool) =>
      `${tool.title} ${tool.description} ${tool.tag}`.toLocaleLowerCase("ar").includes(query)
    );
  }, [search]);

  return (
    <main className="shell v3Shell">
      <aside className={mobile ? "sidebar v3Sidebar open" : "sidebar v3Sidebar"}>
        <div className="brand v3Brand">
          <div className="mark">N</div>
          <div>
            <b>NEXUS SYSTEM</b>
            <strong>LIDO</strong>
            <small>PROFESSOR · V3</small>
          </div>
          <button className="close" onClick={() => setMobile(false)} aria-label="إغلاق القائمة">
            <X size={19} />
          </button>
        </div>

        <div className="workspace v3Workspace">
          <span className="avatar">NL</span>
          <span><b>مساحة العمل</b><small>بيئة تطوير V3</small></span>
          <span className="v3Pulse" aria-label="معاينة محلية" />
        </div>

        <Link className="new v3New" href="/projects" onClick={() => setMobile(false)}>
          <Plus size={16} /> مشروع جديد
        </Link>

        <nav className="nav v3Nav" aria-label="التنقل الرئيسي">
          {groups.map((group) => (
            <section key={group.label}>
              <small>{group.label}</small>
              {group.items.map(({ label, href, icon: Icon }) => (
                <Link
                  key={href}
                  href={href}
                  className={href === "/" ? "navItem active" : "navItem"}
                  onClick={() => setMobile(false)}
                >
                  <Icon size={17} />{label}
                </Link>
              ))}
            </section>
          ))}
        </nav>

        <div className="user v3User">
          <div className="avatar">PL</div>
          <span><b>PROFESSOR LIDO</b><small>Development workspace</small></span>
          <Settings2 size={16} />
        </div>
      </aside>

      {mobile && <button className="scrim" onClick={() => setMobile(false)} aria-label="إغلاق القائمة" />}

      <section className="main v3Main">
        <header className="top v3Topbar">
          <button className="menu" onClick={() => setMobile(true)} aria-label="فتح القائمة">
            <Menu size={20} />
          </button>
          <span className="v3Breadcrumb">NEXUS LIDO <i>/</i> <b>الرئيسية</b></span>
          <label className="v3Search">
            <Search size={16} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="ابحث عن أداة..."
              aria-label="ابحث عن أداة"
            />
          </label>
          <span className="v3PreviewLabel">DEVELOPMENT PREVIEW</span>
          <Link className="topLogin" href="/login">تسجيل الدخول</Link>
        </header>

        <div className="content v3Content">
          <div className="v3Welcome">
            <div>
              <small><span /> NEXUS LIDO · INTELLIGENCE WORKSPACE</small>
              <h1>مساحة واحدة، <em>احتمالات بلا حدود.</em></h1>
              <p>ابدأ من الفكرة، وانتقل إلى المحادثة والإبداع وتنظيم مشروعاتك.</p>
            </div>
            <div className="v3Version">VERSION <b>03</b><span>EARLY ACCESS</span></div>
          </div>

          <section className="v3Announcement" aria-labelledby="v3-announcement-title">
            <div className="v3AnnouncementTop">
              <span className="v3AnnouncementBadge"><span /> COMING SOON</span>
              <span className="v3AnnouncementEdition">THE NEXT GENERATION · V3</span>
            </div>
            <div className="v3AnnouncementBody">
              <div>
                <small className="v3AnnouncementKicker">A NEW ERA OF INTELLIGENCE</small>
                <h2 id="v3-announcement-title">جيل جديد من الذكاء الاصطناعي <em>يبدأ من هنا.</em></h2>
                <p>NEXUS LIDO PROFESSOR V3 — منصة واحدة تجمع المحادثة والإبداع والإنتاج وإدارة العمل في تجربة متكاملة.</p>
              </div>
              <div className="v3AnnouncementMark" aria-hidden="true"><span>N</span><small>V3</small></div>
            </div>
            <div className="v3AnnouncementFeatures">
              <span>واجهة سينمائية فاخرة</span>
              <span>شات ذكاء اصطناعي مستقل</span>
              <span>استوديو صور متقدم</span>
              <span>مركز ملفات ومستندات</span>
              <span>مختبر برمجة</span>
              <span>وكلاء ذكاء اصطناعي متخصصون</span>
              <span>مشاريع وذاكرة ذكية</span>
              <span>لوحة تحكم احترافية للمالك</span>
            </div>
            <div className="v3AnnouncementFooter">
              <strong>NEXUS LIDO PROFESSOR V3</strong>
              <span>BEYOND AI. BEYOND LIMITS.</span>
              <b>قريبًا... <i>✦</i></b><a className="v3OldSiteLink" href="https://nexus-lido-professor.waleedas044.workers.dev/" target="_blank" rel="noreferrer">ارجع إلى الموقع الأساسي ↗</a>
            </div>
          </section>

          <section className="v3Hero">
            <div className="v3HeroCopy">
              <div className="v3Eyebrow"><Sparkles size={14} /> INTELLIGENCE · CREATIVITY · CONTROL</div>
              <h2>فكرتك تستحق<br /><em>نظامًا أقوى.</em></h2>
              <p>منصة LIDO تتطور لتجمع أدوات الذكاء الاصطناعي في تجربة واحدة واضحة ومنظمة.</p>
              <div className="v3HeroActions">
                <Link href="/chat" className="v3PrimaryAction">ابدأ المحادثة <ArrowUpLeft size={16} /></Link>
                <Link href="/projects" className="v3SecondaryAction">استكشف المشروعات</Link>
              </div>
            </div>

            <div className="v3CoreVisual" aria-label="سحابة جزيئات متحركة تمثل ذكاء NEXUS LIDO">
              <ConstellationCanvas />
              <div className="v3ConstellationWordmark"><span>N</span><b>NEXUS LIDO</b><small>PROFESSOR · V3</small></div>
            </div>

            <div className="v3HeroFoot">
              <span>01 <b>SMART WORKSPACE</b></span>
              <span>02 <b>CREATIVE TOOLS</b></span>
              <span>03 <b>SECURITY ROADMAP</b></span>
            </div>
          </section>

          <div className="v3SectionHead">
            <div><small>YOUR TOOLKIT</small><h2>مركز الأدوات</h2><p>بعض المساحات في مرحلة المعاينة، والباقي قيد البناء.</p></div>
            <span>{filteredTools.length.toString().padStart(2, "0")} / {tools.length.toString().padStart(2, "0")} MODULES</span>
          </div>

          {filteredTools.length > 0 ? (
            <div className="v3ToolGrid">
              {filteredTools.map(({ title, description, tag, href, status, statusTone, icon: Icon }, index) => (
                <Link className="v3ToolCard" href={href} key={href}>
                  <div className="v3ToolTop">
                    <span className="v3ToolIcon"><Icon size={21} /></span>
                    <span className="v3ToolIndex">0{index + 1}</span>
                  </div>
                  <small className="v3ToolTag">{tag}</small>
                  <h3>{title}</h3>
                  <p>{description}</p>
                  <div className="v3ToolBottom">
                    <span className={`v3Status ${statusTone}`}>{status}</span>
                    <ArrowUpLeft size={16} />
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="v3NoResults">لا توجد أداة تطابق كلمة البحث. جرّب كلمة أخرى.</div>
          )}

          <div className="v3BottomGrid">
            <section className="v3InfoPanel">
              <small>BUILD STATUS</small>
              <h3>حالة تطوير المنصة</h3>
              <div className="v3StatusLine"><span className="v3StatusDot preview" /><b>المحادثة والمشروعات</b><em>نسخة أولية تحتاج إعداد الخادم</em></div>
              <div className="v3StatusLine"><span className="v3StatusDot building" /><b>الاستوديو والملفات والكود</b><em>قيد التطوير والاختبار</em></div>
              <div className="v3StatusLine"><span className="v3StatusDot building" /><b>الإدارة والتحليلات</b><em>تحتاج ربط الصلاحيات والبيانات</em></div>
            </section>

            <section className="v3InfoPanel v3QuickPanel">
              <small>QUICK ACCESS</small>
              <h3>اختصارات سريعة</h3>
              <Link href="/chat"><Bot size={16} /> محادثة جديدة <ArrowUpLeft size={14} /></Link>
              <Link href="/projects"><FolderKanban size={16} /> مشروعاتي <ArrowUpLeft size={14} /></Link>
              <Link href="/settings"><Settings2 size={16} /> إعدادات المنصة <ArrowUpLeft size={14} /></Link>
            </section>
          </div>

          <footer className="v3Footer">
            <span>NEXUS LIDO PROFESSOR · V3</span>
            <span>نسخة تطوير منفصلة — لم يتم نشرها على الموقع العام</span>
          </footer>
        </div>
      </section>
    </main>
  );
}
