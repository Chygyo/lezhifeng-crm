import type { Metadata } from 'next';
import './globals.css';
import { AppShell } from '@/components/AppShell';

export const metadata: Metadata = {
  title: '乐智蜂客户 CRM · 公共客户池与个人客户库',
  description: '面向多产品财税 SaaS 的智能客户池、并发防撞单认领与防囤客自动回收系统',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
