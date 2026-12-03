"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  FileUp,
  Info,
  Loader2,
  Send,
  Trash2,
  X,
} from "lucide-react";
import type { ApplicationStatusResponse, JobQuestion } from "@/lib/jobs";

type ModalContextValue = {
  openModal: () => void;
};

const ApplyModalContext = createContext<ModalContextValue | null>(null);

export function useApplyModal() {
  const ctx = useContext(ApplyModalContext);
  if (!ctx) {
    throw new Error("useApplyModal must be used within JobApplicationModalProvider");
  }
  return ctx;
}

export function ApplyNowButton({
  className = "btn-primary",
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const { openModal } = useApplyModal();
  return (
    <button type="button" onClick={openModal} className={className}>
      {children}
    </button>
  );
}

type SubmitState =
  | { phase: "idle" }
  | { phase: "submitting" }
  | { phase: "polling"; applicationId: string; statusLabel: string }
  | { phase: "added"; message: string }
  | { phase: "already_in_pipeline"; message: string }
  | { phase: "error"; message: string };

const MAX_RESUME_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = [".pdf", ".doc", ".docx"];
const POLL_INTERVAL_MS = 2500;
const MAX_POLL_ATTEMPTS = 24;

const STEPS = [
  { id: 1, title: "Resume Upload", short: "Resume" },
  { id: 2, title: "Personal Info", short: "Personal Info" },
  { id: 3, title: "Screening", short: "Screening" },
] as const;

function normalizeQuestionOptions(options: JobQuestion["options"]): string[] {
  if (!Array.isArray(options)) return [];
  return options.map((o) => String(o)).filter(Boolean);
}

function isValidResumeFile(file: File | null): { ok: boolean; reason?: string } {
  if (!file) return { ok: false, reason: "Please upload your resume (PDF, DOC, or DOCX)." };
  if (file.size === 0) return { ok: false, reason: "The selected file is empty." };
  if (file.size > MAX_RESUME_BYTES) {
    return { ok: false, reason: "Resume file size must be 10 MB or less." };
  }
  const lower = file.name.toLowerCase();
  if (!ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return { ok: false, reason: "Only PDF, DOC, or DOCX files are supported." };
  }
  return { ok: true };
}

export function JobApplicationModalProvider({
  jobId,
  jobTitle,
  questions,
  alabtyUrl,
  children,
}: {
  jobId: string;
  jobTitle: string;
  questions: JobQuestion[];
  alabtyUrl: string;
  children: React.ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [stepError, setStepError] = useState<string>("");

  // Step 1: Resume
  const [resumeFile, setResumeFile] = useState<File | null>(null);

  // Step 2: Personal Info
  const [presentCity, setPresentCity] = useState("");
  const [expYears, setExpYears] = useState("0");
  const [expMonths, setExpMonths] = useState("0");
  const [currentCtc, setCurrentCtc] = useState("");
  const [expectedCtc, setExpectedCtc] = useState("");
  const [noticeDays, setNoticeDays] = useState("0");
  const [birthDate, setBirthDate] = useState("");
  const [gender, setGender] = useState("");
  const [maritalStatus, setMaritalStatus] = useState("");
  const [altPhone, setAltPhone] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [isServingNotice, setIsServingNotice] = useState(false);
  const [lastWorkingDay, setLastWorkingDay] = useState("");
  const [isNegotiable, setIsNegotiable] = useState(false);
  const [negotiableDays, setNegotiableDays] = useState("");

  // Step 3: Screening & Consent
  const [answers, setAnswers] = useState<Record<number, string | string[]>>({});
  const [consent, setConsent] = useState(false);

  const [submitState, setSubmitState] = useState<SubmitState>({ phase: "idle" });

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const busy = submitState.phase === "submitting" || submitState.phase === "polling";

  const openModal = useCallback(() => {
    setIsOpen(true);
    setStepError("");
  }, []);

  const closeModal = useCallback(() => {
    if (busy) return;
    setIsOpen(false);
  }, [busy]);

  useEffect(() => {
    setMounted(true);
    return () => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) {
        setIsOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, busy]);

  const validateStep1 = useCallback((): string | null => {
    const res = isValidResumeFile(resumeFile);
    return res.ok ? null : (res.reason ?? "Please upload your resume.");
  }, [resumeFile]);

  const validateStep2 = useCallback((): string | null => {
    if (!presentCity.trim()) return "Please enter your present city.";

    const yrs = Number(expYears);
    const mos = Number(expMonths);
    if (!Number.isInteger(yrs) || yrs < 0 || yrs > 50) {
      return "Please enter valid experience years (0-50).";
    }
    if (!Number.isInteger(mos) || mos < 0 || mos > 11) {
      return "Please enter valid experience months (0-11).";
    }

    const cur = Number(currentCtc);
    if (currentCtc.trim() === "" || Number.isNaN(cur) || cur < 0) {
      return "Please enter your current CTC in LPA.";
    }
    const exp = Number(expectedCtc);
    if (expectedCtc.trim() === "" || Number.isNaN(exp) || exp < 0) {
      return "Please enter your expected CTC in LPA.";
    }

    const notice = Number(noticeDays);
    if (noticeDays.trim() === "" || !Number.isInteger(notice) || notice < 0 || notice > 365) {
      return "Please enter a valid notice period in days (0 for immediate).";
    }

    if (!birthDate) return "Please enter your date of birth.";
    if (!gender) return "Please select your gender.";
    if (!maritalStatus) return "Please select your marital status.";

    if (linkedinUrl.trim()) {
      try {
        new URL(linkedinUrl.trim());
      } catch {
        return "Please enter a valid LinkedIn URL (starting with https://) or leave it blank.";
      }
    }

    if (isServingNotice && !lastWorkingDay) {
      return "Please select your last working day or uncheck 'Currently serving notice period'.";
    }

    if (isNegotiable && negotiableDays.trim() !== "") {
      const neg = Number(negotiableDays);
      if (!Number.isInteger(neg) || neg < 0 || neg > 365) {
        return "Please enter valid negotiable notice days.";
      }
    }

    return null;
  }, [
    presentCity,
    expYears,
    expMonths,
    currentCtc,
    expectedCtc,
    noticeDays,
    birthDate,
    gender,
    maritalStatus,
    linkedinUrl,
    isServingNotice,
    lastWorkingDay,
    isNegotiable,
    negotiableDays,
  ]);

  const validateStep3 = useCallback((): string | null => {
    for (const q of questions) {
      if (!q.required) continue;
      const val = answers[q.id];
      const empty = Array.isArray(val) ? val.length === 0 : !val?.trim();
      if (empty) {
        return `Please answer the required screening question: "${q.question}"`;
      }
    }
    if (!consent) {
      return "Please accept the data processing consent to submit your application.";
    }
    return null;
  }, [questions, answers, consent]);

  const step1Complete = useMemo(() => validateStep1() === null, [validateStep1]);
  const step2Complete = useMemo(
    () => step1Complete && validateStep2() === null,
    [step1Complete, validateStep2]
  );

  const canNavigateToStep = (target: 1 | 2 | 3) => {
    if (busy || submitState.phase === "added" || submitState.phase === "already_in_pipeline") {
      return false;
    }
    if (target === 1) return true;
    if (target === 2) return step1Complete;
    if (target === 3) return step1Complete && step2Complete;
    return false;
  };

  const goToStep = (target: 1 | 2 | 3) => {
    if (target === step) return;
    if (target < step) {
      setStepError("");
      setStep(target);
      return;
    }
    if (target >= 2) {
      const err1 = validateStep1();
      if (err1) {
        setStep(1);
        setStepError(err1);
        return;
      }
    }
    if (target === 3) {
      const err2 = validateStep2();
      if (err2) {
        setStep(2);
        setStepError(err2);
        return;
      }
    }
    setStepError("");
    setStep(target);
  };

  const handleNext = () => {
    if (step === 1) {
      const err = validateStep1();
      if (err) {
        setStepError(err);
        return;
      }
      setStepError("");
      setStep(2);
      return;
    }
    if (step === 2) {
      const err = validateStep2();
      if (err) {
        setStepError(err);
        return;
      }
      setStepError("");
      setStep(3);
    }
  };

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
      setSubmitState({
        phase: "added",
        message:
          "Your application was received and is being finalized. You will receive an email confirmation shortly.",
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
          setSubmitState({
            phase: "error",
            message: data.error || "Unable to verify application status. Please check your email.",
          });
          return;
        }

        if (data.status === "added") {
          setSubmitState({
            phase: "added",
            message:
              data.status_label ||
              "Your application has been added to our recruitment pipeline.",
          });
          return;
        }

        if (data.status === "already_in_pipeline") {
          setSubmitState({
            phase: "already_in_pipeline",
            message:
              data.status_label ||
              "You are already in our recruitment pipeline for this position.",
          });
          return;
        }

        if (data.status === "failed") {
          setSubmitState({
            phase: "error",
            message:
              data.status_label ||
              "We could not process your resume automatically. Please check the file or apply via Alabty.",
          });
          return;
        }

        setSubmitState({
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

    const err1 = validateStep1();
    if (err1) {
      setStep(1);
      setStepError(err1);
      return;
    }
    const err2 = validateStep2();
    if (err2) {
      setStep(2);
      setStepError(err2);
      return;
    }
    const err3 = validateStep3();
    if (err3) {
      setStep(3);
      setStepError(err3);
      return;
    }

    if (!resumeFile) return;

    const totalExpMonths =
      Number.parseInt(expYears, 10) * 12 + Number.parseInt(expMonths, 10);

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
    fd.append("notice_period_days", String(Number.parseInt(noticeDays, 10)));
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
    if (isNegotiable && negotiableDays.trim()) {
      fd.append("negotiable_days", String(Number.parseInt(negotiableDays, 10)));
    }

    setStepError("");
    setSubmitState({ phase: "submitting" });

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
        setSubmitState({
          phase: "error",
          message:
            data.error ||
            data.detail ||
            "Could not submit your application. Please verify all fields and try again.",
        });
        return;
      }

      if (data.status === "added") {
        setSubmitState({
          phase: "added",
          message:
            data.status_label || "Your application has been added to our recruitment pipeline.",
        });
        return;
      }

      if (data.status === "already_in_pipeline") {
        setSubmitState({
          phase: "already_in_pipeline",
          message:
            data.status_label || "You are already in our recruitment pipeline for this role.",
        });
        return;
      }

      setSubmitState({
        phase: "polling",
        applicationId: data.id,
        statusLabel: data.status_label || "Application received — processing resume...",
      });
      pollStatus(data.id, 0);
    } catch {
      setSubmitState({
        phase: "error",
        message: "Network error while submitting. Please try again.",
      });
    }
  }

  const modalContent =
    mounted && isOpen
      ? createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-brand-ink/60 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="apply-modal-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeModal();
            }}
          >
            <div className="relative flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-orange-100 bg-white shadow-2xl">
              {/* Top accent bar */}
              <div className="h-1.5 bg-gradient-to-r from-brand-orange to-brand-deep" />

              {/* Modal Header */}
              <div className="flex items-start justify-between gap-4 border-b border-gray-100 px-6 py-4 sm:px-7">
                <div className="min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand-orange">
                    Job Application
                  </span>
                  <h2
                    id="apply-modal-title"
                    className="mt-0.5 truncate font-display text-lg font-bold text-brand-ink sm:text-xl"
                  >
                    {jobTitle}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={busy}
                  aria-label="Close application modal"
                  className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-500 transition-colors hover:border-brand-orange/40 hover:text-brand-orange disabled:opacity-40"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* 3-Step Progress Header */}
              {submitState.phase !== "added" && submitState.phase !== "already_in_pipeline" && (
                <div className="border-b border-gray-100 bg-brand-cream/40 px-6 py-3 sm:px-7">
                  <div className="grid grid-cols-3 gap-2 sm:gap-3">
                    {STEPS.map((s) => {
                      const isActive = step === s.id;
                      const isDone =
                        (s.id === 1 && step > 1 && step1Complete) ||
                        (s.id === 2 && step > 2 && step2Complete);
                      const unlocked = canNavigateToStep(s.id);

                      return (
                        <button
                          key={s.id}
                          type="button"
                          disabled={!unlocked}
                          onClick={() => goToStep(s.id)}
                          className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-left transition-all ${
                            isActive
                              ? "border-brand-orange bg-white shadow-sm"
                              : isDone
                                ? "border-emerald-200 bg-emerald-50/70 hover:border-emerald-300"
                                : unlocked
                                  ? "border-gray-200 bg-white/70 hover:border-brand-orange/40"
                                  : "cursor-not-allowed border-gray-200/70 bg-gray-100/70 opacity-60"
                          }`}
                        >
                          <span
                            className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                              isActive
                                ? "bg-brand-orange text-white"
                                : isDone
                                  ? "bg-emerald-600 text-white"
                                  : "bg-gray-200 text-gray-600"
                            }`}
                          >
                            {isDone ? <Check className="h-3 w-3" /> : s.id}
                          </span>
                          <span className="min-w-0 truncate text-xs font-semibold text-brand-ink">
                            <span className="hidden sm:inline">{s.title}</span>
                            <span className="sm:hidden">{s.short}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Modal Body */}
              <div className="flex-1 overflow-y-auto px-6 py-4 sm:px-7 sm:py-5">
              {submitState.phase === "added" ? (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-900">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 h-6 w-6 flex-shrink-0 text-emerald-600" />
                    <div>
                      <h3 className="font-display text-lg font-bold">Application Submitted</h3>
                      <p className="mt-1 text-sm text-emerald-800">{submitState.message}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={closeModal}
                    className="btn-primary mt-6"
                  >
                    Done
                  </button>
                </div>
              ) : submitState.phase === "already_in_pipeline" ? (
                <div className="rounded-2xl border border-blue-200 bg-blue-50 p-6 text-blue-900">
                  <div className="flex items-start gap-3">
                    <Info className="mt-0.5 h-6 w-6 flex-shrink-0 text-blue-600" />
                    <div>
                      <h3 className="font-display text-lg font-bold">Already in Pipeline</h3>
                      <p className="mt-1 text-sm text-blue-800">{submitState.message}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={closeModal}
                    className="btn-primary mt-6"
                  >
                    Close
                  </button>
                </div>
              ) : (
                <form id="apply-wizard-form" onSubmit={handleSubmit} className="space-y-5">
                  {/* STEP 1: Resume Upload */}
                  {step === 1 && (
                    <div className="space-y-4">
                      <div>
                        <h3 className="font-display text-lg font-bold text-brand-ink">
                          Step 1: Upload Your Resume
                        </h3>
                        <p className="mt-1 text-sm text-gray-500">
                          Your name, email, and phone number are read automatically from your resume.
                        </p>
                      </div>

                      <div
                        onClick={() => fileInputRef.current?.click()}
                        className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-orange-300 bg-brand-cream/50 px-6 py-7 text-center transition-colors hover:border-brand-orange hover:bg-brand-orange/5"
                      >
                        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-orange/10 text-brand-orange">
                          <FileUp className="h-6 w-6" />
                        </div>
                        <p className="mt-3 text-sm font-semibold text-brand-ink">
                          {resumeFile ? resumeFile.name : "Click to upload your resume"}
                        </p>
                        <p className="mt-1 text-xs text-gray-500">
                          {resumeFile
                            ? `${(resumeFile.size / (1024 * 1024)).toFixed(2)} MB — ready to continue`
                            : "PDF, DOC, or DOCX up to 10 MB"}
                        </p>
                        <span className="mt-4 inline-flex items-center rounded-xl border border-brand-orange/30 bg-white px-4 py-2 text-xs font-semibold text-brand-orange shadow-sm">
                          {resumeFile ? "Change File" : "Browse File"}
                        </span>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0] ?? null;
                            setResumeFile(file);
                            setStepError("");
                          }}
                        />
                      </div>

                      {resumeFile && (
                        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs text-emerald-800">
                          <span className="truncate font-medium">Selected: {resumeFile.name}</span>
                          <button
                            type="button"
                            onClick={() => {
                              setResumeFile(null);
                              if (fileInputRef.current) fileInputRef.current.value = "";
                            }}
                            className="ml-3 inline-flex items-center gap-1 font-semibold text-red-600 hover:underline"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Remove
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* STEP 2: Personal Info */}
                  {step === 2 && (
                    <div className="space-y-5">
                      <div>
                        <h3 className="font-display text-lg font-bold text-brand-ink">
                          Step 2: Personal &amp; Experience Info
                        </h3>
                        <p className="mt-1 text-sm text-gray-500">
                          Complete all required fields before proceeding to screening.
                        </p>
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-600">
                            Present City <span className="text-brand-orange">*</span>
                          </label>
                          <input
                            type="text"
                            value={presentCity}
                            onChange={(e) => {
                              setPresentCity(e.target.value);
                              setStepError("");
                            }}
                            placeholder="e.g. Pune"
                            className="mt-1.5 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-600">
                            Total Experience <span className="text-brand-orange">*</span>
                          </label>
                          <div className="mt-1.5 grid grid-cols-2 gap-2.5">
                            <div className="relative">
                              <input
                                type="number"
                                min={0}
                                max={50}
                                value={expYears}
                                onChange={(e) => {
                                  setExpYears(e.target.value);
                                  setStepError("");
                                }}
                                className="w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3 py-2.5 pr-10 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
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
                                value={expMonths}
                                onChange={(e) => {
                                  setExpMonths(e.target.value);
                                  setStepError("");
                                }}
                                className="w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3 py-2.5 pr-10 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                              />
                              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400">
                                mos
                              </span>
                            </div>
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-600">
                            Current CTC (LPA) <span className="text-brand-orange">*</span>
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min={0}
                            value={currentCtc}
                            onChange={(e) => {
                              setCurrentCtc(e.target.value);
                              setStepError("");
                            }}
                            placeholder="e.g. 4.5"
                            className="mt-1.5 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-600">
                            Expected CTC (LPA) <span className="text-brand-orange">*</span>
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min={0}
                            value={expectedCtc}
                            onChange={(e) => {
                              setExpectedCtc(e.target.value);
                              setStepError("");
                            }}
                            placeholder="e.g. 6.0"
                            className="mt-1.5 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-600">
                            Notice Period (Days) <span className="text-brand-orange">*</span>
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={365}
                            value={noticeDays}
                            onChange={(e) => {
                              setNoticeDays(e.target.value);
                              setStepError("");
                            }}
                            placeholder="0 for immediate"
                            className="mt-1.5 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-600">
                            Date of Birth <span className="text-brand-orange">*</span>
                          </label>
                          <input
                            type="date"
                            value={birthDate}
                            onChange={(e) => {
                              setBirthDate(e.target.value);
                              setStepError("");
                            }}
                            className="mt-1.5 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-600">
                            Gender <span className="text-brand-orange">*</span>
                          </label>
                          <select
                            value={gender}
                            onChange={(e) => {
                              setGender(e.target.value);
                              setStepError("");
                            }}
                            className="mt-1.5 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                          >
                            <option value="">Select gender</option>
                            <option value="male">Male</option>
                            <option value="female">Female</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-600">
                            Marital Status <span className="text-brand-orange">*</span>
                          </label>
                          <select
                            value={maritalStatus}
                            onChange={(e) => {
                              setMaritalStatus(e.target.value);
                              setStepError("");
                            }}
                            className="mt-1.5 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                          >
                            <option value="">Select status</option>
                            <option value="single">Single</option>
                            <option value="married">Married</option>
                            <option value="divorced">Divorced</option>
                            <option value="widowed">Widowed</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-600">
                            Alternate Phone (Optional)
                          </label>
                          <input
                            type="tel"
                            value={altPhone}
                            onChange={(e) => setAltPhone(e.target.value)}
                            placeholder="+91 98765 43210"
                            className="mt-1.5 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-600">
                            LinkedIn URL (Optional)
                          </label>
                          <input
                            type="url"
                            value={linkedinUrl}
                            onChange={(e) => {
                              setLinkedinUrl(e.target.value);
                              setStepError("");
                            }}
                            placeholder="https://linkedin.com/in/..."
                            className="mt-1.5 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3.5 py-2.5 text-sm text-gray-800 focus:border-brand-orange focus:bg-white focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid gap-4 rounded-2xl border border-gray-100 bg-gray-50/70 p-4 sm:grid-cols-2">
                        <div>
                          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-gray-700">
                            <input
                              type="checkbox"
                              checked={isServingNotice}
                              onChange={(e) => {
                                setIsServingNotice(e.target.checked);
                                setStepError("");
                              }}
                              className="h-4 w-4 rounded border-gray-300 text-brand-orange focus:ring-brand-orange"
                            />
                            Currently serving notice period
                          </label>
                          {isServingNotice && (
                            <div className="mt-2.5">
                              <label className="block text-xs font-medium text-gray-500">
                                Last Working Day <span className="text-brand-orange">*</span>
                              </label>
                              <input
                                type="date"
                                value={lastWorkingDay}
                                onChange={(e) => {
                                  setLastWorkingDay(e.target.value);
                                  setStepError("");
                                }}
                                className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-brand-orange focus:outline-none"
                              />
                            </div>
                          )}
                        </div>

                        <div>
                          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-gray-700">
                            <input
                              type="checkbox"
                              checked={isNegotiable}
                              onChange={(e) => {
                                setIsNegotiable(e.target.checked);
                                setStepError("");
                              }}
                              className="h-4 w-4 rounded border-gray-300 text-brand-orange focus:ring-brand-orange"
                            />
                            Notice period is negotiable
                          </label>
                          {isNegotiable && (
                            <div className="mt-2.5">
                              <label className="block text-xs font-medium text-gray-500">
                                Negotiable Notice Days
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={365}
                                value={negotiableDays}
                                onChange={(e) => {
                                  setNegotiableDays(e.target.value);
                                  setStepError("");
                                }}
                                placeholder="e.g. 15"
                                className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-brand-orange focus:outline-none"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* STEP 3: Screening */}
                  {step === 3 && (
                    <div className="space-y-5">
                      <div>
                        <h3 className="font-display text-lg font-bold text-brand-ink">
                          Step 3: Screening &amp; Submit
                        </h3>
                        <p className="mt-1 text-sm text-gray-500">
                          {questions.length > 0
                            ? "Answer the role-specific screening questions below and confirm consent to apply."
                            : "Confirm consent below to submit your application."}
                        </p>
                      </div>

                      {questions.length > 0 ? (
                        <div className="space-y-4">
                          {questions.map((q) => {
                            const opts = normalizeQuestionOptions(q.options);
                            const val = answers[q.id];

                            return (
                              <div
                                key={q.id}
                                className="rounded-2xl border border-gray-100 bg-gray-50/60 p-4"
                              >
                                <label className="block text-sm font-medium text-gray-800">
                                  {q.question}
                                  {q.required && <span className="ml-1 text-brand-orange">*</span>}
                                </label>

                                {q.type === "single" && opts.length > 0 ? (
                                  <div className="mt-3 flex flex-wrap gap-2.5">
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
                                          onChange={() => {
                                            setQuestionAnswer(q.id, opt);
                                            setStepError("");
                                          }}
                                          className="text-brand-orange focus:ring-brand-orange"
                                        />
                                        {opt}
                                      </label>
                                    ))}
                                  </div>
                                ) : q.type === "multiple" && opts.length > 0 ? (
                                  <div className="mt-3 flex flex-wrap gap-2.5">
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
                                            onChange={() => {
                                              toggleMultipleOption(q.id, opt);
                                              setStepError("");
                                            }}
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
                                    value={typeof val === "string" ? val : ""}
                                    onChange={(e) => {
                                      setQuestionAnswer(q.id, e.target.value);
                                      setStepError("");
                                    }}
                                    placeholder="Type your answer..."
                                    className="mt-2.5 w-full rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm text-gray-800 focus:border-brand-orange focus:outline-none"
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="rounded-2xl border border-gray-100 bg-gray-50/70 p-4 text-sm text-gray-600">
                          No additional screening questions are required for this role.
                        </div>
                      )}

                      <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-orange-100 bg-brand-cream/40 p-4 text-sm text-gray-700">
                        <input
                          type="checkbox"
                          checked={consent}
                          onChange={(e) => {
                            setConsent(e.target.checked);
                            setStepError("");
                          }}
                          className="mt-0.5 h-4 w-4 rounded border-gray-300 text-brand-orange focus:ring-brand-orange"
                        />
                        <span>
                          I agree to Quantastrat Integrators processing my resume and personal details for recruitment evaluation.{" "}
                          <span className="text-brand-orange">*</span>
                        </span>
                      </label>
                    </div>
                  )}

                  {/* Step Validation Error */}
                  {stepError && (
                    <div className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
                      <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                      <span>{stepError}</span>
                    </div>
                  )}

                  {/* Polling & Submission Error */}
                  {submitState.phase === "polling" && (
                    <div className="flex items-center gap-3 rounded-2xl border border-orange-200 bg-brand-cream p-4 text-sm text-brand-ink">
                      <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-brand-orange" />
                      <span>{submitState.statusLabel}</span>
                    </div>
                  )}

                  {submitState.phase === "error" && (
                    <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                      <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                      <div>
                        <p>{submitState.message}</p>
                        {alabtyUrl && (
                          <a
                            href={alabtyUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-flex items-center gap-1 font-medium underline"
                          >
                            Or apply on Alabty directly <ArrowUpRight className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  )}
                </form>
              )}
            </div>

            {/* Modal Footer Controls */}
            {submitState.phase !== "added" && submitState.phase !== "already_in_pipeline" && (
              <div className="flex items-center justify-between gap-3 border-t border-gray-100 bg-gray-50/70 px-6 py-3.5 sm:px-7">
                <div>
                  {step > 1 ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setStepError("");
                        setStep((prev) => (prev === 3 ? 2 : 1));
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:border-gray-300 disabled:opacity-50"
                    >
                      <ArrowLeft className="h-4 w-4" /> Back
                    </button>
                  ) : alabtyUrl ? (
                    <a
                      href={alabtyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-brand-orange"
                    >
                      Apply via Alabty portal <ArrowUpRight className="h-3.5 w-3.5" />
                    </a>
                  ) : null}
                </div>

                <div className="flex items-center gap-3">
                  {step < 3 ? (
                    <button
                      type="button"
                      onClick={handleNext}
                      className="btn-primary"
                    >
                      {step === 1 ? "Next: Personal Info" : "Next: Screening"}
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      form="apply-wizard-form"
                      disabled={busy}
                      className="btn-primary disabled:opacity-60"
                    >
                      {busy ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {submitState.phase === "polling"
                            ? "Finalizing..."
                            : "Submitting..."}
                        </>
                      ) : (
                        <>
                          Submit Application <Send className="h-4 w-4" />
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body
      )
    : null;

  return (
    <ApplyModalContext.Provider value={{ openModal }}>
      {children}
      {modalContent}
    </ApplyModalContext.Provider>
  );
}

