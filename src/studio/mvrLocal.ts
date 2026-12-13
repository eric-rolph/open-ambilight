import { validMvrBasis } from './model';

function checkMatrix(matrix: number[]) {
  if (!Array.isArray(matrix) || matrix.length !== 12 || !Array.from(matrix).every(Number.isFinite))
    throw Error('Expected four finite triples in the MVR transform.');
  if (!validMvrBasis(matrix.slice(0, 9)))
    throw Error('Singular MVR transform. Check scale and basis vectors.');
}

/** Express world U, V, W and origin in the parent frame used by the MVR reader. */
export function localMatrix(parent: number[], world: number[]): number[] {
  checkMatrix(parent);
  checkMatrix(world);

  // Factor out axis lengths to avoid overflow or underflow in the determinant.
  // The signed cofactors preserve reflections and shear.
  const lengths = [0, 3, 6].map((j) => Math.hypot(parent[j], parent[j + 1], parent[j + 2]));
  const [a, b, c, d, e, f, g, h, i] = parent.slice(0, 9).map((x, j) => x / lengths[Math.floor(j / 3)]);
  const cofactors = [
    [e * i - f * h, f * g - d * i, d * h - e * g],
    [h * c - i * b, i * a - g * c, g * b - h * a],
    [b * f - c * e, c * d - a * f, a * e - b * d],
  ];
  const det = a * cofactors[0][0] + b * cofactors[0][1] + c * cofactors[0][2];
  const local: number[] = [];
  for (const offset of [0, 3, 6, 9]) {
    // Only the origin is a point. The other triples are direction vectors.
    const [x, y, z] = [0, 1, 2].map((j) => world[offset + j] - (offset === 9 ? parent[9 + j] : 0));
    cofactors.forEach(([u, v, w], j) => {
      local.push((u * x + v * y + w * z) / det / lengths[j] + 0);
    });
  }
  checkMatrix(local);
  return local;
}

// Number#toFixed switches to exponential notation at 1e21.
const decimal = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 12 });
const tiny = new Intl.NumberFormat('en-US', { useGrouping: false, maximumSignificantDigits: 13 });

export function formatMatrix(matrix: number[]): string {
  checkMatrix(matrix);
  // Keep relative precision for small axes. A large parent scale amplifies
  // even a small rounding error in the local position along that direction.
  const formats = [0, 1, 2].map((j) =>
    Math.hypot(matrix[j], matrix[j + 3], matrix[j + 6]) < 0.1 ? tiny : decimal,
  );
  const values = matrix.map((n, j) => formats[j % 3].format(n).replace(/^-0$/, '0'));
  checkMatrix(values.map(Number));
  return [0, 3, 6, 9].map((j) => '{' + values.slice(j, j + 3).join(',') + '}').join('');
}
