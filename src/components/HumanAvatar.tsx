import { motion } from 'framer-motion';
import type { Mood } from '../lib/useConcierge';

export function HumanAvatar({ mood, expression = 'warm', onWave }: { mood: Mood; expression?: 'warm' | 'concerned'; onWave: () => void }) {
  const tilt = expression === 'concerned' ? -3 : mood === 'listening' ? 2 : mood === 'thinking' ? 1 : 0;
  return <div className={`human-scene mood-${mood} expression-${expression}`}>
    <div className="orbital orbital-one"/><div className="orbital orbital-two"/>
    <div className="avatar-shadow"/>
    <motion.div className="memoji-float" animate={{ y: [0, -5, 0] }} transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}>
      <motion.button className="memoji-portrait" aria-label={`Auri is ${mood}. Say hello to Auri.`} title="Say hello to Auri" onClick={onWave} animate={{ rotate: tilt }} transition={{ type: 'spring', stiffness: 65, damping: 18 }}>
        <span className="memoji-sprite" aria-hidden="true"><span className="memoji-blink"/></span>
      </motion.button>
    </motion.div>
    <div className="spark spark-one">✧</div><div className="spark spark-two">✧</div><div className="spark spark-three"/>
  </div>;
}
