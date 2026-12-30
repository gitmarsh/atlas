// Draws one frame of the Atlas mascot: the A-mark in brushed silver and orange
// enamel, a blue glass ball and its thin orange orbit. Every mascot on the page
// shares one WebGL renderer, so a long chat can show as many as it likes.
import { arch, outlines, swoosh } from "./atlas-shape.js";
const COMMON = `#version 300 es
precision highp float;
uniform float uHalf, uLight, uTime, uSheen, uFine, uVoice, uThink, uListen, uSpeak, uShift;
uniform vec3 uBall;
uniform float uSize;
const float CAM = 6.0;
vec4 project(vec3 p) {
  float w = CAM - p.z;
  return vec4(p.x * CAM / uHalf, (p.y - uShift) * CAM / uHalf, (w * 11.0 - 36.0) / 7.0, w);
}
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
vec3 show(vec3 c) { c = max(c, 0.0); c = c * (1.0 + c * 0.12) / (1.0 + c * 0.32); return pow(c, vec3(1.0 / 2.2)); }
`;
const METAL_VS = `${COMMON}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aAlong;
uniform mat3 uTurn;
uniform float uPart;
out vec3 vPos, vNormal, vRaw;
out vec3 vAcross;
out vec2 vAlong;
void main() {
  vec3 p = aPos;
  if (uPart > 0.5) {
    // The orange blade floats in front, and rises with the voice.
    p.z += 0.16 + 0.16 * uSpeak * uVoice;
    p.y += 0.13 * uSpeak * uVoice * (1.0 - smoothstep(0.0, 1.0, abs(p.x + 0.13) / 0.9));
  }
  vRaw = p;
  vPos = uTurn * p;
  vNormal = uTurn * aNormal;
  vAcross = uTurn * vec3(0.0, 0.0, 1.0);
  vAlong = aAlong;
  gl_Position = project(vPos);
}`;
const METAL_FS = `${COMMON}
in vec3 vPos, vNormal, vRaw, vAcross;
in vec2 vAlong;
uniform float uPart;
out vec4 color;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float strip(float v, float at, float wide, float soft) { return 1.0 - smoothstep(wide, wide + soft, abs(v - at)); }
// A photo studio: a big light overhead, tall ones at the sides, a dim floor.
float studio(vec3 d) {
  float swing = 0.35 * sin(uSheen);
  float side = d.x + swing;
  float base = mix(mix(0.045, 0.17, smoothstep(-0.7, 0.9, d.y)), mix(0.2, 0.62, smoothstep(-0.8, 0.7, d.y)), uLight);
  float over = strip(d.y, 0.78, 0.13, 0.3);
  float left = strip(side, -0.62, 0.1, 0.24) * smoothstep(-0.7, 0.1, d.y);
  float right = strip(side, 0.5, 0.05, 0.2) * smoothstep(-0.8, 0.0, d.y);
  float low = strip(d.y, -0.62, 0.05, 0.22) * 0.35;
  return base + (over * 1.0 + left * 1.15 + right * 0.8 + low) * mix(1.0, 0.95, uLight);
}
void main() {
  vec3 n = normalize(vNormal);
  vec3 view = normalize(vec3(0.0, uShift, CAM) - vPos);
  if (dot(n, view) < 0.0) n = -n;
  float ring = vAlong.y * 6.28318;
  // How close this is to a rounded corner of the bar.
  float bevel = pow(abs(sin(2.0 * ring)), 1.6);
  float front = smoothstep(0.35, 0.9, abs(normalize(vNormal).z));
  // The ball lights what is near it.
  vec3 to = uBall - vPos;
  float far = length(to);
  vec3 l = to / far;
  float near = 1.0 / (1.0 + 5.0 * max(0.0, far - uSize) * max(0.0, far - uSize) + 1.6 * max(0.0, far - uSize));
  vec3 blue = lin(vec3(0.27, 0.68, 1.0));
  float fresnel = pow(1.0 - max(dot(n, view), 0.0), 4.0);
  vec3 c;
  if (uPart < 0.5) {
    // Brushed along the blade, so the light smears across it.
    float grain = noise(vec2(vRaw.x * 5.0 + vRaw.y * 3.0, vAlong.y * 520.0)) - 0.5;
    grain += 0.6 * (noise(vec2(vRaw.x * 9.0 - vRaw.y * 4.0, vAlong.y * 1100.0)) - 0.5);
    grain *= 0.6 * uFine * front;
    vec3 across = normalize(cross(n, vec3(0.0, 0.0, 1.0)) + vec3(1e-4, 1.0, 0.0) * 0.6);
    float light = 0.0;
    for (int i = -2; i <= 2; i++) {
      vec3 m = normalize(n + across * (float(i) * 0.085 + grain * 0.16));
      light += studio(reflect(-view, m));
    }
    light /= 5.0;
    // A slow bend of the face, as in the big arches: one half catches the light.
    float bend = smoothstep(0.08, 0.92, vAlong.x);
    float roll = 0.5 + 0.5 * sin(bend * 9.0 - 1.1 + 0.5 * sin(uSheen * 0.7));
    light *= mix(0.62, 1.32, roll);
    light += front * mix(0.1, 0.05, uLight) * (1.0 + grain);
    light *= 1.0 + 0.32 * grain;
    vec3 tint = mix(vec3(0.95, 0.97, 1.0), vec3(0.86, 0.92, 1.0), uLight);
    c = tint * light * mix(1.0, 0.8, uLight);
    c += bevel * mix(0.34, 0.2, uLight) * (0.5 + 0.8 * roll) * smoothstep(-0.5, 0.7, n.y + 0.4 * n.z);
    c += fresnel * 0.25;
    // Shade cast by the orange blade.
    float mid = -0.11 - 0.75 * (vRaw.x + 0.1) * (vRaw.x + 0.1);
    float shade = exp(-pow((vRaw.y - mid) / 0.15, 2.0)) * smoothstep(0.86, 0.5, vRaw.x) * step(0.0, vRaw.z);
    c *= 1.0 - 0.55 * shade;
    // Orange bounces off the enamel into the silver above it.
    c += lin(vec3(0.94, 0.45, 0.08)) * exp(-pow((vRaw.y - mid - 0.2) / 0.2, 2.0)) * smoothstep(0.8, 0.3, abs(vRaw.x)) * (mix(0.16, 0.08, uLight) + 0.5 * uSpeak * uVoice);
    // While thinking, a band of light runs up one leg and down the other.
    float run = fract(uTime * 0.62) * 1.5 - 0.25;
    c += uThink * exp(-pow((vAlong.x - run) / 0.07, 2.0)) * mix(0.75, 0.45, uLight);
  } else {
    vec3 deep = lin(vec3(0.76, 0.3, 0.02)), body = lin(vec3(0.95, 0.52, 0.1)), pale = lin(vec3(1.0, 0.72, 0.36));
    float lit = clamp(0.5 + 0.5 * dot(n, normalize(vec3(-0.35, 0.85, 0.5))), 0.0, 1.0);
    c = mix(deep, body, smoothstep(0.15, 0.72, lit));
    c = mix(c, pale, smoothstep(0.78, 1.0, lit) * 0.8);
    c *= mix(1.25, 1.12, uLight);
    // Darker toward the feet, bright over the crown.
    float foot = smoothstep(0.0, 0.42, vAlong.x) * smoothstep(1.0, 0.6, vAlong.x);
    c *= mix(vec3(0.62, 0.4, 0.3), vec3(1.08), foot);
    c = mix(c, pale, bevel * 0.3 * (0.4 + 0.6 * foot));
    // A clear, glossy coat.
    c += studio(reflect(-view, n)) * (0.07 + 0.5 * fresnel);
    c += body * (mix(0.18, 0.0, uLight) + 0.75 * uSpeak * uVoice);
    blue = vec3(0.16, 0.2, 0.24);
  }
  float facing = max(0.0, 0.35 + 0.65 * dot(n, l));
  float mirror = pow(max(0.0, dot(reflect(-view, n), l)), 14.0);
  c += blue * near * (facing * 0.6 + mirror * 1.5) * mix(1.1, 0.55, uLight) * (1.0 + 0.8 * uListen * uVoice);
  color = vec4(show(c), 1.0);
}`;
const RING_VS = `${COMMON}
layout(location=0) in vec2 aAt;
uniform vec4 uOrbit; // radius, rise, lean, where the ball is
uniform float uTail;
out float vAge, vSide;
vec3 on(float a) {
  vec3 p = vec3(cos(a) * uOrbit.x, 0.0, sin(a) * uOrbit.x);
  p.yz = vec2(-p.z * sin(uOrbit.y), p.z * cos(uOrbit.y));
  float c = cos(uOrbit.z), s = sin(uOrbit.z);
  return vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z);
}
void main() {
  float a = uOrbit.w - aAt.x * 6.28318 * mix(1.0, 0.8, uTail);
  vec4 p = project(on(a)), q = project(on(a - 0.02));
  vec2 along = normalize(q.xy / q.w - p.xy / p.w);
  float wide = mix(0.011, mix(0.05, 0.006, pow(aAt.x, 0.6)), uTail) + (1.0 - uFine) * 0.012;
  vSide = aAt.y;
  vAge = aAt.x;
  p.xy += vec2(-along.y, along.x) * aAt.y * wide * CAM / uHalf;
  gl_Position = p;
}`;
const RING_FS = `${COMMON}
in float vAge, vSide;
uniform float uTail, uPower;
out vec4 color;
void main() {
  float round = sqrt(max(0.0, 1.0 - vSide * vSide));
  float a = min(1.0, uPower * mix(1.0, pow(1.0 - vAge, 1.4), uTail) * smoothstep(0.0, 0.7, round));
  vec3 c = mix(vec3(0.8, 0.36, 0.03), vec3(1.0, 0.64, 0.24), round * 0.7 + 0.3 * vSide);
  c = mix(c, vec3(1.0, 0.86, 0.66), uTail * (1.0 - uLight) * pow(1.0 - vAge, 9.0));
  color = vec4(c * a, a);
}`;
const BALL_VS = `${COMMON}
layout(location=0) in vec2 aAt;
uniform float uGrow;
out vec2 vAt, vClip;
void main() {
  vAt = aAt * uGrow;
  gl_Position = project(uBall);
  gl_Position.xy += vAt * uSize * CAM / uHalf;
  vClip = gl_Position.xy / gl_Position.w;
}`;
const BALL_FS = `${COMMON}
in vec2 vAt, vClip;
uniform sampler2D uScene;
out vec4 color;
float blob(vec2 p, vec2 at, vec2 size, float tilt) {
  p -= at; float c = cos(tilt), s = sin(tilt);
  p = vec2(p.x * c + p.y * s, p.y * c - p.x * s) / size;
  return smoothstep(1.0, 0.55, length(p));
}
void main() {
  float r = length(vAt);
  float edge = fwidth(r);
  float a = 1.0 - smoothstep(1.0 - edge, 1.0, r);
  if (a <= 0.0) discard;
  float z = sqrt(max(0.0, 1.0 - r * r));
  float rim = pow(1.0 - z, 2.2);
  // Glass turns what is behind it upside down.
  vec2 mid = vClip - vAt * uSize * CAM / uHalf / (CAM - uBall.z);
  vec2 bent = mid - vAt * (0.55 + 0.9 * (1.0 - z)) * uSize * CAM / uHalf / (CAM - uBall.z) * 1.5;
  vec4 behind = texture(uScene, bent * 0.5 + 0.5);
  float glow = uListen * uVoice;
  float pool = exp(-dot((vAt - vec2(0.05, -0.55)) * vec2(1.0, 1.35), (vAt - vec2(0.05, -0.55)) * vec2(1.0, 1.35)) * 3.2);
  vec3 night = mix(vec3(0.015, 0.11, 0.27), vec3(0.03, 0.3, 0.62), smoothstep(0.7, -0.7, vAt.y));
  night = mix(night, vec3(0.42, 0.83, 1.0), pool * 0.85);
  night += vec3(0.16, 0.5, 0.85) * rim * 0.95;
  vec3 day = mix(vec3(0.17, 0.43, 0.63), vec3(0.4, 0.7, 0.88), smoothstep(0.75, -0.55, vAt.y));
  day = mix(day, vec3(0.86, 0.96, 1.0), pool * 0.8);
  day = mix(day, vec3(0.1, 0.33, 0.53), smoothstep(0.35, 0.95, rim) * 0.75);
  vec3 c = mix(night, day, uLight);
  vec3 seen = mix(behind.rgb, behind.rgb * vec3(0.5, 0.78, 1.0), 0.8);
  c = mix(c, seen + c * 0.18, behind.a * 0.62 * smoothstep(0.0, 0.5, z));
  c += vec3(0.25, 0.55, 0.8) * glow * (0.35 + pool);
  // The studio lights, mirrored in the glass.
  float shine = blob(vAt, vec2(-0.36, 0.5), vec2(0.34, 0.17), 0.62) * 0.92;
  shine += blob(vAt, vec2(0.52, 0.42), vec2(0.1, 0.2), 0.7) * 0.5;
  shine += smoothstep(0.035, 0.0, abs(r - 0.93)) * smoothstep(-0.2, 0.9, dot(vAt, vec2(-0.5, 0.85))) * 0.65;
  c = mix(c, vec3(1.0), clamp(shine, 0.0, 1.0));
  a *= mix(0.97, 0.94, uLight);
  color = vec4(clamp(c, 0.0, 1.0) * a, a);
}`;
const GLOW_FS = `${COMMON}
in vec2 vAt, vClip;
uniform float uGrow;
out vec4 color;
void main() {
  float r = length(vAt);
  float far = clamp((r - 0.8) / (uGrow - 0.8), 0.0, 1.0);
  float g = pow(1.0 - far, 3.0) * mix(0.55, 0.3, uLight) * (1.0 + 0.9 * uListen * uVoice);
  // Gone before the edge of the canvas, so it is never cut off.
  g *= smoothstep(1.0, 0.78, max(abs(vClip.x), abs(vClip.y)));
  vec3 c = mix(vec3(0.1, 0.5, 0.95), vec3(0.3, 0.66, 0.92), uLight);
  color = vec4(c * g, g * mix(0.35, 1.0, uLight));
}`;
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v) => Math.min(1, Math.max(0, v));
const TAU = Math.PI * 2;
// Where the top of the arch is.
const CROWN = [0.053, 0.796];
// The pose of everything for one frame. `room` is 0 at avatar size and 1 at
// full size: small mascots fill their box more and keep a tighter orbit.
export function pose(f, room) {
    const yaw = 0.36 * Math.sin(f.time * 0.62) * (1 - 0.45 * f.listen);
    const pitch = 0.05 + 0.06 * Math.sin(f.time * 0.8 + 1) + 0.1 * f.listen;
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
    // Column by column: turn left and right, then nod.
    const turn = [cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy];
    const size = mix(0.3, 0.25, room) * (1 + 0.1 * f.listen * f.voice);
    const orbit = { radius: mix(1.04, 1.5, room), rise: mix(0.42, 0.28, room), lean: 0.52 + 0.04 * Math.sin(f.time * 0.5) };
    const [x, z] = [Math.cos(f.orbit) * orbit.radius, Math.sin(f.orbit) * orbit.radius];
    const y = -z * Math.sin(orbit.rise);
    const [cl, sl] = [Math.cos(orbit.lean), Math.sin(orbit.lean)];
    const fly = [x * cl - y * sl, x * sl + y * cl, z * Math.cos(orbit.rise)];
    // On the arch it rocks from side to side, and hops with the voice.
    const roll = 0.13 * Math.sin(f.time * 1.7) * (1 - 0.6 * f.speak);
    const hop = mix(0.18, 0.26, room) * f.speak * f.voice;
    const sit = [CROWN[0] + roll, CROWN[1] - 1.05 * roll * roll + size + 0.012 + hop, 0];
    const seat = [0, 1, 2].map((i) => turn[i] * sit[0] + turn[i + 3] * sit[1] + turn[i + 6] * sit[2]);
    const p = f.perch;
    // It swings up and over on its way, so it never cuts through the arch.
    const ball = [0, 1, 2].map((i) => mix(fly[i], seat[i], p) + (i === 1 ? mix(0.5, 1.1, room) * p * (1 - p) : 0));
    return { turn, ball, size, orbit, half: mix(1.36, 1.72, room), shift: 0.14 + mix(0.24, 0, room) * f.perch };
}
function build() {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true });
    if (!gl)
        return null;
    const program = (vs, fs) => {
        const use = gl.createProgram();
        for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, text);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost())
                throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
            gl.attachShader(use, shader);
        }
        gl.linkProgram(use);
        const found = new Map();
        return {
            use,
            at(name) {
                if (!found.has(name))
                    found.set(name, gl.getUniformLocation(use, name));
                return found.get(name);
            },
        };
    };
    const shape = (data, sizes, index) => {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        const stride = sizes.reduce((a, b) => a + b, 0);
        let offset = 0;
        sizes.forEach((n, i) => {
            gl.enableVertexAttribArray(i);
            gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride * 4, offset * 4);
            offset += n;
        });
        if (index) {
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
        }
        return { vao, count: index ? index.length : data.length / stride };
    };
    const solid = (m) => shape(m.data, [3, 3, 2], m.index);
    const blades = [solid(arch()), solid(swoosh())];
    const loop = [];
    for (let i = 0; i <= 180; i++)
        loop.push(i / 180, -1, i / 180, 1);
    const ribbon = shape(new Float32Array(loop), [2]);
    const square = shape(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), [2]);
    const metal = program(METAL_VS, METAL_FS);
    const line = program(RING_VS, RING_FS);
    const glass = program(BALL_VS, BALL_FS);
    const glow = program(BALL_VS, GLOW_FS);
    // A small picture of the metal, for the glass ball to look through.
    const VIEW = 320;
    const view = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, view);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, VIEW, VIEW, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [key, value] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ])
        gl.texParameteri(gl.TEXTURE_2D, key, value);
    const target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, view, 0);
    const deep = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, deep);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, VIEW, VIEW);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, deep);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return {
        canvas,
        draw(pixels, width, f) {
            if (canvas.width < pixels)
                canvas.width = canvas.height = pixels;
            const { turn, ball, size, orbit, half, shift } = pose(f, clamp((width - 56) / 144));
            const start = (p) => {
                gl.useProgram(p.use);
                const set = (name, value) => gl.uniform1f(p.at(name), value);
                set("uHalf", half);
                set("uShift", shift);
                set("uLight", f.light ? 1 : 0);
                set("uTime", f.time);
                set("uSheen", f.sheen);
                // The brushing is too fine for an avatar.
                set("uFine", clamp((pixels - 90) / 240));
                set("uVoice", f.voice);
                set("uThink", f.think);
                set("uListen", f.listen);
                set("uSpeak", f.speak);
                set("uSize", size);
                gl.uniform3f(p.at("uBall"), ball[0], ball[1], ball[2]);
                return set;
            };
            const drawMetal = () => {
                gl.enable(gl.DEPTH_TEST);
                gl.disable(gl.BLEND);
                gl.clearColor(0, 0, 0, 0);
                gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
                const set = start(metal);
                gl.uniformMatrix3fv(metal.at("uTurn"), false, turn);
                blades.forEach((b, i) => {
                    set("uPart", i);
                    gl.bindVertexArray(b.vao);
                    gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_SHORT, 0);
                });
            };
            gl.bindFramebuffer(gl.FRAMEBUFFER, target);
            gl.viewport(0, 0, VIEW, VIEW);
            drawMetal();
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, pixels, pixels);
            drawMetal();
            gl.enable(gl.BLEND);
            gl.depthMask(false);
            let set = start(line);
            gl.uniform4f(line.at("uOrbit"), orbit.radius, orbit.rise, orbit.lean, f.orbit);
            gl.bindVertexArray(ribbon.vao);
            for (const [tail, power] of [
                [0, (f.light ? 0.42 : 0.38) + 0.15 * f.think],
                [1, (1 + 0.25 * f.think) * clamp(1 - f.perch * 1.6)],
            ]) {
                set("uTail", tail);
                set("uPower", power);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, ribbon.count);
            }
            gl.bindVertexArray(square.vao);
            set = start(glow);
            set("uGrow", 2.7);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            set = start(glass);
            set("uGrow", 1.02);
            gl.bindTexture(gl.TEXTURE_2D, view);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            gl.depthMask(true);
        },
    };
}
let shared;
function scene() {
    if (shared === undefined) {
        try {
            shared = build();
        }
        catch (error) {
            console.error("Atlas mascot: drawing the flat version.", error);
            shared = null;
        }
        // The browser may take the graphics card away; start over when it does.
        shared?.canvas.addEventListener("webglcontextlost", () => (shared = undefined), { once: true });
    }
    return shared;
}
// Without WebGL: the flat logo with its ball.
function drawFlat(ctx, pixels, width, f) {
    const { ball, size, half, shift } = pose(f, clamp((width - 56) / 144));
    const k = pixels / 2 / half;
    const x = (v) => pixels / 2 + v * k;
    const y = (v) => pixels / 2 - (v - shift) * k;
    const dot = () => {
        const [bx, by, r] = [x(ball[0]), y(ball[1]), size * k];
        const paint = ctx.createRadialGradient(bx - r * 0.3, by - r * 0.4, 0, bx, by, r);
        paint.addColorStop(0, "#e4f6ff");
        paint.addColorStop(0.4, "#5fb0de");
        paint.addColorStop(1, "#1f6aa3");
        ctx.fillStyle = paint;
        ctx.beginPath();
        ctx.arc(bx, by, r, 0, TAU);
        ctx.fill();
    };
    if (ball[2] < 0)
        dot();
    outlines().forEach((points, i) => {
        const paint = ctx.createLinearGradient(x(-1), y(0.8), x(1), y(-0.75));
        const colors = i ? ["#ffc27a", "#f08a24", "#d96508"] : f.light ? ["#aab3bf", "#dfe4ea", "#7f8997"] : ["#fafbfd", "#b4bbc4", "#eceef0"];
        colors.forEach((c, j) => paint.addColorStop(j / 2, c));
        ctx.fillStyle = paint;
        ctx.beginPath();
        for (const p of points)
            ctx.lineTo(x(p[0]), y(p[1]));
        ctx.fill();
    });
    if (ball[2] >= 0)
        dot();
}
export function drawMascot(ctx, width, pixels, f) {
    const s = scene();
    s?.draw(pixels, width, f);
    ctx.clearRect(0, 0, pixels, pixels);
    if (s)
        ctx.drawImage(s.canvas, 0, s.canvas.height - pixels, pixels, pixels, 0, 0, pixels, pixels);
    else
        drawFlat(ctx, pixels, width, f);
}
