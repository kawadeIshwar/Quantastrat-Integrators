import type { JobDetail, JobSummary } from "@/lib/jobs";

const DEFAULT_BASE_URL = "https://api.recruitment.alabty.com/api/public/v1";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PAGES = 20;

type PaginatedJobsResponse = {
  count?: number;
  next?: string | null;
  previous?: string | null;
  results?: JobSummary[];
};

function getConfig() {
  const baseUrl = (process.env.ALABTY_API_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const apiKey = process.env.ALABTY_API_KEY?.trim();
  return { baseUrl, apiKey };
}

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

async function alabtyFetch(path: string, init?: RequestInit & { next?: { revalidate?: number } }) {
  const { baseUrl, apiKey } = getConfig();
  if (!apiKey) {
    throw new Error("ALABTY_API_KEY is not configured.");
  }

  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Api-Key ${apiKey}`);

  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers,
  });
}

/**
 * Fetches all open, public jobs across paginated Alabty responses.
 * Always constructs HTTPS URLs directly rather than following `next` (which may use http://).
 */
export async function fetchOpenPublicJobs(): Promise<{ jobs: JobSummary[]; error: string | null }> {
  const { apiKey } = getConfig();
  if (!apiKey) {
    return { jobs: [], error: "Careers API is not configured." };
  }

  try {
    const collected: JobSummary[] = [];

    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await alabtyFetch(`/jobs/?page=${page}&page_size=100`, {
        next: { revalidate: 120 },
      });

      if (!res.ok) {
        return {
          jobs: collected,
          error: `Unable to load openings right now (status ${res.status}).`,
        };
      }

      const payload = (await res.json()) as PaginatedJobsResponse | JobSummary[];
      const items = Array.isArray(payload) ? payload : payload.results ?? [];
      collected.push(...items.filter((j) => j.status === "open" && j.is_public));

      if (Array.isArray(payload) || !payload.next || items.length === 0) {
        break;
      }
    }

    return { jobs: collected, error: null };
  } catch (err) {
    console.error("Failed to fetch Alabty jobs:", err);
    return {
      jobs: [],
      error: "Unable to connect to our recruitment portal right now. Please try again shortly.",
    };
  }
}

/** Fetches a single open, public job detail by UUID. Returns null if not found or closed. */
export async function fetchJobById(jobId: string): Promise<JobDetail | null> {
  if (!isValidUuid(jobId)) return null;

  const { apiKey } = getConfig();
  if (!apiKey) return null;

  try {
    const res = await alabtyFetch(`/jobs/${jobId}/`, {
      next: { revalidate: 120 },
    });
    if (!res.ok) return null;
    const job = (await res.json()) as JobDetail;
    if (job.status !== "open" || !job.is_public) return null;
    return job;
  } catch (err) {
    console.error(`Failed to fetch Alabty job ${jobId}:`, err);
    return null;
  }
}

/** Proxies a multipart application payload to Alabty's apply endpoint with exact Content-Length. */
export async function submitJobApplication(jobId: string, formData: FormData) {
  const encoded = new Response(formData);
  const bodyBytes = Buffer.from(await encoded.arrayBuffer());
  const contentType = encoded.headers.get("content-type");
  const headers: Record<string, string> = {
    "Content-Length": String(bodyBytes.length),
  };
  if (contentType) {
    headers["Content-Type"] = contentType;
  }

  const res = await alabtyFetch(`/jobs/${jobId}/applications/`, {
    method: "POST",
    headers,
    body: new Uint8Array(bodyBytes),
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/** Fetches the processing status of a previously submitted application. */
export async function fetchApplicationStatus(applicationId: string) {
  const res = await alabtyFetch(`/applications/${applicationId}/`, {
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

