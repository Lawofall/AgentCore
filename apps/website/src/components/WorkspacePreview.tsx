"use client";

import { useState } from "react";
import { useLang } from "./LangProvider";
import Reveal from "./Reveal";
import CaseResult from "./CaseResult";
import { CASES, type CaseStudy } from "@/content/cases";
import {
  FEATURES, MASTER_PROFILE, PROJECTS, REPORT_PROGRESS, STATUS, WORKSPACE as copy,
  type Decision, type Feature,
} from "@/content/workspace";
import "./workspace-preview.css";

type Panel = "profile" | "memory";
export type WorkspaceView = { task: "master" | "parallel" | CaseStudy; panel?: Panel };
const features: Feature[] = ["delegate", "parallel", "results", "memory"];
const activeTasks = CASES.items.filter((item) => item.id !== "development");
const icons = {
  research: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
  data: "M5 19V9m7 10V4m7 15v-7",
  development: "M6 3h9l4 4v14H5V3h1m3 6h3m-3 4h6m-6 4h6",
  profile: "M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14",
  close: "M6 6l12 12M6 18 18 6",
  next: "m9 6 6 6-6 6",
  send: "M12 20V4m-7 7 7-7 7 7",
  done: "m5 12 4 4L19 6",
  waiting: "M12 5v7l4 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  denied: "M5 5l14 14M5 19 19 5",
  running: "M21 12a9 9 0 1 1-9-9",
};

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={icons[name]} />
    </svg>
  );
}

function Approval({ decision, choose }: { decision: Decision; choose: (value: Decision) => void }) {
  const { t } = useLang();
  return decision === "waiting" ? (
    <div className="demo-approval">
      <div>
        <strong>{t(copy.permission)}</strong>
        <small>{t(copy.simulation)}</small>
      </div>
      <div className="demo-choices">
        <button type="button" onClick={() => choose("denied")}>{t(copy.deny)}</button>
        <button type="button" onClick={() => choose("done")}>{t(copy.allow)}</button>
      </div>
    </div>
  ) : (
    <button className="demo-reset" type="button" onClick={() => choose("waiting")}>{t(copy.reset)}</button>
  );
}

function Profile({ project, panel, change, close }: {
  project: CaseStudy | null;
  panel: Panel;
  change: (panel: Panel) => void;
  close: () => void;
}) {
  const { t } = useLang();
  const item = project ? {
    ...PROJECTS[project.id],
    name: project.label,
    profile: project.steps.map((step) => step.label),
    file: project.steps.find((step) => "file" in step)?.file,
  } : MASTER_PROFILE;
  const memory = panel === "memory";
  return (
    <aside className="demo-profile" aria-label={t(copy.profile)}>
      <div className="demo-profile-nav">
        {(["profile", "memory"] as const).map((tab) => (
          <button key={tab} type="button" aria-pressed={tab === panel} onClick={() => change(tab)}>
            {t(copy[tab])}
          </button>
        ))}
        <button type="button" aria-label={t(copy.close)} onClick={close}><Icon name="close" /></button>
      </div>
      <div key={(project?.id ?? "master") + panel} className="demo-note">
        <Icon name="profile" />
        <h3>{t(memory ? item.topic : item.name)}</h3>
        <ul>
          {(memory ? item.notes : item.profile).map((line) => <li key={line.en}>{t(line)}</li>)}
        </ul>
        <code>{memory ? item.file : "AGENT.md"}</code>
      </div>
    </aside>
  );
}

export default function WorkspacePreview({ view, onChange }: {
  view: WorkspaceView;
  onChange: (next: WorkspaceView) => void;
}) {
  const { t } = useLang();
  const [decision, setDecision] = useState<Decision>("waiting");
  const { task, panel } = view;
  const project = typeof task === "string" ? null : task;
  const delegating = task === "master";
  const feature: Feature = panel ? "memory" : project ? "results" : delegating ? "delegate" : "parallel";
  const status = { research: "running", data: decision, development: "done" } as const;

  function selectFeature(next: Feature) {
    if (next === "delegate") onChange({ task: "master" });
    if (next === "parallel") onChange({ task: "parallel" });
    if (next === "results") onChange({ task: project ?? CASES.items[0] });
    if (next === "memory") onChange({ task: project ?? CASES.items[0], panel: "memory" });
  }

  return (
    <section id="workspace" className="home-section workspace-section" aria-labelledby="features">
      <div className="home-width">
        <Reveal className="home-heading">
          <span className="section-note">Workspace</span>
          <h2 id="features">{t(copy.title)}</h2>
        </Reveal>
        <div className="workspace-features" role="group" aria-label={t(copy.controls)}>
          {features.map((key) => (
            <button key={key} type="button" aria-controls="workspace-demo"
              aria-pressed={key === feature} onClick={() => selectFeature(key)}>
              {t(FEATURES[key].label)}
            </button>
          ))}
        </div>
        <p className="feature-caption" aria-live="polite">{t(FEATURES[feature].caption)}</p>
        <div id="workspace-demo" className="demo-layout" data-expanded={!!panel}>
          <aside className="demo-agents" aria-label={t(copy.agents)}>
            <button type="button" className="demo-master" aria-pressed={!project}
              onClick={() => onChange({ task: "master" })}>
              <span className="demo-orb" aria-hidden="true" />
              {t(MASTER_PROFILE.name)}
            </button>
            <span className="demo-list-title">{t(copy.agents)}</span>
            {CASES.items.map((item) => (
              <button key={item.id} type="button" className="demo-project" aria-pressed={item.id === project?.id}
                onClick={() => onChange({ task: item, panel })}>
                <Icon name={item.id} />
                <span>
                  {t(item.label)}
                  <small data-status={status[item.id]}>{t(STATUS[status[item.id]])}</small>
                </span>
              </button>
            ))}
          </aside>
          <div className="demo-room">
            <div className="demo-room-head">
              <span aria-live="polite">{t(project ? CASES.demo : copy.demo)}</span>
              {!panel && (
                <button type="button" onClick={() => onChange({ task, panel: "profile" })}>
                  <Icon name="profile" /> {t(copy.open)}
                </button>
              )}
            </div>
            {project ? (
              <div className="demo-thread" key={project.id}>
                <p className="demo-prompt">{t(project.prompt)}</p>
                <CaseResult item={project} />
                {project.id === "data" && (
                  <div className="demo-save" aria-live="polite">
                    {decision !== "waiting" && <span>{t(REPORT_PROGRESS[decision])}</span>}
                    <Approval decision={decision} choose={setDecision} />
                  </div>
                )}
                <a className="demo-return" href="#cases">{t(CASES.back)} <span aria-hidden="true">↓</span></a>
              </div>
            ) : (
              <>
                <div className="demo-thread" key={delegating ? "master" : "parallel"}>
                  <p className="demo-prompt">{t(delegating ? copy.request : copy.parallel)}</p>
                  <div className="demo-response">
                    <span className="demo-orb" aria-hidden="true" />
                    <div>
                      <strong>NEXUS</strong>
                      <p>{t(delegating ? copy.assigned : copy.running)}</p>
                    </div>
                  </div>
                  <div className="demo-tasks" aria-live="polite">
                    {activeTasks.map((item) => {
                      const state = status[item.id];
                      const progress = item.id === "data" ? REPORT_PROGRESS[decision] : PROJECTS.research.progress;
                      return (
                        <div key={item.id} className="demo-task">
                          <button type="button" className="demo-detail" onClick={() => onChange({ task: item })}>
                            <span className="demo-indicator" data-status={state}><Icon name={state} /></span>
                            <span className="demo-summary">
                              <strong>{t(item.result)}</strong>
                              <span>{t(delegating ? PROJECTS[item.id].assignment : progress)}</span>
                            </span>
                            <Icon name="next" />
                          </button>
                          {item.id === "data" && !delegating && <Approval decision={decision} choose={setDecision} />}
                        </div>
                      );
                    })}
                  </div>
                </div>
                <button type="button" className="demo-composer"
                  onClick={() => selectFeature(panel ? "delegate" : delegating ? "parallel" : "results")}>
                  <span>
                    <small>{t(copy.followUp)}</small>
                    {t(panel ? copy.back : delegating ? copy.parallel : copy.inspect)}
                  </span>
                  <span className="demo-send"><Icon name="send" /></span>
                </button>
              </>
            )}
          </div>
          {panel && (
            <Profile project={project} panel={panel} change={(next) => onChange({ task, panel: next })}
              close={() => onChange({ task })} />
          )}
        </div>
      </div>
    </section>
  );
}
