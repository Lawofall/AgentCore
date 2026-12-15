import { CASES, type CaseStudy } from "@/content/cases";
import type { T } from "@/content/home";
import { useLang } from "./LangProvider";
import "./case-result.css";

type Translate = (value: T) => string;
type TableCase = Exclude<CaseStudy, { id: "development" }>;

function reportTable(item: TableCase, t: Translate) {
  const columns = item.columns.map(t);
  const rows = item.id === "research"
    ? item.rows.map((cells) => cells.map(t))
    : item.rows.map(({ name, previous, current }) => [
        t(name), String(previous), String(current),
        (current > previous ? "+" : "") + (current - previous),
      ]);
  return { columns, rows };
}

function downloadExample(item: CaseStudy, t: Translate) {
  const lines = ["# " + t(item.result), "", "> " + t(CASES.demo), ""];
  if (item.id === "development") {
    for (const section of item.sections) {
      lines.push("## " + t(section.title), "", t(section.body), "");
    }
  } else {
    const { columns, rows } = reportTable(item, t);
    for (const row of [columns, columns.map(() => "---"), ...rows]) {
      lines.push("| " + row.join(" | ") + " |");
    }
    lines.push("", t(item.takeaway), "");
  }
  const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `NEXUS-${item.id}-example.md`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CaseResult({ item }: { item: CaseStudy }) {
  const { t } = useLang();
  return (
    <article className="case-document">
      <header>
        <h3 aria-live="polite">{t(item.result)}</h3>
        <button type="button" onClick={() => downloadExample(item, t)}>
          <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
            <path d="M10 2v10m-4-4 4 4 4-4m-11 5v4h14v-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {t(CASES.download)}
        </button>
      </header>
      <DocumentBody item={item} />
      <details className="case-steps">
        <summary>{t(CASES.process)}</summary>
        <ol>
          {item.steps.map((step, index) => (
            <li key={step.label.en}>
              <span aria-hidden="true">{index + 1}</span>
              <div>
                <strong>{t(step.label)}</strong>
                <p>{t(step.detail)}</p>
                {"file" in step && <small>{t(CASES.memory)} <code>{step.file}</code></small>}
              </div>
            </li>
          ))}
        </ol>
      </details>
    </article>
  );
}

function DocumentBody({ item }: { item: CaseStudy }) {
  const { t } = useLang();
  if (item.id === "development") {
    return (
      item.sections.map(({ title, body }) => (
        <div key={title.en}>
          <h4>{t(title)}</h4>
          <p>{t(body)}</p>
        </div>
      ))
    );
  }

  const { columns, rows } = reportTable(item, t);
  return (
    <>
      {item.id === "data" && (
        <div aria-hidden="true">
          <div className="case-legend"><span>{columns[1]}</span><span>{columns[2]}</span></div>
          <div className="case-histogram">
            {item.rows.map(({ name, previous, current }) => (
              <div key={name.en}>
                <span style={{ height: previous / 2 + "%" }} />
                <span style={{ height: current / 2 + "%" }} />
                <small>{t(name)}</small>
              </div>
            ))}
          </div>
        </div>
      )}
      <table aria-label={t(item.result)}>
        <thead><tr>{columns.map((cell) => <th key={cell} scope="col">{cell}</th>)}</tr></thead>
        <tbody>
          {rows.map(([name, ...values]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              {values.map((value, index) => <td key={columns[index + 1]}>{value}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="case-takeaway">{t(item.takeaway)}</p>
    </>
  );
}
