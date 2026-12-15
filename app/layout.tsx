import { Analytics } from "@vercel/analytics/next";
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "千里共婵娟",
  description: "写下你的心事，看看千百年前，谁也曾这样过。",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hans">
      <body>
        {children}
        {/* 访问统计（Vercel Web Analytics）：不用 cookie，只记页面网址、来源和设备类型。心事走 POST，不在网址里。 */}
        <Analytics />
      </body>
    </html>
  );
}
