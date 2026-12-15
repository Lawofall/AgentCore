import {
  SwitchboardBulkRow,
  SwitchboardSectionHeader,
} from "@/components/tools/SwitchboardBulkRow";
import { ASSEMBLY_CARD_GRID_CLASS, CatalogTile } from "@/components/ui";
import { Switch } from "@/components/ui/Switch";
import { refreshAssembliesAfterWrite } from "@/lib/assemblyWrite";
import { notifyError } from "@/lib/toast";
import {
  type EnvelopeSwitchboard,
  draftEnvelopeBoard,
  getComposerDraftOmittedProjections,
  loadAccountEnvelopeSwitches,
  omittedAfterToggle,
  saveAccountEnvelopeSwitches,
  subscribeComposerDraftOmittedProjections,
} from "@/services/envelopeSwitches";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";

function overlay(
  board: EnvelopeSwitchboard,
  omitted: readonly string[],
): EnvelopeSwitchboard {
  const off = new Set(omitted);
  return {
    omitted: [...omitted],
    switches: board.switches.map((row) => ({ ...row, off: off.has(row.id) })),
  };
}

function bindingCaption(): string {
  return "改的是下次回合会用的这份能力。正在生成的那一轮不换；从下一次进入回合生效。关掉只是不写这行，不改执行。不能改字。";
}

/**
 * One row per envelope projection. On means the envelope still carries that
 * line. Off drops the line; execution, the boundary, and approvals stay.
 */
export function EnvelopeSwitchList({
  showBinding = true,
  showBulk = false,
  heading,
  layout = "rows",
  locked = false,
}: {
  /** 身份说明在「总」。 */
  showBinding?: boolean;
  /** 组装页与节标题同一行。 */
  showBulk?: boolean;
  /** 组装页节标题，与全部打开 / 全部关闭同一行。 */
  heading?: string;
  /** 组装页是矮卡。输入区仍是行。 */
  layout?: "rows" | "cards";
  /** Official recipe: switches are the catalog, not an editor. */
  locked?: boolean;
}) {
  const queryClient = useQueryClient();
  const draft = useSyncExternalStore(
    subscribeComposerDraftOmittedProjections,
    getComposerDraftOmittedProjections,
    () => null,
  );
  const [board, setBoard] = useState<EnvelopeSwitchboard | null>(
    draftEnvelopeBoard(),
  );
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setBoard(draftEnvelopeBoard());
    setError(null);
    void loadAccountEnvelopeSwitches()
      .then((next) => {
        if (alive) setBoard(next);
      })
      .catch(() => {
        if (alive) setBoard(draftEnvelopeBoard());
      });
    return () => {
      alive = false;
    };
  }, []);

  const displayed =
    board == null ? null : overlay(board, draft ?? board.omitted);

  const commit = async (omitted: string[], pendingKey: string) => {
    if (!displayed || pendingId || locked) return;
    setPendingId(pendingKey);
    setBoard(overlay(displayed, omitted));
    try {
      const saved = await saveAccountEnvelopeSwitches(omitted);
      setBoard(saved);
      await refreshAssembliesAfterWrite(queryClient);
    } catch (err) {
      setBoard(displayed);
      notifyError(err, "开关没保存上");
    } finally {
      setPendingId(null);
    }
  };

  const toggle = (id: string, on: boolean) => {
    if (!displayed) return;
    void commit(omittedAfterToggle(displayed.omitted, id, on), id);
  };

  if (error) {
    return (
      <>
        <SwitchboardSectionHeader heading={heading} />
        <p className="text-xs text-muted-foreground" role="alert">
          {error}
        </p>
      </>
    );
  }
  if (!displayed) {
    return (
      <>
        <SwitchboardSectionHeader heading={heading} />
        <p className="text-sm text-muted-foreground">加载中…</p>
      </>
    );
  }

  const offCount = displayed.switches.filter((row) => row.off).length;

  return (
    <div data-testid="envelope-switch-list">
      <SwitchboardSectionHeader heading={heading}>
        {showBulk && !locked ? (
          <SwitchboardBulkRow
            offCount={offCount}
            total={displayed.switches.length}
            disabled={pendingId !== null}
            onOpen={() => void commit([], "bulk")}
            onClose={() =>
              void commit(
                displayed.switches.map((row) => row.id),
                "bulk",
              )
            }
          />
        ) : null}
      </SwitchboardSectionHeader>
      {layout === "cards" ? (
        <div className={ASSEMBLY_CARD_GRID_CLASS}>
          {displayed.switches.map((row) => (
            <CatalogTile
              key={row.id}
              density="compact"
              title={row.label}
              description={row.summary}
              dim={row.off}
              accessory={
                <Switch
                  checked={!row.off}
                  disabled={pendingId !== null || locked}
                  label={row.label}
                  onCheckedChange={(on) => void toggle(row.id, on)}
                />
              }
            />
          ))}
        </div>
      ) : (
        <div className="divide-y divide-border border-t border-border">
          {displayed.switches.map((row) => (
            <div
              key={row.id}
              className="flex items-center justify-between gap-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <span className="block text-sm text-foreground">
                  {row.label}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {row.summary}
                </span>
              </div>
              <Switch
                checked={!row.off}
                disabled={pendingId !== null || locked}
                label={row.label}
                onCheckedChange={(on) => void toggle(row.id, on)}
              />
            </div>
          ))}
        </div>
      )}
      {showBinding ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {bindingCaption()}
        </p>
      ) : null}
    </div>
  );
}
