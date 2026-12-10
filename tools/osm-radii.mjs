// How far out the map reaches, in metres from the start point. You can walk about 1 km and fly
// about 1.4 km out; the data reaches further, so that wherever you are, the detail around you
// (built as you move, see src/world.js) has its map: painted facades 620 m out, roads 790 m out.
export const R = {
  buildings: 2300, // buildings, entrances, fences, shops, street furniture
  ground: 2600, // roads, paths, land use, street lamps, crossings, stops
  trees: 2300,
  rails: 3800, // tram and railway tracks: the trams turn round far out
  far: 4500, // high-rises on the horizon, as plain blocks
  routes: 4000, // tram lines that pass through
};
