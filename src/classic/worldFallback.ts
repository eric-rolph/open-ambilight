import type { RGB } from '../types';
import { lightDirection, localToWorld, type Scene, type Vec } from './model';
import type { AimMap, Luminaires } from './worldLights';

type Project = (p: Vec) => Vec;

/** A projected canvas view retains selection, camera and model editing without WebGL. */
export function flatScene(
  g: CanvasRenderingContext2D,
  scene: Scene,
  leds: Luminaires,
  colors: Map<string, RGB[]>,
  brightness: number,
  ratio: number,
  project: Project,
  aims?: AimMap,
) {
  const w = g.canvas.width / ratio,
    h = g.canvas.height / ratio;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.lineWidth = 1;
  g.shadowBlur = 0;
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#0f1d44');
  sky.addColorStop(0.32, '#4c4162');
  sky.addColorStop(0.38, '#19273c');
  sky.addColorStop(1, '#0d171f');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  const outline = (points: Vec[]) => {
    g.beginPath();
    for (const p of points) {
      const s = project(p);
      g.lineTo(s.x, s.y);
    }
  };
  const face = (points: Vec[], color: string) => {
    outline(points);
    g.closePath();
    g.fillStyle = color;
    g.fill();
    g.strokeStyle = '#0b1321aa';
    g.lineWidth = 1;
    g.stroke();
  };
  for (let k = -12; k <= 12; k++) {
    outline([
      { x: k, y: 0, z: -10 },
      { x: k, y: 0, z: 10 },
    ]);
    g.strokeStyle = '#8ca4c42b';
    g.stroke();
    outline([
      { x: -12, y: 0, z: k },
      { x: 12, y: 0, z: k },
    ]);
    g.stroke();
  }
  for (const n of scene.nodes
    .filter((n) => !n.light && n.enabled)
    .sort((a, b) => project(b).z - project(a).z)) {
    const x = n.width / 2,
      y = n.height / 2,
      z = n.depth / 2;
    const at = (x: number, y: number, z: number) => localToWorld(n, { x, y, z });
    if (n.kind === 'path') {
      outline(n.points);
      g.lineWidth = 12;
      g.strokeStyle = n.color;
      g.stroke();
      continue;
    }
    if (n.kind === 'tree') {
      face([at(-x, -y, 0), at(0, y, 0), at(x, -y, 0)], n.color);
      continue;
    }
    const a = at(-x, y, z),
      b = at(x, y, z),
      c = at(x, y, -z),
      d = at(-x, y, -z);
    const peak = at(0, y + n.roof, z),
      rear = at(0, y + n.roof, -z);
    const right = project(at(x, 0, 0)).z < project(at(-x, 0, 0)).z;
    const front = project(at(0, 0, z)).z < project(at(0, 0, -z)).z;
    const side = right ? x : -x;
    face([at(side, -y, z), at(side, y, z), at(side, y, -z), at(side, -y, -z)], '#3f4656');
    face(
      front ? [at(-x, -y, z), a, peak, b, at(x, -y, z)] : [at(-x, -y, -z), d, rear, c, at(x, -y, -z)],
      n.color,
    );
    face([a, d, rear, peak], '#343c55');
    face([peak, rear, c, b], '#262e43');
  }
  g.globalCompositeOperation = 'lighter';
  for (const { node, points, beam, sheet } of leds.runs) {
    const values = colors.get(node.id);
    if (!node.enabled || !values?.length || !brightness) continue;
    for (let j = 0; j < points.length; j++) {
      const c = values[Math.round((j * (values.length - 1)) / Math.max(1, points.length - 1))];
      const color = 'rgb(' + c.map((x) => Math.round(x * brightness * 255)).join(',') + ')';
      const p = project(points[j]);
      if (beam >= 0 || (sheet !== undefined && j % Math.max(1, Math.ceil(points.length / 40)) === 0)) {
        const aim = aims?.get(node.id),
          d = lightDirection(node, aim?.pan, aim?.tilt);
        const at = points[j];
        const length = d.y < -0.01 ? Math.min(20, at.y / -d.y) : 12;
        const end = project({ x: at.x + length * d.x, y: at.y + length * d.y, z: at.z + length * d.z });
        g.strokeStyle = color;
        g.lineWidth = 5;
        g.globalAlpha = sheet === undefined ? 0.32 : 0.11;
        g.beginPath();
        g.moveTo(p.x, p.y);
        g.lineTo(end.x, end.y);
        g.stroke();
        g.globalAlpha = 1;
      }
      g.fillStyle = color;
      g.shadowColor = color;
      g.shadowBlur = points.length > 256 ? 0 : 7;
      g.beginPath();
      g.arc(p.x, p.y, beam >= 0 ? 4 : 2, 0, 2 * Math.PI);
      g.fill();
    }
  }
  g.shadowBlur = 0;
  g.globalCompositeOperation = 'source-over';
}
