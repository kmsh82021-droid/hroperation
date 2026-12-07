import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FOUNDER_HIERARCHY_LEVEL,
  canAssignReportingManager,
  canCreateRequisitionForLevel,
  canDemoteToLevel,
  canPromoteToLevel,
  formatHierarchyLevelLabel,
  formatHierarchyShortBadge,
  getDepartmentMaxLevel,
  inferInitialLevelsBottomUp,
  isInDownwardSubtree,
  wouldCreateReportingCycle,
} from '../lib/hierarchy-engine.ts'

function buildSampleOrg() {
  // Founder + D1 (1 L3, 3 L2, 4 L1 — one L2 has 2 L1s — and 2 developers)
  // + D2 (L4 -> L3 -> L2 -> L1 -> IC)
  const nodes = [
    { userId: 'founder', departmentId: null, hierarchyLevel: FOUNDER_HIERARCHY_LEVEL, reportsToUserId: null, isFounder: true },

    // Department D1 (10 members: 1 L3, 3 L2, 4 L1, 2 IC)
    { userId: 'd1_l3', departmentId: 'D1', hierarchyLevel: 3, reportsToUserId: 'founder' },
    { userId: 'd1_l2_a', departmentId: 'D1', hierarchyLevel: 2, reportsToUserId: 'd1_l3' },
    { userId: 'd1_l2_b', departmentId: 'D1', hierarchyLevel: 2, reportsToUserId: 'd1_l3' },
    { userId: 'd1_l2_c', departmentId: 'D1', hierarchyLevel: 2, reportsToUserId: 'd1_l3' },
    // d1_l2_a has 2 L1s; d1_l2_b has 1 L1; d1_l2_c has 1 L1 (with 0 devs yet!)
    { userId: 'd1_l1_a1', departmentId: 'D1', hierarchyLevel: 1, reportsToUserId: 'd1_l2_a' },
    { userId: 'd1_l1_a2', departmentId: 'D1', hierarchyLevel: 1, reportsToUserId: 'd1_l2_a' },
    { userId: 'd1_l1_b1', departmentId: 'D1', hierarchyLevel: 1, reportsToUserId: 'd1_l2_b' },
    { userId: 'd1_l1_c1', departmentId: 'D1', hierarchyLevel: 1, reportsToUserId: 'd1_l2_c' },
    { userId: 'd1_dev_1', departmentId: 'D1', hierarchyLevel: 0, reportsToUserId: 'd1_l1_a1' },
    { userId: 'd1_dev_2', departmentId: 'D1', hierarchyLevel: 0, reportsToUserId: 'd1_l1_b1' },

    // Department D2 (5 levels: L4 -> L3 -> L2 -> L1 -> IC)
    { userId: 'd2_l4', departmentId: 'D2', hierarchyLevel: 4, reportsToUserId: 'founder' },
    { userId: 'd2_l3', departmentId: 'D2', hierarchyLevel: 3, reportsToUserId: 'd2_l4' },
    { userId: 'd2_l2', departmentId: 'D2', hierarchyLevel: 2, reportsToUserId: 'd2_l3' },
    { userId: 'd2_l1', departmentId: 'D2', hierarchyLevel: 1, reportsToUserId: 'd2_l2' },
    { userId: 'd2_ic', departmentId: 'D2', hierarchyLevel: 0, reportsToUserId: 'd2_l1' },
  ]
  return new Map(nodes.map((n) => [n.userId, n]))
}

test('per-department max levels and badges work independently across D1 (L3) and D2 (L4)', () => {
  const org = buildSampleOrg()
  assert.equal(getDepartmentMaxLevel(org.values(), 'D1'), 3)
  assert.equal(getDepartmentMaxLevel(org.values(), 'D2'), 4)
  assert.equal(formatHierarchyShortBadge(0), 'IC')
  assert.equal(formatHierarchyShortBadge(1), 'L1')
  assert.equal(formatHierarchyShortBadge(4), 'L4')
  assert.equal(formatHierarchyShortBadge(99, true), 'Founder')
  assert.equal(formatHierarchyLevelLabel(2), 'L2 Manager')
})

test('only L_{i+1} can promote someone in their downward subtree to L_i (and never across departments)', () => {
  const org = buildSampleOrg()

  // d1_l2_a (L2) can promote d1_dev_1 (IC in d1_l2_a's subtree) to L1
  assert.equal(
    canPromoteToLevel({
      actor: org.get('d1_l2_a'),
      target: org.get('d1_dev_1'),
      desiredLevel: 1,
      allNodes: org,
    }).allowed,
    true
  )

  // d1_l2_a (L2) CANNOT promote d1_dev_2 (belongs to peer d1_l2_b's subtree)
  assert.equal(
    canPromoteToLevel({
      actor: org.get('d1_l2_a'),
      target: org.get('d1_dev_2'),
      desiredLevel: 1,
      allNodes: org,
    }).allowed,
    false
  )

  // d1_l3 (L3) can make L2, but CANNOT directly make L1 (only L2 makes L1) or L3
  assert.equal(
    canPromoteToLevel({
      actor: org.get('d1_l3'),
      target: org.get('d1_l1_a1'),
      desiredLevel: 2,
      allNodes: org,
    }).allowed,
    true
  )
  assert.equal(
    canPromoteToLevel({
      actor: org.get('d1_l3'),
      target: org.get('d1_dev_1'),
      desiredLevel: 1,
      allNodes: org,
    }).allowed,
    false
  )

  // L1 CANNOT promote anyone to L1
  assert.equal(
    canPromoteToLevel({
      actor: org.get('d1_l1_a1'),
      target: org.get('d1_dev_1'),
      desiredLevel: 1,
      allNodes: org,
    }).allowed,
    false
  )

  // D2's L4 CANNOT promote anyone in D1
  assert.equal(
    canPromoteToLevel({
      actor: org.get('d2_l4'),
      target: org.get('d1_l2_a'),
      desiredLevel: 3,
      allNodes: org,
    }).allowed,
    false
  )

  // Founder CAN expand D1 depth to L4
  assert.equal(
    canPromoteToLevel({
      actor: org.get('founder'),
      target: org.get('d1_l3'),
      desiredLevel: 4,
      allNodes: org,
    }).allowed,
    true
  )
})

test('L_i can assign reporting only to themselves or managers below them in their subtree, NEVER to L_{i+1} or above or peer L_i', () => {
  const org = buildSampleOrg()
  // New IC hire in D1 ready to be placed by d1_l2_a
  const newHire = { userId: 'd1_new_ic', departmentId: 'D1', hierarchyLevel: 0, reportsToUserId: 'd1_l2_a' }
  org.set(newHire.userId, newHire)

  // d1_l2_a (L2) CAN set newHire to report to d1_l2_a (self) or d1_l1_a1 / d1_l1_a2 (L1s under d1_l2_a)
  assert.equal(
    canAssignReportingManager({
      actor: org.get('d1_l2_a'),
      target: newHire,
      proposedManager: org.get('d1_l2_a'),
      allNodes: org,
      allowUnplacedInSameDept: true,
    }).allowed,
    true
  )
  assert.equal(
    canAssignReportingManager({
      actor: org.get('d1_l2_a'),
      target: newHire,
      proposedManager: org.get('d1_l1_a2'),
      allNodes: org,
      allowUnplacedInSameDept: true,
    }).allowed,
    true
  )

  // d1_l2_a (L2) can NEVER set report-to d1_l3 (L3 = L_{i+1}) or Founder
  assert.equal(
    canAssignReportingManager({
      actor: org.get('d1_l2_a'),
      target: newHire,
      proposedManager: org.get('d1_l3'),
      allNodes: org,
      allowUnplacedInSameDept: true,
    }).allowed,
    false
  )
  assert.equal(
    canAssignReportingManager({
      actor: org.get('d1_l2_a'),
      target: newHire,
      proposedManager: org.get('founder'),
      allNodes: org,
      allowUnplacedInSameDept: true,
    }).allowed,
    false
  )

  // d1_l2_a CANNOT set report-to peer d1_l2_b or d1_l1_b1 (outside d1_l2_a's subtree)
  assert.equal(
    canAssignReportingManager({
      actor: org.get('d1_l2_a'),
      target: newHire,
      proposedManager: org.get('d1_l2_b'),
      allNodes: org,
      allowUnplacedInSameDept: true,
    }).allowed,
    false
  )
  assert.equal(
    canAssignReportingManager({
      actor: org.get('d1_l2_a'),
      target: newHire,
      proposedManager: org.get('d1_l1_b1'),
      allNodes: org,
      allowUnplacedInSameDept: true,
    }).allowed,
    false
  )
})

test('cycle detection, demotion guard, requisition ceiling, and bottom-up inference work cleanly', () => {
  const org = buildSampleOrg()

  // Multi-hop cycle: d1_l3 reporting to d1_dev_1
  assert.equal(wouldCreateReportingCycle(org, 'd1_l3', 'd1_dev_1'), true)
  assert.equal(isInDownwardSubtree(org, 'd1_l3', 'd1_dev_1'), true)
  assert.equal(isInDownwardSubtree(org, 'd1_l2_b', 'd1_dev_1'), false)

  // Demotion guard: d1_l1_a1 still has d1_dev_1 (level 0), so cannot demote d1_l1_a1 to 0 yet
  assert.equal(
    canDemoteToLevel({
      actor: org.get('d1_l2_a'),
      target: org.get('d1_l1_a1'),
      desiredLevel: 0,
      allNodes: org,
    }).allowed,
    false
  )
  // d1_l1_a2 has 0 direct reports, so d1_l2_a CAN demote d1_l1_a2 to 0
  assert.equal(
    canDemoteToLevel({
      actor: org.get('d1_l2_a'),
      target: org.get('d1_l1_a2'),
      desiredLevel: 0,
      allNodes: org,
    }).allowed,
    true
  )

  // Hiring requisition ceilings
  assert.equal(
    canCreateRequisitionForLevel({ actor: org.get('d1_l1_a1'), departmentId: 'D1', targetHierarchyLevel: 0 }).allowed,
    true
  )
  assert.equal(
    canCreateRequisitionForLevel({ actor: org.get('d1_l1_a1'), departmentId: 'D1', targetHierarchyLevel: 1 }).allowed,
    false
  )
  assert.equal(
    canCreateRequisitionForLevel({ actor: org.get('d1_dev_1'), departmentId: 'D1', targetHierarchyLevel: 0 }).allowed,
    false
  )

  // Bottom-up inference
  const inferred = inferInitialLevelsBottomUp({
    users: [
      { userId: 'f', departmentId: null, reportsToUserId: null, isFounder: true },
      { userId: 'm2', departmentId: 'D1', reportsToUserId: 'f', isFounder: false },
      { userId: 'm1', departmentId: 'D1', reportsToUserId: 'm2', isFounder: false },
      { userId: 'ic', departmentId: 'D1', reportsToUserId: 'm1', isFounder: false },
    ],
  })
  assert.equal(inferred.get('ic'), 0)
  assert.equal(inferred.get('m1'), 1)
  assert.equal(inferred.get('m2'), 2)
})
