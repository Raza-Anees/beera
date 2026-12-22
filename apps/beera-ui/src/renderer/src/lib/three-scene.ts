// A small engine for Beera's Three.js scenes: one renderer per canvas, sized to its box, paused while the
// window is hidden or the canvas is off screen, sharpness capped (the work PC has integrated graphics),
// one still frame when the person asked for reduced motion, and everything disposed on unmount.
import * as THREE from "three";

export type Frame = { t: number; dt: number; w: number; h: number; mouse: THREE.Vector2 };
export type SceneParts = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Called every frame (or once, with reduced motion). */
  update?: (f: Frame) => void;
  /** Called when the canvas changes size, with the size in CSS pixels. */
  resize?: (w: number, h: number) => void;
  dispose?: () => void;
};

export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** True when this machine can draw WebGL at all; the CSS look is kept otherwise. */
export function webglOk() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

/**
 * Run a scene on a canvas. `fps` caps the frame rate (background scenes need less). Returns a stop function.
 */
export function runScene(canvas: HTMLCanvasElement, build: (r: THREE.WebGLRenderer) => SceneParts, opts: { fps?: number; maxDpr?: number } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxDpr ?? 1.5));
  const parts = build(renderer);
  const mouse = new THREE.Vector2(0, 0), aim = new THREE.Vector2(0, 0);
  const still = reducedMotion();
  let w = 0, h = 0, raf = 0, last = 0, start = performance.now(), visible = true, running = true;
  const step = 1000 / (opts.fps ?? 60);

  const size = () => {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    w = r.width; h = r.height;
    renderer.setSize(w, h, false);
    parts.camera.aspect = w / h;
    parts.camera.updateProjectionMatrix();
    parts.resize?.(w, h);
  };
  const draw = (now: number) => {
    const t = still ? 2.0 : (now - start) / 1000;
    mouse.lerp(aim, 0.06);
    parts.update?.({ t, dt: Math.min(0.1, (now - last) / 1000), w, h, mouse });
    renderer.render(parts.scene, parts.camera);
  };
  const loop = (now: number) => {
    raf = 0;
    if (!running || !visible || document.hidden) return;
    if (now - last >= step - 1) { draw(now); last = now; }
    raf = requestAnimationFrame(loop);
  };
  const wake = () => { if (!still && running && visible && !document.hidden && !raf) raf = requestAnimationFrame(loop); };

  const ro = new ResizeObserver(() => { size(); if (still) draw(performance.now()); });
  ro.observe(canvas);
  const io = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting; wake(); });
  io.observe(canvas);
  const onMove = (e: PointerEvent) => aim.set((e.clientX / window.innerWidth) * 2 - 1, -((e.clientY / window.innerHeight) * 2 - 1));
  window.addEventListener("pointermove", onMove);
  document.addEventListener("visibilitychange", wake);

  size();
  if (still) draw(performance.now()); else { last = performance.now(); start = last; wake(); }

  return () => {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    ro.disconnect(); io.disconnect();
    window.removeEventListener("pointermove", onMove);
    document.removeEventListener("visibilitychange", wake);
    parts.dispose?.();
    parts.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose());
    });
    renderer.dispose();
  };
}

/** How many world units one CSS pixel is at depth z = 0, for a camera at distance `dist`. */
export const unitsPerPixel = (camera: THREE.PerspectiveCamera, dist: number, h: number) =>
  (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * dist) / Math.max(1, h);

// ------------------------------------------------------------------ shared pieces

/** Ashima's 3D simplex noise (MIT), for the orb's liquid surface. */
export const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

/** The liquid orb: a sphere whose surface moves with noise, pink to violet, with a glowing rim. */
export function makeOrb(radius: number) {
  const uniforms = { uTime: { value: 0 }, uAmp: { value: 0.045 }, uGlow: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uAmp;
      varying vec3 vN; varying vec3 vView; varying float vD;
      ${NOISE}
      void main(){
        float n = snoise(normal * 1.05 + vec3(uTime * 0.2)) + 0.3 * snoise(normal * 2.2 - vec3(uTime * 0.33));
        float d = n * uAmp;
        vD = d;
        vec3 p = position + normal * d;
        vN = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uGlow;
      varying vec3 vN; varying vec3 vView; varying float vD;
      void main(){
        vec3 N = normalize(vN), V = normalize(vView);
        float fres = pow(1.0 - max(dot(N, V), 0.0), 2.4);
        vec3 pink = vec3(1.0, 0.30, 0.62), violet = vec3(0.55, 0.20, 0.95), deep = vec3(0.16, 0.04, 0.24), cream = vec3(1.0, 0.89, 0.94);
        float g = smoothstep(-0.9, 0.9, N.y * 0.7 - N.x * 0.45 + vD * 4.0);
        vec3 col = mix(deep, violet, smoothstep(0.0, 0.45, g));
        col = mix(col, pink, smoothstep(0.35, 0.9, g));
        float spec = pow(max(dot(N, normalize(vec3(-0.45, 0.6, 0.75))), 0.0), 18.0);
        col = mix(col, cream, spec * 0.85);
        col += fres * vec3(1.0, 0.45, 0.8) * 1.3 * uGlow;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 48), mat);
  return { mesh, uniforms };
}

/** A soft round glow (a sprite), for halos behind the orb. */
export function makeGlow(size: number, colour: string, opacity = 0.6) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, colour);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
  const s = new THREE.Sprite(mat);
  s.scale.set(size, size, 1);
  return { sprite: s, dispose: () => tex.dispose() };
}

/** A point on the butterfly curve (Temple Fay), t in 0..12π; about 3 units across. */
export function butterfly(t: number) {
  const r = Math.exp(Math.cos(t)) - 2 * Math.cos(4 * t) - Math.pow(Math.sin(t / 12), 5);
  return [Math.sin(t) * r, Math.cos(t) * r] as const;
}

/** Soft round particles that glow (additive), each with its own size, colour and seed. */
export function pointsMaterial(extraUniforms: Record<string, THREE.IUniform>, vertexBody: string) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 }, ...extraUniforms },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aSize; attribute float aSeed; attribute vec3 aColor;
      uniform float uTime; uniform float uPx;
      ${Object.keys(extraUniforms).map((k) => `uniform ${glslType(extraUniforms[k]!.value)} ${k};`).join("\n")}
      varying vec3 vColor; varying float vA;
      void main(){
        vec3 p = position;
        float twinkle = 0.55 + 0.45 * sin(uTime * 1.7 + aSeed * 40.0);
        ${vertexBody}
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = aSize * uPx * (24.0 / -mv.z);
        vColor = aColor; vA = twinkle;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor; varying float vA;
      void main(){
        float d = length(gl_PointCoord - 0.5);
        float m = smoothstep(0.5, 0.0, d);
        m *= m;
        gl_FragColor = vec4(vColor * m * vA, m * vA);
      }`,
  });
}

function glslType(v: unknown) {
  if (typeof v === "number") return "float";
  if (v instanceof THREE.Vector2) return "vec2";
  if (v instanceof THREE.Vector3) return "vec3";
  return "float";
}

export const PINK = new THREE.Color("#ff4d9d"), VIOLET = new THREE.Color("#b866ff"), SOFT = new THREE.Color("#ffd1e8");
/** A colour between Beera's pink, violet and soft pink. */
export const brandColour = (u: number, out = new THREE.Color()) =>
  u < 0.5 ? out.copy(PINK).lerp(VIOLET, u * 2) : out.copy(VIOLET).lerp(SOFT, (u - 0.5) * 2);
