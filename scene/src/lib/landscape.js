import * as THREE from 'three'

// The pond sits beyond the north edge of the wheat field. The same contour
// shapes the lake bed, the exposed bank and the distribution of shore plants.
const POND = { x: -65, z: -40, rx: 12.4, rz: 25, level: 1.4 }
const TAU = Math.PI * 2
const smooth = THREE.MathUtils.smoothstep

function shoreRadius(a) {
  return 1 + 0.10 * Math.sin(3 * a + 1) + 0.06 * Math.cos(5 * a)
}

function shoreDistance(x, z) {
  const dx = (x - POND.x) / POND.rx
  const dz = (z - POND.z) / POND.rz
  const a = Math.atan2(dz, dx)
  return Math.hypot(dx, dz) / shoreRadius(a)
}

function landHeight(x, z) {
  const r = Math.hypot(x, z)
  const a = Math.atan2(z, x)
  const fold = Math.sin(4 * a + 1) + 0.6 * Math.cos(9 * a)
  const near = Math.max(0, 1 - Math.abs(r - 110 - 9 * fold) / 31)
  const far = Math.max(0, 1 - Math.abs(r - 166 + 12 * Math.sin(7 * a)) / 36)
  const meadow = 1.8 + 0.65 * Math.sin(x * 0.12) * Math.cos(z * 0.09)
  const spurs = 3.6 * Math.sin(x * 0.16 + z * 0.09) + 2.3 * Math.sin(z * 0.25 - x * 0.12)
  const hills = smooth(near, 0, 1) * (12 + 4 * fold + 2.2 * Math.cos(19 * a) + spurs) +
    smooth(far, 0, 1) * (27 + 7 * Math.cos(5 * a) + 4 * Math.sin(13 * a) + 2 * Math.cos(25 * a) + spurs)
  const shore = shoreDistance(x, z)
  const rim = 2.3 - 0.68 * smooth(z - POND.z, 0, POND.rz)
  const bank = THREE.MathUtils.lerp(rim, meadow + hills, smooth(shore, 1.10, 1.65))
  return THREE.MathUtils.lerp(-1.8, bank, smooth(shore, 0.72, 1.12))
}

function makeValley(groundGeometry) {
  // Follow the actual perimeter vertices, including the flattened access roads.
  // Rings share indices at the corners and leave the entire farm interior open.
  const border = []
  const { widthSegments: n, width } = groundGeometry.parameters
  const source = groundGeometry.attributes.position
  for (let side = 0; side < 4; side++) {
    for (let i = 0; i < n; i++) {
      const idx = [i, i * (n + 1) + n, n * (n + 1) + n - i, (n - i) * (n + 1)][side]
      border.push([source.getX(idx), source.getZ(idx), -source.getY(idx)])
    }
  }
  const positions = [], colors = [], indices = []
  const meadow = new THREE.Color(0x84915e), sand = new THREE.Color(0xb7a377)
  const woods = new THREE.Color(0x555e4e), stone = new THREE.Color(0x73768b)
  const fieldEdge = new THREE.Color(0x8c8e52)
  const color = new THREE.Color()
  const edge = width / 2
  const steps = border.length
  for (let radius = edge; radius <= 210; radius += radius < 80 ? 1.5 : 3) {
    const first = positions.length / 3
    for (let i = 0; i < steps; i++) {
      const [bx, by, bz] = border[i]
      const x = bx * radius / edge, z = bz * radius / edge
      const h = THREE.MathUtils.lerp(by, landHeight(x, z), smooth(radius - edge, 0, 4))
      positions.push(x, h, z)
      const outcrop = .5 + .5 * Math.sin(.18 * x + .27 * z + 3 * Math.cos(.09 * x))
      color.copy(meadow).lerp(sand, 1 - smooth(shoreDistance(x, z), 1.04, 1.16))
        .lerp(woods, smooth(h, 3, 12)).lerp(stone, smooth(Math.hypot(x, z), 107, 167) * (.51 + .47 * outcrop))
        .multiplyScalar(1 + 0.07 * Math.sin(x * 0.32 + z * 0.18) + 0.04 * Math.cos(z * 0.47))
        .lerp(fieldEdge, 1 - smooth(radius - edge, 0, 7))
      colors.push(color.r, color.g, color.b)
      if (first) {
        const a = first + i, b = first + (i + 1) % steps
        indices.push(a - steps, b, a, a - steps, b - steps, b)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const valley = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }))
  valley.name = 'valley'
  return valley
}

function makePond() {
  // The basin intersects this surface to form the shoreline. Under the dry
  // banks the water is hidden by depth testing, even from a low camera angle.
  const geometry = new THREE.RingGeometry(0, 1.12, 88, 18)
  const pos = geometry.attributes.position
  const colors = [], tint = new THREE.Color()
  const deep = new THREE.Color(0x407b7d), shallow = new THREE.Color(0x9bb5a0)
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i), v = pos.getY(i)
    const radius = shoreRadius(Math.atan2(-v, u))
    const x = u * POND.rx * radius, z = -v * POND.rz * radius
    const ripple = Math.sin(2.6 * z + 0.6 * Math.sin(x * 0.65)) * Math.cos(x * 0.28 + z * 0.35)
    pos.setXYZ(i, x, 0.09 * ripple, z)
    tint.copy(deep).lerp(shallow, 0.68 * smooth(shoreDistance(POND.x + x, POND.z + z), 0.46, 1.05))
      .multiplyScalar(.94 + .20 * ripple + .92 * smooth(ripple, .58, .94))
    colors.push(tint.r, tint.g, tint.b)
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  const water = new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({
    vertexColors: true, flatShading: true, specular: 0xb7cbc4, shininess: 34,
  }))
  water.name = 'irrigation-pond'
  water.position.set(POND.x, POND.level, POND.z)
  return water
}

function makeReeds(rand) {
  const reeds = new THREE.InstancedMesh(new THREE.ConeGeometry(0.11, 1.15, 3),
    new THREE.MeshLambertMaterial({ flatShading: true }), 144)
  const dummy = new THREE.Object3D(), tint = new THREE.Color()
  for (let i = 0; i < reeds.count; i++) {
    const a = (Math.floor(i / 12) + 0.20 * rand()) * TAU / 12
    const r = shoreRadius(a) * (1.01 + rand() * 0.05)
    const x = POND.x + POND.rx * r * Math.cos(a), z = POND.z + POND.rz * r * Math.sin(a)
    const s = 0.7 + rand() * 0.8
    dummy.position.set(x, Math.max(POND.level, landHeight(x, z)) + 0.32 * s, z)
    dummy.rotation.set(rand() * 0.18, a, (rand() - 0.5) * 0.42)
    dummy.scale.setScalar(s)
    dummy.updateMatrix()
    reeds.setMatrixAt(i, dummy.matrix)
    reeds.setColorAt(i, tint.setHex(rand() < 0.6 ? 0x858853 : 0xad965a))
  }
  return reeds
}

export function createLandscape(groundGeometry, rand) {
  const group = new THREE.Group()
  group.add(makeValley(groundGeometry), makePond(), makeReeds(rand))
  const dummy = new THREE.Object3D()
  const treeSpots = []
  for (let i = 0; i < 150; i++) {
    const a = TAU * (i + rand() * 0.8) / 150
    const r = 58 + rand() * 56
    for (let j = 0; j < 6; j++) {
      const x = Math.cos(a) * r + (rand() - 0.5) * 15, z = Math.sin(a) * r + (rand() - 0.5) * 15
      if (Math.max(Math.abs(x), Math.abs(z)) < 52 || shoreDistance(x, z) < 1.19) continue
      treeSpots.push({ x, z, y: landHeight(x, z), size: .75 + rand() * .92 })
    }
  }
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.31, 3.6, 5),
    new THREE.MeshLambertMaterial({ color: 0x665540 }), treeSpots.length)
  const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshLambertMaterial({ flatShading: true }), treeSpots.length)
  const sideCrowns = new THREE.InstancedMesh(crowns.geometry, crowns.material, treeSpots.length)
  const leaves = [0x607052, 0x758150, 0x878b51, 0x9d9756, 0xb89250, 0xab7745]
  const tint = new THREE.Color()
  treeSpots.forEach(({ x, y, z, size }, i) => {
    dummy.position.set(x, y + 1.2 * size, z)
    dummy.rotation.set(0, rand() * TAU, 0)
    dummy.scale.setScalar(size)
    dummy.updateMatrix()
    trunks.setMatrixAt(i, dummy.matrix)
    dummy.position.y = y + 3.8 * size
    dummy.rotation.z = (rand() - 0.5) * 0.34
    dummy.scale.set(size * (1.8 + rand()), size * (2.3 + rand()), size * (1.7 + rand()))
    dummy.updateMatrix()
    crowns.setMatrixAt(i, dummy.matrix)
    crowns.setColorAt(i, tint.setHex(leaves[Math.floor(rand() ** 1.45 * leaves.length)]))
    dummy.position.x += Math.cos(dummy.rotation.y) * 1.12 * size
    dummy.position.z += Math.sin(dummy.rotation.y) * 1.12 * size
    dummy.position.y -= 0.86 * size
    dummy.scale.multiplyScalar(0.82)
    dummy.rotation.y += 1.3
    dummy.updateMatrix()
    sideCrowns.setMatrixAt(i, dummy.matrix)
    sideCrowns.setColorAt(i, tint.multiplyScalar(0.9))
  })
  crowns.castShadow = true
  group.getObjectByName('valley').receiveShadow = true
  const woodland = new THREE.Group()
  woodland.name = 'valley-woodland'
  woodland.add(trunks, crowns, sideCrowns)
  group.add(woodland)
  return group
}
