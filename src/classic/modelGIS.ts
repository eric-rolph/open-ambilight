import { emptyScene, limits, type Vec, type Scene } from './modelTypes';
import { makeNode, setPoints } from './modelEdit';
import { vec } from './modelGeometry';

type Position = [number, number];
type Dict = Record<string, unknown>;
const object = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
function elevation(tags: Dict) {
  const text = String(tags.height ?? tags['building:height'] ?? '');
  const parsed = /^\s*(\d+(?:\.\d+)?)\s*(m|ft|feet|')?\s*$/i.exec(text);
  const value = parsed
    ? Number(parsed[1]) * (parsed[2] && parsed[2].toLowerCase() !== 'm' ? 0.3048 : 1)
    : Number(tags['building:levels']) * 3.1;
  return Number.isFinite(value) && value >= 0.2 && value <= 1000 ? value : 5.8;
}

/** Local tangent-plane approximation for a neighbourhood. Outer building
 * rings become editable extrusions. World X runs east, world -Z runs north.
 * Neither the source coordinates nor unrelated feature tags are retained. */
export function fromGeoJSON(raw: unknown): Scene {
  if (typeof raw === 'string') raw = JSON.parse(raw);
  if (!object(raw)) throw Error('Choose a GeoJSON polygon.');
  const features = raw.type === 'FeatureCollection' ? raw.features : [raw];
  if (!Array.isArray(features) || features.length > 10000)
    throw Error('Choose a local set of building footprints.');
  const shapes: { ring: Position[]; name: string; height: number }[] = [];
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    count = 0;
  for (const feature of features) {
    if (!object(feature)) throw Error('Invalid GeoJSON feature.');
    const geometry = feature.type === 'Feature' ? feature.geometry : feature;
    if (!object(geometry) || !(geometry.type === 'Polygon' || geometry.type === 'MultiPolygon')) continue;
    const tags = object(feature.properties) ? feature.properties : {};
    const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates];
    if (!Array.isArray(polygons)) throw Error('Missing polygon coordinates.');
    for (const polygon of polygons) {
      const ring: Position[] = Array.isArray(polygon) ? polygon[0] : null;
      if (!Array.isArray(ring) || ring.length < 4 || ring.length > limits.perPath + 1)
        throw Error('Provide a closed polygon with at least 3 corners.');
      count += ring.length - 1;
      if (count > limits.points || shapes.length >= limits.nodes)
        throw Error('Too many polygons or points for one scene.');
      for (const p of ring) {
        if (
          !Array.isArray(p) ||
          !Number.isFinite(p[0]) ||
          !Number.isFinite(p[1]) ||
          Math.abs(p[0]) > 180 ||
          Math.abs(p[1]) > 90
        )
          throw Error('Use GeoJSON longitude and latitude in degrees.');
        minX = Math.min(minX, p[0]);
        maxX = Math.max(maxX, p[0]);
        minY = Math.min(minY, p[1]);
        maxY = Math.max(maxY, p[1]);
      }
      if (ring[0][0] !== ring.at(-1)![0] || ring[0][1] !== ring.at(-1)![1])
        throw Error('Close the polygon by repeating its first point.');
      const label =
        typeof tags.name === 'string' && tags.name.trim()
          ? tags.name.trim().slice(0, 120)
          : 'Building ' + (shapes.length + 1);
      shapes.push({ ring: ring.slice(0, -1), name: label, height: elevation(tags) });
    }
  }
  if (!shapes.length) throw Error('No Polygon or MultiPolygon building footprints found.');
  const lon = (minX + maxX) / 2,
    lat = (minY + maxY) / 2;
  const north = (6378137 * Math.PI) / 180,
    east = north * Math.cos((lat * Math.PI) / 180);
  const width = (maxX - minX) * east,
    depth = (maxY - minY) * north;
  if (Math.max(width, depth) > 4000) throw Error('Select a local neighbourhood up to 4 km across.');
  const scene = emptyScene('Imported buildings', 'home', Math.max(12, width + 6), 8, Math.max(12, depth + 6));
  for (const { ring, name, height } of shapes) {
    const points: Vec[] = ring.map(([x, y]) => vec((x - lon) * east, 0, (lat - y) * north));
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i],
        b = points[(i + 1) % points.length];
      area += a.x * b.z - b.x * a.z;
    }
    if (Math.abs(area) < 0.1) throw Error('One polygon has no usable area.');
    const block = makeNode('block');
    block.name = name;
    block.height = height;
    setPoints(block, points);
    scene.height = Math.max(scene.height, height + 2);
    scene.nodes.push(block);
  }
  return scene;
}
