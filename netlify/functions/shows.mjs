// Serves Mr. Brad's upcoming public shows from his iCloud calendar.
//   /api/shows   the list used by the Upcoming Events page
//   /shows.ics   the feed behind the Subscribe button
// The calendar's own link is in Netlify's SHOWS_CALENDAR_URL setting. Keep it
// out of this code: that calendar also holds private jobs.
import { upcomingShows, toIcs } from "../lib/calendar.mjs";

export default async (req) => {
  try {
    const link = Netlify.env.get("SHOWS_CALENDAR_URL");
    if (!link) throw new Error("SHOWS_CALENDAR_URL is not set");
    const res = await fetch(link.replace(/^webcal:/, "https:"), { signal: AbortSignal.timeout(10000) });
    const text = await res.text();
    if (!res.ok || !text.includes("BEGIN:VCALENDAR")) throw new Error("Calendar feed returned " + res.status);
    const shows = upcomingShows(text);
    const headers = {
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Netlify-CDN-Cache-Control": "public, s-maxage=600, stale-while-revalidate=600"
    };
    if (new URL(req.url).pathname.endsWith(".ics")) {
      return new Response(toIcs(shows), { headers: { ...headers, "Content-Type": "text/calendar; charset=utf-8" } });
    }
    return Response.json({ shows }, { headers });
  } catch (error) {
    console.error("Could not load shows:", error.message);
    return Response.json({ error: "Calendar unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
};

export const config = { path: ["/api/shows", "/shows.ics"] };
