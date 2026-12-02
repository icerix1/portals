// Which look the game wears.
//   station - the game's look: a bright orbital station.
//   classic - the old neon arena, behind `?classic` in the address.
//   toy     - an abandoned toy shop experiment, behind `?toy`.
const q = new URLSearchParams(location.search);
export const TOY = q.has('toy');
export const CLASSIC = q.has('classic');
export const STATION = !TOY && !CLASSIC;
