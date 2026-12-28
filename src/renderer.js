/**
 * Draws the nested picture with one fragment shader pass. No layer is ever
 * drawn as geometry: each pixel works out which layers it falls on, then
 * composites them from the innermost outward.
 */

import { MAX_LAYERS } from './recursion.js';
import { mul3 } from './flow.js';
import { MAX_CORNERS, depthIn } from './outline.js';

const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uSize;
uniform mat3 uView;      // device pixels to the plane where nesting is linear
uniform vec2 uTilt;      // brings that plane into perspective
uniform vec2 uLimit;
uniform vec2 uGapLow;    // from the limit point to the left and top edges
uniform vec2 uGapHigh;   // and to the right and bottom ones
uniform vec2 uMirror;    // sides where the picture carries on as a reflection
uniform float uAspect;
uniform bool uRound;     // the picture is cut to an ellipse
uniform int uSides;      // or to a polygon with this many corners
uniform vec2 uCorners[${MAX_CORNERS}]; // as seen from the limit point
uniform float uNear;     // nothing of the polygon's edge is closer to that than this
uniform float uFar;      // or further away than this
// The nesting matrix is uSign * exp(uRate + uSpiral); see flow.js.
uniform mat2 uNest;
uniform mat2 uSpiral;
uniform float uSpiral2;  // uSpiral squared is this multiple of the identity
uniform float uRate;
uniform float uSign;
uniform vec3 uForm;      // xx, xy, yy of the form that measures depth
uniform float uLoss;
uniform float uStride;   // longest safe search step, in layers
uniform mat2 uCircle;
uniform float uLogRadius;
uniform bool uUneven;    // the copy is stretched
uniform bool uSkewed;    // or in perspective
// Escher twist.
uniform bool uTwisted;
uniform vec2 uGamma;
uniform float uSpin;
uniform float uHalfTurn;

uniform int uLayers;
uniform float uFirst;    // largest layer that exists
uniform float uLast;     // and the smallest
uniform float uCrowding; // how far paint in front gives way when passed; see document.js
uniform float uFit;      // device pixels of a picture that fits the window
uniform float uLayerBase;
uniform float uCopy;     // opacity of the nested copy
uniform float uFeather;
uniform float uTint;
uniform float uAnts;     // -1 without a selection, else the phase
uniform vec3 uBackground;
uniform float uHeight;   // picture height in texels
uniform sampler2D uBack;
uniform sampler2D uFront;
uniform sampler2D uSelection;
out vec4 color;

vec2 mul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
mat2 complex(vec2 a) { return mat2(a.x, a.y, -a.y, a.x); }

// The nesting taken t layers deep, for any real t.
mat2 nest(float t) {
  float c, s;
  if (uSpiral2 > 1e-12) {
    float q = sqrt(uSpiral2);
    float up = exp(min((uRate + q) * t, 80.0));
    float down = exp(min((uRate - q) * t, 80.0));
    c = 0.5 * (up + down);
    s = 0.5 * (up - down) / q;
  } else {
    float m = exp(min(uRate * t, 80.0));
    float q = sqrt(max(0.0, -uSpiral2)); // rounding can leave a crumb above zero
    c = m * cos(q * t);
    s = q > 1e-5 ? m * sin(q * t) / q : m * t;
  }
  return mat2(c) + s * uSpiral;
}

float parity(float k) { return uSign < 0.0 && mod(k, 2.0) > 0.5 ? -1.0 : 1.0; }

// How many layers in a point lies. The picture touches no deeper layer there.
float depthOf(vec2 d) {
  if (!uUneven) return (log(length(d)) - uLogRadius) / uRate;
  float t = 0.0;
  for (int i = 0; i < 16; i++) {
    vec2 v = nest(-t) * d;
    float s = uForm.x * v.x * v.x + 2.0 * uForm.y * v.x * v.y + uForm.z * v.y * v.y;
    float jump = clamp(-log(s) * s / (uLoss * dot(v, v)), -uStride, uStride);
    t += jump;
    if (abs(jump) < 1e-3) break;
  }
  return t;
}

// How far inside the picture a point is, blurred over one pixel: 0 to 1.
// Distances are taken from the limit point, which may lie on the very edge.
// There, going through picture coordinates would round them all to nothing.
float cover(vec2 off, mat2 du, vec2 px, float soft) {
  if (uSides > 0) {
    // Most pixels are nowhere near the edge.
    float reach = length(off);
    float blur = length(px);
    if (reach + blur + soft < uNear) return 1.0;
    if (reach - blur > uFar) return 0.0;
    // Measure in pixels, with this one in the middle.
    mat2 toPixels = inverse(du);
    vec2 a = toPixels * (uCorners[uSides - 1] - off);
    float best = 1e30;
    bool inside = false;
    for (int i = 0; i < uSides; i++) {
      vec2 b = toPixels * (uCorners[i] - off);
      vec2 e = b - a;
      vec2 gap = a - e * clamp(dot(a, e) / max(dot(e, e), 1e-12), -1.0, 0.0);
      best = min(best, dot(gap, gap));
      if ((a.y > 0.0) != (b.y > 0.0) && a.x - e.x * a.y / e.y > 0.0) inside = !inside;
      a = b;
    }
    float depth = inside ? sqrt(best) : -sqrt(best);
    return clamp((depth + 0.5) / (1.0 + soft / sqrt(abs(determinant(du)))), 0.0, 1.0);
  }
  if (uRound) {
    vec2 size = vec2(0.5 * uAspect, 0.5);
    vec2 q = (uLimit + off) / size;
    float far = max(length(q), 1e-6);
    vec2 slope = q / (far * size); // of the distance, which is 1 on the edge
    float width = length(slope * du);
    return clamp((1.0 - far + 0.5 * width) / (width + soft * length(slope)), 0.0, 1.0);
  }
  vec2 inside = min(uGapLow + off, uGapHigh - off);
  vec2 e = clamp((inside + 0.5 * px) / (px + soft), 0.0, 1.0);
  return min(e.x, e.y);
}

vec4 sheet(sampler2D image, vec2 uv, mat2 d, float lod) {
  if (!uUneven && !uSkewed) return textureLod(image, uv, lod);
  vec2 k = vec2(0.8 / uAspect, 0.8);
  return textureGrad(image, uv, d[0] * k, d[1] * k);
}

vec4 tinted(vec4 c, float k) {
  vec3 hue = 0.55 + 0.45 * cos(6.28318 * (k * 0.29 + vec3(0.02, 0.35, 0.68)));
  return vec4(mix(c.rgb, hue * dot(c.rgb, vec3(0.3, 0.5, 0.2)) * 1.5, uTint), c.a);
}

vec4 over(vec4 top, vec4 under) { return top + (1.0 - top.a) * under; }

float chosen(vec2 u) {
  return step(0.5, textureLod(uSelection, vec2(u.x / uAspect + 0.5, u.y + 0.5), 0.0).a);
}

void main() {
  vec2 q = vec2(gl_FragCoord.x - 0.5 * uSize.x, 0.5 * uSize.y - gl_FragCoord.y);
  vec3 p = uView * vec3(q, 1.0);
  if (abs(p.z) < 1e-20) p.z = 1e-20;
  vec2 z = p.xy / p.z;
  mat2 onScreen = (mat2(uView[0].xy, uView[1].xy) - outerProduct(z, vec2(uView[0].z, uView[1].z))) / p.z;
  // The limit point itself is on no layer, so look just beside it.
  if (length(z) < 1e-3 * length(onScreen[0])) z += 1e-2 * onScreen[0];
  float r = length(z);

  // Address on the innermost layer that could show here: the point relative
  // to the limit point, and how it moves per pixel.
  vec2 rel;
  mat2 d;
  float last;
  if (uTwisted) {
    vec2 w = mul(uGamma, vec2(log(r), atan(z.y, z.x)));
    float t = (w.x - uLogRadius) / uRate;
    last = clamp(floor(t), uFirst, uLast);
    float phi = w.y - uSpin * t - uHalfTurn * last;
    mat2 e = nest(t - last) * uCircle;
    rel = e * vec2(cos(phi), sin(phi));
    vec2 across = e * vec2(-sin(phi), cos(phi));
    vec2 along = (uRate * rel + uSpiral * rel - uSpin * across) / uRate;
    d = mat2(along, across) * complex(mul(uGamma, vec2(z.x, -z.y) / (r * r))) * onScreen;
  } else {
    last = clamp(floor(depthOf(z)), uFirst, uLast);
    mat2 e = parity(last) * nest(-last);
    rel = e * z;
    d = e * onScreen;
  }
  float first = max(last - float(uLayers) + 1.0, uFirst);
  vec2 way = vec2(uMirror.x * rel.x > 0.0 ? -1.0 : 1.0, uMirror.y * rel.y > 0.0 ? -1.0 : 1.0);
  rel *= way;
  d = mat2(d[0] * way, d[1] * way);

  // Innermost layer first. Each step lays the picture so far into the frame of
  // the layer around it: back sheets, then the copy, then front sheets.
  vec4 sum = vec4(0.0);
  float edge = 0.0;
  float ants = 0.0;
  float rim = 1.0;
  float k = last;
  for (int i = 0; i < ${MAX_LAYERS}; i++) {
    if (k < first) break;
    // Bring the point into perspective. Beyond the horizon there is nothing,
    // nor on a pixel that touches it, which would blur in all that lies there.
    vec2 off = rel;
    mat2 du = d;
    bool seen = true;
    if (uSkewed) {
      float fall = 1.0 - dot(uTilt, rel);
      seen = fall > max(1e-4, length(uTilt * d));
      fall = max(fall, 1e-4);
      off = rel / fall;
      du = (mat2(fall) + outerProduct(rel, uTilt)) * d / (fall * fall);
    }
    vec2 u = uLimit + off;
    vec2 px = vec2(length(vec2(du[0].x, du[1].x)), length(vec2(du[0].y, du[1].y)));
    // Off this layer nothing of it shows, nor of any layer further in, so there
    // is no need to look anything up. Near a rim that is most of them.
    float within = seen ? cover(off, du, px, 0.0) : 0.0;
    if (within <= 0.0) {
      sum = vec4(0.0);
      ants = edge = rim = 0.0;
      rel = uNest * rel;
      d = uNest * d;
      k -= 1.0;
      continue;
    }
    vec2 uv = vec2(u.x / uAspect + 0.5, u.y + 0.5);
    float lod = max(0.0, log2(px.y * uHeight) - 0.35);

    // The copy built so far, clipped to its own shape.
    sum *= edge * uCopy;
    ants *= edge;
    if (sum.a < 0.999) sum = over(sum, tinted(sheet(uBack, uv, du, lod), k + uLayerBase));
    vec4 front = sheet(uFront, uv, du, lod);
    if (uCrowding > 0.0) {
      float past = log(sqrt(abs(determinant(d))) * uFit) / uRate;
      front *= 1.0 - uCrowding * edge * smoothstep(0.35, 1.0, past);
    }
    if (front.a > 0.0) sum = over(tinted(front, k + uLayerBase), sum);

    // The mark is drawn just inside the edge, a pixel and a half wide.
    if (uAnts >= 0.0 && max(px.x, px.y) * uHeight < 14.0 && cover(off, du * 0.001, px * 0.001, 0.0) > 0.5) {
      vec2 s = 1.5 * px;
      float n = chosen(u + vec2(s.x, 0.0)) + chosen(u - vec2(s.x, 0.0)) + chosen(u + vec2(0.0, s.y)) + chosen(u - vec2(0.0, s.y));
      if (chosen(u) > 0.5 && n < 3.5) ants = 1.0;
    }

    edge = uFeather > 0.0 ? cover(off, du, px, uFeather) : within;
    rim = within;
    rel = uNest * rel;
    d = uNest * d;
    k -= 1.0;
  }
  sum *= rim; // the outermost picture ends at a clean edge of its own

  vec3 rgb = sum.rgb + (1.0 - sum.a) * uBackground;
  if (ants > 0.5) {
    rgb = vec3(step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 11.0 - uAnts)));
  }
  color = vec4(rgb, 1.0);
}`;

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
    if (!gl) throw new Error('WebGL 2 is not available');
    this.canvas = canvas;
    this.gl = gl;
    this.build();
  }

  /** Create every GPU object. Called again after a lost context. */
  build() {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(gl.getShaderInfoLog(shader));
      }
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    this.at = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < count; i++) {
      const { name } = gl.getActiveUniform(program, i);
      this.at[name] = gl.getUniformLocation(program, name);
    }
    gl.bindVertexArray(gl.createVertexArray());
    ['uBack', 'uFront', 'uSelection'].forEach((name, slot) => {
      gl.uniform1i(this.at[name], slot);
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      const smooth = slot < 2;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    });
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
    if (sharp) {
      // Keeps layers that are squeezed much more one way than the other crisp.
      const most = Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
      for (const slot of [0, 1]) {
        gl.activeTexture(gl.TEXTURE0 + slot);
        gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, most);
      }
    }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.size = null;
  }

  /** Send the parts of the document that changed since the last frame. */
  sync(doc) {
    const { gl } = this;
    const size = `${doc.w}x${doc.h}`;
    if (this.size !== size || doc.stale) {
      const whole = this.size !== size;
      const { x, y, w, h } = doc.stale ?? doc.all;
      [doc.back, doc.front].forEach((canvas, slot) => {
        gl.activeTexture(gl.TEXTURE0 + slot);
        if (whole) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        } else {
          gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
          gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
        }
        gl.generateMipmap(gl.TEXTURE_2D);
      });
      doc.stale = null;
      this.size = size;
    }
    if (doc.selectionStale) {
      gl.activeTexture(gl.TEXTURE2);
      if (doc.selection) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, doc.selection);
      doc.selectionStale = false;
    }
  }

  draw(view, doc, look) {
    const { gl, at, canvas } = this;
    const { r } = view;
    this.sync(doc);
    const dpr = canvas.width / view.w;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(at.uSize, canvas.width, canvas.height);
    // GLSL matrices are listed by column.
    const matrix = (where, [a, b, c, d]) => gl.uniformMatrix2fv(where, false, [a, c, b, d]);
    const { flow } = r;
    gl.uniformMatrix3fv(at.uView, true, mul3(view.toW, [1 / dpr, 0, 0, 0, 1 / dpr, 0, 0, 0, 1]));
    gl.uniform2f(at.uTilt, ...r.tilt);
    matrix(at.uNest, r.a);
    matrix(at.uSpiral, flow.n);
    matrix(at.uCircle, flow.circle);
    gl.uniform1f(at.uSpiral2, flow.n2);
    gl.uniform1f(at.uRate, flow.rate);
    gl.uniform1f(at.uSign, flow.sign);
    gl.uniform3f(at.uForm, flow.g[0], flow.g[1], flow.g[3]);
    gl.uniform1f(at.uLoss, flow.loss);
    gl.uniform1f(at.uStride, 20 / flow.fastest);
    gl.uniform1f(at.uLogRadius, Math.log(flow.radius));
    gl.uniform1i(at.uUneven, r.uneven);
    gl.uniform1i(at.uSkewed, r.tilted);
    gl.uniform1i(at.uTwisted, r.twist !== 0);
    gl.uniform2f(at.uLimit, r.cx, r.cy);
    const [mx, my] = r.mirror;
    gl.uniform2f(at.uMirror, mx, my);
    // A mirrored side is no edge at all.
    gl.uniform2f(at.uGapLow, mx < 0 ? 1e6 : r.aspect / 2 + r.cx, my < 0 ? 1e6 : 0.5 + r.cy);
    gl.uniform2f(at.uGapHigh, mx > 0 ? 1e6 : r.aspect / 2 - r.cx, my > 0 ? 1e6 : 0.5 - r.cy);
    gl.uniform2f(at.uGamma, r.gx, r.gy);
    gl.uniform1f(at.uSpin, flow.spin);
    gl.uniform1f(at.uHalfTurn, flow.halfTurn);
    gl.uniform1f(at.uAspect, r.aspect);
    // Without a nested copy there is just the picture, to its corners.
    gl.uniform1i(at.uRound, r.round && !doc.single);
    const polygon = doc.single ? null : r.polygon;
    gl.uniform1i(at.uSides, polygon?.length ?? 0);
    if (polygon) {
      const seen = polygon.map(([x, y]) => [x - r.cx, y - r.cy]);
      gl.uniform2fv(at['uCorners[0]'], seen.flat());
      gl.uniform1f(at.uNear, depthIn(polygon, r.cx, r.cy));
      gl.uniform1f(at.uFar, Math.max(...seen.map((p) => Math.hypot(...p))));
    }
    gl.uniform1i(at.uLayers, Math.min(MAX_LAYERS, r.slack + 7));
    gl.uniform1f(at.uFirst, doc.single ? 0 : -1e9);
    gl.uniform1f(at.uLast, doc.single ? 0 : 1e9);
    gl.uniform1f(at.uCrowding, doc.crowding);
    gl.uniform1f(at.uFit, view.fitHeight * dpr);
    gl.uniform1f(at.uLayerBase, view.layer % 100);
    gl.uniform1f(at.uCopy, doc.copy.visible ? doc.copy.opacity : 0);
    gl.uniform1f(at.uFeather, look.feather);
    gl.uniform1f(at.uTint, look.tint ? 0.7 : 0);
    gl.uniform1f(at.uAnts, doc.selection && look.ants !== false ? look.phase || 0 : -1);
    gl.uniform3fv(at.uBackground, look.background);
    gl.uniform1f(at.uHeight, doc.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Colour at a device pixel measured from the top left, as #rrggbb. */
  pick(x, y) {
    const { gl } = this;
    const px = new Uint8Array(4);
    gl.readPixels(Math.floor(x), Math.floor(this.canvas.height - 1 - y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return `#${[...px.subarray(0, 3)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }
}
