import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "NEXUS LIDO PROFESSOR V3 — Coming Soon",
  description:
    "NEXUS LIDO PROFESSOR — قريبًا: منصة ذكاء اصطناعي متكاملة للمحادثة والإبداع والملفات والبرمجة والمشروعات والوكلاء الأذكياء.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#08090d",
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
