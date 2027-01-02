"use client";

import { useState, useRef, useEffect } from "react";
import ReactMarkdown from "react-markdown";

type Stage = "Stage 1: Create Tracking Plan" | "Stage 2: Run QA Audit";
type ThemeMode = "system" | "dark" | "light";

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
  // Theme state (System defaults to Dark)
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement>(null);

  // Navigation state (Step 1 vs Step 2)
  const [step, setStep] = useState<1 | 2>(1);

  // Form inputs
  const [productUrl, setProductUrl] = useState("");
  const [stage, setStage] = useState<Stage | "">("");

  // Stage 1 inputs
  const [nomenclature, setNomenclature] = useState("");
  const [commonProperties, setCommonProperties] = useState("");
  const [specialRules, setSpecialRules] = useState("");

  // Stage 2 inputs
  const [file, setFile] = useState<File | null>(null);
  const [fileLink, setFileLink] = useState("");
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Execution state
  const [loading, setLoading] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [error, setError] = useState("");
  const [outputs, setOutputs] = useState<WorkflowOutputs | null>(null);

  const isDark = theme === "dark" || theme === "system";

  // Close theme dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        themeMenuRef.current &&
        !themeMenuRef.current.contains(e.target as Node)
      ) {
        setThemeMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const canProceedStep1 = productUrl.trim().length > 0 && stage !== "";
  const canExecuteStage1 = nomenclature.trim().length > 0;
  const canExecuteStage2 = file !== null || fileLink.trim().length > 0;

  const NOMENCLATURE_REQUIRED_ERROR = "Event naming & casing rules is required.";

  function handleClear() {
    setError("");
    if (step === 1) {
      setProductUrl("");
      setStage("");
      setOutputs(null);
    } else if (stage === "Stage 1: Create Tracking Plan") {
      setNomenclature("");
      setCommonProperties("");
      setSpecialRules("");
    } else if (stage === "Stage 2: Run QA Audit") {
      setFile(null);
      setFileLink("");
      setShowLinkInput(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      setFile(dropped);
      setFileLink("");
      setShowLinkInput(false);
      setError("");
    }
  }

  async function handleExecute() {
    if (step !== 2 || !stage || loading) return;

    if (stage === "Stage 1: Create Tracking Plan" && !nomenclature.trim()) {
      setError(NOMENCLATURE_REQUIRED_ERROR);
      return;
    }

    setError("");
    setOutputs(null);
    setLoading(true);

    try {
      const inputs: Record<string, unknown> = {
        product_url: productUrl.trim(),
        stage,
        nomenclature:
          stage === "Stage 1: Create Tracking Plan" ? nomenclature.trim() : "",
        common_properties:
          stage === "Stage 1: Create Tracking Plan" ? commonProperties : "",
        special_rules:
          stage === "Stage 1: Create Tracking Plan" ? specialRules : "",
      };

      if (stage === "Stage 2: Run QA Audit") {
        if (file) {
          setStatusText("Uploading tracking plan...");
          const formData = new FormData();
          formData.append("file", file);

          const uploadRes = await fetch("/api/upload", {
            method: "POST",
            body: formData,
          });
          const uploadData = await uploadRes.json();
          if (!uploadRes.ok) {
            throw new Error(uploadData.error || "Upload failed");
          }

          inputs.tracking_plan = {
            type: "document",
            transfer_method: "local_file",
            upload_file_id: uploadData.id,
          };
        } else if (fileLink.trim()) {
          inputs.tracking_plan = {
            type: "document",
            transfer_method: "remote_url",
            url: fileLink.trim(),
          };
        } else {
          throw new Error(
            "Please upload your Tracking Plan (.xlsx) file or paste a file link."
          );
        }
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

  function extractFileInfo(
    out: WorkflowOutputs | null
  ): { url: string; filename: string } | null {
    if (!out) return null;
    const defaultName =
      stage === "Stage 1: Create Tracking Plan"
        ? "tracking_plan.xlsx"
        : "qa_bug_report.xlsx";

    const candidates = [out.tracking_plan_excel, out.qa_bug_report];
    for (const c of candidates) {
      if (Array.isArray(c) && c[0]?.url) {
        return { url: c[0].url, filename: c[0].filename || defaultName };
      }
    }
    for (const val of Object.values(out)) {
      if (
        Array.isArray(val) &&
        val[0] &&
        typeof val[0] === "object" &&
        "url" in val[0]
      ) {
        const f = val[0] as DifyFile;
        return { url: String(f.url), filename: f.filename || defaultName };
      }
    }
    return null;
  }

  function extractSummary(out: WorkflowOutputs | null): string | null {
    if (!out) return null;
    if (
      stage === "Stage 1: Create Tracking Plan" &&
      typeof out.plan_summary === "string"
    ) {
      return out.plan_summary;
    }
    if (
      stage === "Stage 2: Run QA Audit" &&
      typeof out.qa_summary === "string"
    ) {
      return out.qa_summary;
    }
    for (const [k, val] of Object.entries(out)) {
      if (k !== "qa_user_id" && typeof val === "string" && val.length > 40) {
        return val;
      }
    }
    return null;
  }

  const fileInfo = extractFileInfo(outputs);
  const summaryMarkdown = extractSummary(outputs);

  // Theme-aware classes
  const bgMain = isDark
    ? "bg-[#0c0c0e] text-zinc-100"
    : "bg-zinc-50 text-zinc-900";
  const bgPanel = isDark
    ? "bg-[#141417] border-zinc-800/90"
    : "bg-white border-zinc-200";
  const textMuted = isDark ? "text-zinc-400" : "text-zinc-500";
  const inputCls = isDark
    ? "bg-[#1b1b1f] border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:border-blue-500"
    : "bg-white border-zinc-300 text-zinc-900 placeholder:text-zinc-400 focus:border-blue-600";
  const btnSecondary = isDark
    ? "border-zinc-700/80 text-zinc-300 hover:bg-zinc-800 hover:text-white"
    : "border-zinc-300 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900";

  return (
    <div
      className={`h-screen flex flex-col overflow-hidden antialiased transition-colors duration-150 ${bgMain}`}
    >
      {/* GLOBAL HEADER */}
      <header
        className={`h-14 shrink-0 px-5 flex items-center justify-between border-b ${bgPanel}`}
      >
        <div className="flex items-center gap-2.5">
          {/* Custom Geometric Analytics Icon */}
          <svg
            width="28"
            height="28"
            viewBox="0 0 28 28"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className="shrink-0"
          >
            <rect
              width="28"
              height="28"
              rx="7"
              fill={isDark ? "#1e1b4b" : "#eef2ff"}
            />
            <path
              d="M6.5 19.5L11.2 12.2L15.6 16.4L21.5 8.5"
              stroke="url(#met_grad)"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="6.5" cy="19.5" r="2" fill="#6366f1" />
            <circle cx="11.2" cy="12.2" r="2" fill="#818cf8" />
            <circle cx="15.6" cy="16.4" r="2" fill="#38bdf8" />
            <circle cx="21.5" cy="8.5" r="2.2" fill="#22d3ee" />
            <defs>
              <linearGradient
                id="met_grad"
                x1="6.5"
                y1="19.5"
                x2="21.5"
                y2="8.5"
                gradientUnits="userSpaceOnUse"
              >
                <stop stopColor="#6366f1" />
                <stop offset="1" stopColor="#22d3ee" />
              </linearGradient>
            </defs>
          </svg>
          <span className="text-[15px] font-semibold tracking-tight">
            Mixpanel Event Tracker
          </span>
        </div>

        {/* Single Appearance Dropdown */}
        <div className="relative" ref={themeMenuRef}>
          <button
            type="button"
            onClick={() => setThemeMenuOpen((o) => !o)}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${btnSecondary}`}
          >
            {theme === "light" ? (
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            ) : theme === "dark" ? (
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            ) : (
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="2" y="3" width="20" height="14" rx="2" />
                <path d="M8 21h8M12 17v4" />
              </svg>
            )}
            <span className="capitalize">{theme}</span>
            <svg className="w-3.5 h-3.5 opacity-60" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>

          {themeMenuOpen && (
            <div
              className={`absolute right-0 mt-1.5 w-32 rounded-lg border shadow-lg py-1 z-50 text-xs ${
                isDark
                  ? "bg-[#1b1b1f] border-zinc-800 text-zinc-200"
                  : "bg-white border-zinc-200 text-zinc-800"
              }`}
            >
              {(["system", "dark", "light"] as ThemeMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setTheme(mode);
                    setThemeMenuOpen(false);
                  }}
                  className={`w-full px-3 py-1.5 text-left capitalize flex items-center justify-between transition-colors ${
                    theme === mode
                      ? isDark
                        ? "bg-zinc-800 text-white font-medium"
                        : "bg-zinc-100 text-zinc-900 font-medium"
                      : isDark
                      ? "hover:bg-zinc-800/60"
                      : "hover:bg-zinc-50"
                  }`}
                >
                  <span>{mode}</span>
                  {theme === mode && <span className="text-blue-500">✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {/* SPLIT-SCREEN BODY */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* LEFT PANEL: AGENT CONTROLS */}
        <aside
          className={`w-full lg:w-[390px] xl:w-[420px] shrink-0 flex flex-col border-b lg:border-b-0 lg:border-r ${bgPanel}`}
        >
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Scrollable Form Area */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {step === 1 ? (
                <>
                  <div>
                    <h1 className="text-lg font-semibold tracking-tight">
                      Get Started
                    </h1>
                    <p className={`mt-1.5 text-xs leading-relaxed ${textMuted}`}>
                      Enter your live product URL and choose whether to generate
                      a new tracking plan or audit existing Mixpanel events.
                    </p>
                  </div>

                  <div className="space-y-4 pt-1">
                    <div>
                      <label className="block text-xs font-medium mb-1.5">
                        Live URL to connect the product{" "}
                        <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="url"
                        value={productUrl}
                        onChange={(e) => setProductUrl(e.target.value)}
                        placeholder="https://your-product.com/"
                        className={`w-full rounded-lg border px-3 py-2.5 text-sm focus:outline-none transition-colors ${inputCls}`}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium mb-1.5">
                        Select Stage <span className="text-red-500">*</span>
                      </label>
                      <select
                        value={stage}
                        onChange={(e) => {
                          setStage(e.target.value as Stage | "");
                          setOutputs(null);
                          setError("");
                        }}
                        className={`w-full rounded-lg border px-3 py-2.5 text-sm focus:outline-none transition-colors ${inputCls}`}
                      >
                        <option value="">Please select</option>
                        <option value="Stage 1: Create Tracking Plan">
                          Stage 1: Create Tracking Plan
                        </option>
                        <option value="Stage 2: Run QA Audit">
                          Stage 2: Run QA Audit
                        </option>
                      </select>
                    </div>
                  </div>
                </>
              ) : stage === "Stage 1: Create Tracking Plan" ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setStep(1);
                      setError("");
                    }}
                    className={`inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${textMuted} hover:text-blue-500`}
                  >
                    <span>←</span> Back
                  </button>

                  <div>
                    <h1 className="text-lg font-semibold tracking-tight">
                      Define Nomenclature
                    </h1>
                    <p className={`mt-1.5 text-xs leading-relaxed ${textMuted}`}>
                      Configure event naming conventions, required properties,
                      and custom constraints.
                    </p>
                  </div>

                  <div className="space-y-4 pt-1">
                    <div>
                      <label className="block text-xs font-medium mb-1.5">
                        Event naming &amp; casing rules{" "}
                        <span className="text-red-500">*</span>
                      </label>
                      <textarea
                        required
                        rows={3}
                        value={nomenclature}
                        onChange={(e) => {
                          setNomenclature(e.target.value);
                          if (
                            error === NOMENCLATURE_REQUIRED_ERROR &&
                            e.target.value.trim()
                          ) {
                            setError("");
                          }
                        }}
                        onBlur={() => {
                          if (!nomenclature.trim()) {
                            setError(NOMENCLATURE_REQUIRED_ERROR);
                          }
                        }}
                        placeholder="Enter naming and casing rules..."
                        className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none transition-colors resize-none ${inputCls}`}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium mb-1.5">
                        Global properties required on every event{" "}
                        <span className={`font-normal ${textMuted}`}>
                          (optional)
                        </span>
                      </label>
                      <textarea
                        rows={3}
                        value={commonProperties}
                        onChange={(e) => setCommonProperties(e.target.value)}
                        placeholder="Enter global properties..."
                        className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none transition-colors resize-none ${inputCls}`}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium mb-1.5">
                        Extra Context &amp; Guardrails{" "}
                        <span className={`font-normal ${textMuted}`}>
                          (optional)
                        </span>
                      </label>
                      <textarea
                        rows={3}
                        value={specialRules}
                        onChange={(e) => setSpecialRules(e.target.value)}
                        placeholder="Enter any extra context or guardrails..."
                        className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none transition-colors resize-none ${inputCls}`}
                      />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setStep(1);
                      setError("");
                    }}
                    className={`inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${textMuted} hover:text-blue-500`}
                  >
                    <span>←</span> Back
                  </button>

                  <div>
                    <h1 className="text-lg font-semibold tracking-tight">
                      Stage 2: Run QA Audit
                    </h1>
                    <p className={`mt-1.5 text-xs leading-relaxed ${textMuted}`}>
                      Upload your tracking plan to verify live Mixpanel events
                      and generate a bug report.
                    </p>
                  </div>

                  <div className="space-y-3 pt-1">
                    <label className="block text-xs font-medium">
                      Tracking Plan File <span className="text-red-500">*</span>
                    </label>

                    {/* Hidden file input */}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      onChange={(e) => {
                        const picked = e.target.files?.[0] || null;
                        if (picked) {
                          setFile(picked);
                          setFileLink("");
                          setShowLinkInput(false);
                          setError("");
                        }
                      }}
                    />

                    {/* Drag & Drop Zone */}
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDragging(true);
                      }}
                      onDragLeave={() => setIsDragging(false)}
                      onDrop={handleDrop}
                      onClick={() => fileInputRef.current?.click()}
                      className={`cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                        isDragging
                          ? "border-blue-500 bg-blue-500/10"
                          : isDark
                          ? "border-zinc-700/80 bg-[#1b1b1f]/60 hover:border-zinc-600"
                          : "border-zinc-300 bg-zinc-50 hover:border-zinc-400"
                      }`}
                    >
                      <svg
                        className={`mx-auto w-7 h-7 mb-2 ${textMuted}`}
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.75"
                      >
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="17 8 12 3 7 8" />
                        <line x1="12" y1="3" x2="12" y2="15" />
                      </svg>
                      {file ? (
                        <div className="space-y-1">
                          <p className="text-xs font-medium text-blue-500 truncate px-2">
                            {file.name}
                          </p>
                          <p className={`text-[11px] ${textMuted}`}>
                            Click or drop another file to replace
                          </p>
                        </div>
                      ) : (
                        <p className={`text-xs ${textMuted}`}>
                          Drag &amp; drop tracking plan (.xlsx) here
                        </p>
                      )}
                    </div>

                    {/* Side-by-side Upload / Paste Link buttons */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${btnSecondary}`}
                      >
                        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="17 8 12 3 7 8" />
                          <line x1="12" y1="3" x2="12" y2="15" />
                        </svg>
                        Local upload
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowLinkInput((v) => !v)}
                        className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                          showLinkInput
                            ? "border-blue-500 text-blue-500 bg-blue-500/10"
                            : btnSecondary
                        }`}
                      >
                        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                        </svg>
                        Paste file link
                      </button>
                    </div>

                    {showLinkInput && (
                      <input
                        type="url"
                        value={fileLink}
                        onChange={(e) => {
                          setFileLink(e.target.value);
                          if (e.target.value.trim()) setFile(null);
                        }}
                        placeholder="https://example.com/tracking_plan.xlsx"
                        className={`w-full rounded-lg border px-3 py-2 text-xs focus:outline-none transition-colors ${inputCls}`}
                      />
                    )}
                  </div>
                </>
              )}

              {error && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                  {error}
                </div>
              )}
            </div>

            {/* Fixed Bottom Action Bar (Uniform across all 3 screens) */}
            <div
              className={`shrink-0 px-6 py-4 border-t flex items-center justify-between ${
                isDark ? "border-zinc-800/90" : "border-zinc-200"
              }`}
            >
              <button
                type="button"
                onClick={handleClear}
                disabled={loading}
                className={`rounded-lg border px-4 py-2 text-xs font-medium transition-colors disabled:opacity-40 ${btnSecondary}`}
              >
                Clear
              </button>

              {step === 1 ? (
                <button
                  key="btn-next"
                  type="button"
                  disabled={!canProceedStep1}
                  onClick={() => {
                    setError("");
                    setStep(2);
                  }}
                  className="rounded-lg bg-blue-600 px-5 py-2 text-xs font-medium text-white hover:bg-blue-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Next →
                </button>
              ) : (
                <button
                  key="btn-execute"
                  type="button"
                  onClick={handleExecute}
                  disabled={
                    loading ||
                    (stage === "Stage 1: Create Tracking Plan" &&
                      !canExecuteStage1) ||
                    (stage === "Stage 2: Run QA Audit" && !canExecuteStage2)
                  }
                  className="rounded-lg bg-blue-600 px-5 py-2 text-xs font-medium text-white hover:bg-blue-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {loading ? "Running..." : "Execute →"}
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* RIGHT PANEL: LIVE RESULTS */}
        <main className="flex-1 flex flex-col overflow-hidden">
          {loading ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-10 h-10 rounded-full border-2 border-blue-500/30 border-t-blue-500 animate-spin mb-4" />
              <p className="text-sm font-medium">Executing Agent Workflow</p>
              <p className={`mt-1 text-xs ${textMuted}`}>
                {statusText || "Connecting to Dify..."}
              </p>
            </div>
          ) : outputs ? (
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* STICKY PINNED TOP BOX (Never moves when scrolling summary) */}
              {fileInfo && (
                <div
                  className={`shrink-0 px-6 py-4 border-b ${
                    isDark
                      ? "bg-[#111114] border-zinc-800/90"
                      : "bg-white border-zinc-200"
                  }`}
                >
                  <div
                    className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-4 ${
                      isDark
                        ? "bg-[#18181c] border-zinc-800"
                        : "bg-zinc-50 border-zinc-200"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {/* Excel Icon */}
                      <div className="w-9 h-9 rounded-lg bg-emerald-600/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                        <span className="text-xs font-bold text-emerald-500">
                          X
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">
                          {fileInfo.filename}
                        </p>
                        <p className={`text-[11px] truncate ${textMuted}`}>
                          {outputs.qa_user_id
                            ? `QA User ID: ${outputs.qa_user_id}`
                            : `Generated for ${productUrl}`}
                        </p>
                      </div>
                    </div>

                    <a
                      href={fileInfo.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 transition-colors"
                    >
                      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                      </svg>
                      Download .xlsx
                    </a>
                  </div>
                </div>
              )}

              {/* SCROLLABLE SUMMARY BELOW */}
              <div className="flex-1 overflow-y-auto px-6 py-6">
                <div className="max-w-3xl">
                  <h2 className="text-base font-semibold tracking-tight mb-4">
                    {stage === "Stage 1: Create Tracking Plan"
                      ? "Tracking Plan Summary"
                      : "Audit Report Summary"}
                  </h2>

                  {summaryMarkdown ? (
                    <div
                      className={`text-sm leading-relaxed space-y-3 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:mt-5 [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:mt-4 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1.5 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-xs ${
                        isDark
                          ? "text-zinc-300 [&_h1]:text-white [&_h2]:text-white [&_h3]:text-white [&_strong]:text-zinc-100 [&_code]:bg-zinc-800 [&_code]:text-blue-300"
                          : "text-zinc-700 [&_h1]:text-zinc-900 [&_h2]:text-zinc-900 [&_h3]:text-zinc-900 [&_strong]:text-zinc-900 [&_code]:bg-zinc-200/70 [&_code]:text-blue-700"
                      }`}
                    >
                      <ReactMarkdown>{summaryMarkdown}</ReactMarkdown>
                    </div>
                  ) : (
                    <p className={`text-xs ${textMuted}`}>
                      Workflow completed. Download the Excel file above to view
                      full details.
                    </p>
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* EMPTY STATE */
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="relative flex items-center justify-center mb-6">
                {/* Soft ambient indigo glow behind the radar */}
                <div
                  className={`absolute w-36 h-36 rounded-full blur-2xl pointer-events-none ${
                    isDark ? "bg-indigo-500/20" : "bg-indigo-500/15"
                  }`}
                />

                {/* Radar SVG */}
                <svg
                  width="148"
                  height="148"
                  viewBox="0 0 160 160"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  className="relative z-10"
                >
                  <defs>
                    <linearGradient
                      id="radarSweep"
                      x1="35"
                      y1="35"
                      x2="125"
                      y2="35"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop offset="0%" stopColor="#6366f1" stopOpacity="0" />
                      <stop offset="100%" stopColor="#6366f1" stopOpacity="0.38" />
                    </linearGradient>
                    <radialGradient
                      id="blipGlow"
                      cx="50%"
                      cy="50%"
                      r="50%"
                    >
                      <stop offset="0%" stopColor="#818cf8" stopOpacity="0.9" />
                      <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
                    </radialGradient>
                  </defs>

                  {/* 4 concentric dashed rings */}
                  <circle
                    cx="80"
                    cy="80"
                    r="64"
                    stroke={isDark ? "#6366f1" : "#4f46e5"}
                    strokeOpacity={isDark ? "0.35" : "0.3"}
                    strokeWidth="1.2"
                    strokeDasharray="3 4"
                  />
                  <circle
                    cx="80"
                    cy="80"
                    r="48"
                    stroke={isDark ? "#6366f1" : "#4f46e5"}
                    strokeOpacity={isDark ? "0.32" : "0.28"}
                    strokeWidth="1.2"
                    strokeDasharray="3 4"
                  />
                  <circle
                    cx="80"
                    cy="80"
                    r="32"
                    stroke={isDark ? "#6366f1" : "#4f46e5"}
                    strokeOpacity={isDark ? "0.28" : "0.25"}
                    strokeWidth="1.2"
                    strokeDasharray="3 4"
                  />
                  <circle
                    cx="80"
                    cy="80"
                    r="16"
                    stroke={isDark ? "#6366f1" : "#4f46e5"}
                    strokeOpacity={isDark ? "0.25" : "0.22"}
                    strokeWidth="1.2"
                    strokeDasharray="3 4"
                  />

                  {/* Radar sweep cone */}
                  <path
                    d="M80 80 L34.75 34.75 A64 64 0 0 1 125.25 34.75 Z"
                    fill="url(#radarSweep)"
                  />

                  {/* Crisp sweep arm */}
                  <line
                    x1="80"
                    y1="80"
                    x2="125.25"
                    y2="34.75"
                    stroke="#818cf8"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />

                  {/* Upper-left blip */}
                  <circle cx="46" cy="48" r="8" fill="url(#blipGlow)" />
                  <circle cx="46" cy="48" r="2.8" fill="#818cf8" />

                  {/* Lower-right blip */}
                  <circle cx="114" cy="112" r="8" fill="url(#blipGlow)" />
                  <circle cx="114" cy="112" r="2.8" fill="#818cf8" />

                  {/* Center dot */}
                  <circle cx="80" cy="80" r="7" fill="url(#blipGlow)" />
                  <circle cx="80" cy="80" r="3.5" fill="#818cf8" />
                </svg>
              </div>

              <h2 className="text-xl font-semibold tracking-tight">
                Waiting for execution
              </h2>
              <p
                className={`mt-2 max-w-md text-sm leading-relaxed ${textMuted}`}
              >
                Complete the setup on the left to generate a tracking plan or
                run a live Mixpanel QA audit.
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
