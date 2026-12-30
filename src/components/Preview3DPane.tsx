import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Box, Grid3X3, Loader2, RotateCcw } from 'lucide-react';
import type { AppMode, MeshStats, PreviewMaterialMode, PreviewQuality } from '../core/types';

interface Preview3DPaneProps {
  geometry: THREE.BufferGeometry | null;
  stats: MeshStats | null;
  materialMode: PreviewMaterialMode;
  appMode: AppMode;
  maxReliefMm: number;
  shadowboxFrame: boolean;
  previewQuality: PreviewQuality;
  loading: boolean;
  statusMessage: string;
  error: string | null;
  visible: boolean;
  onMaterialModeChange: (mode: PreviewMaterialMode) => void;
  onPreviewQualityChange: (quality: PreviewQuality) => void;
  onRegisterSnapshotCapture: (fn: (() => string | undefined) | null) => void;
}

const MATERIAL_OPTIONS: Array<{ id: PreviewMaterialMode; label: string; shopOnly?: boolean }> = [
  { id: 'neutral', label: 'Neutral' },
  { id: 'walnut', label: 'Walnut' },
  { id: 'maple', label: 'Maple' },
  { id: 'cherry', label: 'Cherry' },
  { id: 'oak', label: 'Oak' },
  { id: 'topo', label: 'Topo', shopOnly: true },
];

/**
 * Builds a realistic gallery shadowbox display frame (matte black outer frame,
 * recessed inner spacer walls, crisp matte white backing board, and subtle glass pane)
 * sized around the carved wood block (e.g. 135×135 mm block inside ~267×267 mm frame).
 */
function createShadowboxGroup(
  blockW: number,
  blockD: number,
  blockH: number
): THREE.Group {
  const group = new THREE.Group();

  const matMargin = Math.max(40, Math.min(blockW, blockD) * 0.36); // ~48mm gallery white margin per side
  const innerW = blockW + matMargin * 2;
  const innerD = blockD + matMargin * 2;
  const bezel = 17; // sleek matte-black outer frame width
  const outerW = innerW + bezel * 2;
  const outerD = innerD + bezel * 2;
  const frameDepth = Math.max(33, blockH + 11);
  const backThick = 3;

  // 1. Matte white gallery backing board (top surface at y = 0 so wood block rests flush on it)
  const backMat = new THREE.MeshStandardMaterial({
    color: '#f5f4f0',
    roughness: 0.92,
    metalness: 0.0,
  });
  const backing = new THREE.Mesh(new THREE.BoxGeometry(outerW - 2, backThick, outerD - 2), backMat);
  backing.position.y = -backThick / 2;
  backing.receiveShadow = true;
  group.add(backing);

  // 2. Matte-black outer shadowbox frame walls (4 solid rails)
  const frameMat = new THREE.MeshStandardMaterial({
    color: '#1b1d20',
    roughness: 0.56,
    metalness: 0.08,
  });

  const frameCenterY = frameDepth / 2 - backThick;

  // North & South rails (full outer width)
  const railNSGeo = new THREE.BoxGeometry(outerW, frameDepth, bezel);
  const northRail = new THREE.Mesh(railNSGeo, frameMat);
  northRail.position.set(0, frameCenterY, -(innerD / 2 + bezel / 2));
  northRail.castShadow = true;
  northRail.receiveShadow = true;
  group.add(northRail);

  const southRail = new THREE.Mesh(railNSGeo, frameMat);
  southRail.position.set(0, frameCenterY, innerD / 2 + bezel / 2);
  southRail.castShadow = true;
  southRail.receiveShadow = true;
  group.add(southRail);

  // East & West rails (fit cleanly between N & S rails)
  const railEWGeo = new THREE.BoxGeometry(bezel, frameDepth, innerD);
  const westRail = new THREE.Mesh(railEWGeo, frameMat);
  westRail.position.set(-(innerW / 2 + bezel / 2), frameCenterY, 0);
  westRail.castShadow = true;
  westRail.receiveShadow = true;
  group.add(westRail);

  const eastRail = new THREE.Mesh(railEWGeo, frameMat);
  eastRail.position.set(innerW / 2 + bezel / 2, frameCenterY, 0);
  eastRail.castShadow = true;
  eastRail.receiveShadow = true;
  group.add(eastRail);

  // 3. Subtle dark inner spacer liner (adds depth step inside the shadowbox like the reference photo)
  const spacerMat = new THREE.MeshStandardMaterial({
    color: '#282b30',
    roughness: 0.72,
    metalness: 0.04,
  });
  const spacerThick = 2.4;
  const spacerH = frameDepth - backThick - 3.5;
  const spacerCenterY = spacerH / 2;

  const sNS = new THREE.BoxGeometry(innerW, spacerH, spacerThick);
  const sN = new THREE.Mesh(sNS, spacerMat);
  sN.position.set(0, spacerCenterY, -(innerD / 2 - spacerThick / 2));
  sN.receiveShadow = true;
  group.add(sN);

  const sS = new THREE.Mesh(sNS, spacerMat);
  sS.position.set(0, spacerCenterY, innerD / 2 - spacerThick / 2);
  sS.receiveShadow = true;
  group.add(sS);

  const sEW = new THREE.BoxGeometry(spacerThick, spacerH, innerD - spacerThick * 2);
  const sW = new THREE.Mesh(sEW, spacerMat);
  sW.position.set(-(innerW / 2 - spacerThick / 2), spacerCenterY, 0);
  sW.receiveShadow = true;
  group.add(sW);

  const sE = new THREE.Mesh(sEW, spacerMat);
  sE.position.set(innerW / 2 - spacerThick / 2, spacerCenterY, 0);
  sE.receiveShadow = true;
  group.add(sE);

  // 4. Subtle protective glass pane recessed slightly below the front rim
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.055,
    roughness: 0.08,
    metalness: 0.15,
    depthWrite: false,
  });
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(innerW, innerD), glassMat);
  glass.rotation.x = -Math.PI / 2;
  glass.position.y = frameDepth - backThick - 2.5;
  group.add(glass);

  return group;
}

function disposeGroup(group: THREE.Group) {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material.dispose();
      }
    }
  });
}

export function Preview3DPane({
  geometry,
  stats,
  materialMode,
  appMode,
  maxReliefMm,
  shadowboxFrame,
  previewQuality,
  loading,
  statusMessage,
  error,
  visible,
  onMaterialModeChange,
  onPreviewQualityChange,
  onRegisterSnapshotCapture,
}: Preview3DPaneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [showWireframe, setShowWireframe] = useState(false);
  const [showBuildPlate, setShowBuildPlate] = useState(false);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const meshGroupRef = useRef<THREE.Group | null>(null);
  const terrainMeshRef = useRef<THREE.Mesh | null>(null);
  const wireMeshRef = useRef<THREE.Mesh | null>(null);
  const shadowboxRef = useRef<THREE.Group | null>(null);
  const buildPlateGroupRef = useRef<THREE.Group | null>(null);
  const shadowPlaneRef = useRef<THREE.Mesh | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const rimLightRef = useRef<THREE.DirectionalLight | null>(null);
  const hasFramedRef = useRef(false);
  const prevShadowboxRef = useRef(shadowboxFrame);

  const fitCameraToStats = (
    currentStats: MeshStats | null,
    withShadowbox: boolean,
    topDown = false
  ) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;

    const baseSpan = currentStats
      ? Math.max(currentStats.printWidthMm, currentStats.printDepthMm, currentStats.printHeightMm * 1.8)
      : 135;
    const maxSpan = withShadowbox ? baseSpan * 2.02 : baseSpan;
    const aspectBoost = camera.aspect < 1 ? Math.min(1.85, 1.1 / Math.max(0.55, camera.aspect)) : 1.06;
    const dist = maxSpan * aspectBoost;
    const targetY = currentStats ? currentStats.printHeightMm * 0.35 : 10;
    controls.target.set(0, targetY, 0);

    if (topDown) {
      camera.position.set(0, dist * 1.55, 0.01);
    } else {
      camera.position.set(dist * 0.72, dist * 1.08, dist * 0.96);
    }
    camera.lookAt(controls.target);
    controls.update();
  };

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#ededeb');
    sceneRef.current = scene;

    const width = container.clientWidth || 600;
    const height = container.clientHeight || 500;

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.5, 4000);
    camera.position.set(200, 290, 250);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minDistance = 30;
    controls.maxDistance = 1200;
    controlsRef.current = controls;

    // Warm gallery 3-point lighting
    const hemiLight = new THREE.HemisphereLight('#fffdf8', '#c6beb0', 0.92);
    scene.add(hemiLight);
    hemiLightRef.current = hemiLight;

    const keyLight = new THREE.DirectionalLight('#fff8ec', 1.5);
    keyLight.position.set(170, 260, 150);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 20;
    keyLight.shadow.camera.far = 900;
    const d = 240;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0004;
    scene.add(keyLight);
    keyLightRef.current = keyLight;

    const rimLight = new THREE.DirectionalLight('#dce8f5', 0.55);
    rimLight.position.set(-190, 140, -160);
    scene.add(rimLight);
    rimLightRef.current = rimLight;

    // Shadow-receiving floor plane
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1400, 1400),
      new THREE.ShadowMaterial({ opacity: 0.16 })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -3.1;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);
    shadowPlaneRef.current = shadowPlane;

    // Subtle workbench reference grid centered around 135x135mm stock
    const plateGroup = new THREE.Group();
    const plateGrid = new THREE.GridHelper(220, 22, '#b2aca0', '#d8d4ca');
    plateGrid.position.y = -0.02;
    plateGroup.add(plateGrid);

    const stockOutline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(135, 0.2, 135)),
      new THREE.LineBasicMaterial({ color: '#8f887a' })
    );
    stockOutline.position.y = -0.04;
    plateGroup.add(stockOutline);

    plateGroup.visible = false;
    scene.add(plateGroup);
    buildPlateGroupRef.current = plateGroup;

    // Maps Z-up CNC coordinate system -> Three.js Y-up
    const meshGroup = new THREE.Group();
    meshGroup.rotation.x = -Math.PI / 2;
    scene.add(meshGroup);
    meshGroupRef.current = meshGroup;

    onRegisterSnapshotCapture(() => {
      if (!rendererRef.current || !sceneRef.current || !cameraRef.current) return undefined;
      rendererRef.current.render(sceneRef.current, cameraRef.current);
      try {
        return rendererRef.current.domElement.toDataURL('image/jpeg', 0.82);
      } catch {
        return undefined;
      }
    });

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const resizeObserver = new ResizeObserver(() => {
      if (!container || !rendererRef.current || !cameraRef.current) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      cameraRef.current.aspect = w / h;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(w, h);
    });
    resizeObserver.observe(container);

    return () => {
      onRegisterSnapshotCapture(null);
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
      rendererRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
    };
  }, [onRegisterSnapshotCapture]);

  useEffect(() => {
    if (buildPlateGroupRef.current) {
      buildPlateGroupRef.current.visible = showBuildPlate && !shadowboxFrame;
    }
  }, [showBuildPlate, shadowboxFrame]);

  // Build / update 3D Black Shadowbox Display Frame around the wood block
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (shadowboxRef.current) {
      scene.remove(shadowboxRef.current);
      disposeGroup(shadowboxRef.current);
      shadowboxRef.current = null;
    }

    if (shadowboxFrame && stats) {
      const boxGroup = createShadowboxGroup(
        stats.printWidthMm,
        stats.printDepthMm,
        stats.printHeightMm
      );
      scene.add(boxGroup);
      shadowboxRef.current = boxGroup;
      if (shadowPlaneRef.current) shadowPlaneRef.current.position.y = -3.1;
    } else if (shadowPlaneRef.current) {
      shadowPlaneRef.current.position.y = -0.05;
    }

    // Re-frame camera cleanly when user toggles shadowbox ON or OFF
    if (prevShadowboxRef.current !== shadowboxFrame && stats) {
      prevShadowboxRef.current = shadowboxFrame;
      fitCameraToStats(stats, shadowboxFrame, false);
    }
  }, [shadowboxFrame, stats?.printWidthMm, stats?.printDepthMm, stats?.printHeightMm]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const group = meshGroupRef.current;
    if (!group) return;

    if (terrainMeshRef.current) {
      group.remove(terrainMeshRef.current);
      (terrainMeshRef.current.material as THREE.Material).dispose();
      terrainMeshRef.current = null;
    }
    if (wireMeshRef.current) {
      group.remove(wireMeshRef.current);
      (wireMeshRef.current.material as THREE.Material).dispose();
      wireMeshRef.current = null;
    }

    if (!geometry) return;

    const isWood = materialMode !== 'topo' && materialMode !== 'neutral';
    const isNeutral = materialMode === 'neutral';

    if (hemiLightRef.current && keyLightRef.current && rimLightRef.current) {
      if (isNeutral) {
        // Lower ambient fill + raking key light so neutral contours & ridges pop clearly
        hemiLightRef.current.intensity = 0.46;
        keyLightRef.current.intensity = 2.05;
        keyLightRef.current.position.set(210, 155, 140);
        rimLightRef.current.intensity = 0.42;
      } else if (isWood) {
        // Crisp warm raking light so wood grain stays subtle while contours read clearly
        hemiLightRef.current.intensity = 0.66;
        keyLightRef.current.intensity = 1.82;
        keyLightRef.current.position.set(195, 190, 145);
        rimLightRef.current.intensity = 0.48;
      } else {
        hemiLightRef.current.intensity = 0.92;
        keyLightRef.current.intensity = 1.5;
        keyLightRef.current.position.set(170, 260, 150);
        rimLightRef.current.intensity = 0.55;
      }
    }

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: isNeutral ? 0.68 : isWood ? 0.72 : 0.78,
      metalness: 0.02,
      flatShading: false,
    });

    const mesh = new THREE.Mesh(geometry, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    terrainMeshRef.current = mesh;

    const wireMat = new THREE.MeshBasicMaterial({
      color: '#1f2937',
      wireframe: true,
      transparent: true,
      opacity: 0.16,
      depthTest: true,
    });
    const wireMesh = new THREE.Mesh(geometry, wireMat);
    wireMesh.visible = showWireframe;
    group.add(wireMesh);
    wireMeshRef.current = wireMesh;

    if (!hasFramedRef.current) {
      hasFramedRef.current = true;
      fitCameraToStats(stats, shadowboxFrame, false);
    }
  }, [geometry, materialMode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (wireMeshRef.current) {
      wireMeshRef.current.visible = showWireframe;
    }
  }, [showWireframe]);

  useEffect(() => {
    if (visible && mountRef.current && rendererRef.current && cameraRef.current) {
      const w = mountRef.current.clientWidth;
      const h = mountRef.current.clientHeight;
      if (w > 0 && h > 0) {
        cameraRef.current.aspect = w / h;
        cameraRef.current.updateProjectionMatrix();
        rendererRef.current.setSize(w, h);
      }
    }
  }, [visible]);

  const visibleMaterials =
    appMode === 'shop'
      ? MATERIAL_OPTIONS
      : MATERIAL_OPTIONS.filter((m) => !m.shopOnly);

  const shortSource = stats?.sourceName
    ? stats.sourceName.includes('NRCan')
      ? 'CA 1m LiDAR'
      : stats.sourceName.includes('USGS')
        ? 'US 1m/10m LiDAR'
        : 'Global 30m'
    : null;

  return (
    <section
      className={`stage-pane preview-pane ${visible ? '' : 'hidden'}`}
      aria-label="Interactive 3D Wood Carving Preview"
    >
      <div className="pane-toolbar">
        <div className="pane-badge">
          <Box size={14} />
          <span>3D Preview</span>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="floating-group" role="radiogroup" aria-label="3D preview resolution">
            <button
              type="button"
              id="quality-fast"
              className={`floating-btn ${previewQuality === 'fast' ? 'active' : ''}`}
              onClick={() => onPreviewQualityChange('fast')}
              title="Fast 120×120 interactive preview"
            >
              Fast
            </button>
            <button
              type="button"
              id="quality-full"
              className={`floating-btn ${previewQuality === 'full' ? 'active' : ''}`}
              onClick={() => onPreviewQualityChange('full')}
              title="Full-resolution 350×350 detailed preview"
            >
              Full-Res
            </button>
          </div>

          <div className="floating-group" role="radiogroup" aria-label="Preview finish">
            {visibleMaterials.map((item) => (
              <button
                key={item.id}
                type="button"
                id={`material-${item.id}`}
                className={`floating-btn ${materialMode === item.id ? 'active' : ''}`}
                onClick={() => onMaterialModeChange(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="floating-group">
            {appMode === 'shop' && (
              <button
                type="button"
                id="toggle-wireframe"
                className={`floating-btn ${showWireframe ? 'active' : ''}`}
                onClick={() => setShowWireframe((v) => !v)}
                title="Toggle STL mesh wireframe"
              >
                Mesh
              </button>
            )}
            {!shadowboxFrame && (
              <button
                type="button"
                id="toggle-buildplate"
                className={`floating-btn ${showBuildPlate ? 'active' : ''}`}
                onClick={() => setShowBuildPlate((v) => !v)}
                title="Toggle workbench reference grid"
              >
                <Grid3X3 size={13} />
                Grid
              </button>
            )}
            <button
              type="button"
              id="reset-camera-btn"
              className="floating-btn"
              onClick={() => fitCameraToStats(stats, shadowboxFrame, false)}
              title="Reset 3D camera"
            >
              <RotateCcw size={13} />
            </button>
          </div>
        </div>
      </div>

      {loading && (
        <div className="loading-pill" role="status">
          <Loader2 size={14} className="spin" />
          <span>{statusMessage || 'Building 3D wood carving…'}</span>
        </div>
      )}

      {error && (
        <div className="loading-pill" style={{ background: '#991b1b' }} role="alert">
          <span>{error}</span>
        </div>
      )}

      <div ref={mountRef} style={{ width: '100%', height: '100%' }} />

      {stats && (
        <div className="pane-hud-bottom">
          <div className="hud-pill">
            <span>
              <strong>{stats.printWidthMm.toFixed(0)}×{stats.printDepthMm.toFixed(0)} mm</strong>
            </span>
            <span>
              Relief: <strong>{stats.actualReliefMm.toFixed(1)}</strong>/{maxReliefMm} mm
            </span>
            {shortSource && (
              <span title={stats.sourceName} style={{ color: 'var(--accent-primary)', fontWeight: 600 }}>
                {shortSource}
              </span>
            )}
          </div>

          <div className="hud-pill preview-hint-pill">
            <span>Drag: orbit · Scroll: zoom · Right-drag: pan</span>
          </div>
        </div>
      )}
    </section>
  );
}
