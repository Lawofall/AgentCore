#!/usr/bin/env node
/**
 * 协作图探针 —— 单一入口，六种模式。
 *
 *   pnpm -C apps/desktop shoot:graph probe   [scenario] [outPrefix]
 *   pnpm -C apps/desktop shoot:graph perf    [scenario] [midframeK]
 *   pnpm -C apps/desktop shoot:graph live    [--port 9222] [--duration 120] [--cid <uuid>...]
 *   pnpm -C apps/desktop shoot:graph trace   [--port 9222] [--duration 90] [--cid <uuid>...]
 *   pnpm -C apps/desktop shoot:graph ab
 *   pnpm -C apps/desktop shoot:graph missing [scenario] [maxFrame]
 *
 * 为什么分成模块：它们在传输方式与量纲上根本不同，合进一个文件只会更难读。
 *   probe / perf / ab / missing → 离线 `#/preview`（vite + playwright，≤9 节点，不触发 ELK）
 *   live / trace              → CDP 连运行中的应用（真机刷新率、长任务、Chrome trace）
 * 本文件只做分派。每个模式保留自己的 argv 契约：模式名之后原样透传。
 */
import { fileURLToPath } from "node:url";

const MODES = {
  probe:
    "视口探针：emptyTopRatio / fullyInside / 裁切数（改图宿主·布局·fit 后必跑）",
  perf: "离线掉帧探针：rAF 帧间隔 + longtask（≤9 节点，不能当性能证据）",
  live: "真机掉帧：CDP 连运行中应用，实测刷新率（真机取证用这个）",
  trace: "长任务里跑了什么：Chrome trace 拆 Layout/Style/Paint/GC/JS",
  ab: "A/B：canvas 每 rAF 刷 vs 每 5 帧刷（隔离 RF reconcile 卡顿）",
  missing: "缺口探针：协议缺字段时的图行为",
};

function usage(stream, code) {
  stream.write(
    "用法：pnpm -C apps/desktop shoot:graph <mode> [args...]\n\n模式：\n",
  );
  for (const [name, desc] of Object.entries(MODES)) {
    stream.write(`  ${name.padEnd(8)} ${desc}\n`);
  }
  stream.write("\ntrace --help / live --help 看各自的参数。\n");
  process.exit(code);
}

const mode = process.argv[2];

if (!mode || mode === "--help" || mode === "-h" || mode === "help") {
  usage(process.stdout, 0);
}

if (!Object.hasOwn(MODES, mode)) {
  process.stderr.write(`未知模式：${mode}\n\n`);
  usage(process.stderr, 1);
}

// 每个模式按 `process.argv[2..]` 取参，所以把模式名摘掉后重排 argv，
// 让它看到与独立运行时完全一致的参数位置。
const entry = new URL(`./shoot/graph/${mode}.mjs`, import.meta.url);
process.argv = [
  process.argv[0],
  fileURLToPath(entry),
  ...process.argv.slice(3),
];

await import(entry.href);
