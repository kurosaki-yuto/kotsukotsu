import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "こつこつ ログイン｜タスク管理サービス",
  description: "タスク管理サービス「こつこつ」のログイン画面です。メールアドレスとパスワードでログインできます。",
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
