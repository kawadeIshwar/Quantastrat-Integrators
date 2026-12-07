import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const MAX_RESUME_BYTES = 10 * 1024 * 1024;
export const ALLOWED_RESUME_EXTENSIONS = [".pdf", ".doc", ".docx"] as const;

const PENDING_STALE_MS = 10 * 60 * 1000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type ApplicationRecord = {
  reservationId: string;
  email: string;
  jobId: string;
  resumeHash: string;
  status: "pending" | "submitted";
  applicationId?: string;
  createdAt: number;
  updatedAt: number;
};

type StoreData = {
  records: ApplicationRecord[];
};

const rateLimitBuckets = new Map<string, number[]>();
let lockChain: Promise<void> = Promise.resolve();
let resolvedDefaultStorePath: string | null = null;

function withStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = lockChain.then(fn, fn);
  lockChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function getDefaultStorePath(): Promise<string> {
  if (process.env.APPLICATION_STORE_PATH?.trim()) {
    return process.env.APPLICATION_STORE_PATH.trim();
  }
  if (resolvedDefaultStorePath) return resolvedDefaultStorePath;

  const projectDataDir = path.join(process.cwd(), ".data");
  try {
    await fs.mkdir(projectDataDir, { recursive: true });
    const testPath = path.join(projectDataDir, ".write-check");
    await fs.writeFile(testPath, "ok", "utf8");
    await fs.unlink(testPath);
    resolvedDefaultStorePath = path.join(projectDataDir, "applications-guard.json");
  } catch {
    resolvedDefaultStorePath = path.join(os.tmpdir(), "quantastrat-applications-guard.json");
  }
  return resolvedDefaultStorePath;
}

async function readStore(filePath: string): Promise<StoreData> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    return {
      records: Array.isArray(parsed.records) ? parsed.records : [],
    };
  } catch {
    return { records: [] };
  }
}

async function writeStore(filePath: string, data: StoreData): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), "utf8");
  await fs.rename(tmpPath, filePath);
}

export function resetGuardStateForTests() {
  rateLimitBuckets.clear();
  resolvedDefaultStorePath = null;
}

export function extractClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;

  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  return "unknown";
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(normalizeEmail(email));
}

export function getDuplicateWindowHours(): number {
  const raw = Number(process.env.APPLICATION_DUPLICATE_WINDOW_HOURS);
  return Number.isFinite(raw) && raw > 0 ? raw : 24;
}

export function getRateLimitConfig() {
  const maxRaw = Number(process.env.APPLICATION_RATE_LIMIT_MAX);
  const winRaw = Number(process.env.APPLICATION_RATE_LIMIT_WINDOW_MS);
  return {
    maxRequests: Number.isFinite(maxRaw) && maxRaw > 0 ? Math.floor(maxRaw) : 5,
    windowMs: Number.isFinite(winRaw) && winRaw > 0 ? Math.floor(winRaw) : 60_000,
  };
}

export async function checkRateLimit(
  ip: string,
  now = Date.now()
): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
  return withStoreLock(async () => {
    const { maxRequests, windowMs } = getRateLimitConfig();
    const key = ip || "unknown";
    const recent = (rateLimitBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);

    if (recent.length >= maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      rateLimitBuckets.set(key, recent);
      return { allowed: false, retryAfterSeconds };
    }

    recent.push(now);
    rateLimitBuckets.set(key, recent);
    return { allowed: true };
  });
}

function inferContentType(filename: string, rawType?: string): string {
  if (rawType && rawType.trim()) return rawType.trim();
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (lower.endsWith(".doc")) return "application/msword";
  return "application/octet-stream";
}

function validateResumeBuffer(
  buffer: Buffer,
  filename: string,
  contentType: string
):
  | { ok: true; buffer: Buffer; filename: string; contentType: string; sha256: string }
  | { ok: false; message: string } {
  if (buffer.length === 0) {
    return { ok: false, message: "Please attach your resume (PDF, DOC, or DOCX)." };
  }

  if (buffer.length > MAX_RESUME_BYTES) {
    return { ok: false, message: "Resume must be 10 MB or smaller." };
  }

  const lowerName = filename.toLowerCase();
  if (!ALLOWED_RESUME_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
    return { ok: false, message: "Resume must be a PDF, DOC, or DOCX file." };
  }

  if (lowerName.endsWith(".pdf")) {
    const header = buffer.subarray(0, 5).toString("ascii");
    if (header !== "%PDF-") {
      return { ok: false, message: "The uploaded PDF file appears invalid or corrupted." };
    }
  } else if (lowerName.endsWith(".docx")) {
    // DOCX is a ZIP container starting with PK (0x50 0x4B)
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      return { ok: false, message: "The uploaded DOCX file appears invalid or corrupted." };
    }
  } else if (lowerName.endsWith(".doc")) {
    // Reject obvious Windows/DOS executables renamed to .doc
    if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
      return { ok: false, message: "The uploaded DOC file is not a valid document." };
    }
  }

  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  return { ok: true, buffer, filename, contentType, sha256 };
}

export async function validateAndHashResume(
  resume: unknown
): Promise<
  | { ok: true; buffer: Buffer; filename: string; contentType: string; sha256: string }
  | { ok: false; message: string }
> {
  if (!(resume instanceof File) || resume.size === 0) {
    return { ok: false, message: "Please attach your resume (PDF, DOC, or DOCX)." };
  }

  if (resume.size > MAX_RESUME_BYTES) {
    return { ok: false, message: "Resume must be 10 MB or smaller." };
  }

  const buffer = Buffer.from(await resume.arrayBuffer());
  const filename = resume.name || "resume.pdf";
  const contentType = inferContentType(filename, resume.type);
  return validateResumeBuffer(buffer, filename, contentType);
}

export async function validateResumeFromFormData(
  formData: FormData
): Promise<
  | { ok: true; buffer: Buffer; filename: string; contentType: string; sha256: string }
  | { ok: false; message: string }
> {
  const base64Raw = formData.get("resume_base64");
  if (typeof base64Raw === "string" && base64Raw.trim().length > 0) {
    const cleaned = base64Raw.trim().replace(/^data:[^;]+;base64,/i, "");
    const buffer = Buffer.from(cleaned, "base64");
    const nameRaw = formData.get("resume_name");
    const typeRaw = formData.get("resume_type");
    const filename =
      typeof nameRaw === "string" && nameRaw.trim() ? path.basename(nameRaw.trim()) : "resume.pdf";
    const contentType = inferContentType(
      filename,
      typeof typeRaw === "string" ? typeRaw : undefined
    );
    return validateResumeBuffer(buffer, filename, contentType);
  }

  return validateAndHashResume(formData.get("resume"));
}

export type ReservationResult =
  | { ok: true; reservationId: string }
  | { ok: false; status: number; code: "duplicate-job" | "duplicate-window"; message: string };

/**
 * Atomically checks for duplicate applications (same email + jobId, or same email
 * within the configured cooldown window) and reserves a pending slot before any
 * resume upload occurs.
 */
export async function reserveApplicationSlot({
  email,
  jobId,
  resumeHash,
  now = Date.now(),
  storePath,
  duplicateWindowHours,
}: {
  email: string;
  jobId: string;
  resumeHash: string;
  now?: number;
  storePath?: string;
  duplicateWindowHours?: number;
}): Promise<ReservationResult> {
  const normalized = normalizeEmail(email);
  const windowHours = duplicateWindowHours ?? getDuplicateWindowHours();
  const windowMs = windowHours * 60 * 60 * 1000;

  return withStoreLock(async () => {
    const filePath = storePath ?? (await getDefaultStorePath());
    const store = await readStore(filePath);

    // Clear stale pending reservations left behind by unexpected process crashes
    store.records = store.records.filter(
      (r) => r.status === "submitted" || now - r.createdAt < PENDING_STALE_MS
    );

    const sameJob = store.records.find(
      (r) => r.email === normalized && r.jobId === jobId
    );
    if (sameJob) {
      return {
        ok: false,
        status: 409,
        code: "duplicate-job",
        message: "You have already applied for this position with this email address.",
      };
    }

    const recentByEmail = store.records.find(
      (r) => r.email === normalized && now - r.createdAt < windowMs
    );
    if (recentByEmail) {
      const label =
        windowHours === 24
          ? "within the last 24 hours"
          : `within the last ${windowHours} hour${windowHours === 1 ? "" : "s"}`;
      return {
        ok: false,
        status: 409,
        code: "duplicate-window",
        message: `An application with this email address was already submitted ${label}. Please try again later.`,
      };
    }

    const reservationId = crypto.randomUUID();
    store.records.push({
      reservationId,
      email: normalized,
      jobId,
      resumeHash,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    });

    await writeStore(filePath, store);
    return { ok: true, reservationId };
  });
}

export async function confirmApplicationReservation(
  reservationId: string,
  applicationId?: string,
  storePath?: string
): Promise<void> {
  return withStoreLock(async () => {
    const filePath = storePath ?? (await getDefaultStorePath());
    const store = await readStore(filePath);
    const record = store.records.find((r) => r.reservationId === reservationId);
    if (!record) return;
    record.status = "submitted";
    record.applicationId = applicationId;
    record.updatedAt = Date.now();
    await writeStore(filePath, store);
  });
}

export async function releaseApplicationReservation(
  reservationId: string,
  storePath?: string
): Promise<void> {
  return withStoreLock(async () => {
    const filePath = storePath ?? (await getDefaultStorePath());
    const store = await readStore(filePath);
    const nextRecords = store.records.filter((r) => r.reservationId !== reservationId);
    if (nextRecords.length === store.records.length) return;
    store.records = nextRecords;
    await writeStore(filePath, store);
  });
}

export async function releaseReservationByApplicationId(
  applicationId: string,
  storePath?: string
): Promise<void> {
  return withStoreLock(async () => {
    const filePath = storePath ?? (await getDefaultStorePath());
    const store = await readStore(filePath);
    const nextRecords = store.records.filter((r) => r.applicationId !== applicationId);
    if (nextRecords.length === store.records.length) return;
    store.records = nextRecords;
    await writeStore(filePath, store);
  });
}
