import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { realtime } from '../lib/realtime.ts';

const MAX_RIPPLES = 10;

const VERTEX = /* glsl */ `
uniform float uTime;
uniform float uPixelRatio;
uniform vec4 uRipples[${MAX_RIPPLES}];
uniform vec2 uMouse;
attribute float aRand;
varying float vHeight;
varying float vGlow;
varying float vDepth;

float swell(vec2 p, float t) {
  float h = sin(p.x * 0.42 + t * 0.85) * 0.36;
  h += sin(p.y * 0.55 - t * 0.65 + p.x * 0.12) * 0.30;
  h += sin((p.x + p.y) * 0.9 + t * 1.5) * 0.08;
  h += sin(length(p - vec2(-6.0, 4.0)) * 0.8 - t * 1.1) * 0.12;
  return h;
}

void main() {
  vec3 pos = position;
  float h = swell(pos.xz, uTime);
  float glow = 0.0;
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    vec4 r = uRipples[i];
    float age = uTime - r.z;
    if (r.w > 0.0 && age > 0.0 && age < 7.0) {
      float d = distance(pos.xz, r.xy);
      float ring = exp(-pow(d - age * 3.4, 2.0) * 0.8);
      float decay = exp(-age * 0.5) * r.w;
      h += sin(d * 3.0 - age * 7.0) * ring * decay * 0.55;
      glow += ring * decay;
    }
  }
  h += exp(-pow(distance(pos.xz, uMouse), 2.0) * 0.06) * 0.35;
  pos.y += h;
  vHeight = h;
  vGlow = clamp(glow, 0.0, 1.6);
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (2.1 + aRand * 1.6 + vGlow * 3.4) * (30.0 / -mv.z) * uPixelRatio;
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uDeep;
uniform vec3 uMint;
uniform vec3 uFlare;
uniform float uIntensity;
varying float vHeight;
varying float vGlow;
varying float vDepth;

void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float soft = smoothstep(0.5, 0.05, d);
  vec3 col = mix(uDeep, uMint, smoothstep(-0.6, 0.75, vHeight));
  col = mix(col, uFlare, clamp(vGlow, 0.0, 1.0));
  float fog = smoothstep(38.0, 8.0, vDepth);
  gl_FragColor = vec4(col, soft * fog * (0.85 + vGlow * 0.8) * uIntensity);
}`;

/** The same swell as the shader, so the buoys ride the waves exactly. */
function swell(x: number, z: number, t: number) {
  let h = Math.sin(x * 0.42 + t * 0.85) * 0.36;
  h += Math.sin(z * 0.55 - t * 0.65 + x * 0.12) * 0.3;
  h += Math.sin((x + z) * 0.9 + t * 1.5) * 0.08;
  h += Math.sin(Math.hypot(x + 6, z - 4) * 0.8 - t * 1.1) * 0.12;
  return h;
}

/** A spot on the sea for a lot that is not one of the visible buoys (stable per id). */
function lotPosition(id: number): [number, number] {
  const a = ((id * 2654435761) >>> 0) / 4294967296;
  const b = ((id * 40503 + 977) % 1000) / 1000;
  return [-1 + a * 15, -9 + b * 10];
}

/** Buoys are laid out by index along a gentle arc on the right, so they never bunch up or sit behind the headline. */
function buoyPosition(index: number, count: number): [number, number] {
  const t = count <= 1 ? 0.5 : index / (count - 1);
  const x = 0.5 + t * 13.5;
  const z = -9.5 + ((index * 0.618034) % 1) * 8.5 + Math.sin(t * Math.PI) * 1.5;
  return [x, z];
}

function glowTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,220,190,0.95)');
  g.addColorStop(0.45, 'rgba(255,120,70,0.35)');
  g.addColorStop(1, 'rgba(255,90,54,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export interface HeroSceneProps {
  /** Lot ids to show as glowing buoys. */
  lotIds?: number[];
  /** 0..1 overall brightness (the audience screen uses it dimmer). */
  intensity?: number;
  /** Called if WebGL is unavailable, so the parent can show the fallback. */
  onUnsupported?: () => void;
  interactive?: boolean;
}

/**
 * The live sea. A field of ~22k points rendered by a custom shader. Every
 * real bid that arrives over the WebSocket sends a ripple out from that lot's
 * buoy. Clicking the sea makes your own ripple. Rendering pauses when the
 * scene is off-screen or the tab is hidden, and honours prefers-reduced-motion.
 */
export default function HeroScene({ lotIds = [], intensity = 1, onUnsupported, interactive = true }: HeroSceneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const lotIdsRef = useRef(lotIds);
  lotIdsRef.current = lotIds;
  const syncBuoysRef = useRef<() => void>(() => {});

  useEffect(() => {
    const root = hostRef.current;
    if (!root) return;
    let dispose: (() => void) | undefined;
    let cancelled = false;

    const setup = (host: HTMLDivElement): (() => void) | undefined => {
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      onUnsupported?.();
      return;
    }
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.75);
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-hidden', 'true');

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    camera.position.set(0, 6.4, 14.5);
    const lookAt = new THREE.Vector3(1.5, -0.4, -2.5);

    // ---- the sea --------------------------------------------------------
    const cols = 210;
    const rows = 105;
    const positions = new Float32Array(cols * rows * 3);
    const rand = new Float32Array(cols * rows);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        positions[k * 3] = -24 + (i / (cols - 1)) * 48 + (Math.random() - 0.5) * 0.08;
        positions[k * 3 + 1] = 0;
        positions[k * 3 + 2] = -18 + (j / (rows - 1)) * 26 + (Math.random() - 0.5) * 0.08;
        rand[k] = Math.random();
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aRand', new THREE.BufferAttribute(rand, 1));
    const ripples = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -100, 0));
    const uniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uRipples: { value: ripples },
      uMouse: { value: new THREE.Vector2(99, 99) },
      uDeep: { value: new THREE.Color('#1d3b74') },
      uMint: { value: new THREE.Color('#6ef2cf') },
      uFlare: { value: new THREE.Color('#ff7a45') },
      uIntensity: { value: intensity },
    };
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    scene.add(new THREE.Points(geometry, material));

    // ---- buoys: one glowing light per live lot ------------------------------
    const texture = glowTexture();
    const buoys = new Map<number, { sprite: THREE.Sprite; x: number; z: number; pulse: number }>();
    const syncBuoys = () => {
      const ids = [...new Set(lotIdsRef.current)].slice(0, 9);
      const wanted = new Set(ids);
      for (const [id, buoy] of buoys) {
        if (!wanted.has(id)) {
          scene.remove(buoy.sprite);
          buoy.sprite.material.dispose();
          buoys.delete(id);
        }
      }
      ids.forEach((id, index) => {
        const [x, z] = buoyPosition(index, ids.length);
        const existing = buoys.get(id);
        if (existing) {
          existing.x = x;
          existing.z = z;
          return;
        }
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: texture, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.9 * intensity }),
        );
        sprite.scale.setScalar(0.9);
        scene.add(sprite);
        buoys.set(id, { sprite, x, z, pulse: 0 });
      });
    };
    syncBuoysRef.current = syncBuoys;
    syncBuoys();

    let rippleSlot = 0;
    const started = performance.now();
    const elapsed = () => (performance.now() - started) / 1000;
    const addRipple = (x: number, z: number, strength = 1) => {
      ripples[rippleSlot]!.set(x, z, elapsed(), strength);
      rippleSlot = (rippleSlot + 1) % MAX_RIPPLES;
      if (reduceMotion) renderOnce();
    };

    // ---- real bids make real waves -----------------------------------------
    const unsubscribe = realtime.subscribe(['global'], (message) => {
      if (message.type === 'BID_ACCEPTED' || message.type === 'SEALED_BID' || message.type === 'TIMER_EXTENDED') {
        const id = message.data.lot.id;
        const buoy = buoys.get(id);
        const [x, z] = buoy ? [buoy.x, buoy.z] : lotPosition(id);
        addRipple(x, z, message.type === 'TIMER_EXTENDED' ? 1.5 : 1);
        if (buoy) buoy.pulse = 1;
      } else if (message.type === 'LOT_CLOSED') {
        const buoy = buoys.get(message.data.lot.id);
        if (buoy) addRipple(buoy.x, buoy.z, 1.8);
      }
    });

    // ---- interaction ------------------------------------------------------------
    const raycaster = new THREE.Raycaster();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const pointer = new THREE.Vector2();
    const hit = new THREE.Vector3();
    const target = { x: 0, y: 0 };
    const toSea = (event: PointerEvent): THREE.Vector3 | null => {
      const rect = host.getBoundingClientRect();
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      return raycaster.ray.intersectPlane(plane, hit);
    };
    const onMove = (event: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      target.x = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
      target.y = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
      const p = toSea(event);
      if (p) uniforms.uMouse.value.set(p.x, p.z);
    };
    const onLeave = () => uniforms.uMouse.value.set(99, 99);
    const onDown = (event: PointerEvent) => {
      const p = toSea(event);
      if (p) addRipple(p.x, p.z, 1.1);
    };
    if (interactive) {
      host.addEventListener('pointermove', onMove);
      host.addEventListener('pointerleave', onLeave);
      host.addEventListener('pointerdown', onDown);
    }

    // ---- sizing and the render loop ------------------------------------------------
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = host;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = w < 700 ? 55 : 42;
      camera.updateProjectionMatrix();
      if (reduceMotion) renderOnce();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(host);

    let frame = 0;
    let visible = true;
    const step = () => {
      const t = elapsed();
      uniforms.uTime.value = t;
      camera.position.x += (target.x * 1.6 - camera.position.x) * 0.03;
      camera.position.y += (6.4 - target.y * 0.8 - camera.position.y) * 0.03;
      camera.lookAt(lookAt);
      for (const buoy of buoys.values()) {
        buoy.pulse *= 0.94;
        const bob = swell(buoy.x, buoy.z, t);
        buoy.sprite.position.set(buoy.x, bob + 0.35, buoy.z);
        buoy.sprite.scale.setScalar(0.85 + Math.sin(t * 2 + buoy.x) * 0.06 + buoy.pulse * 1.4);
      }
      renderer.render(scene, camera);
    };
    function renderOnce() {
      step();
    }
    const loop = () => {
      if (visible && !document.hidden) step();
      frame = requestAnimationFrame(loop);
    };
    resize();
    if (reduceMotion) renderOnce();
    else frame = requestAnimationFrame(loop);

    const io = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
    });
    io.observe(host);

    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      io.disconnect();
      resizeObserver.disconnect();
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
      host.removeEventListener('pointerdown', onDown);
      for (const buoy of buoys.values()) buoy.sprite.material.dispose();
      texture.dispose();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
    };

    // Let the page fetch its data and paint first: WebGL setup and shader
    // compilation can take a moment on slow devices. Decoration never blocks content.
    const timer = window.setTimeout(() => {
      if (!cancelled) dispose = setup(root);
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      dispose?.();
    };
    // The scene is built once; lot ids are synced through a ref below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    syncBuoysRef.current();
  }, [lotIds.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={hostRef} className="hero-scene" />;
}
