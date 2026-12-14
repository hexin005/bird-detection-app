/**
 * 果园 3D 场景渲染器
 * ---------------------------------------------------------------------------
 * 职责：
 *   1. 初始化 Three.js 场景、相机、光照、渲染循环
 *   2. 组装低多边形果园（地面 / 果树 / 摄像头 / 驱鸟器）
 *   3. 根据 WebSocket 数据驱动视觉状态：
 *        监测中   -> 摄像头指示灯亮、云台转动
 *        有检出   -> 鸟出现 + 检测框跟随
 *        有告警   -> 鸟头顶浮动告警标记
 *        执行中   -> 驱鸟器发光 + 声波环扩散
 */
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import {
  PALETTE,
  createGround,
  createTree,
  createCamera,
  createDeterrent,
  createInfrared,
  createFence,
  createGate,
  createHouse,
  createFarmer,
  createBirdMesh,
  createDetectBox,
  createAlarmMarker,
  mulberry32,
} from './orchard.js'
import { createTerrain } from './terrain.js'
import { NODES, STATIONS, STATION_LABEL, nearestNode, bfsPath, nodePoints, neighborsOf } from './patrol.js'


/* 同时在场鸟数上限:按任务汇总落鸟时的硬顶(超出按比例缩放,性能实测 12 只流畅) */
const MAX_BIRDS = 12
const overviewEye = new THREE.Vector3(6, 28, 54)
const overviewTarget = new THREE.Vector3(-3, 3.2, -12)

export function createOrchardScene(canvas, options = {}) {
  const { onReady, onCrewAlertReady, onCrewArrived, onCrewReturned, onAutoRotateChange } = options

  /* ---------- 基础三件套 ---------- */
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  const compactDevice = window.innerWidth <= 640
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, compactDevice ? 1.25 : 1.75))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(PALETTE.sky)
  scene.fog = new THREE.Fog(PALETTE.fog, 90, 300)
  const sky = new THREE.Mesh(new THREE.SphereGeometry(320, 32, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { horizon: { value: new THREE.Color(PALETTE.fog) }, zenith: { value: scene.background } },
    vertexShader: `
      varying vec3 skyPosition;
      void main() {
        skyPosition = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(skyPosition, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 horizon, zenith;
      varying vec3 skyPosition;
      void main() {
        float height = normalize(skyPosition - cameraPosition).y;
        gl_FragColor = vec4(mix(horizon, zenith, smoothstep(0.02, 0.33, height)), 1.0);
      }`,
  }))
  sky.renderOrder = -1
  scene.add(sky)

  const camera = new THREE.PerspectiveCamera(46, 1, 0.5, 420)
  // 正对果园中心，带一定俯视角度，让果树、摄像头、驱鸟器都进画面
  camera.position.copy(overviewEye)
  camera.lookAt(overviewTarget)

  const controls = new OrbitControls(camera, canvas)
  controls.target.copy(overviewTarget)
  controls.enableDamping = true
  controls.dampingFactor = 0.06
  controls.minDistance = 9
  controls.maxDistance = 92
  controls.maxPolarAngle = Math.PI * 0.475
  controls.minPolarAngle = Math.PI * 0.12
  controls.autoRotate = false
  controls.autoRotateSpeed = 0.18
  controls.enablePan = false
  controls.update()
  // CDP 验证钩子:俯视/全景截图与阶段 2 巡逻调试用
  if (typeof window !== 'undefined') window.__orchardView = { camera, controls, scene }

  // 克制的辉光只托起检测框和驱鸟设备指示灯，保留果园材质与鸟体细节。
  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(1440, 900), 0.32, 0.32, 0.9)
  bloomPass.enabled = !compactDevice
  composer.addPass(bloomPass)

  /* ---------- 移轴微缩摄影层:带状景深 + 颗粒 + 暗角 + 饱和分级 ----------
   * 把低模果园读作"桌面微缩模型":清晰带横贯画面中部,上下渐blur;
   * 叠加胶片颗粒/暗角/暖调饱和,用摄影 cues 而非面数制造逼真感。 */
  const TiltShiftShader = {
    uniforms: {
      tDiffuse: { value: null },
      uRes: { value: new THREE.Vector2(1440, 900) },
      uCenter: { value: 0.52 },
      uBand: { value: 0.16 },
      uBlur: { value: 1.0 },
      uGrain: { value: 0.0025 },
      uVignette: { value: 0.16 },
      uSat: { value: 1.12 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse;
      uniform vec2 uRes;
      uniform float uCenter, uBand, uBlur, uGrain, uVignette, uSat, uTime;
      varying vec2 vUv;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        // 带状景深权重:清晰带外逐渐模糊(移轴)
        float d = abs(vUv.y - uCenter);
        float w = smoothstep(uBand, uBand + 0.34, d);
        vec2 px = (uBlur * w) / uRes;
        vec3 col = texture2D(tDiffuse, vUv).rgb * 0.28;
        col += texture2D(tDiffuse, vUv + vec2( px.x, 0.0)).rgb * 0.12;
        col += texture2D(tDiffuse, vUv + vec2(-px.x, 0.0)).rgb * 0.12;
        col += texture2D(tDiffuse, vUv + vec2(0.0,  px.y)).rgb * 0.12;
        col += texture2D(tDiffuse, vUv + vec2(0.0, -px.y)).rgb * 0.12;
        col += texture2D(tDiffuse, vUv + vec2( px.x,  px.y) * 1.6).rgb * 0.06;
        col += texture2D(tDiffuse, vUv + vec2(-px.x,  px.y) * 1.6).rgb * 0.06;
        col += texture2D(tDiffuse, vUv + vec2( px.x, -px.y) * 1.6).rgb * 0.06;
        col += texture2D(tDiffuse, vUv + vec2(-px.x, -px.y) * 1.6).rgb * 0.06;
        // 饱和 + 暖调分级
        float l = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(vec3(l), col, uSat);
        col *= vec3(1.03, 1.0, 0.97);
        // 暗角
        vec2 q = vUv - 0.5;
        col *= 1.0 - uVignette * dot(q, q) * 2.2;
        // 胶片颗粒
        col += (hash(vUv * uRes + uTime * 60.0) - 0.5) * uGrain;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  }
  const tiltPass = new ShaderPass(TiltShiftShader)
  composer.addPass(tiltPass)
  composer.addPass(new OutputPass())

  /* ---------- 光照 ---------- */
  const hemi = new THREE.HemisphereLight(0xfff2df, 0x9b907a, 1.35)
  scene.add(hemi)

  const sun = new THREE.DirectionalLight(0xffdfae, 2.15)
  sun.position.set(-18, 26, 16)
  sun.castShadow = true
  sun.shadow.mapSize.set(compactDevice ? 1024 : 4096, compactDevice ? 1024 : 4096)
  sun.shadow.normalBias = 0.035
  sun.shadow.camera.near = 1
  sun.shadow.camera.far = 130
  sun.shadow.camera.left = -50
  sun.shadow.camera.right = 50
  sun.shadow.camera.top = 50
  sun.shadow.camera.bottom = -50
  sun.shadow.bias = -0.0012
  scene.add(sun)

  const fill = new THREE.DirectionalLight(0xd8e9dc, 0.48)
  fill.position.set(14, 12, -16)
  scene.add(fill)

  /* ---------- 昼夜光照:按小时在关键帧间插值(0~24) ---------- */
  const DAYLIGHT_KEYS = [
    { h: 0,    sky: 0x0d1420, fog: 0x0d1420, sunC: 0x9db8dd, sunI: 0.26, hemiI: 0.34, fillI: 0.10, px: -14, py: 20, pz: -12, night: 1 },
    { h: 5.4,  sky: 0x1a2430, fog: 0x1a2430, sunC: 0xc9a06a, sunI: 0.55, hemiI: 0.52, fillI: 0.18, px: -22, py: 7,  pz: 16,  night: 1 },
    { h: 7,    sky: 0x9ec4de, fog: 0xa9c8d8, sunC: 0xffc27a, sunI: 1.75, hemiI: 1.02, fillI: 0.34, px: -26, py: 9,  pz: 19,  night: 0 },
    { h: 12,   sky: PALETTE.sky, fog: PALETTE.fog, sunC: 0xfff2d8, sunI: 2.3, hemiI: 1.35, fillI: 0.48, px: -12, py: 30, pz: 10, night: 0 },
    { h: 17.6, sky: 0xeec6b6, fog: 0xaaa5c0, sunC: 0xffdcac, sunI: 2.32, hemiI: 1.45, fillI: 0.54, px: -29, py: 17, pz: 12, night: 0 },
    { h: 19.4, sky: 0x272c40, fog: 0x252a3c, sunC: 0x8fb0d8, sunI: 0.32, hemiI: 0.46, fillI: 0.14, px: 18,  py: 9,  pz: -12, night: 1 },
    { h: 24,   sky: 0x0d1420, fog: 0x0d1420, sunC: 0x9db8dd, sunI: 0.26, hemiI: 0.34, fillI: 0.10, px: -14, py: 20, pz: -12, night: 1 },
  ]
  function applyDaylightHour(h) {
    const hh = ((h % 24) + 24) % 24
    let a = DAYLIGHT_KEYS[0]
    let b = DAYLIGHT_KEYS[DAYLIGHT_KEYS.length - 1]
    for (let i = 0; i < DAYLIGHT_KEYS.length - 1; i += 1) {
      if (hh >= DAYLIGHT_KEYS[i].h && hh <= DAYLIGHT_KEYS[i + 1].h) {
        a = DAYLIGHT_KEYS[i]
        b = DAYLIGHT_KEYS[i + 1]
        break
      }
    }
    const t = THREE.MathUtils.clamp((hh - a.h) / (b.h - a.h || 1), 0, 1)
    sun.color.set(a.sunC).lerp(new THREE.Color(b.sunC), t)
    sun.intensity = a.sunI + (b.sunI - a.sunI) * t
    sun.position.set(a.px + (b.px - a.px) * t, a.py + (b.py - a.py) * t, a.pz + (b.pz - a.pz) * t)
    hemi.intensity = a.hemiI + (b.hemiI - a.hemiI) * t
    fill.intensity = a.fillI + (b.fillI - a.fillI) * t
    scene.background.copy(new THREE.Color(a.sky).lerp(new THREE.Color(b.sky), t))
    scene.fog.color.set(a.fog).lerp(new THREE.Color(b.fog), t)
    const dusk = Math.max(0, 1 - Math.abs(hh - 17.4) / 2)
    sky.material.uniforms.horizon.value.copy(scene.fog.color).lerp(new THREE.Color(0xffdcac), dusk)
    sun.position.setLength(92)
    // 夜间标志:设备灯/红外束在暗景中增强(见 updateDevices)
    visual.night = Math.round(a.night + (b.night - a.night) * t) === 1
  }

  /* ---------- 天地 ---------- */
  const rand = mulberry32(20261105)
  const ground = createGround(rand)
  scene.add(ground)
  scene.add(createTerrain(rand))
  // 作物已包含在 createTerrain 内(terrain.js),这里不再重复种植

  // 远景林带（低多边形树环绕，增加纵深）
  const treeGroup = new THREE.Group()
  // Leave service bays beside the camera pole, acoustic unit and infrared unit.
  const placed = [{ x: -11, z: 6.5 }, { x: 11.5, z: -2 }, { x: 8.6, z: 8.6 }]
  const tryPlace = (x, z, minDist) => {
    for (const p of placed) {
      if (Math.hypot(p.x - x, p.z - z) < minDist) return false
    }
    placed.push({ x, z })
    return true
  }

  // 主果园：行列种植
  const rows = 4
  const treeColumns = [-13.6, -8.8, -4.1, 4.1, 8.8, 13.6]
  for (let r = 0; r < rows; r += 1) {
    for (const column of treeColumns) {
      const x = column + (rand() - 0.5) * 0.45
      const z = (r - (rows - 1) / 2) * 5.8 - 2.7 + (rand() - 0.5) * 0.8
      if (!tryPlace(x, z, 3.6)) continue
      const tree = createTree(rand, 1.19 + rand() * .25)
      tree.position.set(x, 0, z)
      tree.rotation.y = rand() * Math.PI * 2
      treeGroup.add(tree)
    }
  }

  // 外围林带:外移至 ±44~48,避开田块/路廊/大门走廊(布局图 v1)
  const beltBlocks = (x, z) =>
    (x > -49 && x < -21 && z > -47 && z < -15) ||   // 麦田+过渡
    (x > 21 && x < 49 && z > -16 && z < 16) ||      // 菜地+过渡
    (Math.abs(z + 20.5) < 3 && x < -20) ||          // 西北支路
    (Math.abs(z) < 3 && x > 20) ||                  // 东支路
    (Math.abs(x) < 3.5 && z > 20)                   // 南向土路延伸
  for (let i = 0; i < 40; i += 1) {
    const angle = (i / 40) * Math.PI * 2 + rand() * 0.16
    const radius = 43.5 + rand() * 4.5
    const x = Math.cos(angle) * radius
    const z = Math.sin(angle) * radius
    if (beltBlocks(x, z)) continue
    if (!tryPlace(x, z, 4.2)) continue
    const tree = createTree(rand, 0.85 + rand() * 0.5)
    tree.position.set(x, 0, z)
    tree.rotation.y = rand() * Math.PI * 2
    treeGroup.add(tree)
  }
  scene.add(treeGroup)

  /* ---------- 设备 ---------- */
  // 摄像头（果园左侧，朝右看）
  const camRig = createCamera()
  camRig.position.set(-11, 0, 6.5)
  camRig.rotation.y = -Math.PI / 3.1
  scene.add(camRig)

  // 驱鸟器（果园右侧）
  const deterrent = createDeterrent()
  deterrent.position.set(11.5, 0, -2)
  scene.add(deterrent)

  // 红外驱鸟器（东南角，与声学联动）
  const infrared = createInfrared()
  infrared.position.set(8.6, 0, 8.6)
  infrared.rotation.y = Math.PI * 3 / 4   // 束流朝果园中心
  scene.add(infrared)

  /* ---------- 围栏与门户 ---------- */
  scene.add(createFence())

  // 大门（南侧正对土路）
  const gate = createGate()
  gate.position.set(0, 0, 16)
  scene.add(gate)

  // 农户房子（大门旁）
  const house = createHouse()
  house.position.set(-4, 0, 20.6)
  let houseHeading = Math.PI * 0.8
  for (let i = 0; i < 8; i += 1) {
    house.rotation.y = houseHeading
    house.updateMatrixWorld(true)
    const entry = house.localToWorld(new THREE.Vector3(-0.9, 0, 1.76))
    houseHeading = Math.atan2(gate.position.x - entry.x, gate.position.z - entry.z)
  }
  house.rotation.y = houseHeading // 让门口正对果园大门中心
  scene.add(house)
  house.updateMatrixWorld(true)
  const houseInterior = (x) => house.localToWorld(new THREE.Vector3(x, 0, 0.25)).toArray()
  const houseDoorInside = house.localToWorld(new THREE.Vector3(-0.9, 0, 1.42))
  const houseDoorOutside = house.localToWorld(new THREE.Vector3(-0.9, 0, 2.2))

  /* ---------- 果农协作组：待命在房屋内，发现鸟后经大门进入果园 ---------- */
  const crew = [
    { name: '巡园果农', role: 'inspect', home: houseInterior(-0.45), muster: [-0.82, 0, 14.15], task: [-6.1, 0, -2.3], lookAt: [-4.2, 0, -2.3], shirt: 0x668452, hat: 0xc6a66d, speed: 0.95, gaitOffset: 0.4, stationLabel: STATION_LABEL.orchard },
    { name: '红外设备员', role: 'infrared', home: houseInterior(0.15), muster: [0, 0, 14.15], task: [8.0, 0, 9.2], lookAt: [8.35, 0, 8.85], shirt: 0x4f7e86, hat: 0xb58e59, speed: 0.85, gaitOffset: 2.1, stationLabel: STATION_LABEL.wheat },
    { name: '声波设备员', role: 'acoustic', home: houseInterior(0.75), muster: [0.82, 0, 14.15], task: [11.15, 0, -2], lookAt: [11.8, 0, -2], shirt: 0xa56b48, hat: 0xd1b171, speed: 0.9, gaitOffset: 4.3, stationLabel: STATION_LABEL.veg },
  ]
  crew.forEach((person) => {
    person.mesh = createFarmer({ shirt: person.shirt, hat: person.hat })
    person.mesh.position.set(...person.home)
    person.mesh.visible = false
    scene.add(person.mesh)
    person.trail = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineDashedMaterial({
        color: 0x59decf,
        transparent: true,
        opacity: 0.76,
        dashSize: 0.48,
        gapSize: 0.26,
        depthWrite: false,
      }),
    )
    person.trail.visible = false
    person.trail.renderOrder = 2
    person.trail.frustumCulled = false
    scene.add(person.trail)
  })

  // 设备标签锚点（供 HUD 定位，预留）
  const markers = {
    camera: new THREE.Vector3(-10.1, 5.2, 6.2),
    deterrent: new THREE.Vector3(11.5, 3.9, -2),
  }

  /* ---------- 鸟类池 ---------- */
  const birds = []
  for (let i = 0; i < MAX_BIRDS; i += 1) {
    const bird = createBirdMesh()
    bird.visible = false
    const detectBox = createDetectBox()
    detectBox.visible = false
    const alarm = createAlarmMarker()
    alarm.visible = false
    bird.add(detectBox)
    bird.add(alarm)
    scene.add(bird)
    birds.push({
      mesh: bird,
      detectBox,
      alarm,
      // 飞行参数
      radius: 0.8 + Math.random() * 1.2,
      angle: Math.random() * Math.PI * 2,
      speed: 0.16 + Math.random() * 0.16,
      height: 3.2 + Math.random() * 1.2,
      bob: Math.random() * Math.PI * 2,
      active: false,
      species: '',
      // bbox 映射的位置偏移（平滑过渡）
      offsetX: 0,
      offsetZ: 0,
    })
  }

  /* ---------- 逃散鸟池:被驱离的鸟从树冠起飞、低空掠飞离开果园(独立于驻留池) ---------- */
  const fleeBirds = []
  for (let i = 0; i < MAX_BIRDS; i += 1) {
    const mesh = createBirdMesh()
    mesh.visible = false
    scene.add(mesh)
    // 逃散鸟放大 2.4 倍:让"鸟被赶走"这件事在固定机位下一眼看得见
    mesh.scale.setScalar(2.4)
    fleeBirds.push({ mesh, active: false, t: 0, dur: 3.4 + Math.random() * 0.8, from: new THREE.Vector3(), dir: new THREE.Vector3(), rise: 0 })
  }
  /** 受惊起飞:先窜起 3~4m 脱离树冠,随后保持低空(比树冠略高)掠飞离开果园。
   *  关键:高度必须留在固定俯视机位的取景范围内,不能垂直冲上天空跑出画面。 */
  function spawnFlee(fromPos) {
    const f = fleeBirds.find((b) => !b.active)
    if (!f) return
    f.active = true
    f.t = 0
    f.from.copy(fromPos)
    f.from.y = Math.max(1.4, fromPos.y)
    // 受惊鸟群朝同一方向(南侧)集体掠飞离场:在环绕机位下要么横穿画面、要么迎面飞来,
    // 始终清楚可见;而不是各自 radial 散飞导致半数背对镜头飞远变小。
    const a = (Math.random() - 0.5) * 0.5
    f.dir.set(Math.sin(a), 0, Math.cos(a))
    // 目标巡航高度:树冠上沿再高 2~3m,固定机位一定能拍到(不冲上天空)
    f.rise = 2.2 + Math.random() * 1.0
    f.mesh.visible = true
    if (f.mesh.userData.sprite) f.mesh.userData.sprite.visible = false
  }
  function updateHeatZones(alarms) {
    for (const cell of heatCells.values()) { cell.mesh.visible = false }
    for (const a of alarms) {
      let bbox = a.bbox
      try { bbox = typeof bbox === 'string' ? JSON.parse(bbox) : bbox } catch { continue }
      if (!Array.isArray(bbox) || bbox.length !== 4) continue
      const cx = ((bbox[0] + bbox[2]) / 2) / 960
      const cy = ((bbox[1] + bbox[3]) / 2) / 540
      const gx = Math.round(((cx - 0.5) * 26) / 4) * 4
      const gz = Math.round(((cy - 0.5) * 14) / 4) * 4
      const key = gx + ',' + gz
      let cell = heatCells.get(key)
      if (!cell) {
        const mat = new THREE.MeshBasicMaterial({ color: 0xd3452e, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
        const mesh = new THREE.Mesh(new THREE.CircleGeometry(2.1, 20), mat)
        mesh.rotation.x = -Math.PI / 2
        mesh.position.set(gx, 0.06, gz)
        heatGroup.add(mesh)
        cell = { mesh, mat, count: 0 }
        heatCells.set(key, cell)
      }
      cell.mesh.visible = true
      cell.count += 1
      cell.mat.opacity = Math.min(0.3, 0.09 + cell.count * 0.045)
    }
  }

  function updateFleeBirds(dt) {
    // boids 群飞:逃散鸟之间做 对齐/聚合/分离 转向,形成真实 flock 而非各自直线
    const active = fleeBirds.filter((b) => b.active)
    for (const f of active) {
      let ax = 0, az = 0, cx = 0, cz = 0, sx = 0, sz = 0, n = 0
      for (const o of active) {
        if (o === f) continue
        const dx = o.mesh.position.x - f.mesh.position.x
        const dz = o.mesh.position.z - f.mesh.position.z
        const d2 = dx * dx + dz * dz
        if (d2 > 36) continue
        n += 1
        ax += o.dir.x; az += o.dir.z
        cx += dx; cz += dz
        if (d2 < 4 && d2 > 1e-4) { const inv = 1 / d2; sx -= dx * inv; sz -= dz * inv }
      }
      if (n) {
        // 对齐 + 弱聚合 + 分离,限幅后缓慢旋转当前航向
        let tx = ax / n + (cx / n) * 0.12 + sx * 0.6
        let tz = az / n + (cz / n) * 0.12 + sz * 0.6
        const tl = Math.hypot(tx, tz) || 1
        tx /= tl; tz /= tl
        const k = Math.min(1, dt * 1.6)
        f.dir.x += (tx - f.dir.x) * k
        f.dir.z += (tz - f.dir.z) * k
        const dl = Math.hypot(f.dir.x, f.dir.z) || 1
        f.dir.x /= dl; f.dir.z /= dl
      }
    }
    fleeBirds.forEach((f) => {
      if (!f.active) return
      f.t += dt / f.dur
      if (f.t >= 1) {
        f.active = false
        f.mesh.visible = false
        return
      }
      // 受惊轨迹:前 22% 时间窜起脱离树冠(ease-out),随后保持低空掠飞离开果园。
      // 高度封顶在树冠上沿 +3~4m,固定俯视机位全程拍得到,不冲上天空跑出画面。
      const climb = Math.min(1, f.t / 0.22)
      const lift = f.rise * (1 - Math.pow(1 - climb, 3))
      const dist = Math.max(0, f.t - 0.10) * 26
      f.mesh.position.set(f.from.x + f.dir.x * dist, f.from.y + lift, f.from.z + f.dir.z * dist)
      f.mesh.lookAt(f.from.x + f.dir.x * (dist + 2), f.mesh.position.y, f.from.z + f.dir.z * (dist + 2))
      const flap = Math.sin(f.t * 55) * 0.72
      f.mesh.userData.wings.forEach(({ mesh, dir }) => {
        mesh.rotation.x = dir * flap
      })
    })
  }

  /* ---------- 活动热区:告警密集树丛的地面淡红区块(随 setState 更新) ---------- */
  const heatGroup = new THREE.Group()
  scene.add(heatGroup)
  const heatCells = new Map() // "gx,gz" -> { mesh, mat, count }

  /* ---------- 检测"!"闪现池:新告警出现时在对应树冠上方弹 3 秒 ---------- */
  const flashPool = []
  for (let i = 0; i < 4; i += 1) {
    const g = new THREE.Group()
    const stemMat = new THREE.MeshBasicMaterial({ color: 0xf04438, transparent: true, opacity: 0.95 })
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.46, 6), stemMat)
    stem.position.y = 0.23
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xf04438, transparent: true, opacity: 0.95 })
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.075, 6, 6), dotMat)
    dot.position.y = -0.08
    g.add(stem, dot)
    g.visible = false
    scene.add(g)
    flashPool.push({ g, stemMat, dotMat, until: 0 })
  }
  const flashedIds = new Set() // 已闪现过的告警 id,防重复

  function spawnAlarmFlash(x, z) {
    const f = flashPool.find((x2) => !x2.g.visible) || flashPool[0]
    f.g.position.set(x, 0, z)
    f.until = performance.now() + 3000
    f.g.visible = true
  }
  function updateFlashPool(now) {
    flashPool.forEach((f) => {
      if (!f.g.visible) return
      if (performance.now() > f.until) { f.g.visible = false; return }
      const pulse = 1 + Math.sin(performance.now() * 0.006) * 0.18
      f.g.scale.setScalar(pulse)
      f.stemMat.opacity = 0.7 + Math.sin(performance.now() * 0.008) * 0.25
    })
  }

  /* ---------- 立体扫描（已移除：用户反馈大块绿屏扫描幕布观感不佳） ----------
   * 原 curtain / ripple / dots 三件套全部删除,监测中不再有绿幕扫过果园。 */

  /* ---------- 尺寸自适应 ---------- */
  const _drawSize = new THREE.Vector2()
  function resize() {
    const parent = canvas.parentElement || canvas
    const w = parent.clientWidth || window.innerWidth
    const h = parent.clientHeight || window.innerHeight
    renderer.setSize(w, h, false)
    composer.setSize(w, h)
    renderer.getDrawingBufferSize(_drawSize)
    tiltPass.uniforms.uRes.value.copy(_drawSize)
    camera.aspect = w / Math.max(h, 1)
    camera.updateProjectionMatrix()
  }

  const ro = new ResizeObserver(resize)
  ro.observe(canvas.parentElement || canvas)
  resize()

  /* ---------- 动画状态 ---------- */
  const clock = new THREE.Clock()
  let rafId = 0
  let disposed = false

  /** 由外部注入的最新状态 */
  const visual = {
    running: false,
    detections: [],
    alarms: [],
    executing: false,
    offline: false,
    detTime: 0,
    repelMode: 'both',   // acoustic | infrared | both：驱离方式，决定点亮哪些设备动效
    crewPhase: 'patrol', // patrol=分区巡逻(常驻空闲态) alert/working/positioned/actuating/waiting/returning=响应流程
    night: false,        // 昼夜光照的夜间标志:设备灯/束流在暗景中增强
  }

  const crewMotion = { phase: '', started: 0, duration: 0, durations: [], paths: [], alertReadySent: false, arrivalSent: false, returnedSent: false }
  const worldUp = new THREE.Vector3(0, 1, 0)

  /** 响应行进:从当前位置沿路点图 BFS 到集结点(距离定时长,不再用固定秒数) */
  function makeCrewRoute(person, phase) {
    const start = person.mesh.position.clone()
    if (phase === 'alert') {
      if (!person.mesh.visible) {
        start.set(...person.home)
        return [
          start,
          houseDoorInside.clone(),
          houseDoorOutside.clone(),
          new THREE.Vector3(3.4, 0, 18.35),
          new THREE.Vector3(0, 0, 18.35),
          new THREE.Vector3(person.muster[0], 0, 16.05),
          new THREE.Vector3(...person.muster),
        ]
      }
      const from = nearestNode(start.x, start.z)
      const ids = bfsPath(from, 'o6')
      return [start, ...nodePoints(ids).map((p) => new THREE.Vector3(p.x, 0, p.z)), new THREE.Vector3(...person.muster)]
    }
    if (phase === 'working') {
      const enabled = person.role === 'inspect'
        || person.role === 'infrared' && visual.repelMode !== 'acoustic'
        || person.role === 'acoustic' && visual.repelMode !== 'infrared'
      if (!enabled) return [start]
      const lane = person.role === 'inspect'
        ? [new THREE.Vector3(-1.5, 0, 10.5), new THREE.Vector3(-3.8, 0, 5.6)]
        : person.role === 'infrared'
          ? [new THREE.Vector3(2.3, 0, 11.4), new THREE.Vector3(5.1, 0, 9.1)]
          : [new THREE.Vector3(3.1, 0, 12.2), new THREE.Vector3(8.5, 0, 7.1)]
      return [start, ...lane, new THREE.Vector3(...person.task)]
    }
    if (phase === 'returning') {
      // 沿路点图返回所属巡逻区,走到驻点节点后恢复巡逻(不再回小屋消失)
      const from = nearestNode(start.x, start.z)
      const station = STATIONS[person.role]
      const ids = bfsPath(from, station)
      return [start, ...nodePoints(ids).map((p) => new THREE.Vector3(p.x, 0, p.z))]
    }
    return [start]
  }

  function routeLength(points) {
    let total = 0
    for (let i = 1; i < points.length; i += 1) total += points[i - 1].distanceTo(points[i])
    return total
  }

  function routePoint(points, progress) {
    if (!points || points.length < 2) return points?.[0]?.clone() || new THREE.Vector3()
    const lengths = []
    let total = 0
    for (let i = 1; i < points.length; i += 1) {
      const length = points[i - 1].distanceTo(points[i])
      lengths.push(length)
      total += length
    }
    let remaining = total * progress
    for (let i = 0; i < lengths.length; i += 1) {
      if (remaining <= lengths[i] || i === lengths.length - 1) {
        return points[i].clone().lerp(points[i + 1], lengths[i] ? Math.min(remaining / lengths[i], 1) : 1)
      }
      remaining -= lengths[i]
    }
    return points[points.length - 1].clone()
  }

  function beginCrewPhase(phase, elapsed) {
    crewMotion.phase = phase
    crewMotion.started = elapsed
    crewMotion.paths = []
    crewMotion.durations = []
    crewMotion.duration = 0
    crewMotion.alertReadySent = false
    crewMotion.arrivalSent = false
    crewMotion.returnedSent = false
    // 响应步速:集结小跑 2.6 / 前往作业 1.6 / 返回巡逻区 1.8(巡逻闲速见 person.speed)
    const speed = phase === 'alert' ? 2.6 : phase === 'working' ? 1.6 : phase === 'returning' ? 1.8 : 0
    crew.forEach((person) => {
      person.mesh.visible = phase !== 'home'
      person.mesh.userData.exclamation.visible = phase === 'alert'
      const path = makeCrewRoute(person, phase)
      crewMotion.paths.push(path)
      const dur = routeLength(path) / (speed || 1)
      crewMotion.durations.push(dur)
      crewMotion.duration = Math.max(crewMotion.duration, dur)
      if (phase === 'working' && path.length > 1) {
        person.trail.geometry.dispose()
        person.trail.geometry = new THREE.BufferGeometry().setFromPoints(path.map((point) => point.clone().setY(0.12)))
        person.trail.computeLineDistances()
      }
      person.trail.visible = ['working', 'positioned', 'actuating', 'waiting'].includes(phase)
    })
  }

  /** 巡逻:每人独立在所属区域路点环上随机走动,停留时环顾四周 */
  function patrolTick(person, elapsed) {
    const mesh = person.mesh
    if (!person.patrol) {
      const node = STATIONS[person.role]
      const n = NODES[node]
      mesh.position.set(n.x, 0, n.z)
      person.patrol = { node, last: null, leg: null, waitUntil: elapsed + 0.5 + Math.random() * 2 }
    }
    const p = person.patrol
    if (p.leg) {
      const t = Math.min((elapsed - p.leg.started) / p.leg.duration, 1)
      const prev = mesh.position.clone()
      mesh.position.copy(routePoint(p.leg.path, t))
      const dx = mesh.position.x - prev.x
      const dz = mesh.position.z - prev.z
      if (Math.abs(dx) + Math.abs(dz) > 0.0001) mesh.rotation.y = Math.atan2(dx, dz)
      const gait = Math.sin(elapsed * 9 + person.gaitOffset)
      mesh.position.y = Math.abs(gait) * 0.05
      mesh.userData.legs.forEach((leg, li) => { leg.rotation.x = (li === 0 ? 1 : -1) * gait * 0.46 })
      mesh.userData.arms.forEach((arm, ai) => { arm.rotation.x = (ai === 0 ? -1 : 1) * gait * 0.3; arm.rotation.z = 0 })
      if (t >= 1) {
        p.last = p.node
        p.node = p.leg.to
        p.leg = null
        p.waitUntil = elapsed + 2 + Math.random() * 2.5
      }
      return
    }
    const n = NODES[p.node]
    mesh.position.set(n.x, 0, n.z)
    mesh.userData.legs.forEach((leg) => { leg.rotation.x = 0 })
    mesh.userData.arms.forEach((arm) => { arm.rotation.x = 0; arm.rotation.z = 0 })
    // 停留环顾:身体缓慢左右转
    mesh.rotation.y += Math.sin(elapsed * 0.6 + person.gaitOffset * 2) * 0.004
    if (elapsed >= p.waitUntil) {
      const to = neighborsOf(p.node, p.last)[Math.floor(Math.random() * neighborsOf(p.node, p.last).length)]
      const toN = NODES[to]
      const len = Math.hypot(toN.x - n.x, toN.z - n.z)
      p.leg = { path: [new THREE.Vector3(n.x, 0, n.z), new THREE.Vector3(toN.x, 0, toN.z)], started: elapsed, duration: len / person.speed, to }
    }
  }

  function updateCrew(elapsed) {
    if (visual.crewPhase === 'patrol' || visual.crewPhase === 'home') {
      // 响应流程结束回到巡逻:从当前位置最近节点续走,不瞬移回旧节点
      if (crewMotion.phase !== 'patrol' && crewMotion.phase !== '') {
        crewMotion.phase = 'patrol'
        crew.forEach((person) => {
          if (person.patrol) {
            person.patrol.node = nearestNode(person.mesh.position.x, person.mesh.position.z)
            person.patrol.leg = null
            person.patrol.waitUntil = elapsed + 1 + Math.random() * 2
          }
        })
      }
      crew.forEach((person) => {
        person.mesh.visible = true
        person.mesh.userData.exclamation.visible = false
        person.trail.visible = false
        patrolTick(person, elapsed)
      })
      return
    }
    if (crewMotion.phase !== visual.crewPhase) beginCrewPhase(visual.crewPhase, elapsed)
    let anyMoving = false
    let allSettled = true
    crew.forEach((person, index) => {
      const mesh = person.mesh
      if (!mesh.visible) return
      const path = crewMotion.paths[index]
      const dur = crewMotion.durations[index] || 0
      const moving = dur > 0 && elapsed - crewMotion.started < dur
      const raw = dur ? Math.min((elapsed - crewMotion.started) / dur, 1) : 1
      const progress = raw * raw * (3 - 2 * raw)
      const previous = mesh.position.clone()
      if (moving && path?.length > 1) mesh.position.copy(routePoint(path, progress))
      if (moving && path?.length > 1) {
        const dx = mesh.position.x - previous.x
        const dz = mesh.position.z - previous.z
        if (Math.abs(dx) + Math.abs(dz) > 0.0001) mesh.rotation.y = Math.atan2(dx, dz)
      }
      const walk = moving && path?.length > 1
      const gait = Math.sin(elapsed * 10 + index * 1.7)
      mesh.position.y = (walk ? Math.abs(gait) * 0.055 : 0)
      person.trail.material.dashOffset = -elapsed * 0.2
      if (visual.crewPhase === 'working' && !moving && person.lookAt) {
        mesh.rotation.y = Math.atan2(person.lookAt[0] - mesh.position.x, person.lookAt[2] - mesh.position.z)
      }
      mesh.userData.legs.forEach((leg, legIndex) => {
        leg.rotation.x = walk ? (legIndex === 0 ? 1 : -1) * gait * 0.48 : 0
      })
      mesh.userData.arms.forEach((arm, armIndex) => {
        if (walk) {
          arm.rotation.x = (armIndex === 0 ? -1 : 1) * gait * 0.32
          arm.rotation.z = 0
        } else if (visual.crewPhase === 'actuating') {
          const inspectorMotion = person.role === 'inspect' && armIndex === 0
          arm.rotation.x = inspectorMotion ? -0.45 - Math.sin(elapsed * 3.4) * 0.2 : armIndex === 1 ? -1.18 - Math.sin(elapsed * 4) * 0.08 : 0.08
          arm.rotation.z = inspectorMotion ? 0.18 : armIndex === 1 ? -0.14 : 0.08
        } else {
          arm.rotation.x = 0
          arm.rotation.z = 0
        }
      })
      const marker = mesh.userData.exclamation
      if (marker.visible) marker.position.y = 2.42 + Math.sin(elapsed * 4.5 + index) * 0.08
      if (moving) anyMoving = true
      if (dur > 0 && moving) allSettled = false
    })
    if (visual.crewPhase === 'alert' && !anyMoving && !crewMotion.alertReadySent) {
      crewMotion.alertReadySent = true
      if (onCrewAlertReady) onCrewAlertReady()
    }
    if (visual.crewPhase === 'working' && !anyMoving && !crewMotion.arrivalSent) {
      crewMotion.arrivalSent = true
      if (onCrewArrived) onCrewArrived()
    }
    if (visual.crewPhase === 'returning' && allSettled && !crewMotion.returnedSent) {
      crewMotion.returnedSent = true
      if (onCrewReturned) onCrewReturned()
    }
  }

  /* ---------- 相机控制 ---------- */
  // 视角完全交给用户：不自动推进、不自动拉近，只在用户开启"自动环绕"时缓慢绕转。
  // 用户一旦手动拖拽，立即停止自动环绕，且不会自己恢复。
  let userAutoRotate = false
  let cameraFlight = null
  const flightPosition = new THREE.Vector3()
  const flightTarget = new THREE.Vector3()
  function changeRotation(on) {
    userAutoRotate = !!on
    controls.autoRotate = !!on
    onAutoRotateChange?.(!!on)
  }

  function bindUserControl() {
    controls.addEventListener('start', () => {
      // 用户开始拖拽：立刻停掉自动环绕，避免"抢视角"
      changeRotation(false)
      cameraFlight = null
    })
    // 影院模式下用户一旦触碰画布即接管视角(暂停长镜头)
    const takeover = () => { if (cinema.playing) stopCinema() }
    canvas.addEventListener('pointerdown', takeover)
    canvas.addEventListener('wheel', takeover, { passive: true })
  }
  bindUserControl()

  /* ---------- 居留鸟群（演示核心） ----------
   * 检测结束后鸟不立即飞走，而是留在场景作为"待驱离目标"。
   * 每次驱离成功按概率驱散一部分，可能需要 2~3 次才能清空。
   */
  const occupants = []   // 当前留在场景里的鸟 { species, confidence, bbox, scared, snap, homeX, homeZ }
  let noRespawn = false  // 驱离清空后置位：本轮禁止再复活鸟群
  let scareBoost = 0     // 驱离瞬间的惊飞强度 0~1，随时间衰减
  let captureCtx = { server: '', ticket: '' }   // 抓拍贴图所需上下文
  let snapTable = {}     // 物种 -> 抓拍文件名，随时可能更新

  /** 按任务汇总落鸟(物种×峰值,「一检一记」口径):
   *  - 超过 MAX_BIRDS 时按比例缩放,每物种至少保留 1 只;
   *  - 有 bbox 的物种按抓拍中心定位,同物种多只横向排开;无 bbox 的在果园内随机散布。 */
  function adoptFromSummary(entries, internal = false) {
    if (cinema.locked && !internal) return occupants.length
    occupants.length = 0
    noRespawn = false
    const list = (entries || []).filter((e) => e && e.species && (e.peak || 0) > 0)
    if (!list.length) return 0
    const total = list.reduce((sum, e) => sum + e.peak, 0)
    const scale = total > MAX_BIRDS ? MAX_BIRDS / total : 1
    const counts = list.map((e) => Math.max(1, Math.floor(e.peak * scale)))
    let sum = counts.reduce((a, b) => a + b, 0)
    while (sum > MAX_BIRDS) {
      const idx = counts.indexOf(Math.max(...counts))
      if (counts[idx] <= 1) break
      counts[idx] -= 1
      sum -= 1
    }
    list.forEach((e, i) => {
      const info = snapTable[e.species] || null
      const bbox = Array.isArray(e.bbox) && e.bbox.length === 4 ? e.bbox : null
      let homeX = null
      let homeZ = null
      if (bbox) {
        // 与帧检测同源的 960×540 → 果园映射(见 updateBirds)
        homeX = ((bbox[0] + bbox[2]) / 2 / 960 - 0.5) * 26
        homeZ = ((bbox[1] + bbox[3]) / 2 / 540 - 0.5) * 14
      }
      for (let k = 0; k < counts[i]; k += 1) {
        const spread = counts[i] > 1 ? (k - (counts[i] - 1) / 2) * 2.4 : 0
        occupants.push({
          species: e.species,
          confidence: e.confidence ?? 0.75,
          bbox,
          scared: false,
          // 抓拍图与该图自己的 bbox 成对使用(后端同帧保存)
          snap: info ? info.name : null,
          snapBbox: info ? info.bbox : null,
          homeX: homeX === null ? (Math.random() - 0.5) * 22 : Math.max(-12, Math.min(12, homeX + spread)),
          homeZ: homeZ === null ? (Math.random() - 0.5) * 12 : Math.max(-6.5, Math.min(6.5, homeZ + (Math.random() - 0.5) * 1.2)),
        })
      }
    })
    return occupants.length
  }

  /** 执行一次驱离:被移除的鸟播放逃散动画,剩余鸟进入惊飞状态;返回是否还有剩余 */
  function disperse(force = 0) {
    if (!occupants.length) return 0
    scareBoost = 1
    const n = occupants.length
    let removeCount = Math.max(1, Math.ceil(n * 0.5))
    // 只剩 1 只时有小概率没驱走(拟真),除非 force
    if (n === 1 && force < 1 && Math.random() < 0.3) removeCount = 0
    removeCount = Math.min(removeCount, n)
    // 逃散动画:被移除的鸟从各自当前盘旋位置起飞(槽位 i ↔ occupants[i] 一一对应)
    const firstIdx = n - removeCount
    for (let k = 0; k < removeCount; k += 1) {
      const slot = birds[firstIdx + k]
      if (slot && slot.mesh.visible) spawnFlee(slot.mesh.position.clone())
      else spawnFlee(new THREE.Vector3((Math.random() - 0.5) * 14, 5.5 + Math.random() * 3, (Math.random() - 0.5) * 9))
    }
    occupants.length = firstIdx
    // 全部驱离完毕:本轮不允许再从检测数据"复活",直到新一轮检测
    if (occupants.length === 0) noRespawn = true
    return occupants.length
  }

  function updateBirds(dt, elapsed) {
    // 居留鸟群的采纳统一在 setState 里完成（含驱离后禁止复活的判断），
    // 这里只负责按 occupants 渲染。

    // 惊飞强度衰减
    scareBoost = Math.max(0, scareBoost - dt * 0.55)

    const wantBirds = Math.min(occupants.length, MAX_BIRDS)

    birds.forEach((b, i) => {
      const shouldShow = i < wantBirds
      if (shouldShow !== b.active) {
        b.active = shouldShow
        b.mesh.visible = shouldShow
        if (shouldShow) {
          b.detectBox.visible = true
          b.angle = Math.random() * Math.PI * 2
        } else {
          b.detectBox.visible = false
          b.alarm.visible = false
          // 只隐藏，不丢弃已加载的贴图（避免反复重载导致一直淡入不完）
          b.mesh.userData.sprite.visible = false
          b.mesh.userData.spriteMat.opacity = 0
          b.waitTex = 0
          b.mesh.userData.body.material.opacity = 1
          b.mesh.userData.wings.forEach(({ mesh }) => { mesh.material.opacity = 1 })
        }
      }
      if (!b.active) return

      const occ = occupants[i]
      const det = occ ? { species: occ.species, confidence: occ.confidence, bbox: occ.bbox } : null
      b.species = occ ? occ.species : ''

      // 抓拍证据由面板展示；场景始终保留具有空间体积的鸟体。
      b.mesh.userData.sprite.visible = false

      // ---- 鸟在果园中的位置 ----
      // 画面坐标系：x 左→右（0~960），y 上→下（0~540）
      // 汇总落鸟(adoptFromSummary)：homeX/homeZ 在采纳时已按 bbox 中心/随机点确定,
      //   同物种多只横向排开,落位后不再随帧漂移;
      // 兼容路径：若鸟没有 home(旧数据),仍按 bbox 中心跟随。
      if (occ.homeX !== undefined) {
        const lerp = Math.min(dt * 3, 1)
        b.offsetX += (occ.homeX - b.offsetX) * lerp
        b.offsetZ += (occ.homeZ - b.offsetZ) * lerp
      } else if (det && Array.isArray(det.bbox) && det.bbox.length === 4) {
        const [x1, y1, x2, y2] = det.bbox
        const cx = (x1 + x2) / 2 / 960   // 0~1 归一化
        const cy = (y1 + y2) / 2 / 540
        // 横向：画面中心(0.5) → 果园中心(0)，左右各约 ±13
        const offsetX = (cx - 0.5) * 26
        // 纵向：画面越靠下(cy 大) → 越靠果园前侧(z 小)
        const offsetZ = (cy - 0.5) * 14
        // 叠加在圆周运动上，让鸟的位置跟随画面
        b.offsetX += (offsetX - b.offsetX) * Math.min(dt * 3, 1)
        b.offsetZ += (offsetZ - b.offsetZ) * Math.min(dt * 3, 1)
      }

      // 圆周飞行 + 上下浮动（叠加 bbox 偏移）
      // 驱离时：加速盘旋 + 抬升，模拟鸟被声波惊扰
      const panic = scareBoost
      b.angle += b.speed * (1 + panic * 2.6) * dt
      b.bob += dt * (2.2 + panic * 4)
      const x = Math.cos(b.angle) * b.radius * (1 + panic * 0.35) + (b.offsetX || 0)
      const z = Math.sin(b.angle) * b.radius * 0.72 * (1 + panic * 0.35) + (b.offsetZ || 0)
      const y = b.height + Math.sin(b.bob) * 0.55 + panic * 1.2
      b.mesh.position.set(x, y, z)

      // 朝向飞行切线方向
      const nextX = Math.cos(b.angle + 0.08) * b.radius + (b.offsetX || 0)
      const nextZ = Math.sin(b.angle + 0.08) * b.radius * 0.72 + (b.offsetZ || 0)
      b.mesh.lookAt(nextX, y, nextZ)

      // 翅膀扑动（惊飞时更快）
      const flap = Math.sin(elapsed * (9 + panic * 14) + i) * (0.55 + panic * 0.5)
      b.mesh.userData.wings.forEach(({ mesh, dir }) => {
        mesh.rotation.x = dir * flap
      })

      // ---- 检测框：用 bbox 真实宽高比例映射尺寸 ----
      let bw = 1.5, bh = 1.1
      if (det && Array.isArray(det.bbox) && det.bbox.length === 4) {
        const [x1, y1, x2, y2] = det.bbox
        // bbox 宽高相对画面比例 → 3D 检测框尺寸
        // 画面 960 宽的物体，映射到 3D 约 3 单位宽；540 高映射约 2 单位
        const wRatio = (x2 - x1) / 960
        const hRatio = (y2 - y1) / 540
        bw = 0.9 + wRatio * 3.2
        bh = 0.7 + hRatio * 2.4
      }
      const conf = det ? det.confidence : 0.7
      const confScale = 0.85 + conf * 0.4
      b.detectBox.scale.set(bw * confScale, bh * confScale, bw * confScale)
      b.detectBox.position.set(0, 0, 0)
      b.detectBox.material.opacity = 0.55 + Math.sin(elapsed * 4 + i) * 0.2

      // ---- 告警标记：精确关联到「这一只鸟」 ----
      // 匹配规则：物种相同，且告警的 video_time 接近当前帧时间
      const detTime = visual.detTime ?? 0
      const isAlarm = visual.alarms.some(
        (a) => a.species === b.species && Math.abs((a.video_time ?? 0) - detTime) < 4,
      )
      b.alarm.visible = isAlarm
      if (isAlarm) {
        b.alarm.position.set(0, 1.15, 0)
        b.alarm.userData.ring.scale.setScalar(1 + Math.sin(elapsed * 3.4 + i) * 0.16)
        b.alarm.userData.ringMat.opacity = 0.34 + Math.sin(elapsed * 3.4 + i) * 0.18
        b.alarm.rotation.y += dt * 1.4
      }
    })
  }

  let sweepTime = 0
  function updateDevices(dt, elapsed) {
    const { led, head } = camRig.userData
    if (visual.running) {
      sweepTime += dt
      head.rotation.y = Math.sin(sweepTime * .30) * .93
      head.rotation.z = -.09 + Math.sin(sweepTime * .16) * .065
      led.material.color.setHex(0xd3e856)
    } else if (visual.offline) {
      led.material.color.setHex(0x9c5546)
    } else {
      led.material.color.setHex(0x56753f)
    }

    // 驱鸟器声波：方式含声学（acoustic/both）时才点亮;夜间波纹更亮更远
    const { led: dled, waves, controlScreen: acousticScreen } = deterrent.userData
    const wavesOn = visual.executing && visual.repelMode !== 'infrared'
    dled.material.color.setHex(wavesOn ? 0xd3e856 : (visual.offline ? 0x9c5546 : 0x56753f))
    acousticScreen.material.color.setHex(wavesOn ? 0x66f5c7 : 0x35534b)
    waves.forEach(({ mesh, mat, phase }) => {
      if (!wavesOn) {
        mat.opacity = 0
        return
      }
      const t = (elapsed * 0.85 + phase) % 1
      // 影院驱离段把声波环推得更大更亮,让"设备驱离"这一拍看得清楚
      const boost = cinema.locked ? 1.85 : 1
      mesh.scale.setScalar((0.8 + t * (visual.night ? 6.4 : 5.2)) * boost)
      mat.opacity = Math.min(1, (1 - t) * (visual.night ? 0.8 : 0.55) * (cinema.locked ? 1.5 : 1))
    })

    // 红外驱鸟器：方式含红外（infrared/both）时才点亮束流;夜间束流增强
    const ir = infrared.userData
    ir.controlScreen.material.color.setHex(visual.executing && visual.repelMode !== 'acoustic' ? 0xff524f : 0x3e4a46)
    const targetBird = birds.find((bird) => bird.active)
    const beamOn = visual.executing && !visual.offline && visual.repelMode !== 'acoustic' && !!targetBird
    ir.led.material.color.setHex(beamOn ? 0xffb066 : (visual.offline ? 0x9c5546 : 0x56753f))
    if (beamOn) {
      ir.head.updateWorldMatrix(true, false)
      const origin = new THREE.Vector3(0.22, 0, 0)
      const target = ir.head.worldToLocal(targetBird.mesh.position.clone())
      const direction = target.sub(origin)
      const distance = direction.length()
      ir.beam.position.copy(origin).addScaledVector(direction, 0.5)
      ir.beam.quaternion.setFromUnitVectors(worldUp, direction.normalize())
      ir.beam.scale.set(1, distance, 1)
      ir.beam.visible = true
      ir.beamMat.opacity = (visual.night ? 0.95 : 0.82) + Math.sin(elapsed * 5.5) * 0.1
    } else {
      ir.beam.visible = false
      ir.beamMat.opacity = 0
    }

    // 立体扫描已移除(见场景构建处的说明):监测中不再有绿幕扫过果园
  }

  /* ---------- 一镜到底「无人机长镜头」影院 rigs ----------
   * 关键帧表:每个节点带明确的 u(归一化故事进度),u 与构图严格对应;
   * 相邻关键帧之间用 smoothstep 缓动插值,保证不剪断、不变速突变;
   * 故事时钟把 检测→告警→确认→驱离→惊飞→归档 编排成连续镜头;
   * 用户拖拽即接管(暂停影院),可 scrub / 重播。 */
  const CINEMA_DURATION = 36
  /* u 值即"这一拍在时间轴上的位置"。驱离段(0.34~0.66)刻意拉长到 ~11.5 秒。 */
  const CAMERA_KEYS = [
    // u,    位置,                      注视点,                     备注
    { u: 0.00, p: [-4.2, 2.3, 3.0], l: [-3.0, 2.1, 1.6] },        // 微距贴叶
    { u: 0.08, p: [-2.0, 6.5, 11.0], l: [0, 2.4, 0] },            // 穿冠拉升揭示
    { u: 0.16, p: [-15.0, 6.0, 12.5], l: [-10.1, 4.6, 6.2] },     // 横移摄像头杆
    { u: 0.26, p: [-6.0, 9.5, 14.0], l: [0, 4.0, 0] },            // 抬升脱离树冠
    { u: 0.34, p: [23.0, 13.5, 9.0], l: [11.5, 3.6, -2] },        // 驱离起点:园外高处俯看设备
    { u: 0.44, p: [22.0, 14.5, -11.0], l: [11.5, 3.6, -2] },      // 环绕设备:声波环完整可见
    { u: 0.54, p: [18.0, 17.0, -22.0], l: [9.0, 5.0, -2] },       // 正南俯视:设备 + 鸟群同框
    { u: 0.62, p: [6.0, 18.0, -24.0], l: [5.0, 5.2, 0.0] },       // 西南:鸟群被推离轨迹
    { u: 0.66, p: [-2.0, 18.0, -20.0], l: [3.0, 5.0, 0.0] },      // 收拢:仍压低视线看树冠层
    { u: 0.76, p: [2.0, 17.0, 2.0], l: [1.0, 5.0, 0.0] },         // 惊飞段:视线贴着树冠层
    { u: 1.00, p: overviewEye.toArray(), l: overviewTarget.toArray() }, // 大全景落幅
  ]
  const cinema = { playing: false, u: 0, lastBeat: -1, look: true, locked: false }
  const _cPos = new THREE.Vector3()
  const _cLook = new THREE.Vector3()
  /** 关键帧插值:u 落在哪两个节点之间,用 smoothstep 缓动过渡(无位移突跳) */
  function sampleKeys(u) {
    let i = 0
    while (i < CAMERA_KEYS.length - 2 && u > CAMERA_KEYS[i + 1].u) i += 1
    const a = CAMERA_KEYS[i]
    const b = CAMERA_KEYS[i + 1]
    const span = b.u - a.u
    let t = span > 0 ? (u - a.u) / span : 1
    t = Math.max(0, Math.min(1, t))
    t = t * t * (3 - 2 * t)   // smoothstep:起收都缓
    _cPos.set(a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t, a.p[2] + (b.p[2] - a.p[2]) * t)
    _cLook.set(a.l[0] + (b.l[0] - a.l[0]) * t, a.l[1] + (b.l[1] - a.l[1]) * t, a.l[2] + (b.l[2] - a.l[2]) * t)
  }
  /* 故事节拍阈值(u) —— 驱离段落占 ~0.30 的时长(约 11s),刻意让"设备驱离"停留更久:
   * 0.00 开场微距 / 0.08 检测落鸟 / 0.22 告警 / 0.34 设备启动 /
   * 0.34~0.66 驱离长镜头(声波环 + 红外束 + 鸟群抵抗) / 0.66 惊飞 / 0.84 归档平静 */
  const BEATS = [0.0, 0.08, 0.22, 0.34, 0.66, 0.84]
  /* 驱离段内的"波次"时刻:每次波次推一波鸟,形成多次驱离的拟真节奏 */
  const REPEL_WAVES = [0.40, 0.48, 0.56, 0.64]
  const cinemaState = { wave: -1 }
  function cinemaBeat(u) {
    let b = 0
    for (let i = 0; i < BEATS.length; i += 1) if (u >= BEATS[i]) b = i
    return b
  }
  function applyStory(u) {
    const beat = cinemaBeat(u)
    if (beat !== cinema.lastBeat) {
      cinema.lastBeat = beat
      if (beat === 1) {
        // 检测触发:落鸟 + 检测框
        visual.running = true
        adoptFromSummary([
          { species: '珠颈斑鸠', peak: 3 },
          { species: '树麻雀', peak: 2 },
        ], true)
      } else if (beat === 2) {
        // 告警:标记 + 热区 + 闪现
        visual.alarms = [{ id: 'cinema-a1', species: '珠颈斑鸠', count: 3, confidence: 0.91, bbox: [430, 240, 530, 300] }]
        updateHeatZones(visual.alarms)
        spawnAlarmFlash(0, 0)
      } else if (beat === 3) {
        // 确认驱离:设备发光 + 声波环 + 红外束(此后 0.34~0.66 是"驱离长镜头")
        visual.executing = true
        visual.repelMode = 'both'
        visual.offline = false
        scareBoost = 0.35
        cinemaState.wave = -1
      } else if (beat === 4) {
        // 惊飞:boids 群飞离场
        disperse(1)
      } else if (beat === 5) {
        // 归档:恢复平静
        visual.executing = false
        visual.alarms = []
        visual.running = false
        updateHeatZones([])
      }
    }
    // 驱离段内的多波次:每次波次惊起一波鸟(保留至少 1 只留到惊飞段),节奏更像真实驱离
    if (beat === 3) {
      for (let i = 0; i < REPEL_WAVES.length; i += 1) {
        if (u >= REPEL_WAVES[i] && cinemaState.wave < i) {
          cinemaState.wave = i
          if (occupants.length > 1) {
            scareBoost = 1
            const slot = birds[occupants.length - 1]
            if (slot && slot.mesh.visible) spawnFlee(slot.mesh.position.clone())
            occupants.pop()
          }
        }
      }
    }
  }
  function cinemaFrame(dt) {
    if (!cinema.playing) return
    // 用真实墙钟推进故事时钟:低帧率设备上动画不会拖慢(只是帧数少,时间照走)
    if (!cinema.startedAt) cinema.startedAt = performance.now()
    const wall = (performance.now() - cinema.startedAt) / 1000
    cinema.u = Math.min(1, wall / CINEMA_DURATION)
    applyStory(cinema.u)
    sampleKeys(cinema.u)
    // 镜头不追鸟:保持关键帧固定构图,鸟自己低空掠飞出画面(用户要求)
    camera.position.copy(_cPos)
    controls.target.copy(_cLook)
    camera.lookAt(_cLook)
    // 驱离段镜头微压:靠近设备时把清晰带压窄(移轴"凑近看"的手感)
    const repelZone = cinema.u > 0.34 && cinema.u < 0.66
    const bandTarget = repelZone ? 0.105 : 0.16
    tiltPass.uniforms.uBand.value += (bandTarget - tiltPass.uniforms.uBand.value) * Math.min(1, dt * 2.4)
    // rack-focus:清晰带随节拍微移,模拟换焦点;驱离段锁定在设备上
    const centerTarget = repelZone ? 0.52 : 0.5 + Math.sin(cinema.u * Math.PI * 3) * 0.06
    tiltPass.uniforms.uCenter.value += (centerTarget - tiltPass.uniforms.uCenter.value) * Math.min(1, dt * 3)
    if (cinema.u >= 1) cinema.playing = false
  }
  function playCinema() {
    cinema.playing = true
    cinema.locked = true
    cinema.u = 0
    cinema.startedAt = performance.now()
    cinema.lastBeat = -1
    cameraFlight = null
    changeRotation(false)
    controls.enabled = false
    occupants.length = 0
    for (const f of fleeBirds) { f.active = false; f.mesh.visible = false }
    noRespawn = false
    scareBoost = 0
    visual.alarms = []
    visual.executing = false
    updateHeatZones([])
    tiltPass.uniforms.uBlur.value = 3.4
    tiltPass.uniforms.uVignette.value = 0.42
    tiltPass.uniforms.uBand.value = 0.16
    tiltPass.uniforms.uCenter.value = 0.52
  }
  function stopCinema() {
    cinema.playing = false
    cinema.locked = false
    controls.enabled = true
    tiltPass.uniforms.uBlur.value = 1.0
    tiltPass.uniforms.uVignette.value = 0.16
    tiltPass.uniforms.uCenter.value = 0.52
    controls.update()
  }
  function scrubCinema(u) {
    cinema.u = Math.max(0, Math.min(1, u))
    cinema.locked = true
    const was = cinema.playing
    cinema.playing = true
    // 从 0 重放到目标进度:保证拖动进度条时每一拍的副作用都按顺序补齐(落鸟/告警/驱离/惊飞)
    cinema.lastBeat = -1
    cinemaState.wave = -1
    occupants.length = 0
    // 清空上一轮逃散鸟,scrub 重放时从干净状态重新起飞
    for (const f of fleeBirds) { f.active = false; f.mesh.visible = false }
    noRespawn = false
    scareBoost = 0
    visual.alarms = []
    visual.executing = false
    visual.running = false
    updateHeatZones([])
    const steps = 240
    for (let i = 0; i <= steps; i += 1) {
      const t = (i / steps) * cinema.u
      applyStory(t)
    }
    cinema.playing = was
    // scrub 后把故事时钟对齐到该进度,继续播放时从当前位置顺延(不跳回开头)
    cinema.startedAt = performance.now() - cinema.u * CINEMA_DURATION * 1000
    sampleKeys(cinema.u)
    camera.position.copy(_cPos)
    controls.target.copy(_cLook)
    camera.lookAt(_cLook)
  }

  /* ---------- 自适应分辨率:保帧率流畅 ---------- */
  const basePixelRatio = Math.min(window.devicePixelRatio, compactDevice ? 1.25 : 1.75)
  let perfEMA = 16
  let perfFrames = 0
  let currentPR = basePixelRatio
  function adaptResolution(frameMs) {
    perfEMA += (frameMs - perfEMA) * 0.08
    perfFrames += 1
    if (perfFrames < 60) return
    perfFrames = 0
    let next = currentPR
    if (perfEMA > 22 && currentPR > basePixelRatio * 0.6) next = Math.max(basePixelRatio * 0.6, currentPR - 0.25)
    else if (perfEMA < 14 && currentPR < basePixelRatio) next = Math.min(basePixelRatio, currentPR + 0.25)
    if (next !== currentPR) {
      currentPR = next
      renderer.setPixelRatio(currentPR)
      composer.setPixelRatio(currentPR)
      resize()
    }
  }

  function loop() {
    if (disposed) return
    rafId = requestAnimationFrame(loop)
    const rawDt = clock.getDelta()
    const dt = Math.min(rawDt, 0.05)
    const elapsed = clock.elapsedTime
    if (document.hidden) return
    const frameStart = performance.now()

    if (cinema.playing) {
      cinemaFrame(dt)
    } else if (cameraFlight) {
      const alpha = 1 - Math.exp(-dt * 5)
      camera.position.lerp(flightPosition, alpha)
      controls.target.lerp(flightTarget, alpha)
      if (camera.position.distanceTo(flightPosition) < 0.02) cameraFlight = null
      controls.update()
    } else {
      controls.update()
    }
    updateBirds(dt, elapsed)
    updateFleeBirds(dt)
    updateCrew(elapsed)
    updateDevices(dt, elapsed)
    tiltPass.uniforms.uTime.value = elapsed
    composer.render()
    adaptResolution(performance.now() - frameStart)
  }

  // 预编译着色器,避免首帧卡顿
  if (renderer.compileAsync) renderer.compileAsync(scene, camera).catch(() => {})
  loop()
  if (onReady) onReady({ scene, camera, renderer, controls })

  /* ---------- 对外接口 ---------- */
  const api = {
    /** 注入最新业务状态 */
    setState({ running, detections, alarms, executing, offline, detTime, snapshots, server, ticket, repelMode, crewPhase }) {
      // 影院播放期间由故事时钟独占视觉状态,外部快照不得覆盖(否则落鸟被清、驱离被打断)
      if (cinema.locked) {
        if (server) captureCtx.server = server
        if (ticket) captureCtx.ticket = ticket
        if (snapshots) snapTable = snapshots
        return
      }
      visual.running = !!running
      visual.detections = Array.isArray(detections) ? detections : []
      visual.alarms = Array.isArray(alarms) ? alarms : []
      // 活动热区:按告警 bbox 映射地面网格聚合;新告警触发"!"闪现
      updateHeatZones(visual.alarms)
      for (const a of visual.alarms) {
        if (flashedIds.has(a.id)) continue
        flashedIds.add(a.id)
        if (flashedIds.size > 60) flashedIds.clear()
        let hb = a.bbox
        try { hb = typeof hb === 'string' ? JSON.parse(hb) : hb } catch { hb = null }
        if (!Array.isArray(hb) || hb.length !== 4) continue
        const fcx = ((hb[0] + hb[2]) / 2) / 960
        const fcz = ((hb[1] + hb[3]) / 2) / 540
        spawnAlarmFlash((fcx - 0.5) * 26, (fcz - 0.5) * 14)
      }
      visual.executing = !!executing
      visual.offline = !!offline
      visual.detTime = detTime || 0
      if (repelMode) visual.repelMode = repelMode
      if (crewPhase) visual.crewPhase = crewPhase
      if (server) captureCtx.server = server
      if (ticket) captureCtx.ticket = ticket
      if (snapshots) snapTable = snapshots

      // 一检一记:检测帧不再直接生成居留鸟——检测完成后由 adoptFromSummary 按任务汇总落鸟
      // (触发链:后端快照 last_task → App.vue watch → api.adoptFromSummary);
      // 这里只负责为已驻留的鸟补齐可能后到的抓拍图。
      for (const o of occupants) {
        const info = snapTable[o.species]
        if (!o.snap && info) {
          o.snap = info.name
          o.snapBbox = info.bbox
        }
      }
    },
    /** 暂停/恢复自动环绕 */
    setAutoRotate(on) {
      changeRotation(on)
    },
    /** 昼夜光照:传入 0~24 小时(真实本地时间或光照演示滑杆) */
    setDaylight(hour) {
      applyDaylightHour(hour)
    },
    /**
     * 执行一次驱离，返回剩余鸟数。
     * force=0：剩最后一只时有 30% 概率抵抗不离开，形成「需多次驱离」的拟真节奏；
     * force=1：全部驱散(用于"记录已处理"的任务复现场景)。
     */
    disperse(force = 0) {
      return disperse(force)
    },
    /** 当前留在场景里的鸟数（待驱离目标） */
    occupantCount() {
      return occupants.length
    },
    /** 按检测完成的任务汇总(物种×峰值)落鸟,返回实际落位数;见 adoptFromSummary */
    adoptFromSummary(entries) {
      return adoptFromSummary(entries)
    },
    /** 供开发验证读取果农演示状态，不参与业务数据持久化。 */
    crewState() {
      return {
        phase: crewMotion.phase,
        motionDuration: +crewMotion.duration.toFixed(2),
        people: crew.map((person) => ({
          name: person.name,
          visible: person.mesh.visible,
          position: person.mesh.position.toArray(),
          alert: person.mesh.userData.exclamation.visible,
          station: person.stationLabel,
          region: person.patrol ? (STATION_LABEL[NODES[person.patrol.node].r] || person.stationLabel) : person.stationLabel,
        })),
      }
    },
    /** 清空居留鸟群（重新开始检测时调用;影院播放中不打断故事） */
    clearOccupants() {
      if (cinema.locked) return
      occupants.length = 0
      noRespawn = false
      scareBoost = 0
    },
    /** 当前惊飞强度 0~1（供 HUD 判断是否在驱离中） */
    panicLevel() {
      return scareBoost
    },
    /** 调试：返回贴图加载状态 */
    debugTextureState() {
      return {
        server: captureCtx.server,
        hasTicket: !!captureCtx.ticket,
        ticketLen: (captureCtx.ticket || '').length,
        snapTable,
        occupants: occupants.map((o) => ({ species: o.species, snap: o.snap, bbox: o.bbox })),
        birds: birds.map((b) => ({
          active: b.active,
          settled: !!b.textureSettled,
          loading: !!b.texLoading,
          hasMap: !!b.mesh.userData.spriteMat.map,
          spriteVisible: b.mesh.userData.sprite.visible,
          opacity: b.mesh.userData.spriteMat.opacity,
          scale: b.mesh.userData.sprite.scale.toArray().map((v) => +v.toFixed(2)),
          bodyOpacity: b.mesh.userData.body.material.opacity,
        })),
        captureStats: (typeof window !== 'undefined' && window.__captureStats) || null,
      }
    },
    /** 重置视角（回到俯瞰全景，保留环绕选择） */
    resetView() {
      flightPosition.copy(overviewEye)
      flightTarget.copy(overviewTarget)
      cameraFlight = true
    },
    viewFromOrchard() {
      changeRotation(false)
      flightPosition.set(-6.5, 3.4, 14)
      flightTarget.set(-25, 1.45, -4)
      cameraFlight = true
    },
    focusDevice(id) {
      const rig = { camera: camRig, acoustic: deterrent, infrared }[id]
      if (!rig) return
      changeRotation(false)
      flightTarget.copy(rig.position)
      flightTarget.y += id === 'camera' ? 4.3 : 2.8
      flightPosition.copy(flightTarget)
      flightPosition.x += id === 'camera' ? -7 : 8
      flightPosition.y += 3.4
      flightPosition.z += 6
      cameraFlight = true
    },
    /** 影院:播放一镜到底流程长镜头 */
    playCinema() { playCinema() },
    /** 影院:退出长镜头,交还视角 */
    stopCinema() { stopCinema() },
    /** 影院: scrub 到归一化进度 0~1 */
    scrubCinema(u) { scrubCinema(u) },
    /** 影院状态(供 HUD 进度条/按钮) */
    cinemaState() { return { playing: cinema.playing, u: cinema.u, duration: CINEMA_DURATION } },
    /** 聚焦某个点（演示用：聚焦大门 / 设备等） */
    /** 定位到某条检测记录(按 bbox 映射场景坐标,与 updateBirds 同一公式) */
    focusDetection(bbox, species) {
      if (!Array.isArray(bbox) || bbox.length !== 4) return
      const cx = ((bbox[0] + bbox[2]) / 2) / 960
      const cy = ((bbox[1] + bbox[3]) / 2) / 540
      const x = (cx - 0.5) * 26
      const z = (cy - 0.5) * 14
      const candidates = birds.filter((b) => b.active && (!species || b.species === species))
      candidates.sort((a, b) => Math.hypot(a.mesh.position.x - x, a.mesh.position.z - z) - Math.hypot(b.mesh.position.x - x, b.mesh.position.z - z))
      const target = candidates[0]?.mesh.position
      changeRotation(false)
      flightTarget.set(target?.x ?? x, target?.y ?? 3.2, target?.z ?? z)
      flightPosition.copy(flightTarget).add(new THREE.Vector3(4, 5, 12))
      cameraFlight = true
    },
    focusPoint(x, y, z, dist = 12) {
      changeRotation(false)
      cameraFlight = null
      camera.position.set(x, y + dist * 0.55, z + dist * 0.82)
      controls.target.set(x, y, z)
      controls.update()
    },
    resize,
    dispose() {
      disposed = true
      cancelAnimationFrame(rafId)
      ro.disconnect()
      controls.dispose()
      bloomPass.dispose()
      composer.passes.forEach((pass) => { if (pass !== bloomPass) pass.dispose?.() })
      composer.dispose()
      const textures = new Set()
      scene.traverse((obj) => {
        if (obj.isInstancedMesh) obj.dispose()
        if (obj.geometry) obj.geometry.dispose()
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
          mats.forEach((m) => {
            Object.values(m).forEach((value) => { if (value?.isTexture) textures.add(value) })
            m.dispose()
          })
        }
      })
      textures.forEach((texture) => texture.dispose())
      renderer.dispose()
    },
  }
  // CDP 调试/验收钩子:停飞行动画、定位、场景图检查
  if (typeof window !== 'undefined') {
    window.__orchardApi = api
    window.__orchardApi.__stopFlight = () => { cameraFlight = null }
  }
  return api
}
