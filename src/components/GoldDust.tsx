import { useEffect, useRef } from 'react';

type Particle = { x: number; y: number; vx: number; vy: number; size: number; life: number; age: number; color: string };

/** A lightweight, non-interactive pointer trail for the landing page. */
export function GoldDust() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let particles: Particle[] = [];
    let frame = 0;
    let lastTime = 0;
    let lastEmission = 0;
    let width = 0;
    let height = 0;

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    const render = (time: number) => {
      const delta = lastTime ? Math.min((time - lastTime) / 16.67, 3) : 1;
      lastTime = time;
      context.clearRect(0, 0, width, height);
      particles = particles.filter((particle) => {
        particle.age += delta;
        if (particle.age >= particle.life) return false;
        particle.x += particle.vx * delta;
        particle.y += particle.vy * delta;
        particle.vy += 0.025 * delta;
        const opacity = (1 - particle.age / particle.life) * 0.75;
        context.globalAlpha = opacity;
        context.fillStyle = particle.color;
        context.beginPath();
        context.arc(particle.x, particle.y, particle.size * (1 - particle.age / particle.life * 0.5), 0, Math.PI * 2);
        context.fill();
        return true;
      });
      context.globalAlpha = 1;
      if (particles.length) frame = window.requestAnimationFrame(render);
      else { frame = 0; lastTime = 0; }
    };
    const move = (event: PointerEvent) => {
      if (motion.matches || event.pointerType === 'touch' || document.hidden) return;
      const time = performance.now();
      if (time - lastEmission < 28) return;
      lastEmission = time;
      for (let i = 0; i < 3; i++) {
        particles.push({ x: event.clientX + (Math.random() - 0.5) * 12, y: event.clientY + (Math.random() - 0.5) * 10, vx: (Math.random() - 0.5) * 0.8, vy: Math.random() * 0.5 + 0.15, size: Math.random() * 1.5 + 0.5, life: 22 + Math.random() * 20, age: 0, color: Math.random() > 0.5 ? '#e5c378' : '#f6e8c3' });
      }
      if (particles.length > 90) particles.splice(0, particles.length - 90);
      if (!frame) frame = window.requestAnimationFrame(render);
    };
    const clear = () => {
      if (motion.matches || document.hidden) {
        window.cancelAnimationFrame(frame);
        frame = 0;
        lastTime = 0;
        particles = [];
        context.clearRect(0, 0, width, height);
      }
    };
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', move, { passive: true });
    motion.addEventListener('change', clear);
    document.addEventListener('visibilitychange', clear);
    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', move);
      motion.removeEventListener('change', clear);
      document.removeEventListener('visibilitychange', clear);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  return <canvas ref={canvasRef} className="gold-dust" aria-hidden="true" />;
}
