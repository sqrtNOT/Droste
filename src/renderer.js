/**
 * Draws the nested picture with one fragment shader pass. No layer is ever
 * drawn as geometry: each pixel works out its own address in log space, then
 * composites the layers that contain it from front (largest) to back.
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
uniform float uFirst;    // frontmost layer that exists
uniform float uLayerBase;
uniform float uAutoCut;
uniform float uFeather;
uniform float uUnderlay;
uniform float uTint;
uniform float uMarks;
uniform vec3 uBackground;
uniform vec2 uHeights;   // picture and mask heights in texels
uniform sampler2D uPicture;
uniform sampler2D uMask;
out vec4 color;

vec2 mul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 expc(vec2 w) { return exp(w.x) * vec2(cos(w.y), sin(w.y)); }

// Distance inside the picture's edge; negative outside.
float inset(vec2 u) {
  vec2 d = vec2(uAspect * 0.5, 0.5) - abs(u);
  return min(d.x, d.y);
}

vec3 layerColor(float k) {
  return 0.55 + 0.45 * cos(6.28318 * (k * 0.29 + vec3(0.02, 0.35, 0.68)));
}

void main() {
  vec2 q = vec2(gl_FragCoord.x - 0.5 * uSize.x, 0.5 * uSize.y - gl_FragCoord.y);
  vec2 d = uOrigin + mul(uStep, q);
  float r = length(d);
  if (r < 1e-18) { color = vec4(uBackground, 1.0); return; }

  vec2 w = mul(uGamma, vec2(log(r), atan(d.y, d.x)));
  float unit = length(uGamma) * length(uStep) / r;  // pixel size per |u - c|

  float last = floor((log(uReach) - w.x) / -uLogA.x);
  float k = max(last - float(uLayers) + 1.0, uFirst);
  vec2 rel = expc(w - k * uLogA);

  vec4 sum = vec4(0.0);
  float cutMark = 0.0;
  float keepMark = 0.0;

  for (int i = 0; i < ${MAX_LAYERS}; i++) {
    if (k > last || sum.a > 0.995) break;
    vec2 next = expc(w - (k + 1.0) * uLogA);
    vec2 u = uLimit + rel;
    float px = unit * length(rel);
    // The edge fades one pixel late so it never shows a seam in the opening.
    float cover = clamp(inset(u) / px + 1.5, 0.0, 1.0);

    if (cover > 0.0) {
      vec2 uv = vec2(u.x / uAspect + 0.5, u.y + 0.5);
      vec4 pic = textureLod(uPicture, uv, max(0.0, log2(px * uHeights.x) - 0.35));
      vec2 m = textureLod(uMask, uv, max(0.0, log2(px * uHeights.y))).rg;
      float npx = unit * length(next);
      float opening = uAutoCut * clamp((inset(uLimit + next) + 0.5 * npx) / (npx + uFeather), 0.0, 1.0);
      float show = cover * (1.0 - max(m.r, opening * (1.0 - m.g)));
      float left = 1.0 - sum.a;
      cutMark += left * cover * m.r * (1.0 - opening);
      keepMark += left * opening * m.g;

      // The picture texture is premultiplied.
      vec3 rgb = mix(pic.rgb, layerColor(k + uLayerBase) * dot(pic.rgb, vec3(0.3, 0.5, 0.2)) * 1.5, uTint);
      sum += left * show * vec4(rgb, pic.a);
    }
    rel = next;
    k += 1.0;
  }

  // Where every layer is cut away, show the enclosing picture as it was before
  // the copy covered it: deepest layer first, ignoring the automatic opening.
  if (uUnderlay > 0.0 && sum.a < 0.995) {
    k = last;
    for (int i = 0; i < ${MAX_LAYERS}; i++) {
      if (i >= uLayers || k < uFirst || sum.a > 0.995) break;
      rel = expc(w - k * uLogA);
      vec2 u = uLimit + rel;
      float px = unit * length(rel);
      float cover = clamp(inset(u) / px + 1.5, 0.0, 1.0);
      if (cover > 0.0) {
        vec2 uv = vec2(u.x / uAspect + 0.5, u.y + 0.5);
        vec4 pic = textureLod(uPicture, uv, max(0.0, log2(px * uHeights.x) - 0.35));
        float cut = textureLod(uMask, uv, max(0.0, log2(px * uHeights.y))).r;
        sum += (1.0 - sum.a) * cover * (1.0 - cut) * pic;
      }
      k -= 1.0;
    }
  }

  vec3 rgb = sum.rgb + (1.0 - sum.a) * uBackground;
  float stripe = 0.35 + 0.3 * step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 10.0));
  rgb = mix(rgb, vec3(1.0, 0.33, 0.27), uMarks * stripe * clamp(cutMark, 0.0, 1.0));
  rgb = mix(rgb, vec3(0.22, 0.78, 0.63), uMarks * stripe * clamp(keepMark, 0.0, 1.0));
  color = vec4(rgb, 1.0);
}`;

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
    if (!gl) throw new Error('WebGL 2 is not available');
    this.canvas = canvas;
    this.gl = gl;
    this.maxTexture = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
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
    gl.uniform1i(this.at.uPicture, 0);
    gl.uniform1i(this.at.uMask, 1);
    gl.bindVertexArray(gl.createVertexArray());
    this.picture = this.texture(0);
    this.mask = this.texture(1);
    this.maskSize = null;
  }

  texture(slot) {
    const { gl } = this;
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  setPicture(source) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.pictureHeight = source.height;
  }

  /** Send only the part of the mask that changed since the last frame. */
  syncMask(mask) {
    const { gl } = this;
    const size = `${mask.w}x${mask.h}`;
    if (!mask.stale && this.maskSize === size) return;
    gl.activeTexture(gl.TEXTURE1);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (this.maskSize !== size) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, mask.w, mask.h, 0, gl.RG, gl.UNSIGNED_BYTE, mask.data);
      this.maskSize = size;
    } else {
      const { x0, y0, x1, y1 } = mask.stale;
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, mask.w);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y0);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1, gl.RG, gl.UNSIGNED_BYTE, mask.data);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.generateMipmap(gl.TEXTURE_2D);
    mask.stale = null;
  }

  draw(view, mask, look) {
    const { gl, at, canvas } = this;
    const { r } = view;
    this.syncMask(mask);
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
    gl.uniform1i(at.uLayers, Math.min(MAX_LAYERS, r.slack + look.layers));
    gl.uniform1f(at.uFirst, mask.isSealed() ? 0 : -1e9);
    gl.uniform1f(at.uLayerBase, view.layer % 100);
    gl.uniform1f(at.uAutoCut, mask.autoCut ? 1 : 0);
    gl.uniform1f(at.uFeather, look.feather);
    gl.uniform1f(at.uUnderlay, look.underlay ? 1 : 0);
    gl.uniform1f(at.uTint, look.tint ? 0.7 : 0);
    gl.uniform1f(at.uMarks, look.marks ? 1 : 0);
    gl.uniform3fv(at.uBackground, look.background);
    gl.uniform2f(at.uHeights, this.pictureHeight, mask.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
