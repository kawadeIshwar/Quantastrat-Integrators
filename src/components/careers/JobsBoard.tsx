"use client";

import { useMemo, useState, useRef, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  Search,
  MapPin,
  Clock,
  Briefcase,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Building2,
  Timer,
  UserCheck,
  FileText,
  Upload,
  Laptop,
  IndianRupee,
  AlertCircle,
  Calendar,
} from "lucide-react";
import {
  formatExperience,
  formatLocations,
  formatPostedDate,
  formatSalary,
  type JobSummary,
} from "@/lib/jobs";

const PER_PAGE = 9;

const EXPERIENCE_BUCKETS = [
  "All Experience",
  "Freshers / 0-1 yr",
  "1-3 years",
  "3-5 years",
  "5-8 years",
  "8+ years",
] as const;

const POPULAR_SEARCHES = [
  "Production Engineer",
  "Design Engineer",
  "Mechanical",
  "Quality",
  "Account",
  "HR",
];

function matchesExperienceBucket(job: JobSummary, bucket: string): boolean {
  if (bucket === "All Experience") return true;
  const min = job.experience_months_min ?? 0;
  const max = job.experience_months_max ?? 360;

  switch (bucket) {
    case "Freshers / 0-1 yr":
      return job.freshers_allowed || min <= 12;
    case "1-3 years":
      return max >= 12 && min <= 36;
    case "3-5 years":
      return max >= 36 && min <= 60;
    case "5-8 years":
      return max >= 60 && min <= 96;
    case "8+ years":
      return max >= 96;
    default:
      return true;
  }
}

function buildLocationOptions(jobs: JobSummary[]): string[] {
  const cities = new Set<string>();
  for (const job of jobs) {
    for (const raw of job.locations) {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      const parts = cleaned.split(",").map((p) => p.trim()).filter(Boolean);
      const primary = parts.length > 1 ? parts[parts.length - 1] : parts[0];
      if (primary) cities.add(primary);
    }
  }
  return ["All Locations", ...Array.from(cities).sort((a, b) => a.localeCompare(b))];
}

function getPaginationRange(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | "ellipsis"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) pages.push("ellipsis");
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < total - 1) pages.push("ellipsis");
  pages.push(total);
  return pages;
}

/* ─── Dropdown component ─── */
type DropdownProps = {
  icon: React.ReactNode;
  label: string;
  value: string;
  options: readonly string[];
  onChange: (v: string) => void;
};

function FilterDropdown({ icon, label, value, options, onChange }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  return (
    <div ref={ref} className="relative flex-1 min-w-[160px]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`w-full flex items-center gap-2.5 rounded-xl border bg-white px-4 py-3 text-left transition-all duration-200 ${
          open
            ? "border-brand-orange shadow-md"
            : "border-gray-200 hover:border-gray-300 shadow-sm"
        }`}
      >
        <span className="text-gray-400 flex-shrink-0">{icon}</span>
        <span className="flex-1 min-w-0">
          <span className="block text-xs font-semibold text-gray-800 leading-tight">{label}</span>
          <span className="block text-[11px] text-gray-400 leading-tight truncate">{value}</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-gray-400 flex-shrink-0 transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div className="absolute left-0 top-[calc(100%+6px)] z-50 w-full min-w-[200px] max-h-60 overflow-y-auto rounded-xl border border-gray-200 bg-white py-1 shadow-lg animate-in fade-in slide-in-from-top-2">
          {options.map((opt) => (
            <button
              type="button"
              key={opt}
              onClick={() => {
                onChange(opt);
                setOpen(false);
              }}
              className={`w-full px-4 py-2.5 text-left text-sm transition-colors ${
                value === opt
                  ? "bg-brand-orange/10 text-brand-orange font-medium"
                  : "text-gray-600 hover:bg-gray-50"
              }`}
            >
              {opt}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ─── Main board ─── */
export default function JobsBoard({
  jobs,
  error,
}: {
  jobs: JobSummary[];
  error?: string | null;
}) {
  const [q, setQ] = useState("");
  const [position, setPosition] = useState("All Positions");
  const [loc, setLoc] = useState("All Locations");
  const [exp, setExp] = useState("All Experience");
  const [workMode, setWorkMode] = useState("All Work Modes");
  const [empType, setEmpType] = useState("All Types");
  const [page, setPage] = useState(1);

  const resetPage = useCallback(() => setPage(1), []);

  const positions = useMemo(
    () => [
      "All Positions",
      ...Array.from(new Set(jobs.map((j) => j.title.trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b)
      ),
    ],
    [jobs]
  );

  const locations = useMemo(() => buildLocationOptions(jobs), [jobs]);

  const workModes = useMemo(
    () => [
      "All Work Modes",
      ...Array.from(
        new Set(jobs.map((j) => j.work_mode?.label).filter((v): v is string => Boolean(v)))
      ).sort((a, b) => a.localeCompare(b)),
    ],
    [jobs]
  );

  const employmentTypes = useMemo(
    () => [
      "All Types",
      ...Array.from(
        new Set(jobs.map((j) => j.employment_type?.label).filter((v): v is string => Boolean(v)))
      ).sort((a, b) => a.localeCompare(b)),
    ],
    [jobs]
  );

  const filtered = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return jobs.filter((j) => {
      const matchQ =
        !ql ||
        j.title.toLowerCase().includes(ql) ||
        j.locations.some((l) => l.toLowerCase().includes(ql)) ||
        (j.work_mode?.label.toLowerCase().includes(ql) ?? false) ||
        (j.employment_type?.label.toLowerCase().includes(ql) ?? false);
      const matchPosition = position === "All Positions" || j.title.trim() === position;
      const matchLoc =
        loc === "All Locations" ||
        j.locations.some((l) => l.toLowerCase().includes(loc.toLowerCase()));
      const matchExp = matchesExperienceBucket(j, exp);
      const matchMode =
        workMode === "All Work Modes" || j.work_mode?.label === workMode;
      const matchType =
        empType === "All Types" || j.employment_type?.label === empType;
      return matchQ && matchPosition && matchLoc && matchExp && matchMode && matchType;
    });
  }, [jobs, q, position, loc, exp, workMode, empType]);

  const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const current = Math.min(page, pages);
  const slice = filtered.slice((current - 1) * PER_PAGE, current * PER_PAGE);
  const pageNumbers = useMemo(() => getPaginationRange(current, pages), [current, pages]);

  const clearAllFilters = () => {
    setQ("");
    setPosition("All Positions");
    setLoc("All Locations");
    setExp("All Experience");
    setWorkMode("All Work Modes");
    setEmpType("All Types");
    resetPage();
  };

  const hasActiveFilters =
    position !== "All Positions" ||
    loc !== "All Locations" ||
    exp !== "All Experience" ||
    workMode !== "All Work Modes" ||
    empType !== "All Types" ||
    Boolean(q);

  const handlePopularSearch = (term: string) => {
    setQ(term);
    setPage(1);
  };

  return (
    <section className="relative pt-[45px] pb-20">
      <div className="container-x">
        {/* ── Search panel ── */}
        <div className="mx-auto max-w-7xl">
          <div className="h-1 rounded-t-2xl bg-gradient-to-r from-brand-orange to-brand-deep" />

          <div className="rounded-b-2xl border border-t-0 border-gray-200/80 bg-white px-6 py-6 shadow-lg md:px-8 md:py-8">
            {/* Search input + button */}
            <div className="flex items-center gap-3">
              <div className="flex flex-1 items-center gap-3 rounded-xl border border-gray-200 bg-gray-50/60 px-4 py-3 transition-all focus-within:border-brand-orange focus-within:bg-white focus-within:shadow-sm">
                <Search className="h-5 w-5 text-gray-400 flex-shrink-0" />
                <input
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    resetPage();
                  }}
                  placeholder="Search by job title, location or work mode"
                  className="w-full bg-transparent text-sm text-gray-800 placeholder:text-gray-400 focus:outline-none"
                  aria-label="Search jobs"
                />
                {q && (
                  <button
                    type="button"
                    onClick={() => {
                      setQ("");
                      resetPage();
                    }}
                    className="text-xs font-medium text-gray-400 hover:text-brand-orange whitespace-nowrap"
                  >
                    Clear
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={resetPage}
                className="flex-shrink-0 rounded-xl bg-brand-orange px-6 py-3.5 text-sm font-semibold text-white shadow-md transition-all duration-200 hover:bg-brand-deep hover:shadow-lg hover:scale-[1.02] active:scale-[0.98]"
              >
                Search Jobs
              </button>
            </div>

            {/* Filter dropdowns */}
            <div className="mt-5 flex flex-wrap gap-3">
              <FilterDropdown
                icon={<UserCheck className="h-4 w-4" />}
                label="Position"
                value={position}
                options={positions}
                onChange={(v) => { setPosition(v); resetPage(); }}
              />
              <FilterDropdown
                icon={<MapPin className="h-4 w-4" />}
                label="Location"
                value={loc}
                options={locations}
                onChange={(v) => { setLoc(v); resetPage(); }}
              />
              <FilterDropdown
                icon={<Timer className="h-4 w-4" />}
                label="Experience"
                value={exp}
                options={EXPERIENCE_BUCKETS}
                onChange={(v) => { setExp(v); resetPage(); }}
              />
              <FilterDropdown
                icon={<Laptop className="h-4 w-4" />}
                label="Work Mode"
                value={workMode}
                options={workModes}
                onChange={(v) => { setWorkMode(v); resetPage(); }}
              />
              <FilterDropdown
                icon={<Building2 className="h-4 w-4" />}
                label="Employment Type"
                value={empType}
                options={employmentTypes}
                onChange={(v) => { setEmpType(v); resetPage(); }}
              />
            </div>

            {/* Popular Searches */}
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-gray-700 mr-1">
                Popular Searches:
              </span>
              {POPULAR_SEARCHES.map((term) => (
                <button
                  type="button"
                  key={term}
                  onClick={() => handlePopularSearch(term)}
                  className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-600 transition-all duration-200 hover:border-brand-orange/40 hover:text-brand-orange hover:bg-brand-orange/5"
                >
                  {term}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* API error notice */}
        {error && jobs.length === 0 && (
          <div className="mx-auto mt-8 max-w-7xl flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800">
            <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">Live openings are temporarily unavailable</p>
              <p className="mt-1 text-amber-700">{error}</p>
            </div>
          </div>
        )}

        {/* Results count */}
        <div className="mx-auto mt-8 max-w-7xl flex items-center justify-between">
          <span className="text-sm font-medium text-gray-500">
            {filtered.length} role{filtered.length === 1 ? "" : "s"} found
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="text-xs font-medium text-brand-orange hover:underline"
            >
              Clear all filters
            </button>
          )}
        </div>

        {/* Job grid */}
        {slice.length > 0 && (
          <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {slice.map((j) => (
              <JobCard key={j.id} job={j} />
            ))}
          </div>
        )}

        {/* Don't see the right opportunity? banner */}
        {filtered.length > 0 && (
          <div className="mx-auto mt-8 max-w-7xl">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 rounded-2xl border border-orange-100/80 bg-white px-6 py-5 shadow-sm transition-all duration-300 hover:shadow-md hover:border-brand-orange/30">
              <div className="flex items-center gap-4">
                <div className="flex-shrink-0 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-orange/10">
                  <FileText className="h-6 w-6 text-brand-orange" />
                </div>
                <div>
                  <p className="font-semibold text-brand-ink text-sm leading-tight">
                    Don&apos;t see the right opportunity?
                  </p>
                  <p className="mt-0.5 text-xs text-gray-500 leading-relaxed max-w-xs">
                    Submit your resume and we&apos;ll consider your profile for upcoming opportunities that match your experience.
                  </p>
                </div>
              </div>
              <a
                href="mailto:careers@quantastrat.com?subject=Resume%20Submission"
                className="flex-shrink-0 inline-flex items-center gap-2 rounded-xl border-2 border-brand-orange bg-white px-5 py-2.5 text-sm font-semibold text-brand-orange transition-all duration-200 hover:bg-brand-orange hover:text-white hover:shadow-md active:scale-[0.98]"
              >
                <Upload className="h-4 w-4" />
                Submit Resume
              </a>
            </div>
          </div>
        )}

        {/* Empty state */}
        {filtered.length === 0 && !error && (
          <div className="mt-12 rounded-3xl border border-orange-100/60 bg-white p-14 text-center shadow-card">
            <div className="mx-auto mb-4 inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-orange/10">
              <Search className="h-7 w-7 text-brand-orange" />
            </div>
            <h3 className="font-display text-2xl font-bold text-brand-ink">No matching roles</h3>
            <p className="mt-2 text-gray-500">Try clearing filters or contact us — new roles open every week.</p>
            <button
              type="button"
              onClick={clearAllFilters}
              className="btn-primary mt-6"
            >
              Clear all filters
            </button>
          </div>
        )}

        {/* Pagination */}
        {pages > 1 && (
          <div className="mt-12 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setPage(Math.max(1, current - 1))}
              disabled={current === 1}
              aria-label="Previous page"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-orange-100/60 bg-white text-gray-500 transition-all hover:border-brand-orange hover:text-brand-orange disabled:opacity-40 disabled:hover:border-orange-100/60 disabled:hover:text-gray-500"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            {pageNumbers.map((item, idx) =>
              item === "ellipsis" ? (
                <span key={`ellipsis-${idx}`} className="px-1 text-sm text-gray-400">
                  …
                </span>
              ) : (
                <button
                  type="button"
                  key={item}
                  onClick={() => setPage(item)}
                  className={`h-10 w-10 rounded-xl text-sm font-medium transition-all duration-200 ${
                    item === current
                      ? "bg-gradient-to-br from-brand-orange to-brand-deep text-white shadow-glow-sm"
                      : "border border-orange-100/60 bg-white text-gray-600 hover:border-brand-orange hover:text-brand-orange"
                  }`}
                >
                  {item}
                </button>
              )
            )}
            <button
              type="button"
              onClick={() => setPage(Math.min(pages, current + 1))}
              disabled={current === pages}
              aria-label="Next page"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-orange-100/60 bg-white text-gray-500 transition-all hover:border-brand-orange hover:text-brand-orange disabled:opacity-40 disabled:hover:border-orange-100/60 disabled:hover:text-gray-500"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function JobCard({ job }: { job: JobSummary }) {
  const badgeLabel = job.work_mode?.label || job.employment_type?.label || "Open Role";
  const locationText = formatLocations(job.locations);
  const experienceText = formatExperience(
    job.experience_months_min,
    job.experience_months_max,
    job.freshers_allowed
  );
  const salaryText = formatSalary(job.salary);
  const postedText = formatPostedDate(job.posted_at);

  return (
    <Link
      href={`/careers/${job.id}`}
      className="group relative flex h-full flex-col overflow-hidden rounded-3xl border border-orange-100/60 bg-white shadow-card transition-all duration-300 hover:-translate-y-1.5 hover:shadow-card-hover"
    >
      {/* Top gradient accent */}
      <div className="h-1 bg-gradient-to-r from-brand-orange to-brand-deep opacity-0 transition-opacity duration-300 group-hover:opacity-100" />

      <div className="flex flex-1 flex-col p-7">
        <div className="flex items-start justify-between gap-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-brand-orange/20 bg-brand-orange/5 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-brand-orange">
            <span className="h-1.5 w-1.5 rounded-full bg-brand-orange" /> {badgeLabel}
          </div>
          <div className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-gray-50 transition-colors group-hover:bg-brand-orange/10">
            <ArrowUpRight className="h-4 w-4 text-gray-400 transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand-orange" />
          </div>
        </div>

        <h3 className="mt-4 font-display text-lg font-semibold text-brand-ink transition-colors group-hover:text-brand-orange line-clamp-2">
          {job.title}
        </h3>

        <div className="mt-auto pt-5">
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-gray-600">
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-brand-orange flex-shrink-0" />
              <span className="line-clamp-1">{locationText}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-brand-orange flex-shrink-0" />
              {experienceText}
            </span>
            {job.employment_type && (
              <span className="inline-flex items-center gap-1.5">
                <Briefcase className="h-3.5 w-3.5 text-brand-orange flex-shrink-0" />
                {job.employment_type.label}
              </span>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-1.5">
            {salaryText && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-orange-100/60 bg-brand-cream px-2.5 py-1 text-[11px] font-medium text-gray-700">
                <IndianRupee className="h-3 w-3 text-brand-orange" />
                {salaryText}
              </span>
            )}
            {job.open_positions > 0 && (
              <span className="rounded-lg border border-orange-100/60 bg-brand-cream px-2.5 py-1 text-[11px] font-medium text-gray-600">
                {job.open_positions} {job.open_positions === 1 ? "opening" : "openings"}
              </span>
            )}
            {job.freshers_allowed && (
              <span className="rounded-lg border border-emerald-200/70 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700">
                Freshers welcome
              </span>
            )}
            {postedText && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-gray-100 bg-gray-50 px-2.5 py-1 text-[11px] text-gray-500">
                <Calendar className="h-3 w-3 text-gray-400" />
                {postedText}
              </span>
            )}
          </div>
        </div>
      </div>
    </Link>
  );
}
