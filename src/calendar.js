// src/calendar.js
// Pulls your calendar events (last N days through the next two weeks)
// and stores each as a signal.

const { google } = require("googleapis");

async function pullCalendar(auth, insertSignal, days = 30) {
  const cal = google.calendar({ version: "v3", auth });
  const now = Date.now();
  const timeMin = new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
  const timeMax = new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString();

  let inserted = 0;
  let found = 0;
  let pageToken;
  do {
    const resp = await cal.events.list({
      calendarId: "primary",
      timeMin,
      timeMax,
      singleEvents: true,
      orderBy: "startTime",
      maxResults: 2500,
      pageToken,
    });
    const items = resp.data.items || [];
    found += items.length;
    for (const ev of items) {
      const start = ev.start ? ev.start.dateTime || ev.start.date : null;
      const end = ev.end ? ev.end.dateTime || ev.end.date : null;
      const attendees = (ev.attendees || [])
        .map((a) => a.email)
        .filter(Boolean);
      inserted += insertSignal({
        source: "calendar",
        external_id: ev.id,
        thread_id: ev.recurringEventId || null,
        author: ev.organizer ? ev.organizer.email : "",
        participants: attendees,
        ts: start ? new Date(start).getTime() : null,
        title: ev.summary || "(no title)",
        body: ev.description || "",
        raw: {
          start,
          end,
          location: ev.location,
          status: ev.status,
          hangoutLink: ev.hangoutLink,
          htmlLink: ev.htmlLink,
        },
      });
    }
    pageToken = resp.data.nextPageToken;
  } while (pageToken);

  console.log(`Calendar: found ${found} events, stored ${inserted} new.`);
  return inserted;
}

module.exports = { pullCalendar };
