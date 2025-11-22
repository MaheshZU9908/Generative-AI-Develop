import React, { useEffect, useState } from 'react';

interface VisualizerProps {
  isActive: boolean;
  volume: number; // 0 to 1 roughly
}

const Visualizer: React.FC<VisualizerProps> = ({ isActive, volume }) => {
  const [bars, setBars] = useState<number[]>(new Array(5).fill(10));

  useEffect(() => {
    if (!isActive) {
      setBars(new Array(5).fill(10));
      return;
    }

    let animationFrameId: number;
    
    const animate = () => {
      // Create a simulated wave effect based on volume
      const newBars = bars.map((_, i) => {
        const baseHeight = 20;
        // Add randomness and scale by volume
        const randomFactor = Math.random() * 50 * (volume * 5); 
        return Math.max(10, baseHeight + randomFactor);
      });
      setBars(newBars);
      animationFrameId = requestAnimationFrame(animate);
    };

    animate();

    return () => {
      cancelAnimationFrame(animationFrameId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, volume]);

  return (
    <div className="flex items-center justify-center h-24 gap-2">
      {bars.map((height, i) => (
        <div
          key={i}
          className={`w-3 rounded-full transition-all duration-75 ${isActive ? 'bg-blue-500 shadow-[0_0_15px_rgba(59,130,246,0.5)]' : 'bg-slate-600'}`}
          style={{ height: `${height}px` }}
        />
      ))}
    </div>
  );
};

export default Visualizer;