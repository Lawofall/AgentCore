import { AppShell } from "@/components/layout/AppShell";
import { RouteError } from "@/components/layout/RouteError";
import { NarrowBlockedPage } from "@/lib/narrowLayout";
import { AgentPage } from "@/pages/AgentPage";
import { MorePage } from "@/pages/MorePage";
import { LegalSettingsPage } from "@/pages/legal/LegalSettingsPage";
import { AboutSettings } from "@/pages/more/AboutSettings";
import { AccountSettings } from "@/pages/more/AccountSettings";
import { EnvelopeSettings } from "@/pages/more/EnvelopeSettings";
import { GeneralSettings } from "@/pages/more/GeneralSettings";
import { KnowledgeSettings } from "@/pages/more/KnowledgeSettings";
import { ModelsSettings } from "@/pages/more/ModelsSettings";
import { MoreIndexRedirect } from "@/pages/more/MoreIndexRedirect";
import { SearchConnectionSettings } from "@/pages/more/SearchConnectionSettings";
import { ShortcutsSettings } from "@/pages/more/ShortcutsSettings";
import { UsageSettings } from "@/pages/more/UsageSettings";
import { McpSettings } from "@/pages/more/mcp/McpPage";
import { createHashRouter } from "react-router-dom";

export const router = createHashRouter([
  {
    path: "/",
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <AgentPage /> },
      { path: "agents/:agentId", element: <AgentPage /> },
      {
        path: "more",
        element: <MorePage />,
        children: [
          { index: true, element: <MoreIndexRedirect /> },
          { path: "knowledge", element: <KnowledgeSettings /> },
          { path: "envelope", element: <EnvelopeSettings /> },
          { path: "models", element: <ModelsSettings /> },
          { path: "search", element: <SearchConnectionSettings /> },
          { path: "mcp", element: <McpSettings /> },
          { path: "account", element: <AccountSettings /> },
          { path: "usage", element: <UsageSettings /> },
          {
            path: "general",
            element: (
              <NarrowBlockedPage>
                <GeneralSettings />
              </NarrowBlockedPage>
            ),
          },
          {
            path: "shortcuts",
            element: (
              <NarrowBlockedPage>
                <ShortcutsSettings />
              </NarrowBlockedPage>
            ),
          },
          { path: "about", element: <AboutSettings /> },
          { path: "legal/:docId", element: <LegalSettingsPage /> },
        ],
      },
    ],
  },
]);
