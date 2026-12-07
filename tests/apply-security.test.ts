import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  checkRateLimit,
  confirmApplicationReservation,
  releaseReservationByApplicationId,
  reserveApplicationSlot,
  resetGuardStateForTests,
} from "../src/lib/application-guard";
import { handleApplyPost } from "../src/lib/apply-handler";
import {
  resetTurnstileTokenCacheForTests,
  verifyTurnstileToken,
} from "../src/lib/turnstile";

const JOB_A = "209e80ba-5585-40dc-afc7-0b103a3cc789";
const JOB_B = "4c5c3783-d522-4fb5-afde-076916360ef4";
const VALID_PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF");

function createApplyRequest({
  email = "candidate@example.com",
  token = "valid-turnstile-token",
  ip = "203.0.113.10",
  fileName = "resume.pdf",
  fileBytes = VALID_PDF_BYTES,
  fileType = "application/pdf",
  includeResume = true,
}: {
  email?: string;
  token?: string | null;
  ip?: string;
  fileName?: string;
  fileBytes?: Buffer;
  fileType?: string;
  includeResume?: boolean;
} = {}): Request {
  const fd = new FormData();
  if (includeResume) {
    fd.append("resume", new File([new Uint8Array(fileBytes)], fileName, { type: fileType }));
  }
  fd.append("applicant_email", email);
  if (token !== null) {
    fd.append("cf-turnstile-response", token);
  }
  fd.append("consent", "true");
  fd.append("total_experience_months", "36");
  fd.append("current_ctc", "5.5");
  fd.append("expected_ctc", "7.5");
  fd.append("notice_period_days", "30");
  fd.append("present_city", "Pune");
  fd.append("birth_date", "1996-05-15");
  fd.append("gender", "male");
  fd.append("marital_status", "single");
  fd.append("answers", "[]");

  return new Request(`http://localhost/api/careers/jobs/${JOB_A}/apply`, {
    method: "POST",
    headers: { "x-forwarded-for": ip },
    body: fd,
  });
}

describe("Apply Now Turnstile & Duplicate Protection", () => {
  let tmpDir: string;
  let storePath: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "quantastrat-apply-test-"));
    storePath = path.join(tmpDir, "applications-guard.json");
    resetGuardStateForTests();
    resetTurnstileTokenCacheForTests();
    process.env.APPLICATION_RATE_LIMIT_MAX = "20";
    process.env.APPLICATION_RATE_LIMIT_WINDOW_MS = "60000";
    process.env.APPLICATION_DUPLICATE_WINDOW_HOURS = "24";
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("1. accepts a valid application and strips internal security fields before calling Alabty", async () => {
    let forwardedForm: FormData | null = null;
    let submitCalls = 0;

    const res = await handleApplyPost(
      createApplyRequest({ email: "Valid.User@Example.com", token: "tok-valid-1" }),
      JOB_A,
      {
        storePath,
        verifyTurnstile: async () => ({ ok: true }),
        submitApplication: async (_jobId, fd) => {
          submitCalls++;
          forwardedForm = fd;
          return {
            status: 202,
            data: { id: "11111111-1111-1111-1111-111111111111", status: "received" },
          };
        },
      }
    );

    assert.equal(res.status, 202);
    assert.equal(submitCalls, 1);
    assert.ok(forwardedForm);
    assert.equal((forwardedForm as FormData).get("cf-turnstile-response"), null);
    assert.equal((forwardedForm as FormData).get("applicant_email"), null);
    assert.ok((forwardedForm as FormData).get("resume") instanceof File);
  });

  it("2. rejects invalid Turnstile tokens and Cloudflare outages without uploading resume", async () => {
    let submitCalls = 0;

    const invalidRes = await handleApplyPost(
      createApplyRequest({ token: "bot-invalid-token" }),
      JOB_A,
      {
        storePath,
        verifyTurnstile: async ({ token }) =>
          verifyTurnstileToken({
            token,
            secretKey: "test-secret",
            fetchImpl: async () =>
              new Response(
                JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }),
                { status: 200, headers: { "Content-Type": "application/json" } }
              ),
          }),
        submitApplication: async () => {
          submitCalls++;
          return { status: 202, data: {} };
        },
      }
    );

    assert.equal(invalidRes.status, 403);
    assert.equal(submitCalls, 0);

    const outageRes = await handleApplyPost(
      createApplyRequest({ token: "tok-outage", ip: "203.0.113.11" }),
      JOB_A,
      {
        storePath,
        verifyTurnstile: async ({ token }) =>
          verifyTurnstileToken({
            token,
            secretKey: "test-secret",
            fetchImpl: async () => {
              throw new Error("Network failure");
            },
          }),
        submitApplication: async () => {
          submitCalls++;
          return { status: 202, data: {} };
        },
      }
    );

    assert.equal(outageRes.status, 503);
    assert.equal(submitCalls, 0);
  });

  it("3. rejects missing Turnstile token and enforces single-use token verification", async () => {
    let submitCalls = 0;
    let siteverifyCalls = 0;

    const missingRes = await handleApplyPost(
      createApplyRequest({ token: "" }),
      JOB_A,
      {
        storePath,
        verifyTurnstile: async ({ token }) =>
          verifyTurnstileToken({ token, secretKey: "test-secret" }),
        submitApplication: async () => {
          submitCalls++;
          return { status: 202, data: {} };
        },
      }
    );
    assert.equal(missingRes.status, 400);
    assert.equal(submitCalls, 0);

    const verifyOnce: typeof verifyTurnstileToken = async ({ token }) =>
      verifyTurnstileToken({
        token,
        secretKey: "test-secret",
        fetchImpl: async () => {
          siteverifyCalls++;
          return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      });

    const first = await handleApplyPost(
      createApplyRequest({ email: "one@example.com", token: "single-use-tok" }),
      JOB_A,
      {
        storePath,
        verifyTurnstile: verifyOnce,
        submitApplication: async () => {
          submitCalls++;
          return { status: 202, data: { id: "22222222-2222-2222-2222-222222222222" } };
        },
      }
    );
    assert.equal(first.status, 202);
    assert.equal(siteverifyCalls, 1);

    const replay = await handleApplyPost(
      createApplyRequest({ email: "two@example.com", token: "single-use-tok" }),
      JOB_B,
      {
        storePath,
        verifyTurnstile: verifyOnce,
        submitApplication: async () => {
          submitCalls++;
          return { status: 202, data: { id: "33333333-3333-3333-3333-333333333333" } };
        },
      }
    );
    assert.equal(replay.status, 400);
    assert.equal(siteverifyCalls, 1);
    assert.equal(submitCalls, 1);
  });

  it("4. prevents the same email from submitting multiple applications within 24 hours", async () => {
    let submitCalls = 0;

    const first = await handleApplyPost(
      createApplyRequest({ email: "repeat@example.com", token: "tok-r1" }),
      JOB_A,
      {
        storePath,
        verifyTurnstile: async () => ({ ok: true }),
        submitApplication: async () => {
          submitCalls++;
          return { status: 202, data: { id: "44444444-4444-4444-4444-444444444444" } };
        },
      }
    );
    assert.equal(first.status, 202);

    const secondDifferentJob = await handleApplyPost(
      createApplyRequest({ email: "REPEAT@example.com", token: "tok-r2" }),
      JOB_B,
      {
        storePath,
        verifyTurnstile: async () => ({ ok: true }),
        submitApplication: async () => {
          submitCalls++;
          return { status: 202, data: {} };
        },
      }
    );
    const body = (await secondDifferentJob.json()) as { error?: string; code?: string };
    assert.equal(secondDifferentJob.status, 409);
    assert.equal(body.code, "duplicate-window");
    assert.equal(submitCalls, 1);
  });

  it("5. rejects duplicate email + same job position even after the 24-hour window", async () => {
    const oldTime = Date.now() - 48 * 60 * 60 * 1000;
    const first = await reserveApplicationSlot({
      email: "samejob@example.com",
      jobId: JOB_A,
      resumeHash: "abc123",
      now: oldTime,
      storePath,
      duplicateWindowHours: 24,
    });
    assert.equal(first.ok, true);
    if (first.ok) {
      await confirmApplicationReservation(first.reservationId, "old-app-id", storePath);
    }

    // Same job after 48h is still blocked as duplicate-job
    const dupSameJob = await reserveApplicationSlot({
      email: "SAMEJOB@example.com",
      jobId: JOB_A,
      resumeHash: "abc123",
      now: Date.now(),
      storePath,
      duplicateWindowHours: 24,
    });
    assert.equal(dupSameJob.ok, false);
    if (!dupSameJob.ok) {
      assert.equal(dupSameJob.status, 409);
      assert.equal(dupSameJob.code, "duplicate-job");
    }

    // Different job after 48h is allowed
    const otherJob = await reserveApplicationSlot({
      email: "samejob@example.com",
      jobId: JOB_B,
      resumeHash: "abc123",
      now: Date.now(),
      storePath,
      duplicateWindowHours: 24,
    });
    assert.equal(otherJob.ok, true);
  });

  it("6. prevents concurrent duplicate submissions and enforces IP rate limiting", async () => {
    let submitCalls = 0;

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        handleApplyPost(
          createApplyRequest({
            email: "race@example.com",
            token: `tok-race-${n}`,
            ip: `198.51.100.${n}`,
          }),
          JOB_A,
          {
            storePath,
            verifyTurnstile: async () => ({ ok: true }),
            submitApplication: async () => {
              submitCalls++;
              await new Promise((r) => setTimeout(r, 25));
              return { status: 202, data: { id: "55555555-5555-5555-5555-555555555555" } };
            },
          }
        )
      )
    );

    const successes = results.filter((r) => r.status === 202);
    const conflicts = results.filter((r) => r.status === 409);
    assert.equal(successes.length, 1);
    assert.equal(conflicts.length, 4);
    assert.equal(submitCalls, 1);

    // Rate limit enforcement
    process.env.APPLICATION_RATE_LIMIT_MAX = "2";
    const ip = "192.0.2.77";
    assert.equal((await checkRateLimit(ip)).allowed, true);
    assert.equal((await checkRateLimit(ip)).allowed, true);
    const blocked = await checkRateLimit(ip);
    assert.equal(blocked.allowed, false);
  });

  it("7. validates resume file type, size, and signature before reservation or upload", async () => {
    let submitCalls = 0;

    const badExt = await handleApplyPost(
      createApplyRequest({
        email: "badfile@example.com",
        fileName: "malware.exe",
        fileBytes: Buffer.from("MZbad"),
        fileType: "application/octet-stream",
      }),
      JOB_A,
      {
        storePath,
        verifyTurnstile: async () => ({ ok: true }),
        submitApplication: async () => {
          submitCalls++;
          return { status: 202, data: {} };
        },
      }
    );
    assert.equal(badExt.status, 400);

    const fakePdf = await handleApplyPost(
      createApplyRequest({
        email: "fakepdf@example.com",
        fileName: "resume.pdf",
        fileBytes: Buffer.from("<html>not a pdf</html>"),
      }),
      JOB_A,
      {
        storePath,
        verifyTurnstile: async () => ({ ok: true }),
        submitApplication: async () => {
          submitCalls++;
          return { status: 202, data: {} };
        },
      }
    );
    assert.equal(fakePdf.status, 400);
    assert.equal(submitCalls, 0);
  });

  it("8. releases reservation if Alabty rejects or fails processing so user can retry", async () => {
    const appId = "66666666-6666-6666-6666-666666666666";
    const first = await handleApplyPost(
      createApplyRequest({ email: "retry@example.com", token: "tok-retry-1" }),
      JOB_A,
      {
        storePath,
        verifyTurnstile: async () => ({ ok: true }),
        submitApplication: async () => ({
          status: 202,
          data: { id: appId, status: "received" },
        }),
      }
    );
    assert.equal(first.status, 202);

    await releaseReservationByApplicationId(appId, storePath);

    const retry = await handleApplyPost(
      createApplyRequest({ email: "retry@example.com", token: "tok-retry-2" }),
      JOB_A,
      {
        storePath,
        verifyTurnstile: async () => ({ ok: true }),
        submitApplication: async () => ({
          status: 202,
          data: { id: "77777777-7777-7777-7777-777777777777", status: "received" },
        }),
      }
    );
    assert.equal(retry.status, 202);
  });

  it("9. decodes resume_base64 preserving exact binary PDF bytes (0x80-0xFF) for Alabty", async () => {
    const binaryPdf = Buffer.concat([
      Buffer.from("%PDF-1.4\n"),
      Buffer.from([0x80, 0x9f, 0xa5, 0xc3, 0xff, 0x00, 0xfe]),
      Buffer.from("\n%%EOF"),
    ]);
    const fd = new FormData();
    fd.append("resume_base64", binaryPdf.toString("base64"));
    fd.append("resume_name", "Ishwar_Kawade.pdf");
    fd.append("resume_type", "application/pdf");
    fd.append("applicant_email", "binary@example.com");
    fd.append("cf-turnstile-response", "tok-b64-1");
    fd.append("consent", "true");
    fd.append("total_experience_months", "24");
    fd.append("current_ctc", "4.0");
    fd.append("expected_ctc", "6.0");
    fd.append("notice_period_days", "0");
    fd.append("present_city", "Pune");
    fd.append("birth_date", "1998-01-01");
    fd.append("gender", "male");
    fd.append("marital_status", "single");
    fd.append("answers", "[]");

    let forwardedBytes: Buffer | null = null;
    let forwardedFilename = "";

    const req = new Request(`http://localhost/api/careers/jobs/${JOB_A}/apply`, {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.55" },
      body: fd,
    });

    const res = await handleApplyPost(req, JOB_A, {
      storePath,
      verifyTurnstile: async () => ({ ok: true }),
      submitApplication: async (_jobId, outFd) => {
        const file = outFd.get("resume") as File;
        forwardedFilename = file.name;
        forwardedBytes = Buffer.from(await file.arrayBuffer());
        return {
          status: 202,
          data: { id: "88888888-8888-8888-8888-888888888888", status: "received" },
        };
      },
    });

    assert.equal(res.status, 202);
    assert.equal(forwardedFilename, "Ishwar_Kawade.pdf");
    assert.ok(forwardedBytes);
    assert.equal(Buffer.compare(forwardedBytes as Buffer, binaryPdf), 0);
  });
});
