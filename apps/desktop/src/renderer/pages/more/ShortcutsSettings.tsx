import {
  SettingRow,
  SettingsSection,
  SettingsStack,
} from "@/components/settings";
import { PageHeader } from "@/components/ui";
import {
  type PaletteCommand,
  buildPaletteCommands,
  paletteCategoryOrder,
} from "@/lib/paletteCommands";
import { GLOBAL_SHORTCUTS, shortcutChords } from "@/lib/shortcuts";
import { useSidebarStore } from "@/stores/sidebar";
import { useUIStore } from "@/stores/ui";
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";

/**
 * 快捷键设置（/more/shortcuts）— 零卡片平面参考表。
 */
export function ShortcutsSettings() {
  const navigate = useNavigate();
  const theme = useUIStore((s) => s.theme);
  const sidebarCollapsed = useSidebarStore((s) => s.collapsed);

  const commands = useMemo(
    () =>
      buildPaletteCommands({
        navigate,
        theme,
        sidebarCollapsed,
      }),
    [navigate, theme, sidebarCollapsed],
  );

  return (
    <div>
      <PageHeader title="快捷键" />

      <SettingsStack>
        <SettingsSection title="全局快捷键" divided>
          {GLOBAL_SHORTCUTS.map((s) => (
            <ShortcutRow
              key={s.id}
              label={s.label}
              chords={shortcutChords(s)}
            />
          ))}
          <ShortcutRow label="关闭命令面板" chords={["Esc"]} />
        </SettingsSection>

        {paletteCategoryOrder().map((category) => {
          const items = commands.filter((c) => c.category === category);
          if (items.length === 0) return null;
          return (
            <SettingsSection
              key={category}
              title={`命令面板 · ${category}`}
              divided
            >
              {items.map((c) => (
                <CommandRow key={c.id} cmd={c} />
              ))}
            </SettingsSection>
          );
        })}
      </SettingsStack>
    </div>
  );
}

/** A small key-cap chip. */
function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded-lg border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
      {children}
    </kbd>
  );
}

function ShortcutRow({
  label,
  chords,
}: {
  label: string;
  chords: string[];
}) {
  return (
    <SettingRow
      label={label}
      control={
        <span className="flex shrink-0 items-center gap-1">
          {chords.map((c, i) => (
            <span key={c} className="flex items-center gap-1">
              {i > 0 && (
                <span className="text-xs text-muted-foreground">或</span>
              )}
              <Kbd>{c}</Kbd>
            </span>
          ))}
        </span>
      }
    />
  );
}

function CommandRow({ cmd }: { cmd: PaletteCommand }) {
  const Icon = cmd.icon;
  return (
    <SettingRow
      leading={<Icon size={15} className="shrink-0 text-muted-foreground" />}
      label={cmd.title}
      control={
        cmd.shortcut ? (
          <Kbd>{cmd.shortcut}</Kbd>
        ) : cmd.hint ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            {cmd.hint}
          </span>
        ) : undefined
      }
    />
  );
}
