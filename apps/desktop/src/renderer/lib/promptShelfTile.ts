import {
  PROMPT_TOOLS_TAG,
  RESIDENT_LABEL,
  exceptionAudienceTags,
} from "@/components/tools/catalogMeta";
import type { PromptCatalogItem } from "@/lib/promptCatalog";
import { formatAlwaysRowChars } from "@/lib/promptSizes";
import type { CapabilitySkill } from "@/services/capabilities";

export type PromptShelfChipTone =
  | "muted"
  | "primary"
  | "success"
  | "destructive";

export type PromptShelfChip = {
  label: string;
  tone?: PromptShelfChipTone;
};

export type PromptShelfCopy = {
  title: string;
  subtitle?: string;
  description: string;
  tags: string[];
  accessory: PromptShelfChip[];
};

export const PROMPT_SHELF_AFFORDANCE = {
  createEntry: { title: "新建条目", description: "写一条按需提示词" },
  createFolder: { title: "新建夹", description: "给提示词分组" },
  dropHere: { title: "拖到这里", description: "放到这个夹" },
} as const;

export type PromptMineShelfOpts = {
  alwaysChars?: number;
};

function distinctLine(value: string | undefined, title: string): string {
  const line = (value ?? "").trim();
  if (!line || line === title) return "";
  return line;
}

function chip(label: string, tone?: PromptShelfChipTone): PromptShelfChip {
  return tone ? { label, tone } : { label };
}

function toolsTag(hasTools: boolean): string[] {
  return hasTools ? [PROMPT_TOOLS_TAG] : [];
}

function skillAudience(skill: CapabilitySkill): string[] {
  const audience = skill.audience;
  return audience && audience.length > 0 ? audience : ["ceo", "worker"];
}

export function promptItemShelfCopy(
  item: PromptCatalogItem,
  opts: PromptMineShelfOpts = {},
): PromptShelfCopy {
  const subtitle =
    opts.alwaysChars == null
      ? undefined
      : (formatAlwaysRowChars(opts.alwaysChars) ?? undefined);
  if (item.kind === "shared") {
    return {
      title: item.label,
      subtitle,
      description: "每回合都在的工作宪法",
      tags: [],
      accessory: [chip("官方")],
    };
  }
  if (item.kind === "skill") {
    return {
      title: item.label,
      description: distinctLine(item.skill.blurb, item.label),
      tags: [
        ...toolsTag((item.skill.requires_tools?.length ?? 0) > 0),
        ...exceptionAudienceTags(skillAudience(item.skill)),
      ],
      accessory: [chip("官方")],
    };
  }
  if (item.kind === "tool") {
    const title = distinctLine(item.tool.summary, "") || item.label;
    const tags = [
      ...toolsTag(true),
      ...(item.tool.approval === "grantable" ? ["需审批"] : []),
      ...exceptionAudienceTags(item.tool.available_to),
    ];
    return {
      title,
      description: distinctLine(item.tool.blurb, title),
      tags,
      accessory: [chip("官方")],
    };
  }
  return mineShelfCopy(item, { subtitle });
}

function mineShelfCopy(
  item: Extract<PromptCatalogItem, { kind: "mine" }>,
  opts: { subtitle?: string },
): PromptShelfCopy {
  const description = distinctLine(item.description, item.label);
  return {
    title: item.label,
    subtitle: opts.subtitle,
    description: description || "",
    tags: [],
    accessory: mineAccessory(item),
  };
}

/** Shelf corner and the assembly count. The read dialog uses the mode switch. */
export const PROMPT_ALWAYS_LABEL = "常驻";

function mineAccessory(
  item: Extract<PromptCatalogItem, { kind: "mine" }>,
): PromptShelfChip[] {
  return item.applyMode === "always" ? [chip(PROMPT_ALWAYS_LABEL)] : [];
}

export function promptConnectorShelfCopy(row: {
  label: string;
  runtimeError?: string | null;
}): PromptShelfCopy {
  return {
    title: row.label,
    description: row.runtimeError?.trim() || "",
    tags: [],
    accessory: [],
  };
}

export function promptShelfHeaderChips(
  copy: PromptShelfCopy,
): PromptShelfChip[] {
  return [...copy.accessory, ...copy.tags.map((label) => chip(label))];
}

/** Dialog title chips: same as the card, plus 开场即用 for listed tools. */
export function promptReadHeaderChips(
  copy: PromptShelfCopy,
  item: PromptCatalogItem,
): PromptShelfChip[] {
  if (item.kind !== "tool") {
    return [
      ...copy.accessory.filter((row) => row.label !== PROMPT_ALWAYS_LABEL),
      ...copy.tags.map((label) => chip(label)),
    ];
  }
  return [
    ...copy.accessory,
    chip(RESIDENT_LABEL.resident),
    ...copy.tags.map((label) => chip(label)),
  ];
}
