import { useEffect, type CSSProperties } from 'react';
import { Package } from 'lucide-react';
import './brick-reward-burst.css';

export interface RewardFlight {
  id:number;
  origin:{x:number;y:number};
  target:{x:number;y:number};
  count:number;
  staggerMs:number;
  hoverMs:number;
}

export function BrickRewardBurst({ flight, onComplete }: { flight: RewardFlight; onComplete: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onComplete,(flight.count-1)*flight.staggerMs+flight.hoverMs+850);
    return () => clearTimeout(timer);
  }, [flight,onComplete]);
  const clampX = (x:number) => Math.max(16, Math.min(window.innerWidth - 16, x));
  const clampY = (y:number) => Math.max(16, Math.min(window.innerHeight - 16, y));
  const origin = { x:clampX(flight.origin.x), y:clampY(flight.origin.y) };
  const target = { x:clampX(flight.target.x), y:clampY(flight.target.y) };
  return <div className="brick-reward-burst" aria-hidden="true">
    {Array.from({ length: flight.count }, (_, i) => {
      const angle = i * 2.39996, radius = 24 + Math.sqrt(i/Math.max(1,flight.count-1)) * 48;
      const x = clampX(origin.x + Math.cos(angle) * radius);
      const y = clampY(origin.y + Math.sin(angle) * radius * .7);
      const spawnDelay=i*flight.staggerMs;
      const dx = target.x - x, dy = target.y - y;
      const arc = Math.min(105, Math.hypot(dx, dy) * .22);
      const style = {
        left: x - 11, top: y - 11,
        '--spawn-x': `${origin.x - x}px`, '--spawn-y': `${origin.y - y}px`,
        '--flight-x': `${dx}px`, '--flight-y': `${dy}px`,
        '--mid-x': `${dx * .48}px`, '--mid-y': `${dy * .48 - arc}px`,
        '--tilt': `${i % 2 ? 16 : -16}deg`,
        '--spawn-delay': `${spawnDelay}ms`,
        '--flight-delay': `${spawnDelay+flight.hoverMs}ms`,
      } as CSSProperties;
      return <span className="reward-brick" key={i} style={style}><span className="reward-brick-flight"><Package size={22} fill="#b3e5d5" strokeWidth={1.8}/></span></span>;
    })}
  </div>;
}
