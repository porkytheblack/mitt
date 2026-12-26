// 3D models read into triangles the page can draw (studio.ts): .glb, .stl and
// .obj, the formats that come as one file. Metres, Y up, the front facing +Z;
// an .stl is taken as millimetres with Z up, as printers have it.

export type Vec3 = readonly [number, number, number];

export interface Surface {
  readonly name: string;
  /** Linear light, with how solid it is last. */
  readonly color: readonly [number, number, number, number];
  readonly metal: number;
  readonly rough: number;
  readonly glow: number;
  /** A picture laid over the colour. */
  readonly picture?: ImageBitmap;
}

export interface Part {
  readonly name: string;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly spots?: Float32Array;
  readonly indices: Uint32Array;
  readonly surface: Surface;
}

export interface Model {
  readonly parts: ReadonlyArray<Part>;
  readonly low: Vec3;
  readonly high: Vec3;
  readonly triangles: number;
}

const PLAIN: Surface = { name: "plain", color: [0.33, 0.32, 0.3, 1], metal: 0, rough: 0.6, glow: 0 };

const extension = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();
export const isModel = (name: string): boolean => ["glb", "stl", "obj"].includes(extension(name));

/** A model from a file's bytes, or an Error saying why it can't be shown. */
export async function readModel(name: string, bytes: ArrayBuffer): Promise<Model> {
  const parts = extension(name) === "glb" ? await readGlb(bytes) : [extension(name) === "stl" ? readStl(bytes) : readObj(new TextDecoder().decode(bytes))];
  const drawn = parts.filter((part) => part.indices.length > 0);
  if (drawn.length === 0) throw new Error("There is nothing in this model to show.");
  return { parts: drawn, ...reach(drawn), triangles: drawn.reduce((sum, part) => sum + part.indices.length / 3, 0) };
}

function reach(parts: ReadonlyArray<Part>): { low: Vec3; high: Vec3 } {
  const low: [number, number, number] = [Infinity, Infinity, Infinity];
  const high: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const { positions } of parts) {
    for (let i = 0; i < positions.length; i++) {
      const axis = (i % 3) as 0 | 1 | 2;
      low[axis] = Math.min(low[axis], positions[i]!);
      high[axis] = Math.max(high[axis], positions[i]!);
    }
  }
  return { low, high };
}

// ── .glb ─────────────────────────────────────────────────────────────────────

type Matrix = ReadonlyArray<number>;

interface Gltf {
  readonly extensionsRequired?: ReadonlyArray<string>;
  readonly scene?: number;
  readonly scenes?: ReadonlyArray<{ readonly nodes?: ReadonlyArray<number> }>;
  readonly nodes?: ReadonlyArray<GltfNode>;
  readonly meshes?: ReadonlyArray<{ readonly name?: string; readonly primitives: ReadonlyArray<Primitive> }>;
  readonly materials?: ReadonlyArray<GltfMaterial>;
  readonly textures?: ReadonlyArray<{ readonly source?: number }>;
  readonly images?: ReadonlyArray<{ readonly bufferView?: number; readonly mimeType?: string }>;
  readonly accessors?: ReadonlyArray<{
    readonly bufferView?: number;
    readonly byteOffset?: number;
    readonly componentType: number;
    readonly normalized?: boolean;
    readonly count: number;
    readonly type: string;
  }>;
  readonly bufferViews?: ReadonlyArray<{ readonly byteOffset?: number; readonly byteLength: number; readonly byteStride?: number }>;
}

interface GltfNode {
  readonly name?: string;
  readonly mesh?: number;
  readonly children?: ReadonlyArray<number>;
  readonly matrix?: Matrix;
  readonly translation?: Vec3;
  readonly rotation?: readonly [number, number, number, number];
  readonly scale?: Vec3;
}

interface Primitive {
  readonly attributes: Readonly<Record<string, number>>;
  readonly indices?: number;
  readonly material?: number;
  readonly mode?: number;
}

interface GltfMaterial {
  readonly name?: string;
  readonly emissiveFactor?: Vec3;
  readonly pbrMetallicRoughness?: {
    readonly baseColorFactor?: readonly [number, number, number, number];
    readonly baseColorTexture?: { readonly index: number };
    readonly metallicFactor?: number;
    readonly roughnessFactor?: number;
  };
}

const NUMBERS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array } as const;
const MOST: Readonly<Record<number, number>> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const WIDTH: Readonly<Record<string, number>> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const TRIANGLES = 4;

async function readGlb(bytes: ArrayBuffer): Promise<Part[]> {
  const view = new DataView(bytes);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error("This isn't a .glb file.");
  let json: Gltf | undefined;
  let binary = 0;
  for (let at = 12; at + 8 <= bytes.byteLength; at += 8 + view.getUint32(at, true)) {
    if (view.getUint32(at + 4, true) === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, at + 8, view.getUint32(at, true)))) as Gltf;
    else binary ||= at + 8;
  }
  if (!json) throw new Error("This .glb file is damaged.");
  const { nodes = [], meshes = [], accessors = [], bufferViews = [] } = json;
  if (json.extensionsRequired?.some((name) => /draco|meshopt/i.test(name))) throw new Error("This model is compressed in a way the page can't open.");

  /** An accessor's numbers, packed together. */
  const read = (index: number): Float32Array | Uint32Array => {
    const accessor = accessors[index]!;
    const width = WIDTH[accessor.type] ?? 1;
    const Kind = NUMBERS[accessor.componentType as keyof typeof NUMBERS];
    const whole = accessor.componentType === 5126 || accessor.normalized ? new Float32Array(accessor.count * width) : new Uint32Array(accessor.count * width);
    const place = accessor.bufferView === undefined ? undefined : bufferViews[accessor.bufferView];
    if (!place) return whole;
    const step = place.byteStride ?? width * Kind.BYTES_PER_ELEMENT;
    const from = binary + (place.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const over = accessor.normalized ? MOST[accessor.componentType] ?? 1 : 1;
    if (step === width * Kind.BYTES_PER_ELEMENT && from % Kind.BYTES_PER_ELEMENT === 0) {
      const source = new Kind(bytes, from, accessor.count * width);
      if (over === 1) whole.set(source);
      else for (let i = 0; i < source.length; i++) whole[i] = source[i]! / over;
      return whole;
    }
    for (let i = 0; i < accessor.count; i++) {
      const source = new Kind(bytes.slice(from + i * step, from + i * step + width * Kind.BYTES_PER_ELEMENT));
      for (let k = 0; k < width; k++) whole[i * width + k] = source[k]! / over;
    }
    return whole;
  };

  const surfaces = await Promise.all((json.materials ?? []).map((material) => surfaceOf(material, json, bytes, binary)));
  const parts: Part[] = [];
  const visit = (index: number, matrix: Matrix): void => {
    const node = nodes[index];
    if (!node) return;
    const here = times(matrix, matrixOf(node));
    const mesh = node.mesh === undefined ? undefined : meshes[node.mesh];
    for (const primitive of mesh?.primitives ?? []) {
      if ((primitive.mode ?? TRIANGLES) !== TRIANGLES || primitive.attributes.POSITION === undefined) continue;
      const { NORMAL, TEXCOORD_0 } = primitive.attributes;
      const surface = primitive.material === undefined ? PLAIN : surfaces[primitive.material] ?? PLAIN;
      const positions = moved(read(primitive.attributes.POSITION), here);
      const indices = primitive.indices === undefined ? Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) : Uint32Array.from(read(primitive.indices));
      if (flips(here)) for (let i = 0; i + 2 < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2]!, indices[i + 1]!];
      const name = node.name ?? mesh?.name ?? "part";
      if (NORMAL === undefined) parts.push({ name, surface, ...withNormals(positions, indices) });
      else {
        const spots = TEXCOORD_0 === undefined || !surface.picture ? undefined : Float32Array.from(read(TEXCOORD_0));
        parts.push({ name, surface, positions, normals: turned(read(NORMAL), here), indices, ...(spots ? { spots } : {}) });
      }
    }
    for (const child of node.children ?? []) visit(child, here);
  };
  for (const root of json.scenes?.[json.scene ?? 0]?.nodes ?? nodes.map((_, i) => i)) visit(root, IDENTITY);
  return parts;
}

async function surfaceOf(material: GltfMaterial, json: Gltf, bytes: ArrayBuffer, binary: number): Promise<Surface> {
  const { baseColorFactor = [1, 1, 1, 1], baseColorTexture, metallicFactor = 1, roughnessFactor = 1 } = material.pbrMetallicRoughness ?? {};
  const surface = { name: material.name ?? "material", color: baseColorFactor, metal: metallicFactor, rough: roughnessFactor, glow: Math.max(...(material.emissiveFactor ?? [0])) };
  const image = baseColorTexture === undefined ? undefined : json.images?.[json.textures?.[baseColorTexture.index]?.source ?? -1];
  const place = image?.bufferView === undefined ? undefined : json.bufferViews?.[image.bufferView];
  if (!place) return surface;
  const file = new Blob([new Uint8Array(bytes, binary + (place.byteOffset ?? 0), place.byteLength)], { type: image?.mimeType ?? "image/png" });
  // A picture that can't be read leaves the plain colour.
  const picture = await createImageBitmap(file, { premultiplyAlpha: "none", colorSpaceConversion: "none" }).catch(() => undefined);
  return picture ? { ...surface, picture } : surface;
}

// ── Places and directions (4×4 matrices, by columns) ─────────────────────────

const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function times(a: Matrix, b: Matrix): number[] {
  const out = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 4; k++) out[column * 4 + row]! += a[k * 4 + row]! * b[column * 4 + k]!;
    }
  }
  return out;
}

function matrixOf({ matrix, translation: t = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: s = [1, 1, 1] }: GltfNode): Matrix {
  return matrix ?? [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    ...t, 1,
  ];
}

function moved(points: ArrayLike<number>, m: Matrix): Float32Array {
  const out = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = [points[i]!, points[i + 1]!, points[i + 2]!];
    for (let k = 0; k < 3; k++) out[i + k] = m[k]! * x + m[4 + k]! * y + m[8 + k]! * z + m[12 + k]!;
  }
  return out;
}

/** The parts of the matrix directions go by, so they stay square to a surface that was stretched. */
function square(m: Matrix): number[] {
  const at = (row: number, column: number) => m[(column % 3) * 4 + (row % 3)]!;
  return Array.from({ length: 9 }, (_, i) => {
    const [column, row] = [Math.floor(i / 3), i % 3];
    return at(row + 1, column + 1) * at(row + 2, column + 2) - at(row + 1, column + 2) * at(row + 2, column + 1);
  });
}

const flips = (m: Matrix): boolean => {
  const c = square(m);
  return m[0]! * c[0]! + m[1]! * c[1]! + m[2]! * c[2]! < 0;
};

function turned(normals: ArrayLike<number>, m: Matrix): Float32Array {
  const c = square(m);
  const sign = flips(m) ? -1 : 1;
  const out = new Float32Array(normals.length);
  for (let i = 0; i < normals.length; i += 3) {
    const [x, y, z] = [normals[i]!, normals[i + 1]!, normals[i + 2]!];
    const [a, b, d] = [0, 1, 2].map((k) => (c[k]! * x + c[3 + k]! * y + c[6 + k]! * z) * sign) as [number, number, number];
    const size = Math.hypot(a, b, d) || 1;
    out.set([a / size, b / size, d / size], i);
  }
  return out;
}

// ── .stl and .obj ────────────────────────────────────────────────────────────

function readStl(bytes: ArrayBuffer): Part {
  const view = new DataView(bytes);
  const corners: number[] = [];
  const upright = (x: number, y: number, z: number) => corners.push(x / 1000, z / 1000, -y / 1000);
  const count = bytes.byteLength >= 84 ? view.getUint32(80, true) : 0;
  if (count && bytes.byteLength === 84 + count * 50) {
    for (let at = 84; at < bytes.byteLength; at += 50) {
      for (let corner = 12; corner <= 36; corner += 12) upright(view.getFloat32(at + corner, true), view.getFloat32(at + corner + 4, true), view.getFloat32(at + corner + 8, true));
    }
  } else {
    for (const [, x, y, z] of new TextDecoder().decode(bytes).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) upright(Number(x), Number(y), Number(z));
  }
  return { name: "model", surface: PLAIN, ...withNormals(Float32Array.from(corners)) };
}

function readObj(text: string): Part {
  const points: number[] = [];
  const indices: number[] = [];
  for (const line of text.split("\n")) {
    const [word, ...rest] = line.trim().split(/\s+/);
    if (word === "v") points.push(Number(rest[0]), Number(rest[1]), Number(rest[2]));
    else if (word === "f") {
      const face = rest.map((corner) => parseInt(corner, 10)).map((index) => (index < 0 ? points.length / 3 + index : index - 1));
      for (let i = 1; i + 1 < face.length; i++) indices.push(face[0]!, face[i]!, face[i + 1]!);
    }
  }
  return { name: "model", surface: PLAIN, ...withNormals(Float32Array.from(points), Uint32Array.from(indices)) };
}

const CREASE = Math.cos((40 * Math.PI) / 180);

/**
 * Which way each corner of a shape faces, for one that doesn't say: smooth
 * where its faces meet gently, sharp at its edges. Bigger faces count for more.
 */
function withNormals(points: Float32Array, order?: Uint32Array): Pick<Part, "positions" | "normals" | "indices"> {
  const corners = Math.floor((order?.length ?? points.length / 3) / 3) * 3;
  const positions = new Float32Array(corners * 3);
  for (let i = 0; i < corners; i++) {
    const from = (order ? order[i]! : i) * 3;
    positions.set(points.subarray(from, from + 3), i * 3);
  }
  const normals = new Float32Array(corners * 3);
  const facing = new Float32Array(corners);
  const areas = new Float32Array(corners / 3);
  for (let face = 0; face < corners / 3; face++) {
    const at = face * 9;
    const [ax, ay, az] = [positions[at + 3]! - positions[at]!, positions[at + 4]! - positions[at + 1]!, positions[at + 5]! - positions[at + 2]!];
    const [bx, by, bz] = [positions[at + 6]! - positions[at]!, positions[at + 7]! - positions[at + 1]!, positions[at + 8]! - positions[at + 2]!];
    const [x, y, z] = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    const size = Math.hypot(x, y, z) || 1;
    areas[face] = size;
    facing.set([x / size, y / size, z / size], face * 3);
  }

  // The corners at each place: a chain of them, from the last one back.
  let most = 0;
  for (const value of positions) most = Math.max(most, Math.abs(value));
  const fine = 65_000 / (most || 1);
  const last = new Map<number, number>();
  const before = new Int32Array(corners).fill(-1);
  const place = (i: number) => {
    const [x, y, z] = [0, 1, 2].map((k) => Math.round(positions[i * 3 + k]! * fine) + 65_536) as [number, number, number];
    return x + y * 2 ** 17 + z * 2 ** 34;
  };
  const places = Float64Array.from({ length: corners }, (_, i) => place(i));
  for (let i = 0; i < corners; i++) {
    before[i] = last.get(places[i]!) ?? -1;
    last.set(places[i]!, i);
  }
  for (let i = 0; i < corners; i++) {
    const own = Math.floor(i / 3);
    let [x, y, z] = [0, 0, 0];
    for (let other = last.get(places[i]!)!; other >= 0; other = before[other]!) {
      const face = Math.floor(other / 3);
      const [fx, fy, fz] = [facing[face * 3]!, facing[face * 3 + 1]!, facing[face * 3 + 2]!];
      if (fx * facing[own * 3]! + fy * facing[own * 3 + 1]! + fz * facing[own * 3 + 2]! < CREASE) continue;
      const area = areas[face]!;
      [x, y, z] = [x + fx * area, y + fy * area, z + fz * area];
    }
    const size = Math.hypot(x, y, z) || 1;
    normals.set([x / size, y / size, z / size], i * 3);
  }
  return { positions, normals, indices: Uint32Array.from({ length: corners }, (_, i) => i) };
}
