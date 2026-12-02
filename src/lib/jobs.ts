export type JobChoice = {
  value: string;
  label: string;
};

export type JobSalary = {
  hidden: boolean;
  min_lpa: number | null;
  max_lpa: number | null;
  variable_percent: number | null;
};

export type JobQuestion = {
  id: number;
  question: string;
  required: boolean;
  type: "short" | "single" | "multiple" | string;
  options?: string[] | null;
};

export type JobSummary = {
  id: string;
  title: string;
  status: "open" | "on_hold" | "closed" | string;
  is_public: boolean;
  locations: string[];
  work_mode: JobChoice | null;
  employment_type: JobChoice | null;
  experience_months_min: number | null;
  experience_months_max: number | null;
  freshers_allowed: boolean;
  salary: JobSalary;
  open_positions: number;
  posted_at: string;
  updated_at: string;
  alabty_url: string;
};

export type JobDetail = JobSummary & {
  description_html: string;
  skills: string[];
  qualifications: string[];
  about_company: string;
  screening_questions: JobQuestion[];
};

export type ApplicationStatusResponse = {
  id: string;
  job_id: string;
  status: "received" | "added" | "already_in_pipeline" | "failed" | string;
  status_label: string;
  created_at: string;
  updated_at: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatMonthsUnit(months: number): string {
  if (months < 12) {
    return `${months} mo${months === 1 ? "" : "s"}`;
  }
  const years = months / 12;
  return Number.isInteger(years) ? `${years}` : years.toFixed(1);
}

/** Formats experience range stored in months into a concise human-readable label. */
export function formatExperience(
  minMonths: number | null,
  maxMonths: number | null,
  freshersAllowed: boolean
): string {
  if (minMonths == null && maxMonths == null) {
    return freshersAllowed ? "Freshers Welcome" : "Experience Flexible";
  }
  const min = minMonths ?? 0;
  const max = maxMonths;

  if (min === 0 && max != null && max <= 12) {
    return freshersAllowed ? "0-1 year (Freshers)" : "0-1 year";
  }

  if (min >= 12 && max != null && max >= 12) {
    const minY = formatMonthsUnit(min);
    const maxY = formatMonthsUnit(max);
    return minY === maxY ? `${minY} yrs` : `${minY}-${maxY} yrs`;
  }

  if (max != null) {
    if (min === 0 && max >= 12) {
      return `0-${formatMonthsUnit(max)} yrs`;
    }
    return `${formatMonthsUnit(min)}-${formatMonthsUnit(max)}`;
  }

  return min >= 12 ? `${formatMonthsUnit(min)}+ yrs` : `${min}+ mos`;
}

/** Formats salary LPA values unless hidden by the recruiter. */
export function formatSalary(salary: JobSalary): string | null {
  if (!salary || salary.hidden) return null;
  const { min_lpa, max_lpa, variable_percent } = salary;
  if (min_lpa == null && max_lpa == null) return null;

  let base: string;
  if (min_lpa != null && max_lpa != null && min_lpa > 0) {
    base = min_lpa === max_lpa ? `${min_lpa} LPA` : `${min_lpa}-${max_lpa} LPA`;
  } else if (max_lpa != null && max_lpa > 0) {
    base = `Up to ${max_lpa} LPA`;
  } else if (min_lpa != null && min_lpa > 0) {
    base = `${min_lpa}+ LPA`;
  } else {
    return null;
  }

  return variable_percent ? `${base} (+${variable_percent}% var.)` : base;
}

/** Joins location strings with clean fallback. */
export function formatLocations(locations: string[]): string {
  const cleaned = locations.map((l) => l.trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned.join(" • ") : "India";
}

/** Formats an ISO timestamp into a deterministic UTC date string to avoid SSR hydration drift. */
export function formatPostedDate(dateStr: string): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Strips potentially unsafe tags and attributes from job description HTML. */
export function sanitizeDescriptionHtml(html: string): string {
  if (!html) return "";
  return html
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, "")
    .replace(/<(iframe|object|embed|form|input|button)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<(iframe|object|embed|input)[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "");
}
