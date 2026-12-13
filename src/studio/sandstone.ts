import type { Camera } from './optics';

// A shared silhouette for the scene, the beam tracer and projected artwork.
// The central gap looks through to the distant city and the front range.
const rim = [
  [-0.6, 0.32],
  [-0.34, 0.14],
  [-0.2, -0.24],
  [-0.17, -0.32],
  [-0.15, -0.31],
  [-0.12, -0.28],
  [-0.11, -0.19],
  [-0.084, -0.22],
  [-0.065, -0.27],
  [-0.039, -0.265],
  [-0.022, -0.19],
  [-0.014, -0.05],
  [0.011, -0.09],
  [0.029, -0.08],
  [0.057, 0.02],
  [0.069, 0.095],
  [0.082, 0.057],
  [0.102, 0.092],
  [0.144, 0.31],
  [0.164, 0.27],
  [0.185, 0.36],
  [0.217, 0.53],
  [0.237, 0.52],
  [0.281, 0.64],
  [0.312, 0.67],
  [0.395, 0.86],
  [0.58, 0.89],
  [0.65, 0.8],
  [0.7, 0.71],
  [0.735, 0.6],
  [0.75, 0.61],
  [0.764, 0.59],
  [0.795, 0.39],
  [0.831, 0.34],
  [0.843, 0.37],
  [0.863, 0.249],
  [0.886, 0.105],
  [0.91, 0.06],
  [0.924, 0.09],
  [0.942, -0.035],
  [0.958, -0.054],
  [0.975, -0.138],
  [0.995, -0.225],
  [1.024, -0.258],
  [1.036, -0.202],
  [1.046, -0.24],
  [1.07, -0.367],
  [1.095, -0.386],
  [1.152, -0.15],
  [1.222, -0.06],
  [1.39, 0.44],
  [1.6, 0.61],
];
export function rockFace(x: number) {
  for (let i = 1; i < rim.length; i++) {
    const [b, y] = rim[i];
    if (x <= b) {
      const [a, u] = rim[i - 1];
      return u + ((y - u) * (x - a)) / (b - a);
    }
  }
  return 1;
}
export function backdropPath(P: Camera, rock: boolean) {
  const path = new Path2D();
  const edge = rock
    ? rim
    : [
        [0, 0],
        [1, 0],
      ];
  for (const [x, y] of edge.concat([
    [edge.at(-1)![0], 1],
    [edge[0][0], 1],
  ])) {
    const p = P(x, y, 1);
    path.lineTo(p.x, p.y);
  }
  path.closePath();
  return path;
}

export function sandstone(g: CanvasRenderingContext2D, P: Camera, wall: Path2D, w: number, h: number) {
  let seed = 1289;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const sky = g.createLinearGradient(0, 0, 0, h * 0.78);
  sky.addColorStop(0, '#060818');
  sky.addColorStop(0.38, '#111a3b');
  sky.addColorStop(0.66, '#46284e');
  sky.addColorStop(0.89, '#d97760');
  sky.addColorStop(1, '#421d3b');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 400; i++) {
    g.fillStyle = 'rgba(225,220,255,' + rnd() * 0.71 + ')';
    g.fillRect(rnd() * w, rnd() * h * 0.57, 0.33 + rnd(), 0.4 + rnd());
  }
  for (let i = 0; i < 5; i++) {
    g.beginPath();
    g.moveTo(0, h);
    let d = 0;
    for (let j = 0; j <= 190; j++) {
      d = 0.87 * d + 0.018 * (rnd() - 0.5);
      g.lineTo(
        (w * j) / 190,
        h *
          (0.54 +
            0.031 * i +
            0.041 * Math.sin(j * 0.09 + i * 0.78) +
            0.014 * Math.sin(3.4 + i * 1.8 + 0.23 * j) +
            d),
      );
    }
    g.lineTo(w, h);
    g.closePath();
    g.fillStyle = ['#442641', '#301833', '#25182d', '#181320', '#0b0b17'][i];
    g.fill();
  }
  for (let i = 0; i < 310; i++) {
    g.fillStyle = rnd() > 0.27 ? '#ffa35790' : '#caa5ff70';
    g.fillRect(w * (0.25 + rnd() * 0.5), h * (0.67 + rnd() * 0.06), rnd() * 2.4, 1);
  }
  g.save();
  g.clip(wall);
  const polygon = (pts: number[][], color: string) => {
    g.beginPath();
    for (const [x, y] of pts) {
      const p = P(x, y, 1);
      g.lineTo(p.x, p.y);
    }
    g.closePath();
    g.fillStyle = color;
    g.fill();
  };
  g.fillStyle = '#3e1b29';
  g.fillRect(0, 0, w, h);
  // Split the outcrops into steeply dipping layers. Shadowed facets, strata
  // and narrow rim highlights remain fixed when the lights move across them.
  for (let i = 1; i < rim.length; i++) {
    const [x, y] = rim[i - 1],
      [a, b] = rim[i];
    const s = x < 0.5 ? -1 : 1;
    const lean = 0.076 * s,
      root = x + lean * (1 - y),
      tip = a + lean * (1 - b);
    const knee = y + 0.3 * (1 - y),
      edge = b + 0.3 * (1 - b);
    const mid = x + lean * (knee - y) + 0.007 * (rnd() - 0.5),
      next = a + lean * (edge - b);
    polygon(
      [
        [x, y],
        [a, b],
        [next, edge],
        [tip, 1],
        [root, 1],
        [mid, knee],
      ],
      (b - y) * s < 0 ? '#6b2c35' : '#28182b',
    );
    polygon(
      [
        [x, y],
        [mid, knee],
        [next, edge],
        [a, b],
      ],
      (b - y) * s < 0 ? '#8e4039' : '#3f1b2b',
    );
    polygon(
      [
        [x, y],
        [mid, knee],
        [root, 1],
        [mid - 0.007, knee + 0.065],
      ],
      '#190e20b8',
    );
    polygon(
      [
        [x, y],
        [a, b],
        [next, edge],
        [x + 0.014 * s, y + 0.052],
      ],
      '#ff945428',
    );
    for (let j = 0; j < 48; j++) {
      const t = rnd(),
        at = y + (1 - y) * t;
      const rx = x + lean * (at - y) + rnd() * (a - x);
      const l = 0.019 + rnd() * 0.157;
      polygon(
        [
          [rx, at],
          [rx + 0.005 * rnd(), at + 0.004],
          [rx + l * lean, at + l],
        ],
        rnd() > 0.52 ? '#110c23a1' : '#e778493f',
      );
    }
    for (let j = 0; j < 24; j++) {
      const t = rnd(),
        yy = y + (1 - y) * t,
        end = b + (1 - b) * t;
      const xl = x + lean * (yy - y),
        xr = a + lean * (end - b);
      polygon(
        [
          [xl, yy],
          [xr, end],
          [xr, end + 0.003],
          [xl, yy + 0.014 * rnd()],
        ],
        j % 4 ? '#1a0c1a57' : '#f2715031',
      );
    }
  }
  const shadow = g.createLinearGradient(0, 0, 0, h * 0.81);
  shadow.addColorStop(0, '#180b2500');
  shadow.addColorStop(0.45, '#240d2344');
  shadow.addColorStop(1, '#0c0919');
  g.fillStyle = shadow;
  g.fillRect(0, 0, w, h);
  g.restore();
  g.save();
  g.strokeStyle = '#ff956d4d';
  g.lineWidth = 0.8;
  g.stroke(wall);
  g.restore();
}
