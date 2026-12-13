import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "千里共婵娟",
  description: "写下你的心事，看看千百年前，谁也曾这样过。",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hans">
      <body>{children}</body>
    </html>
  );
}
