import { useEffect, useRef } from 'react';

interface MicroSlatsOverlayProps {
  active: boolean;
}

interface Ripple {
  x: number;
  y: number;
  age: number;
  strength: number;
}

// Grade respirável de micro-palhetas que criam ondas sutis em perspectiva sobre o mapa
const COL_SPACING = 24;
const ROW_SPACING = 22;
const MAX_RIPPLES = 6;

export function MicroSlatsOverlay({ active }: MicroSlatsOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  const wakeRef = useRef<(() => void) | null>(null);
  activeRef.current = active;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let viewW = window.innerWidth;
    let viewH = window.innerHeight;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      viewW = window.innerWidth;
      viewH = window.innerHeight;
      canvas.width = Math.max(1, Math.round(viewW * dpr));
      canvas.height = Math.max(1, Math.round(viewH * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const ripples: Ripple[] = [];
    let mouseX = -9999;
    let mouseY = -9999;
    let targetX = -9999;
    let targetY = -9999;
    let lastSpawnX = -9999;
    let lastSpawnY = -9999;
    let hoverEnergy = 0;
    let targetHover = 0;

    let visibility = activeRef.current ? 1 : 0;
    let elapsed = 0;
    let lastTime = 0;
    let rafId: number | null = null;

    const isOverUi = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y);
      return Boolean(
        el?.closest('[data-rb-ui="true"], .maplibregl-ctrl-group, .maplibregl-popup'),
      );
    };

    const pushRipple = (x: number, y: number, strength: number) => {
      ripples.push({ x, y, age: 0, strength });
      if (ripples.length > MAX_RIPPLES) ripples.shift();
    };

    const scheduleFrame = () => {
      if (rafId === null) {
        lastTime = 0;
        rafId = requestAnimationFrame(render);
      }
    };
    wakeRef.current = scheduleFrame;

    const render = (time: number) => {
      if (!lastTime) lastTime = time;
      const dt = Math.min(0.05, (time - lastTime) / 1000);
      lastTime = time;
      elapsed += dt;

      const wantedVis = activeRef.current ? 1 : 0;
      const visRate = wantedVis > visibility ? 4.5 : 5.5;
      visibility += (wantedVis - visibility) * (1 - Math.exp(-visRate * dt));

      const hoverRate = targetHover > hoverEnergy ? 8 : 4;
      hoverEnergy += (targetHover - hoverEnergy) * (1 - Math.exp(-hoverRate * dt));

      if (mouseX < -5000 && targetX > -5000) {
        mouseX = targetX;
        mouseY = targetY;
      } else {
        const follow = 1 - Math.exp(-14 * dt);
        mouseX += (targetX - mouseX) * follow;
        mouseY += (targetY - mouseY) * follow;
      }

      // Avança ondas disparadas pelo cursor e por cliques
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i];
        r.age += dt;
        r.strength *= Math.exp(-1.55 * dt);
        if (r.strength < 0.02 || r.age > 2.4) {
          ripples.splice(i, 1);
        }
      }

      ctx.clearRect(0, 0, viewW, viewH);

      if (visibility < 0.005 && wantedVis === 0) {
        visibility = 0;
        rafId = null;
        return;
      }

      ctx.lineCap = 'round';

      const cols = Math.ceil(viewW / COL_SPACING) + 1;
      const rows = Math.ceil(viewH / ROW_SPACING) + 1;
      const offsetX = (viewW - (cols - 1) * COL_SPACING) / 2;
      const offsetY = (viewH - (rows - 1) * ROW_SPACING) / 2;

      for (let row = 0; row < rows; row++) {
        const yNorm = row / Math.max(1, rows - 1);
        // Perspectiva leve: mais denso/compacto no topo e um pouco mais pronunciado abaixo
        const persp = 0.72 + yNorm * 0.56;
        const baseY = offsetY + row * ROW_SPACING;

        for (let col = 0; col < cols; col++) {
          const x = offsetX + col * COL_SPACING;

          // Duas ondas cruzadas criando um "mar" contínuo e calmo de palhetas
          const w1 = Math.sin(x * 0.011 + baseY * 0.009 - elapsed * 1.15);
          const w2 = Math.sin(x * 0.007 - baseY * 0.014 + elapsed * 0.78);
          const sea = (w1 * 0.62 + w2 * 0.38) * 0.5 + 0.5; // 0..1

          // Contribuição do cursor (halo suave + inclinação)
          let cursorLift = 0;
          let tiltExtra = 0;
          if (hoverEnergy > 0.01) {
            const dx = x - mouseX;
            const dy = baseY - mouseY;
            const dist = Math.hypot(dx, dy);
            const radius = 190;
            if (dist < radius) {
              const t = 1 - dist / radius;
              const smooth = t * t * (3 - 2 * t);
              cursorLift = smooth * hoverEnergy;
              tiltExtra = (dx / radius) * smooth * 0.42 * hoverEnergy;
            }
          }

          // Ondas expansivas ao mover ou clicar
          let rippleWave = 0;
          for (let i = 0; i < ripples.length; i++) {
            const r = ripples[i];
            const dist = Math.hypot(x - r.x, baseY - r.y);
            const front = r.age * 210;
            const band = Math.abs(dist - front);
            if (band < 56) {
              const envelope = Math.cos((band / 56) * Math.PI * 0.5);
              rippleWave += envelope * envelope * r.strength;
            }
          }

          const energy = Math.min(1, sea * 0.58 + cursorLift * 0.75 + rippleWave * 0.65);
          // Cristas brilham mais forte; vales ficam quase transparentes para não poluir o mapa
          const crest = Math.pow(energy, 1.9);
          const alpha = (0.045 + crest * 0.48 + cursorLift * 0.22 + Math.min(0.4, rippleWave * 0.34)) * visibility;

          if (alpha < 0.018) continue;

          // Leve deslocamento vertical acompanhando a onda + inclinação sutil
          const height = (3.5 + energy * 10.5) * persp;
          const liftY = (0.5 - energy) * 7.5 * persp;
          const angle = -0.28 + (sea - 0.5) * 0.42 + tiltExtra + rippleWave * 0.24;
          const halfH = height * 0.5;
          const dxLine = Math.sin(angle) * halfH;
          const dyLine = Math.cos(angle) * halfH;
          const cx = x;
          const cy = baseY + liftY;

          const width = (1.1 + crest * 1.15) * (0.85 + yNorm * 0.25);

          ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(0.86, alpha).toFixed(3)})`;
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(cx - dxLine, cy - dyLine);
          ctx.lineTo(cx + dxLine, cy + dyLine);
          ctx.stroke();
        }
      }

      rafId = requestAnimationFrame(render);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!activeRef.current || e.pointerType === 'touch') {
        targetHover = 0;
        return;
      }
      if (isOverUi(e.clientX, e.clientY)) {
        targetHover = 0;
        return;
      }
      targetX = e.clientX;
      targetY = e.clientY;
      targetHover = 1;

      if (Math.hypot(e.clientX - lastSpawnX, e.clientY - lastSpawnY) > 68) {
        lastSpawnX = e.clientX;
        lastSpawnY = e.clientY;
        pushRipple(e.clientX, e.clientY, 0.55);
      }
      scheduleFrame();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!activeRef.current || e.pointerType === 'touch') return;
      if (isOverUi(e.clientX, e.clientY)) return;
      pushRipple(e.clientX, e.clientY, 1.0);
      scheduleFrame();
    };

    const onPointerLeave = () => {
      targetHover = 0;
    };

    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave);

    if (activeRef.current) {
      scheduleFrame();
    }

    return () => {
      wakeRef.current = null;
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  // Reativa o loop suavemente se o usuário limpar o roteiro e voltar ao estado inicial
  useEffect(() => {
    if (active) {
      wakeRef.current?.();
    }
  }, [active]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[2] h-full w-full"
    />
  );
}
