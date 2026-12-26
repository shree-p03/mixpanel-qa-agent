"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";

type Stage = "Stage 1: Create Tracking Plan" | "Stage 2: Run QA Audit";

interface DifyFile {
  url: string;
  filename?: string;
}

interface WorkflowOutputs {
  tracking_plan_excel?: DifyFile[];
  plan_summary?: string;
  qa_user_id?: string;
  qa_bug_report?: DifyFile[];
  qa_summary?: string;
  [key: string]: unknown;
}

export default function Home() {
  const [stage, setStage] = useState<Stage>("Stage 1: Create Tracking Plan");
  const [productUrl, setProductUrl] = useState(
    "https://shree-portfolio-red.vercel.app/"
  );
  const [nomenclature, setNomenclature] = useState(
    "Use lowercase snake_case in object_action (past tense) format for all Event Names (e.g., home_page_opened, resume_downloaded). All property names must also be lowercase snake_case."
  );
  const [commonProperties, setCommonProperties] = useState(
    "distinct_id (str), page_url (str), device_type (str)"
  );
  const [specialRules, setSpecialRules] = useState(
    "Create a separate <page>_page_opened event for every core page. Include entry_point (str) on any CTA or link clicked from multiple places."
  );
  const [file, setFile] = useState<File | null>(null);

  const [loading, setLoading] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [error, setError] = useState("");
  const [outputs, setOutputs] = useState<WorkflowOutputs | null>(null);

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setOutputs(null);
    setLoading(true);

    try {
      const inputs: Record<string, unknown> = {
        product_url: productUrl.trim(),
        stage,
        nomenclature:
          stage === "Stage 1: Create Tracking Plan" ? nomenclature : "",
        common_properties:
          stage === "Stage 1: Create Tracking Plan" ? commonProperties : "",
        special_rules:
          stage === "Stage 1: Create Tracking Plan" ? specialRules : "",
      };

      if (stage === "Stage 2: Run QA Audit") {
        if (!file) {
          throw new Error(
            "Please upload your Tracking Plan (.xlsx) file first."
          );
        }
        setStatusText("Uploading tracking plan...");
        const formData = new FormData();
        formData.append("file", file);

        const uploadRes = await fetch("/api/upload", {
          method: "POST",
          body: formData,
        });
        const uploadData = await uploadRes.json();
        if (!uploadRes.ok) throw new Error(uploadData.error || "Upload failed");

        inputs.tracking_plan = {
          type: "document",
          transfer_method: "local_file",
          upload_file_id: uploadData.id,
        };
      }

      setStatusText("Starting workflow...");
      const res = await fetch("/api/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inputs }),
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to run workflow");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const raw = line.slice(6).trim();
          if (!raw) continue;

          try {
            const event = JSON.parse(raw);
            if (event.event === "node_started" && event.data?.title) {
              setStatusText(`Running: ${event.data.title}...`);
            } else if (event.event === "workflow_finished") {
              if (event.data?.status === "failed") {
                throw new Error(event.data?.error || "Workflow failed");
              }
              setOutputs(event.data?.outputs || {});
              setStatusText("Completed");
            }
          } catch (parseErr) {
            if (
              parseErr instanceof Error &&
              parseErr.message !== "Unexpected end of JSON input"
            ) {
              throw parseErr;
            }
          }
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  function extractFileUrl(out: WorkflowOutputs | null): string | null {
    if (!out) return null;
    const candidates = [out.tracking_plan_excel, out.qa_bug_report];
    for (const c of candidates) {
      if (Array.isArray(c) && c[0]?.url) return c[0].url;
    }
    for (const val of Object.values(out)) {
      if (Array.isArray(val) && val[0] && typeof val[0] === "object" && "url" in val[0]) {
        return String((val[0] as DifyFile).url);
      }
    }
    return null;
  }

  function extractSummary(out: WorkflowOutputs | null): string | null {
    if (!out) return null;
    if (stage === "Stage 1: Create Tracking Plan" && typeof out.plan_summary === "string") {
      return out.plan_summary;
    }
    if (stage === "Stage 2: Run QA Audit" && typeof out.qa_summary === "string") {
      return out.qa_summary;
    }
    for (const [k, val] of Object.entries(out)) {
      if (k !== "qa_user_id" && typeof val === "string" && val.length > 40) {
        return val;
      }
    }
    return null;
  }

  const downloadUrl = extractFileUrl(outputs);
  const summaryMarkdown = extractSummary(outputs);

  return (
    <main className="min-h-screen bg-white text-neutral-900 antialiased">
      <div className="mx-auto max-w-2xl px-6 py-14">
        <header className="pb-6 border-b border-neutral-200">
          <h1 className="text-xl font-semibold tracking-tight">
            Mixpanel QA &amp; Tracking Plan Agent
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            Scan multi-page products to generate Mixpanel taxonomies, or run
            automated live QA audits.
          </p>
        </header>

        <div className="flex gap-6 border-b border-neutral-200 text-sm">
          {(
            [
              "Stage 1: Create Tracking Plan",
              "Stage 2: Run QA Audit",
            ] as Stage[]
          ).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setStage(tab);
                setOutputs(null);
                setError("");
              }}
              className={`py-3 -mb-px border-b-2 transition-colors ${
                stage === tab
                  ? "border-neutral-900 font-medium text-neutral-900"
                  : "border-transparent text-neutral-500 hover:text-neutral-800"
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <form
          onSubmit={handleRun}
          className="py-8 space-y-5 border-b border-neutral-200"
        >
          <div>
            <label className="block text-xs font-medium uppercase tracking-wider text-neutral-500 mb-1.5">
              Product URL
            </label>
            <input
              type="url"
              required
              value={productUrl}
              onChange={(e) => setProductUrl(e.target.value)}
              placeholder="https://your-product.com/"
              className="w-full border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
            />
          </div>

          {stage === "Stage 1: Create Tracking Plan" ? (
            <>
              <div>
                <label className="block text-xs font-medium uppercase tracking-wider text-neutral-500 mb-1.5">
                  Nomenclature Rules
                </label>
                <textarea
                  rows={2}
                  value={nomenclature}
                  onChange={(e) => setNomenclature(e.target.value)}
                  className="w-full border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium uppercase tracking-wider text-neutral-500 mb-1.5">
                  Common Properties
                </label>
                <input
                  type="text"
                  value={commonProperties}
                  onChange={(e) => setCommonProperties(e.target.value)}
                  className="w-full border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium uppercase tracking-wider text-neutral-500 mb-1.5">
                  Special Rules / Guardrails
                </label>
                <textarea
                  rows={2}
                  value={specialRules}
                  onChange={(e) => setSpecialRules(e.target.value)}
                  className="w-full border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </>
          ) : (
            <div>
              <label className="block text-xs font-medium uppercase tracking-wider text-neutral-500 mb-1.5">
                Tracking Plan (.xlsx)
              </label>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                required
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="w-full border border-neutral-300 px-3 py-2 text-sm file:mr-3 file:border-0 file:bg-neutral-100 file:px-2.5 file:py-1 file:text-xs file:font-medium"
              />
            </div>
          )}

          <div className="pt-2 flex items-center gap-4">
            <button
              type="submit"
              disabled={loading}
              className="bg-neutral-900 text-white px-5 py-2 text-sm font-medium hover:bg-neutral-700 disabled:opacity-50"
            >
              {loading
                ? "Running..."
                : stage === "Stage 1: Create Tracking Plan"
                ? "Generate Plan"
                : "Run QA Audit"}
            </button>
            {loading && (
              <span className="text-xs text-neutral-500">{statusText}</span>
            )}
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}
        </form>

        {outputs && (
          <section className="py-8 space-y-6">
            <div className="flex items-center justify-between pb-4 border-b border-neutral-200">
              <div>
                <h2 className="text-sm font-semibold">Output Ready</h2>
                {outputs.qa_user_id && (
                  <p className="text-xs text-neutral-500 mt-0.5">
                    QA Session: {outputs.qa_user_id}
                  </p>
                )}
              </div>

              {downloadUrl && (
                <a
                  href={downloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="border border-neutral-900 px-4 py-1.5 text-xs font-medium hover:bg-neutral-900 hover:text-white transition-colors"
                >
                  Download Excel (.xlsx)
                </a>
              )}
            </div>

            {summaryMarkdown && (
              <div className="markdown-body text-sm leading-relaxed text-neutral-700">
                <ReactMarkdown>{summaryMarkdown}</ReactMarkdown>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
