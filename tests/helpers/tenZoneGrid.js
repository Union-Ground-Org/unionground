// The ten zones of the release test grid (#9446;
// docs/contracts/time-zones-per-group.md). Each part that reads a group's
// clock adds its rows to tests/ten-zone-grid.test.jsx with these instants.
//
// The midnights are written by hand from each zone's published offsets, never
// worked out by the code under test: [the day, the instant it begins]. For a
// zone with daylight time the first of each pair is the day of a change and
// the second the day after it, so the two are 23, 25 or (Lord Howe) 23.5 and
// 24.5 hours apart. A zone without it has the New York change days instead.
export const TEN_ZONES = Object.freeze({
  "America/Los_Angeles": [["2027-03-14", "2027-03-14T08:00:00Z"], ["2027-03-15", "2027-03-15T07:00:00Z"], ["2027-11-07", "2027-11-07T07:00:00Z"], ["2027-11-08", "2027-11-08T08:00:00Z"]],
  "America/Phoenix": [["2027-03-14", "2027-03-14T07:00:00Z"], ["2027-03-15", "2027-03-15T07:00:00Z"], ["2027-11-07", "2027-11-07T07:00:00Z"], ["2027-11-08", "2027-11-08T07:00:00Z"]],
  "America/New_York": [["2027-03-14", "2027-03-14T05:00:00Z"], ["2027-03-15", "2027-03-15T04:00:00Z"], ["2027-11-07", "2027-11-07T04:00:00Z"], ["2027-11-08", "2027-11-08T05:00:00Z"]],
  "Europe/Berlin": [["2027-03-28", "2027-03-27T23:00:00Z"], ["2027-03-29", "2027-03-28T22:00:00Z"], ["2027-10-31", "2027-10-30T22:00:00Z"], ["2027-11-01", "2027-10-31T23:00:00Z"]],
  "Asia/Kolkata": [["2027-03-14", "2027-03-13T18:30:00Z"], ["2027-03-15", "2027-03-14T18:30:00Z"], ["2027-11-07", "2027-11-06T18:30:00Z"], ["2027-11-08", "2027-11-07T18:30:00Z"]],
  "Asia/Kathmandu": [["2027-03-14", "2027-03-13T18:15:00Z"], ["2027-03-15", "2027-03-14T18:15:00Z"], ["2027-11-07", "2027-11-06T18:15:00Z"], ["2027-11-08", "2027-11-07T18:15:00Z"]],
  "Asia/Tokyo": [["2027-03-14", "2027-03-13T15:00:00Z"], ["2027-03-15", "2027-03-14T15:00:00Z"], ["2027-11-07", "2027-11-06T15:00:00Z"], ["2027-11-08", "2027-11-07T15:00:00Z"]],
  "Australia/Sydney": [["2027-04-04", "2027-04-03T13:00:00Z"], ["2027-04-05", "2027-04-04T14:00:00Z"], ["2027-10-03", "2027-10-02T14:00:00Z"], ["2027-10-04", "2027-10-03T13:00:00Z"]],
  "Australia/Lord_Howe": [["2027-04-04", "2027-04-03T13:00:00Z"], ["2027-04-05", "2027-04-04T13:30:00Z"], ["2027-10-03", "2027-10-02T13:30:00Z"], ["2027-10-04", "2027-10-03T13:00:00Z"]],
  "Pacific/Chatham": [["2027-04-04", "2027-04-03T10:15:00Z"], ["2027-04-05", "2027-04-04T11:15:00Z"], ["2027-09-26", "2027-09-25T11:15:00Z"], ["2027-09-27", "2027-09-26T10:15:00Z"]],
});

// Every midnight of the grid: the zone, the day that begins, the last second
// before it and its first instant.
export const ZONE_MIDNIGHTS = Object.entries(TEN_ZONES).flatMap(([zone, days]) => days.map(([day, begins]) => ({
  zone, day, before: new Date(Date.parse(begins) - 1000), at: new Date(begins),
})));
