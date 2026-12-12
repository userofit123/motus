// How a fast felt (M-301 round 2): hunger and energy from 1 (low) to 5 (high) and a short note, asked when a fast ends
// and changed later on its page. All optional: null when not given.
export default /* sql */ `
ALTER TABLE fasts ADD COLUMN hunger smallint CHECK (hunger BETWEEN 1 AND 5);
ALTER TABLE fasts ADD COLUMN energy smallint CHECK (energy BETWEEN 1 AND 5);
ALTER TABLE fasts ADD COLUMN note text CHECK (char_length(note) <= 1000);
`;
