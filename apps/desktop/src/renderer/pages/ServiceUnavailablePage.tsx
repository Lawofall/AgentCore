import { BrandMark } from "@/components/brand/BrandMark";
import { Button } from "@/components/ui";
import { Loader2 } from "lucide-react";

interface ServiceUnavailablePageProps {
  /** 诊断主句（`services/auth` 按 `kind` 给的那一句），也是这一屏唯一的一句话。 */
  reason: string;
  onRetry: () => void;
}

/**
 * Shown when the backend can't be reached on startup (e.g. the database is
 * down), in place of a login form that would just fail. Mirrors LoginPage's
 * centered, minimal layout so the boot experience stays consistent.
 *
 * 诊断即标题：品牌位已经在锚定这一屏，再叠一行固定「服务暂时不可用」会让标题
 * 和诊断说同一件事两遍（诊断本来就可能是「连不上服务」）。一屏三件事各说一次：
 * 怎么了、系统在做什么、你能做什么。
 */
export function ServiceUnavailablePage({
  reason,
  onRetry,
}: ServiceUnavailablePageProps) {
  return (
    <div
      data-testid="service-unavailable"
      className="flex h-full w-full items-center justify-center bg-background p-6"
    >
      <div className="w-full max-w-xs text-center">
        <BrandMark
          size="md"
          layout="stack"
          className="w-full items-center text-foreground"
        />
        <p className="mt-3 text-base text-foreground">{reason}</p>
        <p className="mt-2 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 size={12} className="animate-spin" />
          正在自动重试
        </p>
        <Button className="mt-6 h-10 w-full" onClick={onRetry}>
          重试
        </Button>
      </div>
    </div>
  );
}
