import type { Metadata } from "next";
import DownloadView from "@/components/DownloadView";

export const metadata: Metadata = {
  title: "下载 NEXUS 桌面客户端 — 能自我组织的 AI 工作空间",
  description:
    "下载 NEXUS 桌面客户端（Windows 与 macOS Apple Silicon）。本地优先、文件原生 Markdown 记忆、直连本机工作目录与工具。",
};

export default function DownloadPage() {
  return <DownloadView />;
}
