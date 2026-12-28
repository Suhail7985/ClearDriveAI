/**
 * Real-time WebGL2 GPU spatial visibility enhancer.
 *
 * Eliminates the costly GPU -> CPU (getImageData) -> GPU (putImageData) roundtrip
 * by running directly on the phone's GPU at full camera resolution.
 *
 * Operations in YCbCr space:
 * 1. Local base/detail glare halo compression (chroma-gated to preserve red brake lights).
 * 2. Local luminance contrast enhancement (mild-to-moderate fog/haze edge lift).
 * 3. Controlled dark-region shadow lift with gentle chroma noise suppression.
 *
 * Honest scope: Does NOT perform semantic headlight detection, cannot recover
 * sensor-clipped 255 pixels (pair with hardware exposureCompensation where supported),
 * and cannot see through dense opaque fog.
 */

const VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 1.0 - (a_pos.y * 0.5 + 0.5));
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision mediump float;

uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform float u_glare;    // 0..1
uniform float u_fog;      // 0..1
uniform float u_lowLight; // 0..1
uniform int u_mirror;     // 0 or 1

in vec2 v_uv;
out vec4 outColor;

const vec3 LUMA_W = vec3(0.2126, 0.7152, 0.0722);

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
  vec2 uv = u_mirror == 1 ? vec2(1.0 - v_uv.x, v_uv.y) : v_uv;
  vec3 src = texture(u_tex, uv).rgb;
  vec3 ycc = rgbToYCbCr(src);
  float y = ycc.x;

  // Fast 2-ring neighborhood sampling for local base luminance (glare halo) & fog contrast
  vec2 r1 = u_texel * 3.0;
  vec2 r2 = u_texel * 9.0;

  vec3 s1 = texture(u_tex, clamp(uv + vec2( r1.x,  0.0), 0.0, 1.0)).rgb;
  vec3 s2 = texture(u_tex, clamp(uv + vec2(-r1.x,  0.0), 0.0, 1.0)).rgb;
  vec3 s3 = texture(u_tex, clamp(uv + vec2( 0.0,  r1.y), 0.0, 1.0)).rgb;
  vec3 s4 = texture(u_tex, clamp(uv + vec2( 0.0, -r1.y), 0.0, 1.0)).rgb;

  vec3 l1 = texture(u_tex, clamp(uv + vec2( r2.x,  r2.y), 0.0, 1.0)).rgb;
  vec3 l2 = texture(u_tex, clamp(uv + vec2(-r2.x,  r2.y), 0.0, 1.0)).rgb;
  vec3 l3 = texture(u_tex, clamp(uv + vec2( r2.x, -r2.y), 0.0, 1.0)).rgb;
  vec3 l4 = texture(u_tex, clamp(uv + vec2(-r2.x, -r2.y), 0.0, 1.0)).rgb;

  vec3 avgNear = (s1 + s2 + s3 + s4) * 0.25;
  vec3 avgFar  = (l1 + l2 + l3 + l4) * 0.25;

  float baseNear = dot(avgNear, LUMA_W);
  float baseFar  = dot(avgFar, LUMA_W);
  float baseY    = baseNear * 0.55 + baseFar * 0.45;
  float detail   = y - baseY;

  // Chroma saturation proxy (used to avoid dimming red brake lights & vivid signs)
  float maxC = max(src.r, max(src.g, src.b));
  float minC = min(src.r, min(src.g, src.b));
  float sat  = (maxC - minC) / (maxC + 0.001);
  float isRed = smoothstep(0.18, 0.45, src.r - max(src.g, src.b));

  // 1. Controlled dark-region shadow lift (weighted out of bright regions)
  float outY = y;
  if (u_lowLight > 0.001) {
    float gamma = 1.0 - u_lowLight * 0.44;
    float lifted = pow(max(outY, 0.0001), gamma);
    float shadowMask = (1.0 - outY * outY);
    outY = mix(outY, lifted, shadowMask * 0.85);
  }

  // 2. Local contrast dehaze (luminance-only Retinex/unsharp + mild black-floor lift)
  if (u_fog > 0.001) {
    // Dampen boost in ultra-dark noisy shadows and very bright glare cores
    float midMask = smoothstep(0.04, 0.22, outY) * (1.0 - smoothstep(0.75, 0.96, outY));
    float localBoost = detail * (0.65 + u_fog * 1.45) * (0.35 + 0.65 * midMask);
    // Gentle haze veil subtraction proportional to local flat base brightness
    float veil = smoothstep(0.18, 0.72, baseY) * (1.0 - sat * 0.65) * u_fog * 0.14;
    outY = clamp(outY + localBoost - veil, 0.0, 1.0);
  }

  // 3. Spatial base/detail glare halo compression
  if (u_glare > 0.001) {
    float haloThreshold = 0.74 - u_glare * 0.22;
    float haloExcess = max(0.0, baseY - haloThreshold) / max(0.05, 1.0 - haloThreshold);
    float haloMask = smoothstep(0.0, 1.0, haloExcess);
    // Protect saturated red brake lights from being aggressively dimmed
    haloMask *= (1.0 - isRed * 0.75);
    float compress = haloMask * u_glare * 0.34;
    // Compress the broad glare base while preserving crisp high-frequency detail edges
    float compressedBase = outY * (1.0 - compress);
    outY = clamp(compressedBase + detail * (u_glare * 0.55 * haloMask), 0.0, 1.0);
  }

  // Subtle chroma noise smoothing in very dark night pixels
  vec3 avgYcc = rgbToYCbCr(avgNear);
  float darkNoiseMask = (1.0 - smoothstep(0.05, 0.26, y)) * max(u_lowLight, u_fog);
  float outCb = mix(ycc.y, avgYcc.y, darkNoiseMask * 0.45);
  float outCr = mix(ycc.z, avgYcc.z, darkNoiseMask * 0.45);

  outColor = vec4(yCbCrToRgb(vec3(outY, outCb, outCr)), 1.0);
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

export class WebGL2Enhancer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private texture: WebGLTexture;
  private vao: WebGLVertexArrayObject;
  private uTexel: WebGLUniformLocation | null;
  private uGlare: WebGLUniformLocation | null;
  private uFog: WebGLUniformLocation | null;
  private uLowLight: WebGLUniformLocation | null;
  private uMirror: WebGLUniformLocation | null;
  private canvas: HTMLCanvasElement;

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
    if (!gl) {
      throw new Error('WebGL2 context unavailable');
    }
    this.gl = gl;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);

    const program = gl.createProgram();
    if (!program) throw new Error('Failed to create WebGL2 program');
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program) || 'Unknown link error';
      gl.deleteProgram(program);
      throw new Error(info);
    }
    this.program = program;

    const vao = gl.createVertexArray();
    if (!vao) throw new Error('Failed to create VAO');
    this.vao = vao;
    gl.bindVertexArray(vao);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );

    const aPos = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create WebGL2 texture');
    this.texture = tex;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    gl.useProgram(program);
    const uTex = gl.getUniformLocation(program, 'u_tex');
    gl.uniform1i(uTex, 0);

    this.uTexel = gl.getUniformLocation(program, 'u_texel');
    this.uGlare = gl.getUniformLocation(program, 'u_glare');
    this.uFog = gl.getUniformLocation(program, 'u_fog');
    this.uLowLight = gl.getUniformLocation(program, 'u_lowLight');
    this.uMirror = gl.getUniformLocation(program, 'u_mirror');
  }

  render(
    video: HTMLVideoElement,
    weights: { glare: number; fog: number; lowLight: number },
    mirror: boolean,
  ): void {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (w === 0 || h === 0) return;

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const gl = this.gl;
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

    gl.uniform2f(this.uTexel, 1 / w, 1 / h);
    gl.uniform1f(this.uGlare, Math.max(0, Math.min(1, weights.glare)));
    gl.uniform1f(this.uFog, Math.max(0, Math.min(1, weights.fog)));
    gl.uniform1f(this.uLowLight, Math.max(0, Math.min(1, weights.lowLight)));
    gl.uniform1i(this.uMirror, mirror ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose(): void {
    this.gl.deleteTexture(this.texture);
    this.gl.deleteProgram(this.program);
    this.gl.deleteVertexArray(this.vao);
  }
}
