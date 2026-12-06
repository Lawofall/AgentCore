/** 幕分带主标签：标题（缺省用 actId）。 */
export function formatActBandLabel(
  title: string | null | undefined,
  actId: string,
): string {
  return title?.trim() || actId;
}
