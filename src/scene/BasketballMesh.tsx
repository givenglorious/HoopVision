import { forwardRef, memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { COURT } from '../physics/constants';
import { createBasketballTextures } from './textures';

interface BasketballMeshProps {
  visible?: boolean;
}

const NORMAL_SCALE = new THREE.Vector2(1.05, 1.05);

export const BasketballMesh = memo(
  forwardRef<THREE.Mesh, BasketballMeshProps>(function BasketballMesh({ visible = true }, ref) {
    const { map, normalMap, roughnessMap } = useMemo(() => createBasketballTextures(), []);

    useEffect(() => {
      return () => {
        map.dispose();
        normalMap.dispose();
        roughnessMap.dispose();
      };
    }, [map, normalMap, roughnessMap]);

    return (
      <mesh
        ref={ref}
        visible={visible}
        position={[COURT.HOLD_BASE_POS.x, COURT.HOLD_BASE_POS.y, COURT.HOLD_BASE_POS.z]}
      >
        <sphereGeometry args={[COURT.BALL_RADIUS, 32, 24]} />
        <meshStandardMaterial
          map={map}
          normalMap={normalMap}
          normalScale={NORMAL_SCALE}
          roughnessMap={roughnessMap}
          roughness={0.86}
          metalness={0.04}
          envMapIntensity={1.15}
        />
      </mesh>
    );
  }),
);
