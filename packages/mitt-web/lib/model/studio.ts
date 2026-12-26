import { times, type Model, type Part, type Vec3 } from "./read";

// Draws 3D models (read.ts) into the page's canvases. There is one WebGL
// context for all of them, since a browser allows only a few: it draws a view
// out of sight and copies it over. The light is a small studio: warm over the
// right shoulder, cool from the left, with a shadow on a ruled floor.

/** Where the camera stands around a model: angles in radians, and how near. */
export interface Stand {
  readonly yaw: number;
  readonly pitch: number;
  readonly zoom: number;
}

/** Where a model is seen from at first: a little turned, a little from above. */
export const REST: Stand = { yaw: 0.61, pitch: 0.34, zoom: 1 };

/** What the floor is drawn with: the page's own colours. */
export interface Room {
  /** Red, green and blue, 0 to 1. */
  readonly line: Vec3;
  readonly shadow: number;
}

const KEY = unit([0.55, 0.9, 0.6]);
const LENS = Math.tan((14 * Math.PI) / 180);
const SHADOW = 2048;

const COMMON = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
const vec3 KEY = vec3(${KEY.map((value) => value.toFixed(5)).join(",")});
uniform sampler2DShadow dark;
in vec3 at;
in vec4 sunlit;
out vec4 ink;
float lightAt(float spread, float bias) {
  vec3 p = sunlit.xyz / sunlit.w * .5 + .5;
  if (p.x < 0. || p.x > 1. || p.y < 0. || p.y > 1.) return 1.;
  float sum = 0.;
  for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) sum += texture(dark, vec3(p.xy + vec2(x, y) * spread / ${SHADOW}., p.z - bias));
  return sum / 25.;
}
`;

const VERTEX = `#version 300 es
uniform mat4 view, sun;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 spot;
out vec3 at;
out vec3 facing;
out vec2 over;
out vec4 sunlit;
void main() {
  at = position;
  facing = normal;
  over = spot;
  sunlit = sun * vec4(position, 1.);
  gl_Position = view * vec4(position, 1.);
}`;

const SURFACE = `${COMMON}
uniform vec3 eye;
uniform vec4 color;
uniform vec3 finish; // metal, rough, glow
uniform bool pictured;
uniform sampler2D picture;
in vec3 facing;
in vec2 over;
const vec3 FILL = normalize(vec3(-.8, .25, .4));
const vec3 BACK = normalize(vec3(-.2, .5, -.9));
vec3 toScreen(vec3 c) {
  c = mix(max(c, 0.), 1. - .2 * exp(-(c - .8) / .2), step(.8, c));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
}
void main() {
  vec3 look = normalize(eye - at);
  vec3 n = normalize(facing) * (gl_FrontFacing ? 1. : -1.);
  vec4 base = color;
  if (pictured) { vec4 laid = texture(picture, over); base *= vec4(pow(laid.rgb, vec3(2.2)), laid.a); }
  float metal = finish.x, rough = clamp(finish.y, .05, 1.);
  float lit = lightAt(1.3, .003);
  float key = max(dot(n, KEY), 0.) * lit * 1.35;
  float cool = max(dot(n, FILL), 0.) * .4 + max(dot(n, BACK), 0.) * .35;
  float room = .34 + .2 * n.y;
  float tight = min(2. / pow(rough * rough, 2.), 400.);
  float spark = (pow(max(dot(n, normalize(KEY + look)), 0.), tight) * 1.4 * lit + pow(max(dot(n, normalize(FILL + look)), 0.), tight) * .4) * (1. - rough) * (.35 + .65 * metal);
  float rim = pow(1. - max(dot(n, look), 0.), 4.) * .18 * (1. - rough * .6);
  float mirror = metal * (1. - rough) * (.25 + .75 * pow(n.y * .5 + .5, 2.)) * 1.1;
  vec3 c = base.rgb * (1. - metal * .75) * (room + key * vec3(1.04, 1., .94) + cool * vec3(.92, .98, 1.08));
  c += (spark + rim) * mix(vec3(1.), base.rgb, metal) + mirror * base.rgb + finish.z * base.rgb;
  ink = vec4(toScreen(c) * base.a, base.a);
}`;

const FLOOR = `${COMMON}
uniform vec3 line;
uniform float shadow;
uniform vec4 ruler; // where the model's middle is, the scale, and the gap between lines
in vec3 facing;
in vec2 over;
void main() {
  vec2 g = (at.xz * ruler.z + ruler.xy) / ruler.w;
  vec2 away = abs(fract(g - .5) - .5) / fwidth(g);
  float ruled = 1. - min(min(away.x, away.y), 1.);
  float fade = 1. - smoothstep(.7, 2.7, length(at.xz));
  float shade = (1. - lightAt(7., .001)) * fade * shadow;
  float drawn = ruled * .13 * fade * fade;
  ink = vec4(line * drawn * (1. - shade), shade + drawn * (1. - shade));
}`;

const NOTHING = `#version 300 es
precision highp float;
void main() {}`;

interface Loaded {
  readonly parts: ReadonlyArray<{ readonly part: Part; readonly shape: WebGLVertexArrayObject; readonly picture?: WebGLTexture }>;
  readonly shadow: WebGLTexture;
  readonly sun: ReadonlyArray<number>;
  readonly floor: WebGLVertexArrayObject;
  readonly ruler: readonly [number, number, number, number];
  /** Half the model's height, and how far it reaches sideways, against its longest half. */
  readonly tall: number;
  readonly wide: number;
}

class Studio {
  private readonly loaded = new WeakMap<Model, Loaded>();
  private readonly programs: { readonly surface: WebGLProgram; readonly floor: WebGLProgram; readonly depth: WebGLProgram };

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    readonly gl: WebGL2RenderingContext,
  ) {
    this.programs = { surface: this.program(SURFACE), floor: this.program(FLOOR), depth: this.program(NOTHING) };
  }

  static open(): Studio | undefined {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: "low-power" });
    return gl ? new Studio(canvas, gl) : undefined;
  }

  private program(fragment: string): WebGLProgram {
    const { gl } = this;
    const program = gl.createProgram()!;
    for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program) ?? "The 3D view couldn't start.");
    return program;
  }

  private at(program: WebGLProgram, name: string): WebGLUniformLocation | null {
    return this.gl.getUniformLocation(program, name);
  }

  private shape(positions: Float32Array, normals: Float32Array, spots: Float32Array | undefined, indices: Uint32Array): WebGLVertexArrayObject {
    const { gl } = this;
    const shape = gl.createVertexArray()!;
    gl.bindVertexArray(shape);
    [positions, normals, spots].forEach((numbers, index) => {
      if (!numbers) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, numbers, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, index === 2 ? 2 : 3, gl.FLOAT, false, 0, 0);
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return shape;
  }

  private picture(image: ImageBitmap): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return texture;
  }

  /** A model on the graphics card: moved to the middle, its longest half made 1, with the shadow it throws. */
  private load(model: Model): Loaded {
    const known = this.loaded.get(model);
    if (known) return known;
    const { gl } = this;
    const { low, high } = model;
    const middle = [0, 1, 2].map((i) => (low[i]! + high[i]!) / 2) as [number, number, number];
    const half = Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]) / 2 || 1;
    const parts = model.parts.map((part) => {
      const positions = part.positions.map((value, i) => (value - middle[i % 3]!) / half);
      return { part, shape: this.shape(positions, part.normals, part.spots, part.indices), ...(part.surface.picture ? { picture: this.picture(part.surface.picture) } : {}) };
    });

    const sun = times(box(1.06, 0.1, 8), lookFrom([KEY[0] * 4, KEY[1] * 4, KEY[2] * 4]));
    const shadow = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, shadow);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow, 0);
    gl.viewport(0, 0, SHADOW, SHADOW);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.programs.depth);
    gl.uniformMatrix4fv(this.at(this.programs.depth, "view"), false, sun);
    for (const { part, shape } of parts) {
      if (part.surface.color[3] < 0.5) continue;
      gl.bindVertexArray(shape);
      gl.drawElements(gl.TRIANGLES, part.indices.length, gl.UNSIGNED_INT, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(frame);

    // A model that hangs a little over the ground stands on it all the same.
    const ground = Math.max(-1.4, (Math.min(low[1], Math.max(0, low[1] - half * 0.4)) - middle[1]) / half);
    const floor = this.shape(new Float32Array([-3, ground, -3, -3, ground, 3, 3, ground, 3, 3, ground, -3]), new Float32Array(12), undefined, new Uint32Array([0, 1, 2, 0, 2, 3]));
    const size = [high[0] - low[0], high[1] - low[1], high[2] - low[2]] as const;
    const made: Loaded = {
      parts, shadow, sun, floor,
      ruler: [middle[0], middle[2], half, rulerStep(size)],
      tall: size[1] / 2 / half,
      wide: Math.hypot(size[0], size[2]) / 2 / half,
    };
    this.loaded.set(model, made);
    return made;
  }

  draw(model: Model, stand: Stand, target: HTMLCanvasElement, room: Room): void {
    const { gl, canvas } = this;
    const { width, height } = target;
    if (canvas.width < width || canvas.height < height) {
      canvas.width = Math.max(canvas.width, width);
      canvas.height = Math.max(canvas.height, height);
    }
    const scene = this.load(model);
    const { yaw, pitch, zoom } = stand;
    const look: Vec3 = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
    // As near as it can be with the whole model in the picture, whichever way it is turned.
    const [up, lean] = [Math.cos(pitch), Math.abs(Math.sin(pitch))];
    const across = Math.max((scene.tall * up + scene.wide * lean) / 0.84, scene.wide / 0.88 / (width / height));
    const far = (scene.wide * up + scene.tall * lean + across / LENS) / zoom;
    const eye: Vec3 = [look[0] * far, look[1] * far, look[2] * far];
    const view = times(lens(width / height, Math.max(0.02, far - 2.2), far + 6), lookFrom(eye));

    gl.viewport(0, 0, width, height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, width, height);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, scene.shadow);

    const { surface, floor } = this.programs;
    for (const program of [surface, floor]) {
      gl.useProgram(program);
      gl.uniformMatrix4fv(this.at(program, "view"), false, view);
      gl.uniformMatrix4fv(this.at(program, "sun"), false, scene.sun);
      gl.uniform1i(this.at(program, "dark"), 0);
    }

    const draw = ({ part, shape, picture }: Loaded["parts"][number]) => {
      const { color, metal, rough, glow } = part.surface;
      gl.useProgram(surface);
      gl.uniform3f(this.at(surface, "eye"), ...eye);
      gl.uniform4f(this.at(surface, "color"), ...color);
      gl.uniform3f(this.at(surface, "finish"), metal, rough, glow);
      gl.uniform1i(this.at(surface, "pictured"), picture ? 1 : 0);
      gl.uniform1i(this.at(surface, "picture"), 1);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, picture ?? null);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(shape);
      gl.drawElements(gl.TRIANGLES, part.indices.length, gl.UNSIGNED_INT, 0);
    };
    const clear = scene.parts.filter(({ part }) => part.surface.color[3] < 0.99);
    gl.disable(gl.BLEND);
    for (const item of scene.parts) if (!clear.includes(item)) draw(item);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    if (pitch > -0.02) {
      gl.useProgram(floor);
      gl.uniform3f(this.at(floor, "line"), ...room.line);
      gl.uniform1f(this.at(floor, "shadow"), room.shadow);
      gl.uniform4f(this.at(floor, "ruler"), ...scene.ruler);
      gl.bindVertexArray(scene.floor);
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0);
    }
    clear.forEach(draw);
    gl.bindVertexArray(null);

    const paper = target.getContext("2d");
    paper?.clearRect(0, 0, width, height);
    paper?.drawImage(canvas, 0, canvas.height - height, width, height, 0, 0, width, height);
  }
}

/** The gap between the floor's lines: 1, 2 or 5 of something, a handful across the model. */
function rulerStep([width, height, depth]: Vec3): number {
  const rough = Math.max(width, depth, height / 2) / 6 || 1;
  const ten = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map((by) => by * ten).find((step) => step >= rough * 0.999)!;
}

function unit([x, y, z]: Vec3): Vec3 {
  const size = Math.hypot(x, y, z) || 1;
  return [x / size, y / size, z / size];
}

/** Turns the world so the camera at `eye` looks at its middle. */
function lookFrom(eye: Vec3): number[] {
  const back = unit(eye);
  // Straight above or below there is no up: take the way it faces.
  const right = unit(Math.abs(back[1]) > 0.9999 ? [1, 0, 0] : [back[2], 0, -back[0]]);
  const up: Vec3 = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
  const away = (axis: Vec3) => -(axis[0] * eye[0] + axis[1] * eye[1] + axis[2] * eye[2]);
  return [right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, away(right), away(up), away(back), 1];
}

const lens = (ratio: number, near: number, far: number): number[] => [1 / LENS / ratio, 0, 0, 0, 0, 1 / LENS, 0, 0, 0, 0, (near + far) / (near - far), -1, 0, 0, (2 * near * far) / (near - far), 0];
const box = (half: number, near: number, far: number): number[] => [1 / half, 0, 0, 0, 0, 1 / half, 0, 0, 0, 0, 2 / (near - far), 0, 0, 0, (near + far) / (near - far), 1];

let studio: Studio | undefined;

/** Draws one view of a model. False when this browser can't draw in 3D. */
export function drawModel(model: Model, stand: Stand, target: HTMLCanvasElement, room: Room): boolean {
  // A browser short of memory takes the context back; the next view opens another.
  if (!studio || studio.gl.isContextLost()) studio = Studio.open();
  if (!studio || target.width === 0 || target.height === 0) return Boolean(studio);
  studio.draw(model, stand, target, room);
  return true;
}
