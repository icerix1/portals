// Which look the game wears. The toy shop is the game's look; `?classic` in
// the address brings back the old neon arena.
export const TOY = !new URLSearchParams(location.search).has('classic');
