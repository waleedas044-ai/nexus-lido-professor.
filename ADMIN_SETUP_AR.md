# إعداد لوحة إدارة Professor Lido على Cloudflare (بالعربي)

## 1) إنشاء مخزن إعدادات وإحصائيات
1. افتح Cloudflare Dashboard ثم **Workers & Pages**.
2. افتح Worker: **nexus-lido-professor**.
3. من **Settings → Bindings** اختر **Add binding → KV namespace**.
4. اسم المتغير (Variable name) يجب أن يكون بالضبط: `ADMIN_KV`.
5. أنشئ KV namespace جديدًا باسم مثل `professor-lido-admin` واربطه بالـ Worker ثم احفظ.

## 2) إضافة سرّ الإدارة
1. من Worker نفسه افتح **Settings → Variables and Secrets**.
2. أضف Secret باسم `ADMIN_TOKEN`.
3. استخدم رمزًا عشوائيًا طويلًا لا يقل عن 32 حرفًا. لا تضعه في GitHub أو في محادثة أو في كود الموقع.
4. احفظ ثم أعد نشر Worker.

## 3) فتح لوحة الإدارة
بعد دمج فرع التطوير ونشره، افتح:
`https://nexus-lido-professor.waleedas044.workers.dev/admin.html`

أدخل `ADMIN_TOKEN` في شاشة الدخول. الإعدادات والإحصائيات تحفظ في KV، وتستطيع إدارة عنوان الموقع ووصف SEO والإعلان والخدمات ووضع الصيانة وحد طول رد الشات.

## ما الذي تقيسه الإحصائيات؟
- عدد زيارات الصفحات وإجمالي طلبات الشات حسب اليوم.
- لا تحفظ لوحة الإدارة عناوين IP أو نصوص المحادثات.
- الأرقام تقريبية إجمالية وليست عدد أشخاص فريدين.

## قبل اعتماد SEO
عند ربط نطاق مخصص، حدّث canonical وOpen Graph وبيانات JSON-LD وsitemap لتستخدم النطاق الرسمي بدل workers.dev، ثم أرسل sitemap في Google Search Console.
