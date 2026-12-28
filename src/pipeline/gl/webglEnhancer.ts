/**
 * 2-Pass Multi-Scale WebGL2 Real-Time Road Visibility Enhancer
 *
 * Pipeline (runs entirely on the phone GPU — zero CPU pixel readbacks):
 *   Pass 1  (1/4 res FBO):  Dark channel min-pool + luminance map
 *   Pass 1B (1/4 res FBO):  Separable wide Gaussian blur (horizontal)
 *   Pass 1C (1/4 res FBO):  Separable wide Gaussian blur (vertical)
 *                           -> Effective blur radius ~60–90px on 720p!
 *   Pass 2  (Full res):     1. True Dark Channel Prior (DCP) dehazing using
 *                              scene-estimated atmospheric airlight RGB:
 *                              J = (I - A) / max(t, t0) + A
 *                           2. Wide-radius glare bloom subtraction + log-luminance
 *                              highlight compression (chroma-gated to protect red
 *                              brake lights).
 *                           3. Dark-surround visibility lift right next to oncoming
 *                              bright headlights.
 *                           4. Controlled low-light shadow lift + chroma denoise +
 *                              luminance-only local micro-contrast.
 *
 * Honest physics limits:
 *   - Dramatically clears light/moderate/heavy haze, mist, smoke & veiling glare.
 *   - Cannot see through a completely opaque fog wall (zero transmitted light).
 *   - Cannot recover detail inside sensor-clipped (255,255,255) lamp filaments
 *     (use Hardware Exposure EV < 0 where supported to prevent clipping).
 */

export interface EnhanceWeights {
  glare: number; // 0..1
  fog: number; // 0..1
  lowLight: number; // 0..1
  airlight: [number, number, number]; // RGB 0..1
}

const VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Flip V when sampling HTMLVideoElement directly into Pass 1 / Pass 2
const PASS1_PREPROCESS_FS = `#version 300 es
precision mediump float;

uniform sampler2D u_video;
uniform vec2 u_texel;
uniform int u_mirror;

in vec2 v_uv;
out vec4 outColor;

const vec3 LUMA_W = vec3(0.2126, 0.7152, 0.0722);

vec2 videoUv(vec2 uv) {
  float x = u_mirror == 1 ? (1.0 - uv.x) : uv.x;
  return vec2(x, 1.0 - uv.y);
}

void main() {
  // 3x3 min-pool across a wide stride (~16px at full res) for real Dark Channel Prior
  float dark = 1.0;
  float sumY = 0.0;
  float maxY = 0.0;
  float count = 0.0;

  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 off = vec2(float(dx), float(dy)) * u_texel * 4.0;
      vec3 c = texture(u_video, clamp(videoUv(v_uv + off), 0.0, 1.0)).rgb;
      float d = min(c.r, min(c.g, c.b));
      float y = dot(c, LUMA_W);
      dark = min(dark, d);
      sumY += y;
      maxY = max(maxY, y);
      count += 1.0;
    }
  }

  float avgY = sumY / count;
  // R = dark channel, G = local mean luminance, B = local peak luminance
  outColor = vec4(dark, avgY, maxY, 1.0);
}
`;

// Separable 9-tap wide blur (applied H then V at 1/4 res => effective ~70px halo radius!)
const BLUR_FS = `#version 300 es
precision mediump float;

uniform sampler2D u_src;
uniform vec2 u_dir; // (1/w, 0) or (0, 1/h) scaled by stride

in vec2 v_uv;
out vec4 outColor;

void main() {
  // Wide Gaussian weights (sum = 1.0)
  float w0 = 0.1945946;
  float w1 = 0.1533880;
  float w2 = 0.1066590;
  float w3 = 0.0681800;
  float w4 = 0.0744757; // slightly broadened tail for smooth glare halo envelope

  vec3 acc = texture(u_src, clamp(v_uv, 0.0, 1.0)).rgb * w0;
  acc += (texture(u_src, clamp(v_uv + u_dir * 1.5, 0.0, 1.0)).rgb +
          texture(u_src, clamp(v_uv - u_dir * 1.5, 0.0, 1.0)).rgb) * w1;
  acc += (texture(u_src, clamp(v_uv + u_dir * 3.5, 0.0, 1.0)).rgb +
          texture(u_src, clamp(v_uv - u_dir * 3.5, 0.0, 1.0)).rgb) * w2;
  acc += (texture(u_src, clamp(v_uv + u_dir * 6.0, 0.0, 1.0)).rgb +
          texture(u_src, clamp(v_uv - u_dir * 6.0, 0.0, 1.0)).rgb) * w3;
  acc += (texture(u_src, clamp(v_uv + u_dir * 9.0, 0.0, 1.0)).rgb +
          texture(u_src, clamp(v_uv - u_dir * 9.0, 0.0, 1.0)).rgb) * w4;

  outColor = vec4(acc, 1.0);
}
`;

// Pass 2: Full-resolution DCP Dehaze + Multi-Scale Glare Suppression + Local Surround Lift
const COMPOSITE_FS = `#version 300 es
precision mediump float;

uniform sampler2D u_video;
uniform sampler2D u_pyr;      // R=smooth dark channel, G=wide mean Y, B=wide peak Y
uniform vec2 u_texel;
uniform vec3 u_airlight;      // Adaptive atmospheric airlight RGB (0..1)
uniform float u_glare;        // 0..1
uniform float u_fog;          // 0..1
uniform float u_lowLight;     // 0..1
uniform int u_mirror;

in vec2 v_uv;
out vec4 outColor;

const vec3 LUMA_W = vec3(0.2126, 0.7152, 0.0722);

vec2 videoUv(vec2 uv) {
  float x = u_mirror == 1 ? (1.0 - uv.x) : uv.x;
  return vec2(x, 1.0 - uv.y);
}

vec3 rgbToYCbCr(vec3 c) {
  float y  = dot(c, LUMA_W);
  float cb = (c.b - y) * 0.564 + 0.5;
  float cr = (c.r - y) * 0.713 + 0.5;
  return vec3(y, cb, cr);
}

vec3 yCbCrToRgb(vec3 ycc) {
  float y  = ycc.x;
  float cb = ycc.y - 0.5;
  float cr = ycc.z - 0.5;
  return clamp(vec3(
    y + 1.403 * cr,
    y - 0.344 * cb - 0.714 * cr,
    y + 1.773 * cb
  ), 0.0, 1.0);
}

void main() {
  vec2 vuv = videoUv(v_uv);
  vec3 src = texture(u_video, vuv).rgb;
  vec3 pyr = texture(u_pyr, v_uv).rgb;

  float darkSmooth = pyr.r;
  float wideY      = pyr.g;
  float peakY      = pyr.b;

  // Fine local neighborhood (for sharp detail/edge recovery & dark chroma denoise)
  vec2 r1 = u_texel * 2.5;
  vec3 n1 = texture(u_video, clamp(vuv + vec2( r1.x,  0.0), 0.0, 1.0)).rgb;
  vec3 n2 = texture(u_video, clamp(vuv + vec2(-r1.x,  0.0), 0.0, 1.0)).rgb;
  vec3 n3 = texture(u_video, clamp(vuv + vec2( 0.0,  r1.y), 0.0, 1.0)).rgb;
  vec3 n4 = texture(u_video, clamp(vuv + vec2( 0.0, -r1.y), 0.0, 1.0)).rgb;
  vec3 avgNear = (n1 + n2 + n3 + n4) * 0.25;
  float nearY  = dot(avgNear, LUMA_W);

  vec3 color = src;
  float origY = dot(src, LUMA_W);

  // Detect vivid red (protect brake/tail lights from glare dimming)
  float isRed = smoothstep(0.16, 0.42, src.r - max(src.g, src.b));

  // -------------------------------------------------------------------------
  // 1. TRUE DARK CHANNEL PRIOR (DCP) DEHAZING (Fog / Haze removal)
  //    J(x) = (I(x) - A) / max(t(x), t0) + A
  // -------------------------------------------------------------------------
  if (u_fog > 0.005) {
    vec3 A = clamp(u_airlight, vec3(0.55), vec3(0.99));
    float maxA = max(A.r, max(A.g, A.b));

    // Local normalized dark channel (blend pixel dark channel with wide smoothed dark)
    float pixDark = min(src.r / A.r, min(src.g / A.g, src.b / A.b));
    float normDark = mix(darkSmooth / maxA, pixDark, 0.35);

    // Stronger omega removes more atmospheric veil; clamp t0 to prevent black crush & noise explosion
    float omega = 0.58 + u_fog * 0.36; // 0.58 -> 0.94
    float t0 = mix(0.45, 0.18, u_fog);
    float t = clamp(1.0 - omega * normDark, t0, 1.0);

    // Avoid over-dehazing sky regions where dark channel ~= airlight
    vec3 recovered = (color - A) / t + A;
    recovered = clamp(recovered, 0.0, 1.0);

    // Blend DCP result with original based on slider strength
    float fogMix = u_fog * 0.92;
    color = mix(color, recovered, fogMix);

    // Slight adaptive contrast S-curve + saturation restore (haze washes out color)
    vec3 yccD = rgbToYCbCr(color);
    float yD = yccD.x;
    float sCurve = yD * yD * (3.0 - 2.0 * yD);
    yD = mix(yD, sCurve, u_fog * 0.42);
    // Crisp local micro-contrast on luminance only
    float micro = (origY - nearY) * (u_fog * 1.15);
    yD = clamp(yD + micro * smoothstep(0.03, 0.15, yD), 0.0, 1.0);
    // Gently restore natural color saturation lost to fog scatter
    float satBoost = 1.0 + u_fog * 0.28;
    float cbD = clamp((yccD.y - 0.5) * satBoost + 0.5, 0.0, 1.0);
    float crD = clamp((yccD.z - 0.5) * satBoost + 0.5, 0.0, 1.0);
    color = yCbCrToRgb(vec3(yD, cbD, crD));
  }

  // -------------------------------------------------------------------------
  // 2. MULTI-SCALE HEADLIGHT GLARE SUPPRESSION & DARK-SURROUND LIFT
  // -------------------------------------------------------------------------
  vec3 ycc = rgbToYCbCr(color);
  float y = ycc.x;
  float detail = y - nearY;

  if (u_glare > 0.005) {
    // (a) Wide-halo veiling glare subtraction around bright sources (from 1/4-res blur)
    float bloomMask = smoothstep(0.32, 0.88, max(wideY, peakY * 0.72));
    bloomMask *= (1.0 - isRed * 0.78);
    // Subtract smooth veiling glare veil stronger on mid-bright haze pixels, preserving core edges
    float veilSub = bloomMask * u_glare * 0.34 * smoothstep(0.22, 0.78, y);
    y = max(0.0, y - veilSub);

    // (b) Smooth Reinhard / log-domain highlight compression on bright cores
    float thresh = mix(0.68, 0.40, u_glare);
    if (y > thresh) {
      float excess = (y - thresh) / max(0.05, 1.0 - thresh);
      float strength = 1.2 + u_glare * 3.8;
      float compressed = thresh + (1.0 - thresh) * (excess / (1.0 + excess * strength));
      float coreGate = 1.0 - isRed * 0.75;
      y = mix(y, compressed, coreGate * (0.55 + u_glare * 0.45));
    }

    // (c) Dark-surround visibility lift right next to oncoming headlights!
    // When a blinding headlight is nearby (peakY high) and the current pixel is dark road,
    // boost visibility cleanly so lane lines, curbs, and obstacles stand out!
    float glareNearby = smoothstep(0.55, 0.95, peakY) * (1.0 - smoothstep(0.12, 0.55, y));
    float surroundGamma = 1.0 - u_glare * 0.48 * glareNearby;
    float surroundLift = pow(max(y, 0.0005), surroundGamma);
    y = mix(y, surroundLift, glareNearby * 0.85);

    // (d) Keep sharp high-frequency edges crisp inside glare zones
    y = clamp(y + detail * (u_glare * 0.95 * bloomMask), 0.0, 1.0);
  }

  // -------------------------------------------------------------------------
  // 3. CONTROLLED LOW-LIGHT SHADOW LIFT + DARK CHROMA NOISE GUARD
  // -------------------------------------------------------------------------
  if (u_lowLight > 0.005) {
    float gamma = 1.0 - u_lowLight * 0.52;
    float lifted = pow(max(y, 0.0005), gamma);
    // Keep bright lights controlled while lifting dark roads strongly
    float shadowWeight = (1.0 - smoothstep(0.08, 0.78, y));
    y = mix(y, lifted, shadowWeight * 0.9);
  }

  // Gentle chroma denoise in dark shadows so lifted ISO noise stays clean
  vec3 avgYcc = rgbToYCbCr(avgNear);
  float noiseMask = (1.0 - smoothstep(0.04, 0.25, origY)) * max(u_lowLight, u_fog);
  float cb = mix(ycc.y, avgYcc.y, noiseMask * 0.55);
  float cr = mix(ycc.z, avgYcc.z, noiseMask * 0.55);

  outColor = vec4(yCbCrToRgb(vec3(y, cb, cr)), 1.0);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create WebGL2 shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const program = gl.createProgram();
  if (!program) throw new Error('Failed to create WebGL2 program');
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, 'a_pos');
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) || 'Unknown link error';
    gl.deleteProgram(program);
    throw new Error(info);
  }
  return program;
}

interface RenderTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
}

function createTarget(gl: WebGL2RenderingContext, width: number, height: number): RenderTarget {
  const tex = gl.createTexture();
  const fbo = gl.createFramebuffer();
  if (!tex || !fbo) throw new Error('Failed to allocate WebGL2 FBO');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, width, height };
}

function destroyTarget(gl: WebGL2RenderingContext, target: RenderTarget | null): void {
  if (!target) return;
  gl.deleteFramebuffer(target.fbo);
  gl.deleteTexture(target.tex);
}

export class WebGL2Enhancer {
  private gl: WebGL2RenderingContext;
  private canvas: HTMLCanvasElement;
  private vao: WebGLVertexArrayObject;
  private vbo: WebGLBuffer;
  private videoTex: WebGLTexture;

  private p1Program: WebGLProgram;
  private blurProgram: WebGLProgram;
  private compProgram: WebGLProgram;

  private rtA: RenderTarget | null = null;
  private rtB: RenderTarget | null = null;

  private p1Loc: { video: WebGLUniformLocation | null; texel: WebGLUniformLocation | null; mirror: WebGLUniformLocation | null };
  private blurLoc: { src: WebGLUniformLocation | null; dir: WebGLUniformLocation | null };
  private compLoc: {
    video: WebGLUniformLocation | null;
    pyr: WebGLUniformLocation | null;
    texel: WebGLUniformLocation | null;
    airlight: WebGLUniformLocation | null;
    glare: WebGLUniformLocation | null;
    fog: WebGLUniformLocation | null;
    lowLight: WebGLUniformLocation | null;
    mirror: WebGLUniformLocation | null;
  };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL2 context unavailable');
    this.gl = gl;

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    this.p1Program = createProgram(gl, VERTEX_SHADER, PASS1_PREPROCESS_FS);
    this.blurProgram = createProgram(gl, VERTEX_SHADER, BLUR_FS);
    this.compProgram = createProgram(gl, VERTEX_SHADER, COMPOSITE_FS);

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) throw new Error('Failed to create WebGL2 geometry');
    this.vao = vao;
    this.vbo = vbo;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const bindPos = (prog: WebGLProgram) => {
      const loc = gl.getAttribLocation(prog, 'a_pos');
      if (loc >= 0) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      }
    };
    bindPos(this.p1Program);
    bindPos(this.blurProgram);
    bindPos(this.compProgram);

    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create video texture');
    this.videoTex = tex;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.p1Loc = {
      video: gl.getUniformLocation(this.p1Program, 'u_video'),
      texel: gl.getUniformLocation(this.p1Program, 'u_texel'),
      mirror: gl.getUniformLocation(this.p1Program, 'u_mirror'),
    };
    this.blurLoc = {
      src: gl.getUniformLocation(this.blurProgram, 'u_src'),
      dir: gl.getUniformLocation(this.blurProgram, 'u_dir'),
    };
    this.compLoc = {
      video: gl.getUniformLocation(this.compProgram, 'u_video'),
      pyr: gl.getUniformLocation(this.compProgram, 'u_pyr'),
      texel: gl.getUniformLocation(this.compProgram, 'u_texel'),
      airlight: gl.getUniformLocation(this.compProgram, 'u_airlight'),
      glare: gl.getUniformLocation(this.compProgram, 'u_glare'),
      fog: gl.getUniformLocation(this.compProgram, 'u_fog'),
      lowLight: gl.getUniformLocation(this.compProgram, 'u_lowLight'),
      mirror: gl.getUniformLocation(this.compProgram, 'u_mirror'),
    };
  }

  private ensureTargets(fullW: number, fullH: number): void {
    const pw = Math.max(64, Math.round(fullW / 4));
    const ph = Math.max(64, Math.round(fullH / 4));
    if (this.rtA && this.rtA.width === pw && this.rtA.height === ph) return;
    destroyTarget(this.gl, this.rtA);
    destroyTarget(this.gl, this.rtB);
    this.rtA = createTarget(this.gl, pw, ph);
    this.rtB = createTarget(this.gl, pw, ph);
  }

  render(video: HTMLVideoElement, weights: EnhanceWeights, mirror: boolean): void {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (w === 0 || h === 0) return;

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    this.ensureTargets(w, h);
    const rtA = this.rtA!;
    const rtB = this.rtB!;
    const gl = this.gl;

    gl.bindVertexArray(this.vao);

    // Upload live video frame once
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

    // Pass 1: 1/4-res Dark channel min-pool + luma map -> rtA
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtA.fbo);
    gl.viewport(0, 0, rtA.width, rtA.height);
    gl.useProgram(this.p1Program);
    gl.uniform1i(this.p1Loc.video, 0);
    gl.uniform2f(this.p1Loc.texel, 1 / w, 1 / h);
    gl.uniform1i(this.p1Loc.mirror, mirror ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Pass 1B: Horizontal wide blur (rtA -> rtB)
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtB.fbo);
    gl.viewport(0, 0, rtB.width, rtB.height);
    gl.useProgram(this.blurProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtA.tex);
    gl.uniform1i(this.blurLoc.src, 0);
    gl.uniform2f(this.blurLoc.dir, 1.5 / rtA.width, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Pass 1C: Vertical wide blur (rtB -> rtA)
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtA.fbo);
    gl.viewport(0, 0, rtA.width, rtA.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtB.tex);
    gl.uniform1i(this.blurLoc.src, 0);
    gl.uniform2f(this.blurLoc.dir, 0, 1.5 / rtB.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Pass 2: Full-res composite -> screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.compProgram);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.uniform1i(this.compLoc.video, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, rtA.tex);
    gl.uniform1i(this.compLoc.pyr, 1);

    gl.uniform2f(this.compLoc.texel, 1 / w, 1 / h);
    gl.uniform3f(
      this.compLoc.airlight,
      weights.airlight[0],
      weights.airlight[1],
      weights.airlight[2],
    );
    gl.uniform1f(this.compLoc.glare, Math.max(0, Math.min(1, weights.glare)));
    gl.uniform1f(this.compLoc.fog, Math.max(0, Math.min(1, weights.fog)));
    gl.uniform1f(this.compLoc.lowLight, Math.max(0, Math.min(1, weights.lowLight)));
    gl.uniform1i(this.compLoc.mirror, mirror ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose(): void {
    destroyTarget(this.gl, this.rtA);
    destroyTarget(this.gl, this.rtB);
    this.gl.deleteTexture(this.videoTex);
    this.gl.deleteProgram(this.p1Program);
    this.gl.deleteProgram(this.blurProgram);
    this.gl.deleteProgram(this.compProgram);
    this.gl.deleteBuffer(this.vbo);
    this.gl.deleteVertexArray(this.vao);
  }
}
