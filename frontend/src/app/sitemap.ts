import type { MetadataRoute } from "next";
import { CASE_LANDINGS } from "@/lib/caseLandings";
import { PAGE_UPDATED } from "@/lib/seo";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000/api/v1";

async function fetchCourseIds(): Promise<number[]> {
  try {
    const res = await fetch(`${API_BASE_URL}/courses`, { next: { revalidate: 3600 } });
    if (!res.ok) return [];
    const courses: { id: number }[] = await res.json();
    return courses.map((c) => c.id);
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // 페이지별 마지막 수정일(lastmod) — 서치어드바이저·AI 검색이 최신성 판단에 쓴다.
  const withDate = (path: string, rest: Omit<MetadataRoute.Sitemap[number], "url">) => ({
    url: `${SITE_URL}${path}`,
    ...(PAGE_UPDATED[path] ? { lastModified: PAGE_UPDATED[path] } : {}),
    ...rest,
  });
  const staticRoutes: MetadataRoute.Sitemap = [
    withDate("/", { changeFrequency: "weekly", priority: 1 }),
    withDate("/courses", { changeFrequency: "weekly", priority: 0.9 }),
    withDate("/counseling", { changeFrequency: "monthly", priority: 0.9 }),
    withDate("/sentencing", { changeFrequency: "monthly", priority: 0.8 }),
    withDate("/sentencing-certificate", { changeFrequency: "monthly", priority: 0.9 }),
    withDate("/detention", { changeFrequency: "monthly", priority: 0.7 }),
    withDate("/community", { changeFrequency: "weekly", priority: 0.7 }),
    withDate("/guide", { changeFrequency: "monthly", priority: 0.5 }),
    withDate("/terms", { changeFrequency: "yearly", priority: 0.2 }),
    withDate("/privacy", { changeFrequency: "yearly", priority: 0.2 }),
  ];

  const courseIds = await fetchCourseIds();
  const courseRoutes: MetadataRoute.Sitemap = courseIds.map((id) => ({
    url: `${SITE_URL}/courses/${id}`,
    lastModified: PAGE_UPDATED["/courses/[id]"],
    changeFrequency: "monthly",
    priority: 0.8,
  }));

  const landingRoutes: MetadataRoute.Sitemap = CASE_LANDINGS.map((c) => ({
    url: `${SITE_URL}/education/${c.slug}`,
    lastModified: PAGE_UPDATED["/education"],
    changeFrequency: "monthly",
    priority: 0.9,
  }));

  return [...staticRoutes, ...landingRoutes, ...courseRoutes];
}
