import { seeded } from '../logic/random';
import { PALETTE as C } from './palette';
import { blob } from './shapes';
import { drawTwinkle } from './sparkle';

/**
 * A pastel rainbow ring, tilted. Drawn whole behind the planet, then its lower half again over it,
 * so there is no seam where the halves meet. The bands overlap, so no sky shows between them on a small screen.
 */
function ring(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, front: boolean): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.25);
  if (front) {
    ctx.beginPath();
    ctx.rect(-r * 2, 0, r * 4, r * 2);
    ctx.clip();
  }
  ctx.lineWidth = r * 0.075;
  C.rainbow.forEach((color, i) => {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * (1.75 - i * 0.055), r * (0.36 - i * 0.012), 0, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.restore();
}

/**
 * A big pastel asteroid planet with a rainbow ring: soft halo, shaded body, craters.
 * Its sparkle only breathes slowly, so the planet stays calm in the background.
 */
export function drawPlanet(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, t: number): void {
  const halo = ctx.createRadialGradient(cx, cy, r * 0.8, cx, cy, r * 1.6);
  halo.addColorStop(0, 'rgba(255,200,240,0.35)');
  halo.addColorStop(1, 'rgba(255,200,240,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(cx - r * 1.6, cy - r * 1.6, r * 3.2, r * 3.2);

  ring(ctx, cx, cy, r, false);

  const shade = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
  shade.addColorStop(0, '#fbefff');
  shade.addColorStop(0.55, C.asteroid);
  shade.addColorStop(1, '#b98fe0');
  const body = blob(cx, cy, r, r * 0.97, { seed: 2, wobble: 0.03, points: 12 });
  ctx.fillStyle = shade;
  ctx.fill(body);

  // Craters: a darker bowl with a light lower rim, flatter towards the edge
  ctx.save();
  ctx.clip(body);
  const rng = seeded(4);
  for (let i = 0; i < 8; i++) {
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng()) * r * 0.8;
    const x = cx + Math.cos(a) * d;
    const y = cy + Math.sin(a) * d;
    const cr = r * (0.06 + rng() * 0.1);
    const squash = 0.55 + 0.4 * (1 - d / r);
    ctx.fillStyle = 'rgba(255,240,255,0.55)';
    ctx.fill(blob(x, y + cr * 0.18, cr, cr * squash, { seed: i }));
    ctx.fillStyle = C.asteroidShade;
    ctx.fill(blob(x, y, cr * 0.9, cr * squash * 0.85, { seed: i }));
  }
  ctx.restore();

  ring(ctx, cx, cy, r, true);
  drawTwinkle(ctx, cx - r * 0.45, cy - r * 0.55, r * 0.18, 0.55 + Math.sin(t * 0.8) * 0.25);
}
