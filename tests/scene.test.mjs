import test from 'node:test'
import assert from 'node:assert/strict'
import { createCamera, createGround, createTree, mulberry32 } from '../scene/src/lib/orchard.js'

test('camera carries the status light on the moving head without a projected volume', () => {
  const camera = createCamera()
  const { head, led } = camera.userData
  assert.equal(head.parent, camera)
  assert.equal(led.parent, head)
  camera.traverse(node => assert.notEqual(node.geometry?.type, 'ConeGeometry'))
})
function fingerprint(object) {
  const entries = []
  object.traverse(node => {
    entries.push([...node.position.toArray(), ...node.scale.toArray()])
    if (node.isInstancedMesh) entries.push(Array.from(node.instanceMatrix.array))
  })
  return entries
}
test('procedural geometry is deterministic and finite', () => {
  assert.deepEqual(fingerprint(createTree(mulberry32(42))), fingerprint(createTree(mulberry32(42))))
  for (const root of [createGround(mulberry32(42)), createTree(mulberry32(17), 1.35)]) {
    root.traverse(node => {
      assert.ok([...node.position.toArray(), ...node.scale.toArray()].every(Number.isFinite))
      if (node.geometry) assert.ok(Array.from(node.geometry.attributes.position.array).every(Number.isFinite))
      if (node.isInstancedMesh) {
        assert.ok(Array.from(node.instanceMatrix.array).every(Number.isFinite))
        assert.ok(node.count > 0 && node.count <= node.instanceMatrix.count)
        assert.ok(node.count <= (node.parent.name === 'valley-woodland' ? 900 : 200))
      }
    })
  }
})
test('botanical resources are shared, then renewed after disposal', () => {
  const first = createTree(mulberry32(1))
  const second = createTree(mulberry32(2))
  assert.equal(first.children[0].geometry, second.children[0].geometry)
  assert.equal(first.children[0].material, second.children[0].material)
  const oldMaterial = first.children[0].material
  const oldTexture = oldMaterial.map
  oldTexture.dispose()
  oldMaterial.dispose()
  const next = createTree(mulberry32(1))
  assert.notEqual(next.children[0].material, oldMaterial)
  assert.notEqual(next.children[0].material.map, oldTexture)
  assert.deepEqual(fingerprint(first), fingerprint(next))
})

test('landscape joins the existing field at every edge vertex and keeps the pond beyond it', () => {
  const farm = createGround(mulberry32(42))
  const ground = farm.children.find(child => child.geometry?.type === 'PlaneGeometry')
  const halfWidth = ground.geometry.parameters.width / 2
  const border = new Map()
  const groundPos = ground.geometry.attributes.position
  for (let i = 0; i < groundPos.count; i++) {
    const x = groundPos.getX(i), z = -groundPos.getY(i)
    if (Math.max(Math.abs(x), Math.abs(z)) === halfWidth) border.set([x, z].join(), groundPos.getZ(i))
  }
  const valley = farm.getObjectByName('valley').geometry
  const positions = valley.attributes.position
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), z = positions.getZ(i)
    const distance = Math.max(Math.abs(x), Math.abs(z))
    assert.ok(distance >= halfWidth)
    if (distance === halfWidth) {
      const key = [x, z].join()
      assert.equal(positions.getY(i), border.get(key))
      border.delete(key)
    }
    assert.ok(valley.attributes.normal.getY(i) > 0)
  }
  assert.equal(border.size, 0)
  const pond = farm.getObjectByName('irrigation-pond')
  pond.geometry.computeBoundingBox()
  assert.ok(pond.position.x + pond.geometry.boundingBox.max.x < -halfWidth)
})
