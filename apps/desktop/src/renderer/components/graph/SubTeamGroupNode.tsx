import { Handle, type NodeProps, Position } from "@xyflow/react";
import { graphNodeDimClass, useGraphNodeDimmed } from "./graphHover";

interface SubTeamGroupData {
  parentRole: string;
  memberCount: number;
  handleDirection: "horizontal" | "vertical";
  [key: string]: unknown;
}

export function SubTeamGroupNode({ data }: NodeProps) {
  const d = data as SubTeamGroupData;
  const horizontal = d.handleDirection === "horizontal";
  const dimmed = useGraphNodeDimmed();
  const label = `${d.parentRole} 子队 · ${d.memberCount} 人`;

  return (
    <div
      className={`h-full w-full rounded-xl bg-muted-foreground/3 ${graphNodeDimClass(dimmed)}`}
    >
      <div className="px-2.5 py-1 text-xs font-medium text-muted-foreground">
        {label}
      </div>
      <Handle
        type="target"
        position={horizontal ? Position.Left : Position.Top}
        className="!bg-transparent"
      />
      <Handle
        type="source"
        position={horizontal ? Position.Right : Position.Bottom}
        className="!bg-transparent"
      />
    </div>
  );
}
