import type { ReactNode } from "react";

export const metadata = { title: "billingkit 订阅计费" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh">
      <body>{children}</body>
    </html>
  );
}
