"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileUp,
  Info,
  Loader2,
  Send,
} from "lucide-react";
import type { ApplicationStatusResponse, JobQuestion } from "@/lib/jobs";

type SubmitState =
  | { phase: "idle" }
  | { phase: "submitting" }
  | { phase: "polling"; applicationId: string; statusLabel: string }
  | { phase: "added"; message: string }
  | { phase: "already_in_pipeline"; message: string }
  | { phase: "error"; message: string };

const MAX_RESUME_BYTES = 10 * 1024 * 1024;
const POLL_INTERVAL_MS = 2500;
const MAX_POLL_ATTEMPTS = 24;

function normalizeQuestionOptions(options: JobQuestion["options"]): string[] {
  if (!Array.isArray(options)) return [];
  return options.map((o) => String(o)).filter(Boolean);
}

export default function JobApplicationForm({
  jobId,
  jobTitle,
  questions,
  alabtyUrl,
}: {
  jobId: string;
  jobTitle: string;
  questions: JobQuestion[];
  alabtyUrl: string;
}) {
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [expYears, setExpYears] = useState("0");
  const [expMonths, setExpMonths] = useState("0");
  const [currentCtc, setCurrentCtc] = useState("");
  const [expectedCtc, setExpectedCtc] = useState("");
  const [noticeDays, setNoticeDays] = useState("0");
  const [presentCity, setPresentCity] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [gender, setGender] = useState("");
  const [maritalStatus, setMaritalStatus] = useState("");
  const [altPhone, setAltPhone] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [isServingNotice, setIsServingNotice] = useState(false);
  const [lastWorkingDay, setLastWorkingDay] = useState("");
  const [isNegotiable, setIsNegotiable] = useState(false);
  const [negotiableDays, setNegotiableDays] = useState("");
  const [consent, setConsent] = useState(false);
  const [answers, setAnswers] = useState<Record<number, string | string[]>>({});
  const [state, setState] = useState<SubmitState>({ phase: "idle" });

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, []);

  const setQuestionAnswer = (questionId: number, value: string | string[]) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
  };

  const toggleMultipleOption = (questionId: number, option: string) => {
    setAnswers((prev) => {
      const current = Array.isArray(prev[questionId]) ? prev[questionId] : [];
      const next = current.includes(option)
        ? current.filter((item) => item !== option)
        : [...current, option];
      return { ...prev, [questionId]: next };
    });
  };

  const pollStatus = (applicationId: string, attempt: number) => {
    if (attempt >= MAX_POLL_ATTEMPTS) {
      setState({
        phase: "added",
        message:
          "Your application was received and is still being finalized. You will receive an email confirmation shortly.",
      });
      return;
    }

    pollTimerRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/careers/applications/${applicationId}`);
        const data = (await res.json().catch(() => ({}))) as Partial<ApplicationStatusResponse> & {
          error?: string;
        };

        if (!res.ok) {
          setState({
            phase: "error",
            message: data.error || "Unable to verify application status. Please check your email.",
          });
          return;
        }

        if (data.status === "added") {
          setState({
            phase: "added",
            message:
              data.status_label ||
              "Your application has been added to our recruitment pipeline.",
          });
          return;
        }

        if (data.status === "already_in_pipeline") {
          setState({
            phase: "already_in_pipeline",
            message:
              data.status_label ||
              "You are already in our recruitment pipeline for this position.",
          });
          return;
        }

        if (data.status === "failed") {
          setState({
            phase: "error",
            message:
              data.status_label ||
              "We could not process your resume automatically. Please check the file or apply via Alabty.",
          });
          return;
        }

        setState({
          phase: "polling",
          applicationId,
          statusLabel: data.status_label || "Processing your resume...",
        });
        pollStatus(applicationId, attempt + 1);
      } catch {
        pollStatus(applicationId, attempt + 1);
      }
    }, POLL_INTERVAL_MS);
  };

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (!resumeFile) {
      setState({ phase: "error", message: "Please upload your resume (PDF, DOC, or DOCX)." });
      return;
    }
    if (resumeFile.size > MAX_RESUME_BYTES) {
      setState({ phase: "error", message: "Resume file size must be 10 MB or less." });
      return;
    }
    if (!consent) {
      setState({ phase: "error", message: "Please accept the data processing consent to continue." });
      return;
    }

    for (const q of questions) {
      if (!q.required) continue;
      const val = answers[q.id];
      const empty = Array.isArray(val) ? val.length === 0 : !val?.trim();
      if (empty) {
        setState({
          phase: "error",
          message: `Please answer the required question: "${q.question}"`,
        });
        return;
      }
    }

    const totalExpMonths =
      Math.max(0, Number.parseInt(expYears || "0", 10) || 0) * 12 +
      Math.max(0, Number.parseInt(expMonths || "0", 10) || 0);

    const formattedAnswers = questions
      .map((q) => {
        const raw = answers[q.id];
        const answerText = Array.isArray(raw) ? raw.join(", ") : (raw ?? "").trim();
        return { question_id: q.id, answer: answerText };
      })
      .filter((a) => a.answer.length > 0);

    const fd = new FormData();
    fd.append("resume", resumeFile);
    fd.append("consent", "true");
    fd.append("total_experience_months", String(totalExpMonths));
    fd.append("current_ctc", currentCtc);
    fd.append("expected_ctc", expectedCtc);
    fd.append("notice_period_days", String(Math.max(0, Number.parseInt(noticeDays || "0", 10) || 0)));
    fd.append("present_city", presentCity.trim());
    fd.append("birth_date", birthDate);
    fd.append("gender", gender);
    fd.append("marital_status", maritalStatus);
    fd.append("answers", JSON.stringify(formattedAnswers));

    if (altPhone.trim()) fd.append("alt_phone_number", altPhone.trim());
    if (linkedinUrl.trim()) fd.append("linkedin_url", linkedinUrl.trim());
    fd.append("is_serving_notice_period", String(isServingNotice));
    if (isServingNotice && lastWorkingDay) fd.append("last_working_day", lastWorkingDay);
    fd.append("is_notice_period_negotiable", String(isNegotiable));
    if (isNegotiable && negotiableDays) {
      fd.append("negotiable_days", String(Math.max(0, Number.parseInt(negotiableDays, 10) || 0)));
    }

    setState({ phase: "submitting" });

    try {
      const res = await fetch(`/api/careers/jobs/${jobId}/apply`, {
        method: "POST",
        body: fd,
      });
      const data = (await res.json().catch(() => ({}))) as Partial<ApplicationStatusResponse> & {
        error?: string;
        detail?: string;
      };

      if (!res.ok || !data.id) {
        setState({
          phase: "error",
          message:
            data.error ||
            data.detail ||
            "Could not submit your application. Please verify all fields and try again.",
        });
        return;
      }

      if (data.status === "added") {
        setState({
          phase: "added",
          message:
            data.status_label || "Your application has been added to our recruitment pipeline.",
        });
        return;
      }

      if (data.status === "already_in_pipeline") {
        setState({
          phase: "already_in_pipeline",
          message:
            data.status_label || "You are already in our recruitment pipeline for this role.",
        });
        return;
      }

      setState({
        phase: "polling",
        applicationId: data.id,
        statusLabel: data.status_label || "Application received — processing resume...",
      });
      pollStatus(data.id, 0);
    } catch {
      setState({
        phase: "error",
        message: "Network error while submitting. Please try again.",
      });
    }
  }

  const busy = state.phase === "submitting" || state.phase === "polling";

  return (
    <div id="apply" className="mt-10 rounded-3xl border border-orange-100/60 bg-white p-8 shadow-card md:p-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-orange">
            Apply directly
          </span>
          <h2 className="mt-1 font-display text-2xl font-bold text-brand-ink">
            Apply for {jobTitle}
          </h2>
          <p className="mt-1 text-sm text-gray-500">
            Your name, email, and phone number are read automatically from your resume.
          </p>
        </div>
      </div>

      {state.phase === "added" ? (
        <div className="mt-8 rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-900">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0 text-emerald-600" />
            <div>
              <h3 className="font-semibold">Application Submitted</h3>
              <p className="mt-1 text-sm text-emerald-800">{state.message}</p>
            </div>
          </div>
        </div>
      ) : state.phase === "already_in_pipeline" ? (
        <div className="mt-8 rounded-2xl border border-blue-200 bg-blue-50 p-6 text-blue-900">
          <div className="flex items-start gap-3">
            <Info className="mt-0.5 h-5 w-5 flex-shrink-0 text-blue-600" />
            <div>
              <h3 className="font-semibold">Already in Pipeline</h3>
              <p className="mt-1 text-sm text-blue-800">{state.message}</p>
            </div>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-7 space-y-6">
          {/* Resume Upload */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-gray-600">
              Resume (PDF, DOC, DOCX — max 10 MB) <span className="text-brand-orange">*</span>
            </label>
            <div
              onClick={() => fileInputRef.current?.click()}
              className="mt-2 flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-dashed border-orange-300 bg-brand-cream/60 px-5 py-4 transition-colors hover:border-brand-orange hover:bg-brand-orange/5"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-brand-orange/10 text-brand-orange">
                  <FileUp className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-brand-ink">
                    {resumeFile ? resumeFile.name : "Choose resume file"}
                  </p>
                  <p className="text-xs text-gray-500">
                    {resumeFile
                      ? `${(resumeFile.size / (1024 * 1024)).toFixed(2)} MB`
                      : "Supported formats: .pdf, .doc, .docx"}
                  </p>
                </div>
              </div>
              <span className="rounded-xl border border-brand-orange/30 bg-white px-3 py-1.5 text-xs font-semibold text-brand-orange">
                Browse
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="hidden"
                onChange={(e) => setResumeFile(e.target.files?.[0] ?? null)}
              />
            </div>
          </div>

          {/* Core details grid */}
          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-gray-600">
                Present City <span className="text-brand-orange">*</span>
              </label>
              <input
                type="text"
                required
                value={presentCity}
                onChange={(e) => setPresentCity(e.target.value)}
                placeholder="e.g. Pune"
                className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-gray-600">
                Total Experience <span className="text-brand-orange">*</span>
              </label>
              <div className="mt-2 grid grid-cols-2 gap-3">
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    max={50}
                    required
                    value={expYears}
                    onChange={(e) => setExpYears(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 pr-12 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400">
                    yrs
                  </span>
                </div>
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    max={11}
                    required
                    value={expMonths}
                    onChange={(e) => setExpMonths(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 pr-12 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400">
                    mos
                  </span>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-gray-600">
                Current CTC (LPA) <span className="text-brand-orange">*</span>
              </label>
              <input
                type="number"
                step="0.1"
                min={0}
                required
                value={currentCtc}
                onChange={(e) => setCurrentCtc(e.target.value)}
                placeholder="e.g. 4.5"
                className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-gray-600">
                Expected CTC (LPA) <span className="text-brand-orange">*</span>
              </label>
              <input
                type="number"
                step="0.1"
                min={0}
                required
                value={expectedCtc}
                onChange={(e) => setExpectedCtc(e.target.value)}
                placeholder="e.g. 6.0"
                className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-gray-600">
                Notice Period (Days, 0 = Immediate) <span className="text-brand-orange">*</span>
              </label>
              <input
                type="number"
                min={0}
                max={365}
                required
                value={noticeDays}
                onChange={(e) => setNoticeDays(e.target.value)}
                className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-gray-600">
                Date of Birth <span className="text-brand-orange">*</span>
              </label>
              <input
                type="date"
                required
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-gray-600">
                Gender <span className="text-brand-orange">*</span>
              </label>
              <select
                required
                value={gender}
                onChange={(e) => setGender(e.target.value)}
                className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
              >
                <option value="">Select gender</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-gray-600">
                Marital Status <span className="text-brand-orange">*</span>
              </label>
              <select
                required
                value={maritalStatus}
                onChange={(e) => setMaritalStatus(e.target.value)}
                className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
              >
                <option value="">Select status</option>
                <option value="single">Single</option>
                <option value="married">Married</option>
                <option value="divorced">Divorced</option>
                <option value="widowed">Widowed</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-gray-600">
                Alternate Phone (Optional)
              </label>
              <input
                type="tel"
                value={altPhone}
                onChange={(e) => setAltPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-[0.14em] text-gray-600">
                LinkedIn Profile (Optional)
              </label>
              <input
                type="url"
                value={linkedinUrl}
                onChange={(e) => setLinkedinUrl(e.target.value)}
                placeholder="https://linkedin.com/in/..."
                className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {/* Notice period checkboxes */}
          <div className="grid gap-4 rounded-2xl border border-gray-100 bg-gray-50/70 p-4 md:grid-cols-2">
            <div>
              <label className="flex items-center gap-2.5 text-sm font-medium text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isServingNotice}
                  onChange={(e) => setIsServingNotice(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 text-brand-orange focus:ring-brand-orange"
                />
                Currently serving notice period
              </label>
              {isServingNotice && (
                <div className="mt-3">
                  <label className="block text-xs font-medium text-gray-500">Last Working Day</label>
                  <input
                    type="date"
                    value={lastWorkingDay}
                    onChange={(e) => setLastWorkingDay(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-brand-orange focus:outline-none"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="flex items-center gap-2.5 text-sm font-medium text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isNegotiable}
                  onChange={(e) => setIsNegotiable(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 text-brand-orange focus:ring-brand-orange"
                />
                Notice period is negotiable
              </label>
              {isNegotiable && (
                <div className="mt-3">
                  <label className="block text-xs font-medium text-gray-500">
                    Negotiable Notice Days
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={negotiableDays}
                    onChange={(e) => setNegotiableDays(e.target.value)}
                    placeholder="e.g. 15"
                    className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-brand-orange focus:outline-none"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Screening Questions */}
          {questions.length > 0 && (
            <div className="space-y-4 border-t border-gray-100 pt-6">
              <h3 className="font-display text-lg font-semibold text-brand-ink">
                Screening Questions
              </h3>
              {questions.map((q) => {
                const opts = normalizeQuestionOptions(q.options);
                const val = answers[q.id];

                return (
                  <div key={q.id} className="rounded-2xl border border-gray-100 bg-gray-50/50 p-4">
                    <label className="block text-sm font-medium text-gray-800">
                      {q.question}
                      {q.required && <span className="ml-1 text-brand-orange">*</span>}
                    </label>

                    {q.type === "single" && opts.length > 0 ? (
                      <div className="mt-3 flex flex-wrap gap-3">
                        {opts.map((opt) => (
                          <label
                            key={opt}
                            className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm text-gray-700 hover:border-brand-orange/50"
                          >
                            <input
                              type="radio"
                              name={`question-${q.id}`}
                              value={opt}
                              checked={val === opt}
                              onChange={() => setQuestionAnswer(q.id, opt)}
                              className="text-brand-orange focus:ring-brand-orange"
                            />
                            {opt}
                          </label>
                        ))}
                      </div>
                    ) : q.type === "multiple" && opts.length > 0 ? (
                      <div className="mt-3 flex flex-wrap gap-3">
                        {opts.map((opt) => {
                          const checked = Array.isArray(val) && val.includes(opt);
                          return (
                            <label
                              key={opt}
                              className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm text-gray-700 hover:border-brand-orange/50"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleMultipleOption(q.id, opt)}
                                className="rounded text-brand-orange focus:ring-brand-orange"
                              />
                              {opt}
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <textarea
                        rows={2}
                        required={q.required}
                        value={typeof val === "string" ? val : ""}
                        onChange={(e) => setQuestionAnswer(q.id, e.target.value)}
                        placeholder="Type your answer..."
                        className="mt-2.5 w-full rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm text-gray-800 focus:border-brand-orange focus:outline-none"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Consent */}
          <label className="flex items-start gap-3 text-sm text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              required
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-gray-300 text-brand-orange focus:ring-brand-orange"
            />
            <span>
              I agree to Quantastrat Integrators processing my resume and personal details for recruitment evaluation.{" "}
              <span className="text-brand-orange">*</span>
            </span>
          </label>

          {/* Status banners */}
          {state.phase === "polling" && (
            <div className="flex items-center gap-3 rounded-2xl border border-orange-200 bg-brand-cream p-4 text-sm text-brand-ink">
              <Loader2 className="h-4 w-4 animate-spin text-brand-orange flex-shrink-0" />
              <span>{state.statusLabel}</span>
            </div>
          )}

          {state.phase === "error" && (
            <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
              <div>
                <p>{state.message}</p>
                {alabtyUrl && (
                  <a
                    href={alabtyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-block font-medium underline"
                  >
                    Or apply on Alabty directly
                  </a>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="submit"
              disabled={busy}
              className="btn-primary disabled:opacity-60"
            >
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {state.phase === "polling" ? "Finalizing Application..." : "Submitting..."}
                </>
              ) : (
                <>
                  Submit Application <Send className="h-4 w-4" />
                </>
              )}
            </button>
            {alabtyUrl && (
              <a
                href={alabtyUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-medium text-gray-500 hover:text-brand-orange hover:underline"
              >
                Prefer applying via Alabty portal?
              </a>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

