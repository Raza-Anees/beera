// Beera's Three.js scenes: the Home butterfly (orb and particle wings), the full-screen intro, and the
// quiet particle background of the other screens. All use lib/three-scene.ts (resize, pause, reduced motion).
import { useEffect, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { brandColour, butterfly, makeGlow, makeOrb, pointsMaterial, reducedMotion, runScene, unitsPerPixel, webglOk } from "../lib/three-scene";

const DIST = 10;                                  // the camera's distance from the scene's plane

function newCamera() {
  const c = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  c.position.set(0, 0, DIST);
  return c;
}

/** Particles filling the butterfly's wings: positions in curve units (about 3 across), sizes, seeds, colours. */
function wingCloud(n: number) {
  const pos = new Float32Array(n * 3), size = new Float32Array(n), seed = new Float32Array(n), col = new Float32Array(n * 3);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const t = Math.random() * Math.PI * 12;
    const [x, y] = butterfly(t);
    const fill = i % 3 === 0 ? 1 : 0.35 + 0.65 * Math.pow(Math.random(), 0.35);   // a third draw the outline, the rest fill (thicker near the edge)
    pos[i * 3] = x * fill + (Math.random() - 0.5) * 0.06;
    pos[i * 3 + 1] = y * fill + (Math.random() - 0.5) * 0.06 + 0.4;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 0.25;
    size[i] = i % 3 === 0 ? 1.8 + Math.random() * 1.8 : 0.5 + Math.random() * 1.1;
    seed[i] = Math.random();
    brandColour(Math.min(1, Math.hypot(x, y) / 4.2 + Math.random() * 0.25), c);
    col.set([c.r, c.g, c.b], i * 3);
  }
  return { pos, size, seed, col };
}

function geometry(a: { pos: Float32Array; size: Float32Array; seed: Float32Array; col: Float32Array }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(a.pos, 3));
  g.setAttribute("aSize", new THREE.BufferAttribute(a.size, 1));
  g.setAttribute("aSeed", new THREE.BufferAttribute(a.seed, 1));
  g.setAttribute("aColor", new THREE.BufferAttribute(a.col, 3));
  return g;
}

/** A ring of dust turning round the orb, slightly tilted. */
function dustRing(n: number) {
  const pos = new Float32Array(n * 3), size = new Float32Array(n), seed = new Float32Array(n), col = new Float32Array(n * 3);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, r = 1.35 + Math.random() * 0.55 + (Math.random() < 0.15 ? Math.random() * 0.8 : 0);
    pos.set([Math.cos(a) * r, (Math.random() - 0.5) * 0.08, Math.sin(a) * r], i * 3);
    size[i] = 0.5 + Math.random() * 1.2;
    seed[i] = Math.random();
    brandColour(0.3 + Math.random() * 0.7, c);
    col.set([c.r, c.g, c.b], i * 3);
  }
  return { pos, size, seed, col };
}

/**
 * Home: the orb sits where `orb` is on the page; the wings spread under the wing cards. The canvas fills the
 * screen's background layer and follows the orb every frame, so nothing above or around the wings cuts it off.
 * Falls back to nothing (the CSS orb stays) without WebGL.
 */
export function ButterflyScene({ box, orb, onReady }: { box: RefObject<HTMLElement | null>; orb: RefObject<HTMLElement | null>; onReady?: (ok: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!canvas.current || !webglOk()) { onReady?.(false); return; }
    let stop: (() => void) | undefined;
    try {
      stop = runScene(canvas.current, (renderer) => {
        const scene = new THREE.Scene(), camera = newCamera();
        const root = new THREE.Group();
        scene.add(root);
        const { mesh: orbMesh, uniforms: orbU } = makeOrb(1);
        const halo = makeGlow(4.2, "rgba(255,77,157,0.55)", 0.7), halo2 = makeGlow(7, "rgba(166,107,255,0.35)", 0.5);
        root.add(halo2.sprite, halo.sprite, orbMesh);
        const flap = { value: 0 }, scale = { value: 1 };
        const wingMat = pointsMaterial({ uFlap: flap, uScale: scale }, /* glsl */ `
          float a = uFlap * (0.85 + 0.3 * aSeed);
          float ax = abs(p.x);
          p.z += ax * sin(a);
          p.x *= cos(a);
          p += 0.05 * vec3(sin(uTime * 0.7 + aSeed * 20.0), cos(uTime * 0.9 + aSeed * 13.0), sin(uTime * 0.5 + aSeed * 7.0));`);
        const wings = new THREE.Points(geometry(wingCloud(innerWidth < 900 ? 4000 : 7000)), wingMat);
        wings.renderOrder = -1;
        root.add(wings);
        const ringMat = pointsMaterial({}, `p.y += 0.04 * sin(uTime + aSeed * 30.0);`);
        const ring = new THREE.Points(geometry(dustRing(900)), ringMat);
        ring.rotation.x = 0.35;
        root.add(ring);

        let px = 1, wingPx = 300, W = 0, H = 0;
        // where the orb is on the canvas right now (the page can scroll under it)
        const place = () => {
            const b = canvas.current?.getBoundingClientRect(), o = orb.current?.getBoundingClientRect();
            const w = W, h = H, span = box.current?.getBoundingClientRect().width ?? w;
            if (!b || !o || !w) return;
            const cx = o.left + o.width / 2 - b.left, cy = o.top + o.height / 2 - b.top;
            root.position.set((cx - w / 2) * px, -(cy - h / 2) * px, 0);
            const r = 106 * px;                                         // the orb's radius on screen: 106 px
            orbMesh.scale.setScalar(r);
            halo.sprite.scale.setScalar(r * 4.2); halo2.sprite.scale.setScalar(r * 7.5);
            ring.scale.setScalar(r);
            wingPx = Math.min(span * 0.46, 620);                         // half the wingspan in pixels
            wings.scale.setScalar((wingPx * px) / 3.4);
            wings.position.y = -r * 0.15;
        };
        return {
          scene, camera,
          resize: (w, h) => {
            W = w; H = h;
            px = unitsPerPixel(camera, DIST, h);
            wingMat.uniforms.uPx!.value = ringMat.uniforms.uPx!.value = renderer.getPixelRatio() * 1.6;
            place();
          },
          update: ({ t, mouse }) => {
            place();
            orbU.uTime.value = t;
            wingMat.uniforms.uTime!.value = ringMat.uniforms.uTime!.value = t;
            flap.value = 0.42 * Math.sin(t * 1.15) + 0.12;              // a slow wing beat
            ring.rotation.y = t * 0.18;
            root.rotation.y = mouse.x * 0.12;
            root.rotation.x = -mouse.y * 0.08;
            orbMesh.rotation.y = t * 0.1;
          },
          dispose: () => { halo.dispose(); halo2.dispose(); },
        };
      });
      onReady?.(true);
    } catch {
      onReady?.(false);
    }
    return () => stop?.();
  }, [box, orb, onReady]);
  return <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />;
}

/** The quiet background of the other screens: slow pink and violet dust, and a soft wave of points far back. */
export function AmbientScene() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!canvas.current || !webglOk()) return;
    let stop: (() => void) | undefined;
    try {
      stop = runScene(canvas.current, (renderer) => {
        const scene = new THREE.Scene(), camera = newCamera();
        const n = 700;
        const pos = new Float32Array(n * 3), size = new Float32Array(n), seed = new Float32Array(n), col = new Float32Array(n * 3);
        const c = new THREE.Color();
        for (let i = 0; i < n; i++) {
          pos.set([(Math.random() - 0.5) * 16, (Math.random() - 0.5) * 9, -Math.random() * 6], i * 3);
          size[i] = 0.25 + Math.random() * 0.7;
          seed[i] = Math.random();
          brandColour(Math.random(), c);
          col.set([c.r * 0.7, c.g * 0.7, c.b * 0.7], i * 3);
        }
        const mat = pointsMaterial({}, /* glsl */ `
          p.y += mod(uTime * 0.06 * (0.4 + aSeed) + aSeed * 9.0, 9.0) - 4.5 - position.y * 0.0;
          p.y = mod(p.y + 4.5, 9.0) - 4.5;
          p.x += 0.25 * sin(uTime * 0.2 + aSeed * 12.0);`);
        const dust = new THREE.Points(geometry({ pos, size, seed, col }), mat);
        scene.add(dust);
        return {
          scene, camera,
          resize: () => { mat.uniforms.uPx!.value = renderer.getPixelRatio() * 1.4; },
          update: ({ t, mouse }) => {
            mat.uniforms.uTime!.value = t;
            dust.rotation.y = mouse.x * 0.05;
            dust.rotation.x = -mouse.y * 0.03;
          },
        };
      }, { fps: 30, maxDpr: 1 });
    } catch { /* no WebGL: the CSS glow stays */ }
    return () => stop?.();
  }, []);
  return <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full opacity-70" />;
}

/**
 * The full-screen intro, once per app start: dust swirls in, gathers into Beera's orb, then opens into the
 * butterfly, and her name comes up. About four seconds; a click or any key skips it. Not shown with reduced motion.
 */
export function Intro() {
  const [show, setShow] = useState(() => !sessionStorage.getItem("beera.intro") && !reducedMotion() && webglOk());
  const [leaving, setLeaving] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!show) return;
    sessionStorage.setItem("beera.intro", "seen");
    const done = () => { setLeaving(true); setTimeout(() => setShow(false), 700); };
    const timer = setTimeout(done, 4300);
    const skip = () => { clearTimeout(timer); done(); };
    window.addEventListener("keydown", skip, { once: true });
    let stop: (() => void) | undefined;
    if (canvas.current) {
      try {
        stop = runScene(canvas.current, (renderer) => {
          const scene = new THREE.Scene(), camera = newCamera();
          const n = innerWidth < 900 ? 5000 : 9000;
          const start = new Float32Array(n * 3), sphere = new Float32Array(n * 3), wing = new Float32Array(n * 3);
          const size = new Float32Array(n), seed = new Float32Array(n), col = new Float32Array(n * 3);
          const c = new THREE.Color();
          for (let i = 0; i < n; i++) {
            const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
            const far = 6 + Math.random() * 6;
            start.set([s * Math.cos(a) * far, u * far * 0.6, s * Math.sin(a) * far - 2], i * 3);
            sphere.set([s * Math.cos(a), u, s * Math.sin(a)], i * 3);
            const t = Math.random() * Math.PI * 12, [x, y] = butterfly(t), f = i % 3 === 0 ? 1 : 0.25 + 0.75 * Math.sqrt(Math.random());
            wing.set([x * f * 1.15, y * f * 1.15 + 0.5, (Math.random() - 0.5) * 0.3], i * 3);
            size[i] = 0.7 + Math.random() * 1.8;
            seed[i] = Math.random();
            brandColour(Math.random(), c);
            col.set([c.r, c.g, c.b], i * 3);
          }
          const g = geometry({ pos: start, size, seed, col });
          g.setAttribute("aSphere", new THREE.BufferAttribute(sphere, 3));
          g.setAttribute("aWing", new THREE.BufferAttribute(wing, 3));
          const p1 = { value: 0 }, p2 = { value: 0 }, flap = { value: 0 };
          const mat = pointsMaterial({ uP1: p1, uP2: p2, uFlap: flap }, /* glsl */ `
            vec3 sphereP = aSphere * (1.0 + 0.06 * sin(uTime * 3.0 + aSeed * 30.0));
            vec3 wingP = aWing;
            float a = uFlap * (0.85 + 0.3 * aSeed);
            wingP.z += abs(wingP.x) * sin(a); wingP.x *= cos(a);
            float spin = (1.0 - uP1) * (4.0 + aSeed * 3.0);
            vec3 s = position;
            s = vec3(s.x * cos(spin) - s.z * sin(spin), s.y, s.x * sin(spin) + s.z * cos(spin));
            p = mix(s, sphereP, smoothstep(0.0, 1.0, clamp(uP1 * 1.2 - aSeed * 0.2, 0.0, 1.0)));
            p = mix(p, wingP, smoothstep(0.0, 1.0, clamp(uP2 * 1.3 - aSeed * 0.3, 0.0, 1.0)));`);
          mat.vertexShader = mat.vertexShader.replace("attribute float aSize;", "attribute float aSize; attribute vec3 aSphere; attribute vec3 aWing;");
          const pts = new THREE.Points(g, mat);
          scene.add(pts);
          const { mesh: orbMesh, uniforms: orbU } = makeOrb(0.85);
          orbMesh.scale.setScalar(0.001);
          const halo = makeGlow(5, "rgba(255,77,157,0.6)", 0);
          scene.add(halo.sprite, orbMesh);
          const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3));
          return {
            scene, camera,
            resize: () => { mat.uniforms.uPx!.value = renderer.getPixelRatio() * 1.6; },
            update: ({ t, mouse }) => {
              mat.uniforms.uTime!.value = orbU.uTime.value = t;
              p1.value = ease(t / 1.3);
              p2.value = ease((t - 1.6) / 1.1);
              flap.value = t > 1.6 ? 0.42 * Math.sin((t - 1.6) * 1.6) + 0.1 : 0;
              const grow = ease((t - 1.1) / 0.8);
              orbMesh.scale.setScalar(Math.max(0.001, grow));
              (halo.sprite.material as THREE.SpriteMaterial).opacity = 0.8 * grow;
              pts.rotation.y = mouse.x * 0.1;
              camera.position.z = DIST + 3 * (1 - ease(t / 2.4));
            },
            dispose: () => halo.dispose(),
          };
        });
      } catch { skip(); }
    }
    return () => { clearTimeout(timer); window.removeEventListener("keydown", skip); stop?.(); };
  }, [show]);
  if (!show) return null;
  return (
    <div role="presentation" onClick={() => { setLeaving(true); setTimeout(() => setShow(false), 700); }}
      className={`fixed inset-0 z-50 cursor-pointer bg-[radial-gradient(ellipse_at_50%_45%,#2a0f2c_0%,#0b0610_70%)] transition-opacity duration-700 ${leaving ? "opacity-0" : "opacity-100"}`}>
      <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 h-full w-full" />
      <div className="intro-title pointer-events-none absolute inset-x-0 bottom-[16%] flex flex-col items-center gap-2 text-center">
        <span className="font-display text-[56px] font-extrabold tracking-[0.04em] text-white [text-shadow:0_0_40px_rgb(255_77_157/0.7)] sm:text-[72px]">Beera</span>
        <span className="text-[15px] tracking-[0.3em] uppercase text-accent-soft">your video agent</span>
      </div>
      <span className="absolute bottom-6 right-6 text-[12px] text-dim">Click or press any key to skip</span>
    </div>
  );
}
