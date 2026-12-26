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
  const canExecuteStage2 = file !== null || fileLink.trim().length > 0;

  function handleClear() {
    setError("");
    if (step === 1) {
      setProductUrl("");
      setStage("");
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

  async function handleExecute(e: React.FormEvent) {
    e.preventDefault();
    if (!stage) return;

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
                <stop stopColor="#6366f1
