/* Fills the Upcoming Events page from /api/shows.
   Times arrive as Eastern clock times, so they are formatted as UTC here
   to show the same local show time to every visitor. */
(function () {
  "use strict";
  var comingUp = document.getElementById("coming-up");
  var full = document.getElementById("calendar-list");
  if (!comingUp || !full) return;

  function fmt(ms, options) {
    options.timeZone = "UTC";
    return new Intl.DateTimeFormat("en-US", options).format(new Date(ms));
  }
  function node(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function timeText(show) {
    if (show.allDay) return "";
    var t = { hour: "numeric", minute: "2-digit" };
    var text = fmt(show.start, t);
    if (show.end > show.start) text += " – " + fmt(show.end, t);
    return text;
  }
  function item(show) {
    var li = node("li", "event-item");
    var date = node("div", "event-date");
    date.appendChild(node("span", "", fmt(show.start, { month: "short" })));
    date.appendChild(node("strong", "", fmt(show.start, { day: "numeric" })));
    date.appendChild(node("span", "", fmt(show.start, { weekday: "short" })));
    var details = node("div", "event-details");
    details.appendChild(node("h3", "", show.title));
    var time = timeText(show);
    if (time) details.appendChild(node("p", "", time));
    if (show.location) {
      var place = node("p");
      var map = node("a", "", show.location);
      map.href = "https://maps.apple.com/?q=" + encodeURIComponent(show.location);
      map.target = "_blank";
      map.rel = "noopener";
      place.appendChild(map);
      details.appendChild(place);
    }
    li.appendChild(date);
    li.appendChild(details);
    return li;
  }
  function note(text) {
    var li = node("li", "event-item event-item--note");
    li.appendChild(node("p", "", text));
    return li;
  }
  function message(text) {
    comingUp.replaceChildren(note(text));
    var list = node("ul", "event-list");
    list.appendChild(note(text));
    full.replaceChildren(list);
  }

  fetch("/api/shows")
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (data) {
      var shows = data.shows;
      if (!shows.length) { message("No public shows on the calendar yet. Check back soon!"); return; }

      /* Coming Up: the next three different shows (a repeating show counts once) */
      var seen = {};
      comingUp.replaceChildren.apply(comingUp, shows.filter(function (s) {
        var key = "k:" + s.title.toLowerCase();
        if (seen[key]) return false;
        return (seen[key] = true);
      }).slice(0, 3).map(item));

      /* Everything, by month */
      full.replaceChildren();
      var month = "", list = null;
      shows.forEach(function (s) {
        var name = fmt(s.start, { month: "long", year: "numeric" });
        if (name !== month) {
          month = name;
          full.appendChild(node("h3", "month-title", name));
          list = full.appendChild(node("ul", "event-list"));
        }
        list.appendChild(item(s));
      });
    })
    .catch(function (err) {
      console.error("Could not load shows:", err);
      message("The calendar isn't loading right now. Please try again soon, or call (727) 259-4664.");
    });
})();
