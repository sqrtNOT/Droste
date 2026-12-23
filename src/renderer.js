/**
 * Draws the nested picture with one fragment shader pass. No layer is ever
 * drawn as geometry: each pixel works out its own address in log space, then
 * composites the layers that contain it, from the innermost outward.
 */

import { MAX_LAYERS } from './recursion.js';

const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uSize;
uniform vec2 uOrigin;    // view centre, relative to the limit point
uniform vec2 uStep;      // scene units per device pixel, with rotation
uniform vec2 uLimit;
uniform vec2 uGamma;
uniform vec2 uLogA;
uniform float uAspect;
uniform float uReach;    // farthest picture corner from the limit point
uniform int uLayers;
uniform float uFirst;    // largest layer that exists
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
vec2 expc(vec2 w) { return exp(w.x) * vec2(cos(w.y), sin(w.y)); }

// Distance inside the picture's edge; negative outside.
float inset(vec2 u) {
  vec2 d = vec2(uAspect * 0.5, 0.5) - abs(u);
  return min(d.x, d.y);
}

vec4 tinted(vec4 c, float k) {
  vec3 hue = 0.55 + 0.45 * cos(6.28318 * (k * 0.29 + vec3(0.02, 0.35, 0.68)));
  return vec4(mix(c.rgb, hue * dot(c.rgb, vec3(0.3, 0.5, 0.2)) * 1.5, uTint), c.a);
}

vec4 over(vec4 top, vec4 under) { return top + (1.0 - top.a) * under; }

float chosen(vec2 u, vec2 d) {
  return step(0.5, textureLod(uSelection, vec2((u.x + d.x) / uAspect + 0.5, u.y + d.y + 0.5), 0.0).a);
}

void main() {
  vec2 q = vec2(gl_FragCoord.x - 0.5 * uSize.x, 0.5 * uSize.y - gl_FragCoord.y);
  vec2 d = uOrigin + mul(uStep, q);
  float r = length(d);
  if (r < 1e-18) { color = vec4(uBackground, 1.0); return; }

  vec2 w = mul(uGamma, vec2(log(r), atan(d.y, d.x)));
  float unit = length(uGamma) * length(uStep) / r;  // pixel size per |u - c|

  float last = max(floor((log(uReach) - w.x) / -uLogA.x), uFirst);
  float first = max(last - float(uLayers) + 1.0, uFirst);

  // Innermost layer first. Each step lays the picture so far into the frame of
  // the layer around it: back sheets, then the copy, then front sheets.
  vec4 sum = vec4(0.0);
  float edge = 0.0;
  float ants = 0.0;
  float k = last;
  for (int i = 0; i < ${MAX_LAYERS}; i++) {
    if (k < first) break;
    vec2 rel = expc(w - k * uLogA);
    vec2 u = uLimit + rel;
    float px = unit * length(rel);
    vec2 uv = vec2(u.x / uAspect + 0.5, u.y + 0.5);
    float lod = max(0.0, log2(px * uHeight) - 0.35);

    // The copy built so far, clipped to its own rectangle.
    sum *= edge * uCopy;
    ants *= edge;
    if (sum.a < 0.999) sum = over(sum, tinted(textureLod(uBack, uv, lod), k + uLayerBase));
    vec4 front = textureLod(uFront, uv, lod);
    if (front.a > 0.0) sum = over(tinted(front, k + uLayerBase), sum);

    // The mark is drawn just inside the edge, a pixel and a half wide.
    if (uAnts >= 0.0 && px * uHeight < 14.0 && inset(u) > 0.0) {
      float s = 1.5 * px;
      float n = chosen(u, vec2(s, 0.0)) + chosen(u, vec2(-s, 0.0)) + chosen(u, vec2(0.0, s)) + chosen(u, vec2(0.0, -s));
      if (chosen(u, vec2(0.0)) > 0.5 && n < 3.5) ants = 1.0;
    }

    edge = clamp((inset(u) + 0.5 * px) / (px + uFeather), 0.0, 1.0);
    k -= 1.0;
  }
  // The outermost picture ends at a clean edge of its own.
  if (uFirst > -1e8 && first == uFirst) {
    vec2 rel = expc(w - uFirst * uLogA);
    sum *= clamp(inset(uLimit + rel) / (unit * length(rel)) + 0.5, 0.0, 1.0);
  }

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
    gl.uniform2f(at.uOrigin, view.v0x - r.cx, view.v0y - r.cy);
    gl.uniform2f(at.uStep, view.v1x / dpr, view.v1y / dpr);
    gl.uniform2f(at.uLimit, r.cx, r.cy);
    gl.uniform2f(at.uGamma, r.gx, r.gy);
    gl.uniform2f(at.uLogA, r.ls, r.angle);
    gl.uniform1f(at.uAspect, r.aspect);
    gl.uniform1f(at.uReach, r.rMax);
    gl.uniform1i(at.uLayers, Math.min(MAX_LAYERS, r.slack + 7));
    gl.uniform1f(at.uFirst, doc.closed ? 0 : -1e9);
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
