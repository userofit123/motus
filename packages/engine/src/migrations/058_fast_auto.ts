// Fasting on a schedule (M-301 round 2): a fast the schedule logged by itself ("auto-start and auto-end", Fasting →
// Schedule) is marked, so only those are ended at the scheduled end; a fast the person started is never cut short.
export default /* sql */ `
ALTER TABLE fasts ADD COLUMN auto boolean NOT NULL DEFAULT false;
`;
