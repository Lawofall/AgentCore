import { SettingsStack } from "@/components/settings";
import { EnvelopeSwitchList } from "@/components/tools/EnvelopeSwitchList";
import { PageHeader } from "@/components/ui";

export function EnvelopeSettings() {
  return (
    <div>
      <PageHeader title="环境信封" />
      <SettingsStack>
        <EnvelopeSwitchList
          heading="运行时环境事实"
          layout="rows"
          showBinding={false}
          showBulk
          locked={false}
        />
      </SettingsStack>
    </div>
  );
}
