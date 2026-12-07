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
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  FileUp,
  Info,
  Loader2,
  Trash2,
  X,
} from "lucide-react";
import type { ApplicationStatusResponse, JobQuestion } from "@/lib/jobs";
import TurnstileWidget from "@/components/careers/TurnstileWidget";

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
const MAX_BASE64_RESUME_BYTES = 4.2 * 1024 * 1024;
const ALLOWED_EXTENSIONS = [".pdf", ".doc", ".docx"];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Failed to read resume file."));
    reader.readAsDataURL(file);
  });
}
const POLL_INTERVAL_MS = 2500;
const MAX_POLL_ATTEMPTS = 24;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const STEPS = [
  { id: 1, title: "Resume Upload", short: "Resume" },
  { id: 2, title: "Personal Info", short: "Personal Info" },
  { id: 3, title: "Screening", short: "Screening" },
] as const;

const NOTICE_PERIOD_OPTIONS = [
  { label: "Immediate Joiner", value: "0" },
  { label: "15 Days", value: "15" },
  { label: "30 Days", value: "30" },
  { label: "60 Days", value: "60" },
  { label: "90 Days", value: "90" },
] as const;

const MARITAL_STATUS_OPTIONS = [
  { label: "Single", value: "single" },
  { label: "Married", value: "married" },
  { label: "Divorced", value: "divorced" },
  { label: "Widowed", value: "widowed" },
] as const;

const GENDER_OPTIONS = [
  { label: "Male", value: "male" },
  { label: "Female", value: "female" },
] as const;

function normalizeQuestionOptions(options: JobQuestion["options"]): string[] {
  if (!Array.isArray(options)) return [];
  return options
    .map((o) => {
      if (typeof o === "object" && o !== null) {
        const obj = o as { label?: unknown; value?: unknown };
        return String(obj.label ?? obj.value ?? "");
      }
      return String(o);
    })
    .filter(Boolean);
}

function getQuestionTypeLabel(type: JobQuestion["type"]): string {
  switch ((type || "").toLowerCase()) {
    case "single":
      return "Single choice";
    case "multiple":
      return "Multiple choice";
    case "short":
    default:
      return "Short answer";
  }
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

function inputClassName(hasError: boolean, extra = "mt-1.5 w-full") {
  return `${extra} rounded-lg border px-3 py-2 text-[13px] text-gray-900 placeholder:text-gray-400 focus:outline-none ${hasError
    ? "border-red-400 bg-red-50/30 focus:border-red-500"
    : "border-gray-200 bg-white focus:border-brand-orange"
    }`;
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-red-600" role="alert">
      <AlertCircle className="h-3 w-3 flex-shrink-0" />
      <span>{message}</span>
    </p>
  );
}

type SelectOption = {
  label: string;
  value: string;
};

function DropdownSelect({
  value,
  placeholder,
  options,
  hasError,
  onChange,
}: {
  value: string;
  placeholder: string;
  options: readonly SelectOption[];
  hasError: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  const selected = options.find((opt) => opt.value === value);

  return (
    <div ref={containerRef} className="relative mt-1.5">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-invalid={hasError}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-[13px] transition-colors focus:outline-none ${hasError
          ? "border-red-400 bg-red-50/30 focus:border-red-500"
          : open
            ? "border-brand-orange bg-white"
            : "border-gray-200 bg-white hover:border-gray-300"
          }`}
      >
        <span className={selected ? "text-gray-900" : "text-gray-400"}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={`h-4 w-4 text-gray-500 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-lg"
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`block w-full px-3.5 py-2 text-left text-[13px] transition-colors ${isSelected
                  ? "bg-gray-100 font-medium text-gray-900"
                  : "text-gray-700 hover:bg-gray-50"
                  }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function JobApplicationModalProvider({
  jobId,
  jobTitle,
  questions,
  alabtyUrl,
  turnstileSiteKey = "",
  children,
}: {
  jobId: string;
  jobTitle: string;
  questions: JobQuestion[];
  alabtyUrl: string;
  turnstileSiteKey?: string;
  children: React.ReactNode;
}) {
  const siteKey = turnstileSiteKey || process.env.NEXT_PUBLIC_CLOUDFLARE_SITE_KEY || "";
  const [mounted, setMounted] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Step 1: Resume
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [resumePreviewUrl, setResumePreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!resumeFile) {
      setResumePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(resumeFile);
    setResumePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [resumeFile]);

  // Step 2: Personal Info
  const [applicantEmail, setApplicantEmail] = useState("");
  const [presentCity, setPresentCity] = useState("");
  const [expYears, setExpYears] = useState("");
  const [expMonths, setExpMonths] = useState("");
  const [currentCtc, setCurrentCtc] = useState("");
  const [expectedCtc, setExpectedCtc] = useState("");
  const [noticeDays, setNoticeDays] = useState("0");
  const [isServingNotice, setIsServingNotice] = useState(false);
  const [lastWorkingDay, setLastWorkingDay] = useState("");
  const [isNegotiable, setIsNegotiable] = useState(false);
  const [negotiableDays, setNegotiableDays] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [gender, setGender] = useState("");
  const [maritalStatus, setMaritalStatus] = useState("");
  const [altPhone, setAltPhone] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");

  // Step 3: Screening, Consent & Turnstile
  const [answers, setAnswers] = useState<Record<number, string | string[]>>({});
  const [consent, setConsent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetCount, setTurnstileResetCount] = useState(0);

  const [submitState, setSubmitState] = useState<SubmitState>({ phase: "idle" });

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const submittingRef = useRef(false);

  const busy = submitState.phase === "submitting" || submitState.phase === "polling";

  const clearFieldError = useCallback((...keys: string[]) => {
    setFieldErrors((prev) => {
      if (!keys.some((k) => k in prev)) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });
  }, []);

  const scrollToFirstError = useCallback(() => {
    requestAnimationFrame(() => {
      const firstInvalid = formRef.current?.querySelector<HTMLElement>('[data-invalid="true"]');
      firstInvalid?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }, []);

  const resetTurnstile = useCallback(() => {
    setTurnstileToken("");
    setTurnstileResetCount((c) => c + 1);
  }, []);

  const resetFormFields = useCallback(() => {
    setStep(1);
    setFieldErrors({});
    setResumeFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setApplicantEmail("");
    setPresentCity("");
    setExpYears("");
    setExpMonths("");
    setCurrentCtc("");
    setExpectedCtc("");
    setNoticeDays("0");
    setIsServingNotice(false);
    setLastWorkingDay("");
    setIsNegotiable(false);
    setNegotiableDays("");
    setBirthDate("");
    setGender("");
    setMaritalStatus("");
    setAltPhone("");
    setLinkedinUrl("");
    setAnswers({});
    setConsent(false);
    setSubmitState({ phase: "idle" });
    resetTurnstile();
  }, [resetTurnstile]);

  const openModal = useCallback(() => {
    setIsOpen(true);
    setFieldErrors({});
  }, []);

  const closeModal = useCallback(() => {
    if (busy) return;
    if (submitState.phase === "added" || submitState.phase === "already_in_pipeline") {
      resetFormFields();
    }
    setIsOpen(false);
  }, [busy, submitState.phase, resetFormFields]);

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
        closeModal();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, busy, closeModal]);

  const getStep1Errors = useCallback((): Record<string, string> => {
    const res = isValidResumeFile(resumeFile);
    return res.ok ? {} : { resume: res.reason ?? "Please upload your resume." };
  }, [resumeFile]);

  const getStep2Errors = useCallback((): Record<string, string> => {
    const errs: Record<string, string> = {};

    const trimmedEmail = applicantEmail.trim().toLowerCase();
    if (!trimmedEmail || !EMAIL_REGEX.test(trimmedEmail)) {
      errs.applicantEmail = "Please enter a valid email address.";
    }

    if (linkedinUrl.trim()) {
      try {
        new URL(linkedinUrl.trim());
      } catch {
        errs.linkedinUrl = "Please enter a valid LinkedIn URL (starting with https://).";
      }
    }

    if (!birthDate) errs.birthDate = "Please enter your date of birth.";
    if (!maritalStatus) errs.maritalStatus = "Please select your marital status.";
    if (!gender) errs.gender = "Please select your gender.";
    if (!presentCity.trim()) errs.presentCity = "Please enter your current city.";

    if (expYears.trim() === "" && expMonths.trim() === "") {
      errs.experience = "Please enter your total experience.";
    } else {
      const yrs = expYears.trim() === "" ? 0 : Number(expYears);
      const mos = expMonths.trim() === "" ? 0 : Number(expMonths);
      if (!Number.isInteger(yrs) || yrs < 0 || yrs > 50) {
        errs.experience = "Please enter valid experience years (0-50).";
      } else if (!Number.isInteger(mos) || mos < 0 || mos > 11) {
        errs.experience = "Please enter valid experience months (0-11).";
      }
    }

    if (!NOTICE_PERIOD_OPTIONS.some((opt) => opt.value === noticeDays)) {
      errs.noticeDays = "Please select your notice period.";
    }

    const selectedNoticeNum = Number(noticeDays);
    if (selectedNoticeNum > 0) {
      if (isServingNotice && !lastWorkingDay) {
        errs.lastWorkingDay = "Please select your last working day.";
      }
      if (isNegotiable) {
        if (negotiableDays.trim() === "") {
          errs.negotiableDays = `Please enter days (less than ${selectedNoticeNum}).`;
        } else {
          const neg = Number(negotiableDays);
          if (!Number.isInteger(neg) || neg < 0 || neg >= selectedNoticeNum) {
            errs.negotiableDays = `Enter a whole number less than ${selectedNoticeNum}.`;
          }
        }
      }
    }

    const cur = Number(currentCtc);
    if (currentCtc.trim() === "" || Number.isNaN(cur) || cur < 0) {
      errs.currentCtc = "Please enter your current yearly CTC (in Lakhs).";
    }
    const exp = Number(expectedCtc);
    if (expectedCtc.trim() === "" || Number.isNaN(exp) || exp < 0) {
      errs.expectedCtc = "Please enter your expected yearly CTC (in Lakhs).";
    }

    return errs;
  }, [
    applicantEmail,
    linkedinUrl,
    birthDate,
    maritalStatus,
    gender,
    presentCity,
    expYears,
    expMonths,
    noticeDays,
    isServingNotice,
    lastWorkingDay,
    isNegotiable,
    negotiableDays,
    currentCtc,
    expectedCtc,
  ]);

  const activeQuestions = useMemo(
    () => (Array.isArray(questions) ? questions : []),
    [questions]
  );

  const getStep3Errors = useCallback((): Record<string, string> => {
    const errs: Record<string, string> = {};
    for (const q of activeQuestions) {
      if (!q.required) continue;
      const val = answers[q.id];
      const empty = Array.isArray(val) ? val.length === 0 : !val?.trim();
      if (empty) {
        errs[`question-${q.id}`] = "This field is required.";
      }
    }
    if (!consent) {
      errs.consent = "Please accept the data processing consent to submit your application.";
    }
    if (!turnstileToken) {
      errs.turnstile = "Please complete the security verification check.";
    }
    return errs;
  }, [activeQuestions, answers, consent, turnstileToken]);

  const step1Complete = useMemo(() => Object.keys(getStep1Errors()).length === 0, [getStep1Errors]);
  const step2Complete = useMemo(
    () => step1Complete && Object.keys(getStep2Errors()).length === 0,
    [step1Complete, getStep2Errors]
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
      setFieldErrors({});
      setStep(target);
      return;
    }
    if (target >= 2) {
      const errs1 = getStep1Errors();
      if (Object.keys(errs1).length > 0) {
        setStep(1);
        setFieldErrors(errs1);
        scrollToFirstError();
        return;
      }
    }
    if (target === 3) {
      const errs2 = getStep2Errors();
      if (Object.keys(errs2).length > 0) {
        setStep(2);
        setFieldErrors(errs2);
        scrollToFirstError();
        return;
      }
    }
    setFieldErrors({});
    setStep(target);
  };

  const handleNext = () => {
    if (step === 1) {
      const errs = getStep1Errors();
      if (Object.keys(errs).length > 0) {
        setFieldErrors(errs);
        scrollToFirstError();
        return;
      }
      setFieldErrors({});
      setStep(2);
      return;
    }
    if (step === 2) {
      const errs = getStep2Errors();
      if (Object.keys(errs).length > 0) {
        setFieldErrors(errs);
        scrollToFirstError();
        return;
      }
      setFieldErrors({});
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
      resetTurnstile();
      setSubmitState({
        phase: "added",
        message:
          "Your application was received and is being finalized. You will receive an email confirmation shortly.",
      });
      return;
    }

    pollTimerRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/careers/applications/${applicationId}`, {
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as Partial<ApplicationStatusResponse> & {
          error?: string;
        };

        if (!res.ok) {
          resetTurnstile();
          setSubmitState({
            phase: "error",
            message: data.error || "Unable to verify application status. Please check your email.",
          });
          return;
        }

        if (data.status === "added") {
          resetTurnstile();
          setSubmitState({
            phase: "added",
            message:
              data.status_label ||
              "Your application has been added to our recruitment pipeline.",
          });
          return;
        }

        if (data.status === "already_in_pipeline") {
          resetTurnstile();
          setSubmitState({
            phase: "already_in_pipeline",
            message:
              data.status_label ||
              "You are already in our recruitment pipeline for this position.",
          });
          return;
        }

        if (data.status === "failed") {
          resetTurnstile();
          const baseLabel = data.status_label?.trim();
          setSubmitState({
            phase: "error",
            message:
              baseLabel && baseLabel.toLowerCase().includes("could not be processed")
                ? "Your resume could not be processed automatically. Please upload a text-readable PDF, DOC, or DOCX that includes your name, email, and phone number."
                : baseLabel ||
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

  async function submitApplication() {
    if (step < 3) {
      handleNext();
      return;
    }

    if (submittingRef.current || busy) {
      return;
    }

    const errs1 = getStep1Errors();
    if (Object.keys(errs1).length > 0) {
      setStep(1);
      setFieldErrors(errs1);
      scrollToFirstError();
      return;
    }
    const errs2 = getStep2Errors();
    if (Object.keys(errs2).length > 0) {
      setStep(2);
      setFieldErrors(errs2);
      scrollToFirstError();
      return;
    }
    const errs3 = getStep3Errors();
    if (Object.keys(errs3).length > 0) {
      setStep(3);
      setFieldErrors(errs3);
      scrollToFirstError();
      return;
    }

    if (!resumeFile) return;

    const totalExpMonths =
      Number.parseInt(expYears.trim() || "0", 10) * 12 +
      Number.parseInt(expMonths.trim() || "0", 10);

    const formattedAnswers = activeQuestions
      .map((q) => {
        const raw = answers[q.id];
        const answerText = Array.isArray(raw) ? raw.join(", ") : (raw ?? "").trim();
        return { question_id: q.id, answer: answerText };
      })
      .filter((a) => a.answer.length > 0);

    submittingRef.current = true;
    setFieldErrors({});
    setSubmitState({ phase: "submitting" });

    try {
      const fd = new FormData();
      if (resumeFile.size <= MAX_BASE64_RESUME_BYTES) {
        const resumeBase64 = await fileToBase64(resumeFile);
        fd.append("resume_base64", resumeBase64);
        fd.append("resume_name", resumeFile.name);
        if (resumeFile.type) {
          fd.append("resume_type", resumeFile.type);
        }
      } else {
        fd.append("resume", resumeFile);
      }
      fd.append("applicant_email", applicantEmail.trim().toLowerCase());
      fd.append("cf-turnstile-response", turnstileToken);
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
      const servingNotice = noticeDays !== "0" && isServingNotice;
      const negotiableNotice = noticeDays !== "0" && isNegotiable;
      fd.append("is_serving_notice_period", String(servingNotice));
      if (servingNotice && lastWorkingDay) {
        fd.append("last_working_day", lastWorkingDay);
      }
      fd.append("is_notice_period_negotiable", String(negotiableNotice));
      if (negotiableNotice && negotiableDays.trim()) {
        fd.append("negotiable_days", String(Number.parseInt(negotiableDays, 10)));
      }

      const res = await fetch(`/api/careers/jobs/${jobId}/apply`, {
        method: "POST",
        body: fd,
      });
      const data = (await res.json().catch(() => ({}))) as Partial<ApplicationStatusResponse> & {
        error?: string;
        detail?: string;
        resetTurnstile?: boolean;
      };

      if (!res.ok || !data.id) {
        resetTurnstile();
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
        resetTurnstile();
        setSubmitState({
          phase: "added",
          message:
            data.status_label || "Your application has been added to our recruitment pipeline.",
        });
        return;
      }

      if (data.status === "already_in_pipeline") {
        resetTurnstile();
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
      resetTurnstile();
      setSubmitState({
        phase: "error",
        message: "Network error while submitting. Please try again.",
      });
    } finally {
      submittingRef.current = false;
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submitApplication();
  }

  const modalContent =
    mounted && isOpen
      ? createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-brand-ink/60 p-2 backdrop-blur-sm sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="apply-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div className="relative flex h-[90vh] max-h-[860px] w-full max-w-[600px] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white font-sans shadow-2xl">
            {/* Modal Header */}
            <div className="border-b border-gray-200/80 px-6 pt-5 pb-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2
                    id="apply-modal-title"
                    className="truncate text-lg font-bold text-gray-900"
                  >
                    {jobTitle}
                  </h2>
                  <p className="mt-0.5 text-xs font-normal text-gray-500">
                    Quantastrat Integrators Pvt Ltd
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={busy}
                  aria-label="Close application modal"
                  className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* 3-Step Progress Bar */}
              {submitState.phase !== "added" && submitState.phase !== "already_in_pipeline" && (
                <div className="mt-4">
                  <div className="flex items-center justify-between text-xs text-gray-500">
                    <span>Step {step} of 3</span>
                    <span>{step === 1 ? "33%" : step === 2 ? "67%" : "100%"} complete</span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-1.5">
                    {STEPS.map((s) => (
                      <div
                        key={s.id}
                        className={`h-1.5 rounded-full transition-colors ${step >= s.id ? "bg-brand-orange" : "bg-gray-200"
                          }`}
                      />
                    ))}
                  </div>
                  <div className="mt-2 grid grid-cols-3 text-xs font-medium">
                    {STEPS.map((s, idx) => {
                      const unlocked = canNavigateToStep(s.id);
                      const align =
                        idx === 0 ? "text-left" : idx === 1 ? "text-center" : "text-right";
                      return (
                        <button
                          key={s.id}
                          type="button"
                          disabled={!unlocked}
                          onClick={() => goToStep(s.id)}
                          className={`${align} transition-colors ${step >= s.id ? "text-brand-orange" : "text-gray-400"
                            } ${unlocked ? "cursor-pointer hover:opacity-80" : "cursor-default"}`}
                        >
                          {s.short}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Body */}
            <div className="flex flex-1 flex-col overflow-y-auto px-6 py-5">
              {submitState.phase === "added" ? (
                <div className="my-auto rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-900">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 h-6 w-6 flex-shrink-0 text-emerald-600" />
                    <div>
                      <h3 className="font-display text-lg font-bold">Application Submitted</h3>
                      <p className="mt-1 text-sm text-emerald-800">{submitState.message}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      resetFormFields();
                      closeModal();
                    }}
                    className="btn-primary mt-6"
                  >
                    Done
                  </button>
                </div>
              ) : submitState.phase === "already_in_pipeline" ? (
                <div className="my-auto rounded-2xl border border-blue-200 bg-blue-50 p-6 text-blue-900">
                  <div className="flex items-start gap-3">
                    <Info className="mt-0.5 h-6 w-6 flex-shrink-0 text-blue-600" />
                    <div>
                      <h3 className="font-display text-lg font-bold">Already in Pipeline</h3>
                      <p className="mt-1 text-sm text-blue-800">{submitState.message}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      resetFormFields();
                      closeModal();
                    }}
                    className="btn-primary mt-6"
                  >
                    Close
                  </button>
                </div>
              ) : busy ? (
                <div className="my-auto rounded-2xl border border-orange-200 bg-brand-cream/70 p-6 text-brand-ink">
                  <div className="flex items-start gap-3">
                    <Loader2 className="mt-0.5 h-6 w-6 flex-shrink-0 animate-spin text-brand-orange" />
                    <div>
                      <h3 className="font-display text-lg font-bold">
                        {submitState.phase === "polling"
                          ? "Finalizing Your Application"
                          : "Submitting Your Application"}
                      </h3>
                      <p className="mt-1 text-sm text-gray-600">
                        {submitState.phase === "polling"
                          ? submitState.statusLabel
                          : "Verifying your submission and uploading your resume. Please keep this window open."}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <form ref={formRef} id="apply-wizard-form" onSubmit={handleSubmit} className="flex flex-1 flex-col gap-5">
                  {/* STEP 1: Resume Upload */}
                  {step === 1 && (
                    <div className="flex flex-1 flex-col gap-4">
                      <h3 className="text-base font-semibold text-gray-900">
                        Upload Your Resume
                      </h3>

                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0] ?? null;
                          setResumeFile(file);
                          clearFieldError("resume");
                        }}
                      />

                      {!resumeFile ? (
                        <div className="flex flex-1 flex-col" data-invalid={Boolean(fieldErrors.resume)}>
                          <div
                            onClick={() => fileInputRef.current?.click()}
                            className={`flex min-h-[280px] flex-1 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors ${fieldErrors.resume
                              ? "border-red-400 bg-red-50/30 hover:border-red-500"
                              : "border-orange-200 bg-brand-cream/40 hover:border-brand-orange hover:bg-brand-orange/5"
                              }`}
                          >
                            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-orange/10 text-brand-orange">
                              <FileUp className="h-6 w-6" />
                            </div>
                            <p className="mt-3 text-sm font-semibold text-gray-900">
                              Click to upload your resume
                            </p>
                            <p className="mt-1 text-xs text-gray-500">
                              PDF, DOC, or DOCX up to 10 MB
                            </p>
                            <span className="mt-4 inline-flex items-center rounded-lg border border-brand-orange/30 bg-white px-4 py-2 text-xs font-semibold text-brand-orange shadow-sm">
                              Browse File
                            </span>
                          </div>
                          <FieldError message={fieldErrors.resume} />
                        </div>
                      ) : (
                        <div className="flex flex-1 flex-col gap-3" data-invalid={Boolean(fieldErrors.resume)}>
                          <div className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3">
                            <div className="flex min-w-0 items-center gap-3">
                              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-brand-orange/10 text-brand-orange">
                                <FileText className="h-5 w-5" />
                              </div>
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-gray-900">
                                  {resumeFile.name}
                                </p>
                                <p className="text-xs text-gray-500">
                                  {(resumeFile.size / (1024 * 1024)).toFixed(2)} MB
                                </p>
                              </div>
                            </div>
                            <div className="flex flex-shrink-0 items-center gap-2">
                              {resumePreviewUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    window.open(resumePreviewUrl, "_blank", "noopener,noreferrer")
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" /> Open
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setResumeFile(null);
                                  if (fileInputRef.current) fileInputRef.current.value = "";
                                  clearFieldError("resume");
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:border-red-200 hover:text-red-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Remove
                              </button>
                            </div>
                          </div>

                          <FieldError message={fieldErrors.resume} />

                          {resumeFile.name.toLowerCase().endsWith(".pdf") && resumePreviewUrl ? (
                            <div className="flex-1 overflow-hidden rounded-xl border border-gray-200 bg-gray-100">
                              <iframe
                                src={resumePreviewUrl}
                                title={`Preview of ${resumeFile.name}`}
                                className="h-full min-h-[340px] w-full border-0"
                              />
                            </div>
                          ) : (
                            <div className="flex min-h-[280px] flex-1 flex-col items-center justify-center rounded-xl border border-gray-200 bg-gray-50 p-6 text-center">
                              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-orange/10 text-brand-orange">
                                <FileText className="h-6 w-6" />
                              </div>
                              <p className="mt-3 text-sm font-semibold text-gray-900">
                                {resumeFile.name}
                              </p>
                              <p className="mt-1 max-w-xs text-xs text-gray-500">
                                Inline preview is supported for PDF files. Use Open above to view this document or replace it below.
                              </p>
                              <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                className="mt-4 inline-flex items-center rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
                              >
                                Change File
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* STEP 2: Personal Info */}
                  {step === 2 && (
                    <div className="space-y-6">
                      <h3 className="text-base font-semibold text-gray-900">
                        Personal Information
                      </h3>

                      {/* Basic Details */}
                      <div className="space-y-4">
                        <h4 className="text-[13px] font-semibold text-gray-900">Basic Details</h4>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <div className="sm:col-span-2" data-invalid={Boolean(fieldErrors.applicantEmail)}>
                            <label className="block text-[13px] font-medium text-gray-800">
                              Email Address <span className="text-red-500">*</span>
                            </label>
                            <input
                              type="email"
                              value={applicantEmail}
                              aria-invalid={Boolean(fieldErrors.applicantEmail)}
                              onChange={(e) => {
                                setApplicantEmail(e.target.value);
                                clearFieldError("applicantEmail");
                              }}
                              placeholder="you@example.com"
                              className={inputClassName(Boolean(fieldErrors.applicantEmail))}
                            />
                            <FieldError message={fieldErrors.applicantEmail} />
                          </div>

                          <div data-invalid={Boolean(fieldErrors.linkedinUrl)}>
                            <label className="block text-[13px] font-medium text-gray-800">
                              LinkedIn URL
                            </label>
                            <input
                              type="url"
                              value={linkedinUrl}
                              aria-invalid={Boolean(fieldErrors.linkedinUrl)}
                              onChange={(e) => {
                                setLinkedinUrl(e.target.value);
                                clearFieldError("linkedinUrl");
                              }}
                              placeholder="Enter LinkedIn profile URL"
                              className={inputClassName(Boolean(fieldErrors.linkedinUrl))}
                            />
                            <FieldError message={fieldErrors.linkedinUrl} />
                          </div>

                          <div data-invalid={Boolean(fieldErrors.birthDate)}>
                            <label className="block text-[13px] font-medium text-gray-800">
                              Date of Birth <span className="text-red-500">*</span>
                            </label>
                            <input
                              type="date"
                              value={birthDate}
                              aria-invalid={Boolean(fieldErrors.birthDate)}
                              onChange={(e) => {
                                setBirthDate(e.target.value);
                                clearFieldError("birthDate");
                              }}
                              className={inputClassName(Boolean(fieldErrors.birthDate))}
                            />
                            <FieldError message={fieldErrors.birthDate} />
                          </div>

                          <div data-invalid={Boolean(fieldErrors.maritalStatus)}>
                            <label className="block text-[13px] font-medium text-gray-800">
                              Marital Status <span className="text-red-500">*</span>
                            </label>
                            <DropdownSelect
                              value={maritalStatus}
                              placeholder="Select marital status"
                              options={MARITAL_STATUS_OPTIONS}
                              hasError={Boolean(fieldErrors.maritalStatus)}
                              onChange={(val) => {
                                setMaritalStatus(val);
                                clearFieldError("maritalStatus");
                              }}
                            />
                            <FieldError message={fieldErrors.maritalStatus} />
                          </div>

                          <div data-invalid={Boolean(fieldErrors.gender)}>
                            <label className="block text-[13px] font-medium text-gray-800">
                              Gender <span className="text-red-500">*</span>
                            </label>
                            <DropdownSelect
                              value={gender}
                              placeholder="Select gender"
                              options={GENDER_OPTIONS}
                              hasError={Boolean(fieldErrors.gender)}
                              onChange={(val) => {
                                setGender(val);
                                clearFieldError("gender");
                              }}
                            />
                            <FieldError message={fieldErrors.gender} />
                          </div>

                          <div data-invalid={Boolean(fieldErrors.presentCity)}>
                            <label className="block text-[13px] font-medium text-gray-800">
                              Current City <span className="text-red-500">*</span>
                            </label>
                            <input
                              type="text"
                              value={presentCity}
                              aria-invalid={Boolean(fieldErrors.presentCity)}
                              onChange={(e) => {
                                setPresentCity(e.target.value);
                                clearFieldError("presentCity");
                              }}
                              placeholder="Enter current city"
                              className={inputClassName(Boolean(fieldErrors.presentCity))}
                            />
                            <FieldError message={fieldErrors.presentCity} />
                          </div>

                          <div>
                            <label className="block text-[13px] font-medium text-gray-800">
                              Alternate Phone Number
                            </label>
                            <input
                              type="tel"
                              value={altPhone}
                              onChange={(e) => setAltPhone(e.target.value)}
                              placeholder="Enter 10-digit phone number"
                              className={inputClassName(false)}
                            />
                          </div>
                        </div>
                      </div>

                      <hr className="border-gray-200/80" />

                      {/* Work Experience Details */}
                      <div className="space-y-4">
                        <h4 className="text-[13px] font-semibold text-gray-900">
                          Work Experience Details
                        </h4>

                        <div data-invalid={Boolean(fieldErrors.experience)}>
                          <label className="block text-[13px] font-medium text-gray-800">
                            Total Experience <span className="text-red-500">*</span>
                          </label>
                          <div className="mt-1.5 grid grid-cols-2 gap-3">
                            <input
                              type="number"
                              min={0}
                              max={50}
                              value={expYears}
                              aria-invalid={Boolean(fieldErrors.experience)}
                              onChange={(e) => {
                                setExpYears(e.target.value);
                                clearFieldError("experience");
                              }}
                              placeholder="Years"
                              aria-label="Experience years"
                              className={inputClassName(Boolean(fieldErrors.experience), "w-full")}
                            />
                            <input
                              type="number"
                              min={0}
                              max={11}
                              value={expMonths}
                              aria-invalid={Boolean(fieldErrors.experience)}
                              onChange={(e) => {
                                setExpMonths(e.target.value);
                                clearFieldError("experience");
                              }}
                              placeholder="Months"
                              aria-label="Experience months"
                              className={inputClassName(Boolean(fieldErrors.experience), "w-full")}
                            />
                          </div>
                          <FieldError message={fieldErrors.experience} />
                        </div>

                        <div data-invalid={Boolean(fieldErrors.noticeDays)}>
                          <label className="block text-[13px] font-medium text-gray-800">
                            Notice Period <span className="text-red-500">*</span>
                          </label>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {NOTICE_PERIOD_OPTIONS.map((option) => {
                              const selected = noticeDays === option.value;
                              return (
                                <button
                                  key={option.value}
                                  type="button"
                                  aria-pressed={selected}
                                  onClick={() => {
                                    setNoticeDays(option.value);
                                    if (option.value === "0") {
                                      setIsServingNotice(false);
                                      setLastWorkingDay("");
                                      setIsNegotiable(false);
                                      setNegotiableDays("");
                                    }
                                    clearFieldError("noticeDays", "lastWorkingDay", "negotiableDays");
                                  }}
                                  className={`rounded-full border px-4 py-1.5 text-xs font-medium transition-all ${selected
                                    ? "border-brand-orange bg-brand-orange text-white shadow-sm"
                                    : "border-gray-200 bg-white text-gray-600 hover:border-brand-orange/40 hover:text-gray-900"
                                    }`}
                                >
                                  {option.label}
                                </button>
                              );
                            })}
                          </div>
                          <FieldError message={fieldErrors.noticeDays} />

                          {noticeDays !== "0" && (
                            <div className="mt-4 space-y-3">
                              <div>
                                <label className="inline-flex cursor-pointer items-center gap-2.5 text-[13px] font-medium text-gray-900">
                                  <input
                                    type="checkbox"
                                    checked={isServingNotice}
                                    onChange={(e) => {
                                      const checked = e.target.checked;
                                      setIsServingNotice(checked);
                                      if (checked) {
                                        setIsNegotiable(false);
                                        setNegotiableDays("");
                                      } else {
                                        setLastWorkingDay("");
                                      }
                                      clearFieldError("lastWorkingDay", "negotiableDays");
                                    }}
                                    className="h-4 w-4 rounded border-gray-300 text-brand-orange accent-brand-orange focus:ring-brand-orange"
                                  />
                                  Currently Serving Notice Period
                                </label>
                                {isServingNotice && (
                                  <div
                                    className="mt-2.5 sm:w-1/2"
                                    data-invalid={Boolean(fieldErrors.lastWorkingDay)}
                                  >
                                    <label className="block text-[13px] font-medium text-gray-800">
                                      Last Working Day{" "}
                                      <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                      type="date"
                                      value={lastWorkingDay}
                                      aria-invalid={Boolean(fieldErrors.lastWorkingDay)}
                                      onChange={(e) => {
                                        setLastWorkingDay(e.target.value);
                                        clearFieldError("lastWorkingDay");
                                      }}
                                      className={inputClassName(Boolean(fieldErrors.lastWorkingDay))}
                                    />
                                    <FieldError message={fieldErrors.lastWorkingDay} />
                                  </div>
                                )}
                              </div>

                              <div>
                                <label className="inline-flex cursor-pointer items-center gap-2.5 text-[13px] font-medium text-gray-900">
                                  <input
                                    type="checkbox"
                                    checked={isNegotiable}
                                    onChange={(e) => {
                                      const checked = e.target.checked;
                                      setIsNegotiable(checked);
                                      if (checked) {
                                        setIsServingNotice(false);
                                        setLastWorkingDay("");
                                      } else {
                                        setNegotiableDays("");
                                      }
                                      clearFieldError("lastWorkingDay", "negotiableDays");
                                    }}
                                    className="h-4 w-4 rounded border-gray-300 text-brand-orange accent-brand-orange focus:ring-brand-orange"
                                  />
                                  Negotiable Notice Period
                                </label>
                                {isNegotiable && (
                                  <div
                                    className="mt-2.5 sm:w-1/2"
                                    data-invalid={Boolean(fieldErrors.negotiableDays)}
                                  >
                                    <label className="block text-[13px] font-medium text-gray-800">
                                      Number of days (less than {noticeDays}){" "}
                                      <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={Number(noticeDays) - 1}
                                      value={negotiableDays}
                                      aria-invalid={Boolean(fieldErrors.negotiableDays)}
                                      onChange={(e) => {
                                        setNegotiableDays(e.target.value);
                                        clearFieldError("negotiableDays");
                                      }}
                                      placeholder={`Enter days (0-${Number(noticeDays) - 1})`}
                                      className={inputClassName(Boolean(fieldErrors.negotiableDays))}
                                    />
                                    <FieldError message={fieldErrors.negotiableDays} />
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      <hr className="border-gray-200/80" />

                      {/* Salary Details */}
                      <div className="space-y-4">
                        <h4 className="text-[13px] font-semibold text-gray-900">Salary Details</h4>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <div data-invalid={Boolean(fieldErrors.currentCtc)}>
                            <label className="block text-[13px] font-medium text-gray-800">
                              Current Yearly CTC (in Lakhs){" "}
                              <span className="text-red-500">*</span>
                            </label>
                            <input
                              type="number"
                              step="0.1"
                              min={0}
                              value={currentCtc}
                              aria-invalid={Boolean(fieldErrors.currentCtc)}
                              onChange={(e) => {
                                setCurrentCtc(e.target.value);
                                clearFieldError("currentCtc");
                              }}
                              placeholder="e.g. 5.5"
                              className={inputClassName(Boolean(fieldErrors.currentCtc))}
                            />
                            <FieldError message={fieldErrors.currentCtc} />
                          </div>

                          <div data-invalid={Boolean(fieldErrors.expectedCtc)}>
                            <label className="block text-[13px] font-medium text-gray-800">
                              Expected Yearly CTC (in Lakhs){" "}
                              <span className="text-red-500">*</span>
                            </label>
                            <input
                              type="number"
                              step="0.1"
                              min={0}
                              value={expectedCtc}
                              aria-invalid={Boolean(fieldErrors.expectedCtc)}
                              onChange={(e) => {
                                setExpectedCtc(e.target.value);
                                clearFieldError("expectedCtc");
                              }}
                              placeholder="e.g. 8.0"
                              className={inputClassName(Boolean(fieldErrors.expectedCtc))}
                            />
                            <FieldError message={fieldErrors.expectedCtc} />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* STEP 3: Screening */}
                  {step === 3 && (
                    <div className="flex flex-1 flex-col gap-4">
                      <div>
                        <h3 className="text-[15px] font-semibold text-gray-900">
                          Screening Questions
                        </h3>
                        <p className="mt-0.5 text-xs text-gray-500">
                          Please answer the following questions based on your experience.
                        </p>
                      </div>

                      <div className="flex-1 space-y-3.5">
                        {activeQuestions.length === 0 ? (
                          <div className="rounded-xl border border-gray-200/80 bg-gray-50 p-4 text-xs text-gray-600">
                            No additional screening questions are required for this role. Please confirm consent below to submit your application.
                          </div>
                        ) : (
                          activeQuestions.map((q, index) => {
                            const opts = normalizeQuestionOptions(q.options);
                            const qType = (q.type || "short").toLowerCase();
                            const typeLabel = getQuestionTypeLabel(q.type);
                            const val = answers[q.id];
                            const qKey = `question-${q.id}`;
                            const qError = fieldErrors[qKey];

                            return (
                              <div
                                key={q.id}
                                data-invalid={Boolean(qError)}
                                className="rounded-xl border border-gray-200/80 bg-gray-50/50 p-3.5"
                              >
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <label className="block flex-1 text-xs font-medium leading-snug text-gray-900">
                                    {index + 1}. {q.question}
                                    {q.required && <span className="ml-1 text-red-500">*</span>}
                                  </label>
                                  <span className="inline-flex flex-shrink-0 items-center rounded-full border border-orange-200/80 bg-brand-orange/10 px-2 py-0.5 text-[10px] font-medium text-brand-orange">
                                    {typeLabel}
                                  </span>
                                </div>

                                {qType === "single" && opts.length > 0 ? (
                                  <div className="mt-2 flex flex-wrap gap-2">
                                    {opts.map((opt) => (
                                      <label
                                        key={opt}
                                        className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border bg-white px-3 py-1.5 text-xs text-gray-700 hover:border-brand-orange/50 ${qError ? "border-red-300" : "border-gray-200"
                                          }`}
                                      >
                                        <input
                                          type="radio"
                                          name={`question-${q.id}`}
                                          value={opt}
                                          checked={val === opt}
                                          onChange={() => {
                                            setQuestionAnswer(q.id, opt);
                                            clearFieldError(qKey);
                                          }}
                                          className="text-brand-orange accent-brand-orange focus:ring-brand-orange"
                                        />
                                        {opt}
                                      </label>
                                    ))}
                                  </div>
                                ) : qType === "multiple" && opts.length > 0 ? (
                                  <div className="mt-2 space-y-1.5">
                                    <p className="text-[11px] text-gray-400">Select all that apply</p>
                                    <div className="flex flex-wrap gap-2">
                                      {opts.map((opt) => {
                                        const checked = Array.isArray(val) && val.includes(opt);
                                        return (
                                          <label
                                            key={opt}
                                            className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border bg-white px-3 py-1.5 text-xs text-gray-700 hover:border-brand-orange/50 ${qError ? "border-red-300" : "border-gray-200"
                                              }`}
                                          >
                                            <input
                                              type="checkbox"
                                              checked={checked}
                                              onChange={() => {
                                                toggleMultipleOption(q.id, opt);
                                                clearFieldError(qKey);
                                              }}
                                              className="rounded text-brand-orange accent-brand-orange focus:ring-brand-orange"
                                            />
                                            {opt}
                                          </label>
                                        );
                                      })}
                                    </div>
                                  </div>
                                ) : (
                                  <textarea
                                    rows={2}
                                    value={typeof val === "string" ? val : ""}
                                    aria-invalid={Boolean(qError)}
                                    onChange={(e) => {
                                      setQuestionAnswer(q.id, e.target.value);
                                      clearFieldError(qKey);
                                    }}
                                    placeholder="Enter your answer"
                                    className={inputClassName(Boolean(qError), "mt-1.5 w-full")}
                                  />
                                )}
                                <FieldError message={qError} />
                              </div>
                            );
                          })
                        )}
                      </div>

                      <div className="mt-auto" data-invalid={Boolean(fieldErrors.consent)}>
                        <label
                          className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-xs leading-relaxed text-gray-600 ${fieldErrors.consent
                            ? "border-red-400 bg-red-50/40"
                            : "border-gray-100 bg-gray-50"
                            }`}
                        >
                          <input
                            type="checkbox"
                            checked={consent}
                            aria-invalid={Boolean(fieldErrors.consent)}
                            onChange={(e) => {
                              setConsent(e.target.checked);
                              clearFieldError("consent");
                            }}
                            className="mt-0.5 h-4 w-4 rounded border-gray-300 text-brand-orange accent-brand-orange focus:ring-brand-orange"
                          />
                          <span>
                            I consent to the storage and processing of my data, and agree to receive job updates and relevant opportunities via Phone, email or WhatsApp.
                          </span>
                        </label>
                        <FieldError message={fieldErrors.consent} />
                      </div>

                      <div data-invalid={Boolean(fieldErrors.turnstile)}>
                        <TurnstileWidget
                          siteKey={siteKey}
                          resetCounter={turnstileResetCount}
                          onTokenChange={(token) => {
                            setTurnstileToken(token);
                            if (token) clearFieldError("turnstile");
                          }}
                          onExpired={() => {
                            setFieldErrors((prev) => ({
                              ...prev,
                              turnstile: "Security verification expired. Please verify again.",
                            }));
                          }}
                          onError={(msg) => {
                            setFieldErrors((prev) => ({
                              ...prev,
                              turnstile: msg,
                            }));
                          }}
                        />
                        <FieldError message={fieldErrors.turnstile} />
                      </div>
                    </div>
                  )}
                </form>
              )}
            </div>

            {submitState.phase === "error" && (
              <div className="border-t border-red-200 bg-red-50 px-6 py-3 text-sm text-red-700">
                <div className="flex items-start gap-2.5">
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
              </div>
            )}

            {/* Modal Footer Controls */}
            {submitState.phase !== "added" && submitState.phase !== "already_in_pipeline" && (
              <div className="flex items-center justify-between gap-3 border-t border-gray-200/80 bg-white px-6 py-3.5">
                <button
                  type="button"
                  disabled={step === 1 || busy}
                  onClick={() => {
                    setFieldErrors({});
                    setStep((prev) => (prev === 3 ? 2 : 1));
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <ChevronLeft className="h-4 w-4" /> Back
                </button>

                <div className="flex items-center gap-3">
                  {step < 3 ? (
                    <button
                      key="apply-next-button"
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        handleNext();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-orange px-5 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-deep"
                    >
                      Next <ChevronRight className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      key="apply-submit-button"
                      type="button"
                      disabled={busy || !turnstileToken || !siteKey}
                      onClick={() => void submitApplication()}
                      className="inline-flex items-center gap-2 rounded-lg bg-brand-orange px-5 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {busy ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {submitState.phase === "polling"
                            ? "Finalizing..."
                            : "Submitting..."}
                        </>
                      ) : (
                        "Submit Application"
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

