// The games, in the order the site shows them. `key` is the name's translation (site.<key>),
// `desc` the one-line text on the home page (hub.desc.<desc>); both live in public/i18n.js, and
// the English here is what search engines and visitors without scripts see.
export const GAMES = [
  { id: 'mafia', key: 'mafia', name: 'Mafia', players: '4–12', desc: 'mafia', text: 'Find the mafia hiding among you. The site narrates the nights.' },
  { id: 'poker', key: 'poker', name: 'Poker', players: '2–9', desc: 'poker', text: "Texas hold'em for free chips. Every deck can be checked." },
  { id: 'spy', key: 'spyfall', name: 'Find the spy', players: '3–12', desc: 'spy', text: 'Everyone knows the place except the spy. Ask, bluff and vote.' },
  { id: 'tycoon', key: 'monopoly', name: 'Tycoon', players: '2–8', desc: 'mono', text: 'Buy streets, build and trade until one of you owns the town.' },
  { id: 'kingdoms', key: 'citadels', name: 'Kingdoms', players: '3–8', desc: 'cit', text: 'Pick a secret character each round and build the finest city.' },
];

// What a game's welcome screen and lobby stand on; the same colours are --floor in public/ds/ds.css.
export const FLOORS = { mafia: '#5f5cf0', poker: '#1fb877', spy: '#f79ec5', tycoon: '#f7c43a', kingdoms: '#6fc9f7' };
// The design system's letters: Latin for everyone, Cyrillic for pages in Russian.
export const FONTS = ['dela-gothic-one-latin-400', 'golos-text-latin-wght', 'dela-gothic-one-cyrillic-400', 'golos-text-cyrillic-wght'].map(f => `/ds/fonts/${f}-normal.woff2`);
// What a page's 3D needs, asked for in one go, so it doesn't wait for one file after another. The pieces
// are those of PIECES in public/ds/games.js, plus the players' pawn.
const PIECES = { mafia: ['hat'], poker: ['chip', 'card'], spy: ['magnifier'], tycoon: ['house', 'tree'], kingdoms: ['crown'] };
export const early = id => ({
  modules: ['stage.js', 'games.js', 'three/three.module.min.js', 'three/loaders/GLTFLoader.js', 'three/utils/BufferGeometryUtils.js', 'three/environments/RoomEnvironment.js'].map(f => `/ds/${f}`),
  pieces: [...PIECES[id], 'pawn'].map(p => `/ds/pieces/${p}.glb`),
});
