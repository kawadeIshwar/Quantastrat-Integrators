import { NextResponse } from "next/server";
import { isValidUuid, submitJobApplication } from "@/lib/alabty";
import {
  checkRateLimit,
  confirmApplicationReservation,
  extractClientIp,
  isValidEmail,
  normalizeEmail,
  releaseApplicationReservation,
  reserveApplicationSlot,
  validateResumeFromFormData,
} from "@/lib/application-guard";
import { verifyTurnstileToken } from "@/lib/turnstile";

const ALABTY_APPLICATION_FIELDS = [
  "consent",
  "total_experience_months",
  "current_ctc",
  "expected_ctc",
  "notice_period_days",
  "present_city",
  "birth_date",
  "gender",
  "marital_status",
  "answers",
  "alt_phone_number",
  "linkedin_url",
  "is_serving_notice_period",
  "last_working_day",
  "is_notice_period_negotiable",
  "negotiable_days",
] as const;

export type ApplyHandlerDeps = {
  verifyTurnstile?: typeof verifyTurnstileToken;
  submitApplication?: typeof submitJobApplication;
  storePath?: string;
  duplicateWindowHours?: number;
};

function buildAlabtyPayload(
  source: FormData,
  resume: { buffer: Buffer; filename: string; contentType: string }
): FormData {
  const clean = new FormData();
  clean.append(
    "resume",
    new File([new Uint8Array(resume.buffer)], resume.filename, {
      type: resume.contentType,
    })
  );
  for (const field of ALABTY_APPLICATION_FIELDS) {
    const val = source.get(field);
    if (val !== null) {
      clean.append(field, val);
    }
  }
  return clean;
}

export async function handleApplyPost(
  request: Request,
  jobId: string,
  deps: ApplyHandlerDeps = {}
): Promise<NextResponse> {
  if (!isValidUuid(jobId)) {
    return NextResponse.json({ error: "Invalid job id." }, { status: 400 });
  }

  const clientIp = extractClientIp(request);
  const rate = await checkRateLimit(clientIp);
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: `Too many application attempts. Please wait ${rate.retryAfterSeconds} seconds and try again.`,
        code: "rate-limited",
      },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  let reservationId: string | null = null;

  try {
    const formData = await request.formData();

    // 1. Verify Cloudflare Turnstile BEFORE processing or uploading any resume
    const rawToken =
      formData.get("cf-turnstile-response") ?? formData.get("turnstileToken");
    const tokenStr = typeof rawToken === "string" ? rawToken : "";

    const verifyFn = deps.verifyTurnstile ?? verifyTurnstileToken;
    const verification = await verifyFn({
      token: tokenStr,
      remoteIp: clientIp,
    });

    if (!verification.ok) {
      return NextResponse.json(
        {
          error: verification.message,
          code: verification.code,
          resetTurnstile: true,
        },
        { status: verification.status }
      );
    }

    // 2. Validate applicant email before resume processing/upload
    const rawEmail =
      formData.get("applicant_email") ?? formData.get("email");
    const emailStr = typeof rawEmail === "string" ? normalizeEmail(rawEmail) : "";
    if (!emailStr || !isValidEmail(emailStr)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    // 3. Validate resume file type, size, and signature
    const resumeCheck = await validateResumeFromFormData(formData);
    if (!resumeCheck.ok) {
      return NextResponse.json({ error: resumeCheck.message }, { status: 400 });
    }

    // 4. Enforce duplicate-application rules atomically before uploading to Alabty
    const reservation = await reserveApplicationSlot({
      email: emailStr,
      jobId,
      resumeHash: resumeCheck.sha256,
      storePath: deps.storePath,
      duplicateWindowHours: deps.duplicateWindowHours,
    });

    if (!reservation.ok) {
      return NextResponse.json(
        {
          error: reservation.message,
          code: reservation.code,
        },
        { status: reservation.status }
      );
    }

    reservationId = reservation.reservationId;

    // 5. Upload clean multipart payload to Alabty API
    const alabtyPayload = buildAlabtyPayload(formData, resumeCheck);
    const submitFn = deps.submitApplication ?? submitJobApplication;
    const { status, data } = await submitFn(jobId, alabtyPayload);

    if (status >= 200 && status < 300) {
      const appId =
        typeof (data as { id?: unknown })?.id === "string"
          ? (data as { id: string }).id
          : undefined;
      await confirmApplicationReservation(reservationId, appId, deps.storePath);
      return NextResponse.json(data, { status });
    }

    await releaseApplicationReservation(reservationId, deps.storePath);
    reservationId = null;
    return NextResponse.json(data, { status });
  } catch (err) {
    if (reservationId) {
      await releaseApplicationReservation(reservationId, deps.storePath).catch(() => undefined);
    }
    console.error("Application submission proxy failed:", err);
    return NextResponse.json(
      { error: "Could not submit your application right now. Please try again." },
      { status: 500 }
    );
  }
}
