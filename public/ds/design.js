// /design/: the ten pieces side by side.
import { scene, floorC, light, mount, load, piece, put, frame, onFrame, project, T } from './stage.js';
const el = document.querySelector('.pieces'), names = ['hat', 'chip', 'card', 'magnifier', 'house', 'crown', 'pawn', 'die', 'tree', 'moon'];
const wide = el.clientWidth > 700, cols = wide ? 5 : 2, gap = 3.1, canvas = el.querySelector('canvas');
el.style.aspectRatio = wide ? '2 / 1' : '1 / 2'; floorC.set('#ffc21a'); light.ext = 12;
try {
  mount(canvas); await load(names);
  names.forEach((n, i) => {
    const x = (i % cols - (cols - 1) / 2) * gap, z = (Math.floor(i / cols) - (names.length / cols - 1) / 2) * 3.7;
    const g = put(piece(n), x, { magnifier: .13, moon: .85, card: .03 }[n] || 0, z, { hat: .6, house: .45, die: .4, magnifier: -.5, card: .2 }[n] || 0, { hat: .8, chip: 1.6, card: 1.5, tree: 1.5, pawn: 1.3, die: 1.2, house: 1.15, moon: 1.15 }[n] || 1);
    scene.add(g);
    const tag = Object.assign(document.createElement('span'), { className: 'tag', textContent: n }), at = new T.Vector3(x, 0, z + 1.65);
    el.append(tag); onFrame.push(() => { const [a, b] = project(at); tag.style.transform = `translate(${a}px, ${b}px) translate(-50%, -50%)`; });
  });
  const h = names.length / cols * 1.85; frame({ el, box: [[-cols * gap / 2, 0, -h], [cols * gap / 2, .9, h + .2]], dir: [0, 1.1, 1] });
} catch (e) { console.warn(e.message); canvas.remove(); el.textContent = 'No 3D in this browser, or only a slow one: add ?3d to the address to draw it anyway.'; }
