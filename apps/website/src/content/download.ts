/**
 * NEXUS 下载页双语文案单一真相源。
 *
 * 安装包 URL、文件名、版本号与发布态全部来自 src/lib/download.ts 与 Cloudflare Pages Function，
 * 此处只维护展示文案。
 */
import type { PlatformId } from "@/lib/download";
import type { T } from "@/content/home";

export const DOWNLOAD_HERO = {
  title: {
    zh: "下载 NEXUS",
    en: "Download NEXUS",
  },
  lead: {
    zh: "桌面客户端与 Android 辅助端。",
    en: "Desktop app and Android companion.",
  },
  ctaForPlatform: {
    zh: "下载 {platform} 版",
    en: "Download for {platform}",
  },
  allPlatforms: { zh: "选择平台", en: "Choose platform" },
  openWebApp: { zh: "使用网页版", en: "Web App" },
  releaseNotesLink: { zh: "更新日志", en: "Changelog" },
};

export const PLATFORM_COPY: Record<
  PlatformId,
  { label: string; spec: T }
> = {
  win: {
    label: "Windows",
    spec: { zh: "Windows 10 / 11 · 64 位", en: "Windows 10 / 11 · 64-bit" },
  },
  mac: {
    label: "macOS",
    spec: { zh: "macOS 13+ · Apple Silicon", en: "macOS 13+ · Apple Silicon" },
  },
  linux: {
    label: "Linux",
    spec: { zh: "AppImage", en: "AppImage" },
  },
  android: {
    label: "Android",
    spec: { zh: "Android 8.0+ · APK", en: "Android 8.0+ · APK" },
  },
};

export const PRIMARY_PLATFORMS: PlatformId[] = ["win", "mac", "android"];

export const DOWNLOAD_LABELS = {
  currentDevice: { zh: "当前设备", en: "This device" },
  comingSoon: { zh: "适配中", en: "Coming soon" },
  notReleased: { zh: "暂未发布", en: "Unavailable" },
  download: { zh: "下载", en: "Download" },
  history: { zh: "历史版本", en: "All releases" },
  copy: { zh: "复制", en: "Copy" },
  copied: { zh: "已复制", en: "Copied" },
};

export const MAC_NOTE = {
  label: { zh: "macOS 首次启动", en: "macOS first launch" },
  text: {
    zh: "内测包未签名，若提示「已损坏」请在终端执行：",
    en: "Unsigned preview—if marked damaged, run in Terminal:",
  },
  command: "xattr -cr /Applications/AgentCore.app",
};

export const FOOTNOTE_SPECS: T[] = [
  { zh: "需 8 GB+ 内存 · 约 500 MB 空间", en: "8 GB+ RAM · ~500 MB disk" },
  {
    zh: "数据存于 ~/.agentcore/，更新不影响本地文件",
    en: "Data lives in ~/.agentcore/ and stays intact across updates",
  },
];
