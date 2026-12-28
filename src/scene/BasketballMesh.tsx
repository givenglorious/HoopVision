import { forwardRef, useMemo } from 'react';
import * as THREE from 'three';
import { COURT } from '../physics/constants';
import { createBasketballTextures } from './textures';

interface BasketballMeshProps {
  visible?: boolean;
}

export const BasketballMesh = forwardRef<THREE.Mesh, BasketballMeshProps>(
  function BasketballMesh({ visible = true }, ref) {
    const { map, bumpMap, roughnessMap } = useMemo(() => createBasketballTextures(), []);

    return (
      <mesh
        ref={ref}
        visible={visible}
        position={[COURT.HOLD_BASE_POS.x, COURT.HOLD_BASE_POS.y, COURT.HOLD_BASE_POS.z]}
      >
        <sphereGeometry args={[COURT.BALL_RADIUS, 32, 24]} />
        <meshStandardMaterial
          map={map}
          bumpMap={bumpMap}
          bumpScale={0.008}
          roughnessMap={roughnessMap}
          roughness={0.78}
          metalness={0.06}
          envMapIntensity={1.2}
        />
      </mesh>
    );
  },
);
