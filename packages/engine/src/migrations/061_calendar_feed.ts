// The private link a calendar app subscribes to (M-316): one per person, a random token that only the server reads
// (like sessions it is not granted to motus_app, so no query made for a person can reach it). Resetting the link
// replaces the token, which stops the old one at once. tz_min is the person's time zone offset when the link was made:
// it decides which day a done session counts on when a plan is checked as done.
export default /* sql */ `
CREATE TABLE calendar_feeds (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  tz_min integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
`;
